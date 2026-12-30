import { createHash } from "node:crypto";
import { lstat, mkdir, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { trashName } from "../../shared/platform.ts";
import { DIGEST, draftRefusal, isSkillName, type DraftPreview, type SkillResult } from "../feed/skills.ts";

export { DIGEST, draftRefusal, isSkillName, type DraftPreview, type SkillResult };

/**
 * Procedural Skills Manager for TeezOS.
 *
 * Bridges procedural memory across Claude Code (.claude/skills/<name>/SKILL.md)
 * and Codex / Antigravity (.agents/skills/<name>/SKILL.md) across user, vault,
 * and workspace scopes. Drafts and edits allow only markdown files and strict
 * name/description frontmatter via draftRefusal, pin installs by SHA-256
 * digest, and refuse symlinks or junctions at every path boundary.
 */

export type SkillTarget = "claude" | "agents";
export type SkillScope = "user" | "vault" | "workspace";

export type SkillRoots = {
	readonly home: string;
	readonly userData: string;
	readonly vaultPath?: string | null;
	readonly workspacePath?: string | null;
};

export type InstalledSkill = {
	readonly name: string;
	readonly description: string;
	readonly scope: SkillScope;
	readonly targets: readonly SkillTarget[];
	readonly synced: boolean;
	readonly updatedAt: number;
	readonly fileCount: number;
};

export type SkillDraftSummary = {
	readonly name: string;
	readonly description: string;
	readonly updatedAt: number;
	readonly source: "vault" | "local";
};

export type SkillsOverview = {
	readonly installed: readonly InstalledSkill[];
	readonly drafts: readonly SkillDraftSummary[];
};

export type SkillDetail =
	| {
			readonly ok: true;
			readonly name: string;
			readonly description: string;
			readonly scope: SkillScope;
			readonly targets: readonly SkillTarget[];
			readonly skillMd: string;
			readonly files: readonly string[];
	  }
	| { readonly ok: false; readonly reason: string };

const ALL_TARGETS: readonly SkillTarget[] = ["claude", "agents"];
const ALL_SCOPES: readonly SkillScope[] = ["user", "vault", "workspace"];
const MAX_FILES = 200;
const MAX_SKILL_BYTES = 2 * 1024 * 1024;

/** Matches feed/skills.ts plain scalar safety so generated frontmatter always passes draftRefusal. */
const SAFE_PLAIN_NAME = /^(?![-?:,[\]{}#&*!|>'"%@`])(?:(?!: |:$)[^\n])+$/;
const BLOCK_HEADER = /^[|>](?:[+-]?[1-9]?|[1-9][+-])?(?:[ \t]*(?:#.*)?)?$/;
const TOP_KEY = /^([A-Za-z0-9_-]+):(?:[ \t]+(.*))?$/;

function targetDotDir(target: SkillTarget): ".claude" | ".agents" {
	return target === "claude" ? ".claude" : ".agents";
}

function cleanPathInput(value?: string | null): string | null {
	return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function collapseWhitespace(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

function stripBom(text: string): string {
	return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function parseDoubleQuoted(raw: string): string {
	let out = "";
	for (let i = 1; i < raw.length; i += 1) {
		const ch = raw[i];
		if (ch === undefined) break;
		if (ch === "\\") {
			const next = raw[i + 1];
			if (next === undefined) {
				out += "\\";
				break;
			}
			i += 1;
			if (next === "n" || next === "r" || next === "t") out += " ";
			else if (next === '"' || next === "\\" || next === "/") out += next;
			else out += next;
			continue;
		}
		if (ch === '"') return out;
		out += ch;
	}
	return out;
}

function parseSingleQuoted(raw: string): string {
	let out = "";
	for (let i = 1; i < raw.length; i += 1) {
		const ch = raw[i];
		if (ch === undefined) break;
		if (ch === "'") {
			if (raw[i + 1] === "'") {
				out += "'";
				i += 1;
				continue;
			}
			return out;
		}
		out += ch;
	}
	return out;
}

function parsePlainValue(raw: string): string {
	const withoutComment = raw.replace(/[ \t]+#.*$/, "").trim();
	if (
		(withoutComment.startsWith('"') && withoutComment.endsWith('"') && withoutComment.length >= 2) ||
		(withoutComment.startsWith("'") && withoutComment.endsWith("'") && withoutComment.length >= 2)
	) {
		return withoutComment.slice(1, -1);
	}
	return withoutComment;
}

function splitFrontmatter(skillMd: string): { readonly frontmatter: readonly string[]; readonly body: readonly string[]; readonly hasFrontmatter: boolean } {
	const lines = stripBom(skillMd).split(/\r?\n/);
	const first = lines.findIndex((line) => line.trim() !== "");
	if (first < 0 || lines[first]?.trim() !== "---") {
		return { frontmatter: [], body: lines, hasFrontmatter: false };
	}
	const end = lines.findIndex((line, index) => index > first && (line.trimEnd() === "---" || line.trimEnd() === "..."));
	if (end < 0) {
		return { frontmatter: lines.slice(first + 1), body: [], hasFrontmatter: true };
	}
	return { frontmatter: lines.slice(first + 1, end), body: lines.slice(end + 1), hasFrontmatter: true };
}

function extractFirstParagraph(bodyLines: readonly string[]): string {
	const paragraph: string[] = [];
	let inFence: string | null = null;
	let inHtmlComment = false;

	for (let i = 0; i < bodyLines.length; i += 1) {
		const raw = bodyLines[i] ?? "";
		const trimmed = raw.trim();

		if (inHtmlComment) {
			if (trimmed.includes("-->")) inHtmlComment = false;
			continue;
		}
		if (trimmed.startsWith("<!--")) {
			if (!trimmed.includes("-->")) inHtmlComment = true;
			continue;
		}

		const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
		if (fenceMatch) {
			const marker = fenceMatch[1]?.[0] ?? "`";
			if (inFence === null) inFence = marker;
			else if (inFence === marker) inFence = null;
			if (paragraph.length > 0) break;
			continue;
		}
		if (inFence !== null) continue;

		if (trimmed === "") {
			if (paragraph.length > 0) break;
			continue;
		}

		// ATX headings (# Heading) and thematic breaks (---, ***, ___).
		if (/^#{1,6}(?:[ \t]|$)/.test(trimmed) || /^([-*_])(?:\s*\1){2,}$/.test(trimmed)) {
			if (paragraph.length > 0) break;
			continue;
		}

		// Setext headings (Title followed by === or ---).
		const nextTrimmed = (bodyLines[i + 1] ?? "").trim();
		if (paragraph.length === 0 && /^[=-]{3,}$/.test(nextTrimmed)) {
			i += 1;
			continue;
		}

		paragraph.push(trimmed);
	}

	return collapseWhitespace(paragraph.join(" "));
}

/**
 * Extracts `name` and `description` from a SKILL.md string. Supports plain,
 * single-quoted, double-quoted, and `|` / `>` block-scalar YAML values,
 * collapsing whitespace and falling back to the first non-heading paragraph
 * when frontmatter omits `description`.
 */
export function parseSkillFrontmatter(skillMd: string): { readonly name: string; readonly description: string } {
	const { frontmatter, body } = splitFrontmatter(skillMd);
	let name = "";
	let description = "";

	for (let i = 0; i < frontmatter.length; i += 1) {
		const line = frontmatter[i] ?? "";
		const trimmed = line.trim();
		if (trimmed === "" || trimmed.startsWith("#") || /^[ \t]/.test(line)) continue;

		const match = TOP_KEY.exec(line);
		if (!match) continue;
		const key = (match[1] ?? "").toLowerCase();
		const rawRest = (match[2] ?? "").trim();

		if (BLOCK_HEADER.test(rawRest) || rawRest === "") {
			const blockLines: string[] = [];
			let j = i + 1;
			while (j < frontmatter.length) {
				const next = frontmatter[j] ?? "";
				if (next.trim() !== "" && !/^[ \t]/.test(next)) break;
				blockLines.push(next.trim());
				j += 1;
			}
			i = j - 1;
			if (key === "name" || key === "description") {
				const value = collapseWhitespace(blockLines.filter((l) => l !== "" && !l.startsWith("#")).join(" "));
				if (key === "name") name = value;
				else description = value;
			}
			continue;
		}

		let parsed = "";
		if (rawRest.startsWith('"')) {
			parsed = collapseWhitespace(parseDoubleQuoted(rawRest));
		} else if (rawRest.startsWith("'")) {
			parsed = collapseWhitespace(parseSingleQuoted(rawRest));
		} else {
			const parts = [parsePlainValue(rawRest)];
			let j = i + 1;
			while (j < frontmatter.length) {
				const next = frontmatter[j] ?? "";
				if (next.trim() === "" || !/^[ \t]/.test(next)) break;
				const nextTrimmed = next.trim();
				if (!nextTrimmed.startsWith("#")) parts.push(parsePlainValue(nextTrimmed));
				j += 1;
			}
			i = j - 1;
			parsed = collapseWhitespace(parts.join(" "));
		}

		if (key === "name") name = parsed;
		else if (key === "description") description = parsed;
	}

	if (description === "") {
		description = extractFirstParagraph(body);
	}

	return { name, description };
}

function escapeDoubleQuotedYaml(value: string): string {
	return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/**
 * Formats a clean SKILL.md document with allow-listed `name` and double-quoted
 * `description` frontmatter, stripping any leading frontmatter block if `body`
 * already included one.
 */
export function formatSkillMarkdown(input: { readonly name: string; readonly description: string; readonly body: string }): string {
	const cleanName = collapseWhitespace(input.name);
	const formattedName = SAFE_PLAIN_NAME.test(cleanName) ? cleanName : `"${escapeDoubleQuotedYaml(cleanName)}"`;
	const cleanDescription = collapseWhitespace(input.description);
	const escapedDescription = escapeDoubleQuotedYaml(cleanDescription);

	let current = stripBom(input.body).replace(/\r\n/g, "\n");
	for (let pass = 0; pass < 4; pass += 1) {
		const split = splitFrontmatter(current);
		if (!split.hasFrontmatter) break;
		current = split.body.join("\n").trimStart();
	}
	const rawBody = current.trim();

	const header = `---\nname: ${formattedName}\ndescription: "${escapedDescription}"\n---\n`;
	return rawBody === "" ? header : `${header}\n${rawBody}\n`;
}

async function kind(filePath: string): Promise<"file" | "dir" | "link" | "other" | null> {
	try {
		const stat = await lstat(filePath);
		if (stat.isSymbolicLink()) return "link";
		if (stat.isDirectory()) return "dir";
		if (stat.isFile()) return "file";
		return "other";
	} catch {
		return null;
	}
}

async function isExactly(base: string, targetPath: string, parts: readonly string[]): Promise<boolean> {
	try {
		const [realBase, realTarget] = await Promise.all([realpath(base), realpath(targetPath)]);
		return relative(join(realBase, ...parts), realTarget) === "";
	} catch {
		return false;
	}
}

async function canonicalFolder(folderPath: string): Promise<string> {
	const resolved = resolve(folderPath);
	try {
		return await realpath(resolved);
	} catch {
		return resolved;
	}
}

async function isSameWorkspaceAndVault(workspacePath: string, vaultPath: string): Promise<boolean> {
	const [realWorkspace, realVault] = await Promise.all([canonicalFolder(workspacePath), canonicalFolder(vaultPath)]);
	return process.platform === "win32" ? realWorkspace.toLowerCase() === realVault.toLowerCase() : realWorkspace === realVault;
}

async function resolveScopeRoot(
	roots: SkillRoots,
	scope: SkillScope,
): Promise<{ readonly ok: true; readonly path: string } | { readonly ok: false; readonly reason: string }> {
	if (scope === "user") {
		const home = cleanPathInput(roots.home);
		if (!home) return { ok: false, reason: "No home folder is set." };
		return { ok: true, path: home };
	}
	if (scope === "vault") {
		const vault = cleanPathInput(roots.vaultPath);
		if (!vault) return { ok: false, reason: "No vault folder is set." };
		return { ok: true, path: vault };
	}
	if (scope === "workspace") {
		const workspace = cleanPathInput(roots.workspacePath);
		if (!workspace) return { ok: false, reason: "No workspace folder is set." };
		const vault = cleanPathInput(roots.vaultPath);
		if (vault && (await isSameWorkspaceAndVault(workspace, vault))) {
			return { ok: false, reason: "The workspace folder matches the vault; use the vault scope." };
		}
		return { ok: true, path: workspace };
	}
	return { ok: false, reason: "Unknown skill scope." };
}

function normalizeTargets(targets?: readonly SkillTarget[]): { readonly ok: true; readonly targets: readonly SkillTarget[] } | { readonly ok: false; readonly reason: string } {
	if (targets === undefined) return { ok: true, targets: ALL_TARGETS };
	if (!Array.isArray(targets) || targets.length === 0) {
		return { ok: false, reason: "Choose at least one skill target." };
	}
	for (const target of targets) {
		if (target !== "claude" && target !== "agents") {
			return { ok: false, reason: `Unknown skill target: ${String(target)}.` };
		}
	}
	const ordered = ALL_TARGETS.filter((t) => targets.includes(t));
	return ordered.length > 0 ? { ok: true, targets: ordered } : { ok: false, reason: "Choose at least one skill target." };
}

/**
 * Verifies `base` and every existing prefix along `parts` is a plain folder
 * (never a symlink or junction), without creating anything on disk yet.
 */
async function checkPlainChain(base: string, parts: readonly string[]): Promise<SkillResult> {
	const baseKind = await kind(base);
	if (baseKind !== null && baseKind !== "dir") {
		return { ok: false, reason: "The root folder is not a plain directory." };
	}
	if (baseKind === null) return { ok: true };

	for (let i = 1; i <= parts.length; i += 1) {
		const prefix = parts.slice(0, i);
		const current = join(base, ...prefix);
		const found = await kind(current);
		if (found === null) break;
		if (found !== "dir" || !(await isExactly(base, current, prefix))) {
			return { ok: false, reason: `${prefix.join("/")} is not a plain folder.` };
		}
	}
	return { ok: true };
}

/**
 * Creates `join(base, ...parts)` after checking every existing ancestor is not
 * a link, and re-verifies realpath containment afterwards.
 */
async function ensurePlainDir(base: string, parts: readonly string[]): Promise<{ readonly ok: true; readonly path: string } | { readonly ok: false; readonly reason: string }> {
	const precheck = await checkPlainChain(base, parts);
	if (!precheck.ok) return precheck;

	const dirPath = join(base, ...parts);
	try {
		await mkdir(base, { recursive: true });
		if ((await kind(base)) !== "dir") {
			return { ok: false, reason: "The root folder is not a plain directory." };
		}
		await mkdir(dirPath, { recursive: true });
	} catch (error) {
		return { ok: false, reason: `Could not create ${parts.join("/")}: ${message(error)}` };
	}
	if ((await kind(dirPath)) !== "dir" || !(await isExactly(base, dirPath, parts))) {
		return { ok: false, reason: `${parts.join("/")} is not a plain folder.` };
	}
	return { ok: true, path: dirPath };
}

/**
 * Walks a skill or draft directory without following symlinks. Refuses any
 * link, special file, or tree exceeding MAX_FILES.
 */
async function collectStrict(root: string): Promise<{ readonly ok: true; readonly files: readonly string[]; readonly dirs: readonly string[] } | { readonly ok: false; readonly reason: string }> {
	const files: string[] = [];
	const dirs: string[] = [];
	const walk = async (rel: string): Promise<string | null> => {
		let entries;
		try {
			entries = await readdir(join(root, rel), { withFileTypes: true });
		} catch (error) {
			return `Could not read folder: ${message(error)}`;
		}
		for (const entry of entries) {
			const child = rel ? join(rel, entry.name) : entry.name;
			const found = await kind(join(root, child));
			if (found === "dir") {
				dirs.push(child);
				const problem = await walk(child);
				if (problem) return problem;
			} else if (found === "file") {
				files.push(child);
				if (files.length > MAX_FILES) return `The skill holds more than ${MAX_FILES} files.`;
			} else {
				return `The skill holds a link or special file (${child.replace(/\\/g, "/")}); refused.`;
			}
		}
		return null;
	};
	const problem = await walk("");
	return problem ? { ok: false, reason: problem } : { ok: true, files, dirs };
}

/**
 * Non-failing walk for overview metadata (fileCount and latest mtimeMs); skips
 * symlinks and stops counting past MAX_FILES so listing stays fast and safe.
 */
async function inspectSkillStats(root: string): Promise<{ readonly fileCount: number; readonly updatedAt: number }> {
	let fileCount = 0;
	let updatedAt = 0;
	const walk = async (dir: string): Promise<void> => {
		let entries;
		try {
			entries = await readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (fileCount >= MAX_FILES) return;
			const childPath = join(dir, entry.name);
			let stat;
			try {
				stat = await lstat(childPath);
			} catch {
				continue;
			}
			if (stat.isSymbolicLink()) continue;
			if (stat.mtimeMs > updatedAt) updatedAt = stat.mtimeMs;
			if (stat.isDirectory()) {
				await walk(childPath);
			} else if (stat.isFile()) {
				fileCount += 1;
			}
		}
	};
	try {
		const rootStat = await lstat(root);
		if (!rootStat.isSymbolicLink() && rootStat.mtimeMs > updatedAt) updatedAt = rootStat.mtimeMs;
	} catch {
		// ignore
	}
	await walk(root);
	return { fileCount, updatedAt: Math.round(updatedAt) };
}

function computeDraftDigest(contents: ReadonlyMap<string, Buffer>): string {
	const hash = createHash("sha256");
	for (const [file, bytes] of contents) {
		hash.update(`${file.replace(/\\/g, "/")}\0${bytes.byteLength}\0`).update(bytes);
	}
	return hash.digest("hex");
}

type ValidatedTree = {
	readonly ok: true;
	readonly path: string;
	readonly dirs: readonly string[];
	readonly contents: ReadonlyMap<string, Buffer>;
	readonly skillMd: string;
	readonly digest: string;
};

async function readValidatedTree(
	base: string,
	parts: readonly string[],
	label: string,
): Promise<ValidatedTree | { readonly ok: false; readonly reason: string }> {
	const chainOk = await checkPlainChain(base, parts);
	if (!chainOk.ok) return chainOk;

	const folderPath = join(base, ...parts);
	const found = await kind(folderPath);
	if (found === null) return { ok: false, reason: `There is no ${label}.` };
	if (found !== "dir" || !(await isExactly(base, folderPath, parts))) {
		return { ok: false, reason: `The ${label} is not a plain folder.` };
	}

	const listed = await collectStrict(folderPath);
	if (!listed.ok) return listed;
	if (!listed.files.includes("SKILL.md")) {
		return { ok: false, reason: `The ${label} has no SKILL.md.` };
	}

	const contents = new Map<string, Buffer>();
	let total = 0;
	try {
		for (const file of [...listed.files].sort()) {
			const bytes = await readFile(join(folderPath, file));
			total += bytes.byteLength;
			if (total > MAX_SKILL_BYTES) {
				return { ok: false, reason: `The ${label} is larger than ${MAX_SKILL_BYTES / 1024 / 1024} MB; too large to load.` };
			}
			contents.set(file, bytes);
		}
	} catch (error) {
		return { ok: false, reason: `Could not read ${label}: ${message(error)}` };
	}

	const skillMd = (contents.get("SKILL.md") ?? Buffer.alloc(0)).toString("utf8");
	const refusal = draftRefusal([...contents.keys()], skillMd);
	if (refusal) return { ok: false, reason: refusal };

	return {
		ok: true,
		path: folderPath,
		dirs: listed.dirs,
		contents,
		skillMd,
		digest: computeDraftDigest(contents),
	};
}

type LocatedDraft = ValidatedTree & {
	readonly source: "local" | "vault";
	readonly rootBase: string;
	readonly parts: readonly string[];
};

async function locateAndReadDraft(
	roots: SkillRoots,
	name: string,
): Promise<LocatedDraft | { readonly ok: false; readonly reason: string }> {
	if (!isSkillName(name)) return { ok: false, reason: "That is not a valid skill name." };

	const candidates: Array<{ readonly source: "local" | "vault"; readonly base: string; readonly parts: readonly string[] }> = [];
	const userData = cleanPathInput(roots.userData);
	if (userData) candidates.push({ source: "local", base: userData, parts: ["skill-drafts", name] });
	const vault = cleanPathInput(roots.vaultPath);
	if (vault) candidates.push({ source: "vault", base: vault, parts: ["thinking", "skill-drafts", name] });

	for (const candidate of candidates) {
		const parentParts = candidate.parts.slice(0, -1);
		const parentCheck = await checkPlainChain(candidate.base, parentParts);
		if (!parentCheck.ok) return parentCheck;

		const draftPath = join(candidate.base, ...candidate.parts);
		const found = await kind(draftPath);
		if (found === null) continue;
		if (found !== "dir" || !(await isExactly(candidate.base, draftPath, candidate.parts))) {
			return { ok: false, reason: `The draft ${name} is not a plain folder.` };
		}

		const tree = await readValidatedTree(candidate.base, candidate.parts, `draft ${name}`);
		if (!tree.ok) return tree;
		return {
			...tree,
			source: candidate.source,
			rootBase: candidate.base,
			parts: candidate.parts,
		};
	}

	return { ok: false, reason: `There is no draft called ${name}.` };
}

async function hasExactSkillMd(dirPath: string): Promise<boolean> {
	try {
		const entries = await readdir(dirPath);
		if (!entries.includes("SKILL.md")) return false;
		return (await kind(join(dirPath, "SKILL.md"))) === "file";
	} catch {
		return false;
	}
}

async function scanScopeInstalledSkills(scopeBase: string, scope: SkillScope): Promise<InstalledSkill[]> {
	if ((await kind(scopeBase)) !== "dir") return [];

	type TargetEntry = {
		readonly description: string;
		readonly updatedAt: number;
		readonly fileCount: number;
	};
	const byTarget = new Map<SkillTarget, Map<string, TargetEntry>>();

	for (const target of ALL_TARGETS) {
		const dotDir = targetDotDir(target);
		const parts = [dotDir, "skills"] as const;
		if (!(await checkPlainChain(scopeBase, parts)).ok) continue;
		const skillsDir = join(scopeBase, ...parts);
		if ((await kind(skillsDir)) !== "dir" || !(await isExactly(scopeBase, skillsDir, parts))) continue;

		let entries;
		try {
			entries = await readdir(skillsDir, { withFileTypes: true });
		} catch {
			continue;
		}

		const foundMap = new Map<string, TargetEntry>();
		for (const entry of entries) {
			if (!entry.isDirectory() || !isSkillName(entry.name)) continue;
			const skillParts = [dotDir, "skills", entry.name] as const;
			const skillDir = join(scopeBase, ...skillParts);
			if ((await kind(skillDir)) !== "dir" || !(await isExactly(scopeBase, skillDir, skillParts))) continue;

			if (!(await hasExactSkillMd(skillDir))) continue;
			const skillMdPath = join(skillDir, "SKILL.md");

			let description = "";
			try {
				const raw = await readFile(skillMdPath, "utf8");
				description = parseSkillFrontmatter(raw).description;
			} catch {
				continue;
			}
			const stats = await inspectSkillStats(skillDir);
			foundMap.set(entry.name, {
				description,
				updatedAt: stats.updatedAt,
				fileCount: stats.fileCount,
			});
		}
		byTarget.set(target, foundMap);
	}

	const names = new Set<string>();
	for (const map of byTarget.values()) {
		for (const name of map.keys()) names.add(name);
	}

	const results: InstalledSkill[] = [];
	for (const name of [...names].sort()) {
		const claudeInfo = byTarget.get("claude")?.get(name);
		const agentsInfo = byTarget.get("agents")?.get(name);
		const targets: SkillTarget[] = [];
		if (claudeInfo) targets.push("claude");
		if (agentsInfo) targets.push("agents");
		if (targets.length === 0) continue;

		const primary = claudeInfo ?? agentsInfo;
		if (!primary) continue;

		results.push({
			name,
			description: claudeInfo?.description || agentsInfo?.description || "",
			scope,
			targets,
			synced: targets.length === ALL_TARGETS.length,
			updatedAt: Math.max(claudeInfo?.updatedAt ?? 0, agentsInfo?.updatedAt ?? 0),
			fileCount: primary.fileCount,
		});
	}
	return results;
}

async function scanDraftFolder(
	base: string,
	parts: readonly string[],
	source: "local" | "vault",
	skipInstalledInVault: ReadonlySet<string>,
): Promise<SkillDraftSummary[]> {
	if ((await kind(base)) !== "dir") return [];
	if (!(await checkPlainChain(base, parts)).ok) return [];
	const draftsDir = join(base, ...parts);
	if ((await kind(draftsDir)) !== "dir" || !(await isExactly(base, draftsDir, parts))) return [];

	let entries;
	try {
		entries = await readdir(draftsDir, { withFileTypes: true });
	} catch {
		return [];
	}

	const drafts: SkillDraftSummary[] = [];
	for (const entry of entries) {
		if (!entry.isDirectory() || !isSkillName(entry.name)) continue;
		if (source === "vault" && skipInstalledInVault.has(entry.name)) continue;

		const draftParts = [...parts, entry.name];
		const draftDir = join(base, ...draftParts);
		if ((await kind(draftDir)) !== "dir" || !(await isExactly(base, draftDir, draftParts))) continue;

		if (!(await hasExactSkillMd(draftDir))) continue;
		const skillMdPath = join(draftDir, "SKILL.md");

		let description = "";
		try {
			const raw = await readFile(skillMdPath, "utf8");
			description = parseSkillFrontmatter(raw).description;
		} catch {
			continue;
		}
		const stats = await inspectSkillStats(draftDir);
		drafts.push({
			name: entry.name,
			description,
			updatedAt: stats.updatedAt,
			source,
		});
	}

	return drafts.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Lists all installed skills across user, vault, and workspace scopes (skipping
 * workspace when it points to the same directory as vault) plus pending drafts
 * from local `userData/skill-drafts` and `vault/thinking/skill-drafts`.
 */
export async function listAllSkills(roots: SkillRoots): Promise<SkillsOverview> {
	const installed: InstalledSkill[] = [];
	const vaultInstalledNames = new Set<string>();

	for (const scope of ALL_SCOPES) {
		const resolved = await resolveScopeRoot(roots, scope);
		if (!resolved.ok) continue;
		const scopeSkills = await scanScopeInstalledSkills(resolved.path, scope);
		if (scope === "vault") {
			for (const skill of scopeSkills) vaultInstalledNames.add(skill.name);
		}
		installed.push(...scopeSkills);
	}

	const draftsByName = new Map<string, SkillDraftSummary>();
	const userData = cleanPathInput(roots.userData);
	if (userData) {
		const localDrafts = await scanDraftFolder(userData, ["skill-drafts"], "local", vaultInstalledNames);
		for (const draft of localDrafts) draftsByName.set(draft.name, draft);
	}
	const vault = cleanPathInput(roots.vaultPath);
	if (vault) {
		const vaultDrafts = await scanDraftFolder(vault, ["thinking", "skill-drafts"], "vault", vaultInstalledNames);
		for (const draft of vaultDrafts) {
			if (!draftsByName.has(draft.name)) draftsByName.set(draft.name, draft);
		}
	}

	const drafts = [...draftsByName.values()].sort((a, b) => a.name.localeCompare(b.name));
	return { installed, drafts };
}

/**
 * Reads an installed skill's SKILL.md and relative file list from the given
 * scope, refusing bad names or symlinks.
 */
export async function readInstalledSkill(roots: SkillRoots, scope: SkillScope, name: string): Promise<SkillDetail> {
	if (!isSkillName(name)) return { ok: false, reason: "That is not a valid skill name." };
	const resolved = await resolveScopeRoot(roots, scope);
	if (!resolved.ok) return resolved;
	const scopeBase = resolved.path;

	if ((await kind(scopeBase)) === null) {
		return { ok: false, reason: `No skill called ${name} is installed in ${scope} scope.` };
	}
	if ((await kind(scopeBase)) !== "dir") {
		return { ok: false, reason: "The scope root is not a plain folder." };
	}

	const targets: SkillTarget[] = [];
	const targetDirs = new Map<SkillTarget, string>();

	for (const target of ALL_TARGETS) {
		const dotDir = targetDotDir(target);
		const parentParts = [dotDir, "skills"] as const;
		const chainCheck = await checkPlainChain(scopeBase, parentParts);
		if (!chainCheck.ok) return chainCheck;

		const skillParts = [dotDir, "skills", name] as const;
		const skillDir = join(scopeBase, ...skillParts);
		const found = await kind(skillDir);
		if (found === null) continue;
		if (found !== "dir" || !(await isExactly(scopeBase, skillDir, skillParts))) {
			return { ok: false, reason: `${skillParts.join("/")} is not a plain folder.` };
		}
		const skillMdKind = await kind(join(skillDir, "SKILL.md"));
		if (skillMdKind === "link") {
			return { ok: false, reason: `${skillParts.join("/")}/SKILL.md is a link; refused.` };
		}
		if (skillMdKind !== "file") continue;

		targets.push(target);
		targetDirs.set(target, skillDir);
	}

	const primaryTarget = targets[0];
	const primaryDir = primaryTarget ? targetDirs.get(primaryTarget) : undefined;
	if (!primaryTarget || !primaryDir) {
		return { ok: false, reason: `No skill called ${name} is installed in ${scope} scope.` };
	}

	const listed = await collectStrict(primaryDir);
	if (!listed.ok) return listed;
	if (!listed.files.includes("SKILL.md")) {
		return { ok: false, reason: `The skill ${name} has no SKILL.md.` };
	}

	let skillMdBytes: Buffer;
	try {
		skillMdBytes = await readFile(join(primaryDir, "SKILL.md"));
	} catch (error) {
		return { ok: false, reason: `Could not read ${name}: ${message(error)}` };
	}
	if (skillMdBytes.byteLength > MAX_SKILL_BYTES) {
		return { ok: false, reason: `The skill ${name} is larger than ${MAX_SKILL_BYTES / 1024 / 1024} MB.` };
	}

	const skillMd = skillMdBytes.toString("utf8");
	const { description } = parseSkillFrontmatter(skillMd);
	const files = [...listed.files].map((f) => f.replace(/\\/g, "/")).sort();

	return {
		ok: true,
		name,
		description,
		scope,
		targets,
		skillMd,
		files,
	};
}

/**
 * Safely drafts a new procedural skill (`SKILL.md` only, validated by
 * `isSkillName` and `draftRefusal`). Writes to `userData/skill-drafts` by
 * default, or `vaultPath/thinking/skill-drafts` only when `preferVaultDrafts`
 * is true.
 */
export async function createSkillDraft(
	roots: SkillRoots,
	input: {
		readonly name: string;
		readonly description: string;
		readonly body: string;
		readonly overwrite?: boolean;
		readonly preferVaultDrafts?: boolean;
	},
): Promise<
	| { readonly ok: true; readonly name: string; readonly digest: string; readonly skillMd: string }
	| { readonly ok: false; readonly reason: string }
> {
	if (!isSkillName(input.name)) return { ok: false, reason: "That is not a valid skill name." };
	if (typeof input.description !== "string" || typeof input.body !== "string") {
		return { ok: false, reason: "Skill description and body must be text." };
	}

	const skillMd = formatSkillMarkdown({
		name: input.name,
		description: input.description,
		body: input.body,
	});
	const bytes = Buffer.from(skillMd, "utf8");
	if (bytes.byteLength > MAX_SKILL_BYTES) {
		return { ok: false, reason: `The draft is larger than ${MAX_SKILL_BYTES / 1024 / 1024} MB.` };
	}
	const refusal = draftRefusal(["SKILL.md"], skillMd);
	if (refusal) return { ok: false, reason: refusal };

	let base: string | null;
	let parentParts: readonly string[];
	if (input.preferVaultDrafts === true) {
		base = cleanPathInput(roots.vaultPath);
		if (!base) return { ok: false, reason: "No vault folder is set." };
		parentParts = ["thinking", "skill-drafts"];
	} else {
		base = cleanPathInput(roots.userData);
		if (!base) return { ok: false, reason: "No user data folder is set." };
		parentParts = ["skill-drafts"];
	}

	const ensuredParent = await ensurePlainDir(base, parentParts);
	if (!ensuredParent.ok) return ensuredParent;

	const draftParts = [...parentParts, input.name];
	const draftDir = join(base, ...draftParts);
	const existing = await kind(draftDir);
	if (existing !== null) {
		if (existing !== "dir" || !(await isExactly(base, draftDir, draftParts))) {
			return { ok: false, reason: `The draft ${input.name} is not a plain folder.` };
		}
		if (input.overwrite !== true) {
			return { ok: false, reason: `A draft called ${input.name} already exists.` };
		}
		try {
			await rm(draftDir, { recursive: true, force: true });
		} catch (error) {
			return { ok: false, reason: `Could not replace draft ${input.name}: ${message(error)}` };
		}
	}

	try {
		await mkdir(draftDir);
		if (!(await isExactly(base, draftDir, draftParts))) {
			await rm(draftDir, { recursive: true, force: true }).catch(() => undefined);
			return { ok: false, reason: `The draft ${input.name} is not inside the drafts folder.` };
		}
		await writeFile(join(draftDir, "SKILL.md"), bytes, { flag: "wx" });
	} catch (error) {
		await rm(draftDir, { recursive: true, force: true }).catch(() => undefined);
		return { ok: false, reason: `Could not write draft ${input.name}: ${message(error)}` };
	}

	const contents = new Map<string, Buffer>([["SKILL.md", bytes]]);
	return {
		ok: true,
		name: input.name,
		digest: computeDraftDigest(contents),
		skillMd,
	};
}

/**
 * Previews a pending skill draft (looking in local `userData/skill-drafts`
 * first, then `vault/thinking/skill-drafts`) and computes its SHA-256 digest.
 */
export async function previewSkillDraft(
	roots: SkillRoots,
	name: string,
): Promise<DraftPreview & { readonly source?: "vault" | "local" }> {
	const draft = await locateAndReadDraft(roots, name);
	if (!draft.ok) return draft;
	return {
		ok: true,
		skillMd: draft.skillMd,
		files: [...draft.contents.keys()].map((file) => file.replace(/\\/g, "/")),
		digest: draft.digest,
		source: draft.source,
	};
}

/**
 * Installs a reviewed draft into the requested scope (default `"user"`) and
 * targets (default `["claude", "agents"]`) after verifying its SHA-256 digest.
 * Never overwrites existing skills and rolls back all created targets if any
 * step fails.
 */
export async function installSkillDraft(
	roots: SkillRoots,
	request: {
		readonly name: string;
		readonly digest: string;
		readonly scope?: SkillScope;
		readonly targets?: readonly SkillTarget[];
	},
): Promise<SkillResult> {
	if (!isSkillName(request.name)) return { ok: false, reason: "That is not a valid skill name." };
	if (typeof request.digest !== "string" || !DIGEST.test(request.digest)) {
		return { ok: false, reason: "Review the draft before installing it." };
	}

	const scope: SkillScope = request.scope ?? "user";
	const resolvedScope = await resolveScopeRoot(roots, scope);
	if (!resolvedScope.ok) return resolvedScope;
	const scopeBase = resolvedScope.path;

	const normalizedTargets = normalizeTargets(request.targets);
	if (!normalizedTargets.ok) return normalizedTargets;
	const targets = normalizedTargets.targets;

	const draft = await locateAndReadDraft(roots, request.name);
	if (!draft.ok) return draft;
	if (draft.digest !== request.digest) {
		return { ok: false, reason: `The draft ${request.name} changed since you reviewed it; preview it again.` };
	}

	// Pre-flight every requested target before creating any directories.
	for (const target of targets) {
		const dotDir = targetDotDir(target);
		const parentCheck = await checkPlainChain(scopeBase, [dotDir, "skills"]);
		if (!parentCheck.ok) return parentCheck;

		const targetSkillDir = join(scopeBase, dotDir, "skills", request.name);
		if ((await kind(targetSkillDir)) !== null) {
			return { ok: false, reason: `A skill called ${request.name} is already installed in ${dotDir}/skills.` };
		}
	}

	const createdTargets: string[] = [];
	try {
		for (const target of targets) {
			const dotDir = targetDotDir(target);
			const ensuredSkills = await ensurePlainDir(scopeBase, [dotDir, "skills"]);
			if (!ensuredSkills.ok) throw new Error(ensuredSkills.reason);

			const skillParts = [dotDir, "skills", request.name] as const;
			const targetSkillDir = join(ensuredSkills.path, request.name);
			await mkdir(targetSkillDir);
			createdTargets.push(targetSkillDir);

			if (!(await isExactly(scopeBase, targetSkillDir, skillParts))) {
				throw new Error(`${skillParts.join("/")} is not a plain folder.`);
			}

			for (const dir of draft.dirs) {
				await mkdir(join(targetSkillDir, dir), { recursive: true });
			}
			for (const [file, bytes] of draft.contents) {
				await writeFile(join(targetSkillDir, file), bytes, { flag: "wx" });
			}
		}
	} catch (error) {
		for (const dir of createdTargets) {
			await rm(dir, { recursive: true, force: true }).catch(() => undefined);
		}
		return { ok: false, reason: `Install failed: ${message(error)}` };
	}

	if (draft.source === "local") {
		if ((await kind(draft.path)) === "dir" && (await isExactly(draft.rootBase, draft.path, draft.parts))) {
			await rm(draft.path, { recursive: true, force: true }).catch(() => undefined);
		}
	}

	return { ok: true };
}

/**
 * Discards a pending draft from `userData/skill-drafts` or
 * `vault/thinking/skill-drafts`, refusing bad names or symlinks.
 */
export async function discardSkillDraft(roots: SkillRoots, name: string): Promise<SkillResult> {
	if (!isSkillName(name)) return { ok: false, reason: "That is not a valid skill name." };

	const candidates: Array<{ readonly base: string; readonly parts: readonly string[] }> = [];
	const userData = cleanPathInput(roots.userData);
	if (userData) candidates.push({ base: userData, parts: ["skill-drafts", name] });
	const vault = cleanPathInput(roots.vaultPath);
	if (vault) candidates.push({ base: vault, parts: ["thinking", "skill-drafts", name] });

	for (const candidate of candidates) {
		const parentParts = candidate.parts.slice(0, -1);
		const parentCheck = await checkPlainChain(candidate.base, parentParts);
		if (!parentCheck.ok) return parentCheck;

		const draftPath = join(candidate.base, ...candidate.parts);
		const found = await kind(draftPath);
		if (found === null) continue;
		if (found !== "dir" || !(await isExactly(candidate.base, draftPath, candidate.parts))) {
			return { ok: false, reason: `The draft ${name} is not a plain folder.` };
		}

		try {
			await rm(draftPath, { recursive: true, force: true });
			return { ok: true };
		} catch (error) {
			return { ok: false, reason: `Could not discard ${name}: ${message(error)}` };
		}
	}

	return { ok: false, reason: `There is no draft called ${name}.` };
}

/**
 * Synchronizes an installed skill across `.claude/skills/<name>` and
 * `.agents/skills/<name>` within the same scope when only one target exists,
 * after validating all files in the source folder are safe markdown.
 */
export async function syncSkillTargets(roots: SkillRoots, scope: SkillScope, name: string): Promise<SkillResult> {
	if (!isSkillName(name)) return { ok: false, reason: "That is not a valid skill name." };
	const resolved = await resolveScopeRoot(roots, scope);
	if (!resolved.ok) return resolved;
	const scopeBase = resolved.path;

	if ((await kind(scopeBase)) === null) {
		return { ok: false, reason: `No skill called ${name} is installed in ${scope} scope.` };
	}
	if ((await kind(scopeBase)) !== "dir") {
		return { ok: false, reason: "The scope root is not a plain folder." };
	}

	const present = new Map<SkillTarget, boolean>();
	for (const target of ALL_TARGETS) {
		const dotDir = targetDotDir(target);
		const parentCheck = await checkPlainChain(scopeBase, [dotDir, "skills"]);
		if (!parentCheck.ok) return parentCheck;

		const skillParts = [dotDir, "skills", name] as const;
		const skillDir = join(scopeBase, ...skillParts);
		const found = await kind(skillDir);
		if (found === null) {
			present.set(target, false);
			continue;
		}
		if (found !== "dir" || !(await isExactly(scopeBase, skillDir, skillParts))) {
			return { ok: false, reason: `${skillParts.join("/")} is not a plain folder.` };
		}
		present.set(target, true);
	}

	const hasClaude = present.get("claude") === true;
	const hasAgents = present.get("agents") === true;
	if (!hasClaude && !hasAgents) {
		return { ok: false, reason: `No skill called ${name} is installed in ${scope} scope.` };
	}
	if (hasClaude && hasAgents) {
		return { ok: true };
	}

	const sourceTarget: SkillTarget = hasClaude ? "claude" : "agents";
	const destTarget: SkillTarget = hasClaude ? "agents" : "claude";
	const sourceParts = [targetDotDir(sourceTarget), "skills", name] as const;

	const validated = await readValidatedTree(scopeBase, sourceParts, `skill ${name}`);
	if (!validated.ok) return validated;

	const destDot = targetDotDir(destTarget);
	const ensuredDestSkills = await ensurePlainDir(scopeBase, [destDot, "skills"]);
	if (!ensuredDestSkills.ok) return ensuredDestSkills;

	const destSkillParts = [destDot, "skills", name] as const;
	const destSkillDir = join(ensuredDestSkills.path, name);
	let created = false;
	try {
		await mkdir(destSkillDir);
		created = true;
		if (!(await isExactly(scopeBase, destSkillDir, destSkillParts))) {
			throw new Error(`${destSkillParts.join("/")} is not a plain folder.`);
		}
		for (const dir of validated.dirs) {
			await mkdir(join(destSkillDir, dir), { recursive: true });
		}
		for (const [file, bytes] of validated.contents) {
			await writeFile(join(destSkillDir, file), bytes, { flag: "wx" });
		}
	} catch (error) {
		if (created) {
			await rm(destSkillDir, { recursive: true, force: true }).catch(() => undefined);
		}
		return { ok: false, reason: `Could not sync ${name}: ${message(error)}` };
	}

	return { ok: true };
}

/**
 * Directly saves a user-authored skill from Settings -> Skills ("New / Edit
 * Skill"), validating `isSkillName` and `draftRefusal` before writing.
 */
export async function saveInstalledSkill(
	roots: SkillRoots,
	request: {
		readonly scope: SkillScope;
		readonly name: string;
		readonly description: string;
		readonly body: string;
		readonly targets?: readonly SkillTarget[];
		readonly overwrite?: boolean;
	},
): Promise<SkillResult> {
	if (!isSkillName(request.name)) return { ok: false, reason: "That is not a valid skill name." };
	if (typeof request.description !== "string" || typeof request.body !== "string") {
		return { ok: false, reason: "Skill description and body must be text." };
	}

	const resolved = await resolveScopeRoot(roots, request.scope);
	if (!resolved.ok) return resolved;
	const scopeBase = resolved.path;

	const normalizedTargets = normalizeTargets(request.targets);
	if (!normalizedTargets.ok) return normalizedTargets;
	const targets = normalizedTargets.targets;

	const skillMd = formatSkillMarkdown({
		name: request.name,
		description: request.description,
		body: request.body,
	});
	const bytes = Buffer.from(skillMd, "utf8");
	if (bytes.byteLength > MAX_SKILL_BYTES) {
		return { ok: false, reason: `The skill is larger than ${MAX_SKILL_BYTES / 1024 / 1024} MB.` };
	}
	const refusal = draftRefusal(["SKILL.md"], skillMd);
	if (refusal) return { ok: false, reason: refusal };

	type TargetPlan = {
		readonly target: SkillTarget;
		readonly dotDir: ".claude" | ".agents";
		readonly skillDir: string;
		readonly existed: boolean;
		readonly previousSkillMd: Buffer | null;
	};
	const plans: TargetPlan[] = [];

	for (const target of targets) {
		const dotDir = targetDotDir(target);
		const parentCheck = await checkPlainChain(scopeBase, [dotDir, "skills"]);
		if (!parentCheck.ok) return parentCheck;

		const skillParts = [dotDir, "skills", request.name] as const;
		const skillDir = join(scopeBase, ...skillParts);
		const found = await kind(skillDir);
		if (found === null) {
			plans.push({ target, dotDir, skillDir, existed: false, previousSkillMd: null });
			continue;
		}
		if (found !== "dir" || !(await isExactly(scopeBase, skillDir, skillParts))) {
			return { ok: false, reason: `${skillParts.join("/")} is not a plain folder.` };
		}
		if (request.overwrite !== true) {
			return { ok: false, reason: `A skill called ${request.name} is already installed in ${dotDir}/skills.` };
		}

		const skillMdPath = join(skillDir, "SKILL.md");
		const mdKind = await kind(skillMdPath);
		if (mdKind !== null && mdKind !== "file") {
			return { ok: false, reason: `${skillParts.join("/")}/SKILL.md is not a plain file.` };
		}
		let previousSkillMd: Buffer | null = null;
		if (mdKind === "file") {
			try {
				previousSkillMd = await readFile(skillMdPath);
			} catch (error) {
				return { ok: false, reason: `Could not read existing ${request.name}: ${message(error)}` };
			}
			if (draftRefusal(["SKILL.md"], previousSkillMd.toString("utf8")) !== null) {
				return {
					ok: false,
					reason: `The existing ${request.name} skill uses custom frontmatter keys; edit its SKILL.md in the code editor so custom properties are preserved.`,
				};
			}
		}
		plans.push({ target, dotDir, skillDir, existed: true, previousSkillMd });
	}

	const createdDirs: string[] = [];
	const overwrittenPlans: TargetPlan[] = [];

	try {
		for (const plan of plans) {
			const ensuredSkills = await ensurePlainDir(scopeBase, [plan.dotDir, "skills"]);
			if (!ensuredSkills.ok) throw new Error(ensuredSkills.reason);

			const skillParts = [plan.dotDir, "skills", request.name] as const;
			if (!plan.existed) {
				await mkdir(plan.skillDir);
				createdDirs.push(plan.skillDir);
				if (!(await isExactly(scopeBase, plan.skillDir, skillParts))) {
					throw new Error(`${skillParts.join("/")} is not a plain folder.`);
				}
				await writeFile(join(plan.skillDir, "SKILL.md"), bytes, { flag: "wx" });
			} else {
				if (!(await isExactly(scopeBase, plan.skillDir, skillParts))) {
					throw new Error(`${skillParts.join("/")} is not a plain folder.`);
				}
				const mdPath = join(plan.skillDir, "SKILL.md");
				const mdKind = await kind(mdPath);
				if (mdKind !== null && mdKind !== "file") {
					throw new Error(`${skillParts.join("/")}/SKILL.md is not a plain file.`);
				}
				await writeFile(mdPath, bytes);
				overwrittenPlans.push(plan);
			}
		}
	} catch (error) {
		for (const dir of createdDirs) {
			await rm(dir, { recursive: true, force: true }).catch(() => undefined);
		}
		for (const plan of overwrittenPlans) {
			const mdPath = join(plan.skillDir, "SKILL.md");
			if (plan.previousSkillMd !== null) {
				await writeFile(mdPath, plan.previousSkillMd).catch(() => undefined);
			} else {
				await rm(mdPath, { force: true }).catch(() => undefined);
			}
		}
		return { ok: false, reason: `Could not save ${request.name}: ${message(error)}` };
	}

	return { ok: true };
}

/**
 * Moves installed `.claude/skills/<name>` and/or `.agents/skills/<name>` folders
 * in the requested scope to the Recycle Bin via `trash`, refusing symlinks.
 */
export async function removeInstalledSkill(
	roots: SkillRoots,
	scope: SkillScope,
	name: string,
	trash: (path: string) => Promise<void>,
): Promise<SkillResult> {
	if (!isSkillName(name)) return { ok: false, reason: "That is not a valid skill name." };
	const resolved = await resolveScopeRoot(roots, scope);
	if (!resolved.ok) return resolved;
	const scopeBase = resolved.path;

	const baseKind = await kind(scopeBase);
	if (baseKind === null) {
		return { ok: false, reason: `No skill called ${name} is installed in ${scope} scope.` };
	}
	if (baseKind !== "dir") {
		return { ok: false, reason: "The scope root is not a plain folder." };
	}

	const toTrash: string[] = [];
	for (const target of ALL_TARGETS) {
		const dotDir = targetDotDir(target);
		const parentCheck = await checkPlainChain(scopeBase, [dotDir, "skills"]);
		if (!parentCheck.ok) return parentCheck;

		const skillParts = [dotDir, "skills", name] as const;
		const skillDir = join(scopeBase, ...skillParts);
		const found = await kind(skillDir);
		if (found === null) continue;
		if (found !== "dir" || !(await isExactly(scopeBase, skillDir, skillParts))) {
			return { ok: false, reason: `${skillParts.join("/")} is not a plain folder.` };
		}
		toTrash.push(skillDir);
	}

	if (toTrash.length === 0) {
		return { ok: false, reason: `No skill called ${name} is installed in ${scope} scope.` };
	}

	try {
		for (const dir of toTrash) {
			await trash(dir);
		}
		return { ok: true };
	} catch (error) {
		return { ok: false, reason: `Could not move ${name} to the ${trashName(process.platform)}: ${message(error)}` };
	}
}

/**
 * Formats a concise CLI summary for `teezos skills`.
 */
export function formatSkillsReport(overview: SkillsOverview): string {
	if (overview.installed.length === 0 && overview.drafts.length === 0) {
		return "No procedural skills or drafts are installed.";
	}

	const lines: string[] = [];
	if (overview.installed.length === 0) {
		lines.push("Installed skills (0): none.");
	} else {
		lines.push(`Installed skills (${overview.installed.length}):`);
		for (const skill of overview.installed) {
			const targets = skill.targets.join("+");
			const syncLabel = skill.synced ? "synced" : "unsynced";
			const desc = skill.description ? skill.description.slice(0, 160) : "(no description)";
			lines.push(`- ${skill.name} [${skill.scope}, ${targets}, ${syncLabel}]: ${desc}`);
		}
	}

	lines.push("");
	if (overview.drafts.length === 0) {
		lines.push("Pending drafts (0): none.");
	} else {
		lines.push(`Pending drafts (${overview.drafts.length}):`);
		for (const draft of overview.drafts) {
			const desc = draft.description ? draft.description.slice(0, 160) : "(no description)";
			lines.push(`- ${draft.name} [${draft.source}]: ${desc}`);
		}
	}

	return lines.join("\n");
}

function message(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
