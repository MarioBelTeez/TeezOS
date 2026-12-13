/**
 * Connections: outside services (GitHub, Supabase, …) that every AI in TeezOS
 * can use through `teezos <name> <tool>`. Each is an MCP server the app runs
 * or calls itself; the AI never loads its tool list until it asks for it, and
 * never sees the service's key. Shared by the main process (which runs them)
 * and the Settings page (which edits them).
 */

export type ConnectionTransport = "stdio" | "http";

export type Connection = {
	/** The command name: `teezos <id>`. Lowercase letters, digits and dashes. */
	readonly id: string;
	readonly name: string;
	/** The preset it came from, or "custom". */
	readonly preset: string;
	readonly transport: ConnectionTransport;
	/** stdio: the program and its arguments. */
	readonly command?: string;
	readonly args?: readonly string[];
	/** http: the server's address. */
	readonly url?: string;
	/** The secrets it needs, by name; their values are kept encrypted, never here. */
	readonly secretKeys: readonly string[];
	/** http: the secret sent as `Authorization: Bearer`, if any. */
	readonly bearerKey?: string;
	readonly enabled: boolean;
};

export type SecretField = { readonly key: string; readonly label: string; readonly hint: string; readonly optional?: boolean };

export type Preset = {
	readonly id: string;
	readonly name: string;
	readonly blurb: string;
	readonly transport: ConnectionTransport;
	readonly command?: string;
	readonly args?: readonly string[];
	readonly url?: string;
	readonly secrets: readonly SecretField[];
	readonly bearerKey?: string;
	/** Where to make the key. */
	readonly keyUrl?: string;
};

export const PRESETS: readonly Preset[] = [
	{
		id: "github",
		name: "GitHub",
		blurb: "Repos, issues, pull requests and Actions, through GitHub's own MCP server.",
		transport: "http",
		url: "https://api.githubcopilot.com/mcp/",
		secrets: [{ key: "GITHUB_TOKEN", label: "Personal access token", hint: "Fine-grained, with only the repos and rights you want AIs to have." }],
		bearerKey: "GITHUB_TOKEN",
		keyUrl: "https://github.com/settings/personal-access-tokens/new",
	},
	{
		id: "supabase",
		name: "Supabase",
		blurb: "Your projects' tables, SQL, logs and docs. Read-only: AIs can look, not change.",
		transport: "stdio",
		command: "npx",
		args: ["-y", "@supabase/mcp-server-supabase@latest", "--read-only"],
		secrets: [{ key: "SUPABASE_ACCESS_TOKEN", label: "Access token", hint: "Account → Access Tokens in the Supabase dashboard." }],
		keyUrl: "https://supabase.com/dashboard/account/tokens",
	},
	{
		id: "brave-search",
		name: "Brave Search",
		blurb: "Web, news and image search for AIs that have no search of their own.",
		transport: "stdio",
		command: "npx",
		args: ["-y", "@brave/brave-search-mcp-server"],
		secrets: [{ key: "BRAVE_API_KEY", label: "API key", hint: "The free plan is enough to start." }],
		keyUrl: "https://api-dashboard.search.brave.com/app/keys",
	},
	{
		id: "context7",
		name: "Context7",
		blurb: "Current docs and code examples for libraries and frameworks. Works without a key.",
		transport: "http",
		url: "https://mcp.context7.com/mcp",
		secrets: [{ key: "CONTEXT7_API_KEY", label: "API key", hint: "Optional: raises the rate limit.", optional: true }],
		bearerKey: "CONTEXT7_API_KEY",
		keyUrl: "https://context7.com/dashboard",
	},
];

export const MAX_CONNECTIONS = 30;
const ID = /^[a-z][a-z0-9-]{0,31}$/;
const SECRET_KEY = /^[A-Z][A-Z0-9_]{0,63}$/;
/** Commands of `teezos` itself: a connection cannot take these names. */
export const RESERVED_IDS: readonly string[] = ["status", "list", "spawn", "wait", "read", "send", "stop", "tools", "help", "run"];

const isText = (v: unknown): v is string => typeof v === "string";

/** A connection from the window or the file, checked; null when it is not one. */
export function parseConnection(raw: unknown): Connection | null {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
	const r = raw as Record<string, unknown>;
	const id = r["id"];
	if (!isText(id) || !ID.test(id) || RESERVED_IDS.includes(id)) return null;
	const name = isText(r["name"]) ? r["name"].trim().slice(0, 60) : "";
	if (!name) return null;
	const preset = isText(r["preset"]) && r["preset"].length <= 40 ? r["preset"] : "custom";
	const secretKeys = Array.isArray(r["secretKeys"]) ? r["secretKeys"].filter((k): k is string => isText(k) && SECRET_KEY.test(k)).slice(0, 10) : [];
	const enabled = r["enabled"] !== false;
	if (r["transport"] === "stdio") {
		const command = r["command"];
		if (!isText(command) || !command.trim() || command.length > 400) return null;
		const args = Array.isArray(r["args"]) ? r["args"].filter(isText).slice(0, 40).map((a) => a.slice(0, 400)) : [];
		return { id, name, preset, transport: "stdio", command: command.trim(), args, secretKeys, enabled };
	}
	if (r["transport"] === "http") {
		const url = r["url"];
		if (!isText(url) || !isServiceUrl(url)) return null;
		const bearerKey = isText(r["bearerKey"]) && secretKeys.includes(r["bearerKey"]) ? r["bearerKey"] : undefined;
		return { id, name, preset, transport: "http", url, secretKeys, ...(bearerKey ? { bearerKey } : {}), enabled };
	}
	return null;
}

/** https anywhere; plain http only on this machine. */
export function isServiceUrl(url: string): boolean {
	if (url.length > 2048) return false;
	try {
		const u = new URL(url);
		if (u.protocol === "https:") return true;
		return u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]");
	} catch {
		return false;
	}
}

export function connectionFromPreset(preset: Preset, id = preset.id): Connection {
	return {
		id,
		name: preset.name,
		preset: preset.id,
		transport: preset.transport,
		...(preset.command ? { command: preset.command, args: preset.args ?? [] } : {}),
		...(preset.url ? { url: preset.url } : {}),
		secretKeys: preset.secrets.map((s) => s.key),
		...(preset.bearerKey ? { bearerKey: preset.bearerKey } : {}),
		enabled: true,
	};
}

/**
 * A tool's arguments as typed after its name: `key=value` pairs (a value that
 * reads as JSON is taken as JSON: numbers, true, lists), or one `--json '{…}'`.
 */
export function parseToolArgs(args: readonly string[]): { readonly ok: true; readonly args: Record<string, unknown> } | { readonly ok: false; readonly error: string } {
	if (args[0] === "--json") {
		const raw = args.slice(1).join(" ");
		try {
			const value: unknown = JSON.parse(raw);
			if (typeof value === "object" && value !== null && !Array.isArray(value)) return { ok: true, args: value as Record<string, unknown> };
		} catch {
			// Reported below.
		}
		return { ok: false, error: "--json needs one JSON object, e.g. --json '{\"query\":\"react\"}'" };
	}
	const out: Record<string, unknown> = {};
	for (const arg of args) {
		const eq = arg.indexOf("=");
		if (eq <= 0) return { ok: false, error: `"${arg}" is not key=value. Pass arguments as key=value, or --json '{…}'.` };
		const key = arg.slice(0, eq);
		const raw = arg.slice(eq + 1);
		let value: unknown = raw;
		if (/^(-?\d+(\.\d+)?|true|false|null|\[.*\]|\{.*\})$/s.test(raw)) {
			try {
				value = JSON.parse(raw);
			} catch {
				value = raw;
			}
		}
		out[key] = value;
	}
	return { ok: true, args: out };
}

export type ToolInfo = { readonly name: string; readonly description: string; readonly inputSchema: unknown };

const firstLine = (text: string): string => (text.split(/\r?\n/).find((l) => l.trim()) ?? "").trim().slice(0, 160);

/** `teezos <name>`: its tools, one line each. */
export function formatTools(connection: string, tools: readonly ToolInfo[]): string {
	if (tools.length === 0) return `${connection} offers no tools.`;
	return [`${connection}: ${tools.length} tools. teezos ${connection} TOOL --help shows a tool's arguments.`, ...tools.map((t) => `- ${t.name}: ${firstLine(t.description)}`)].join("\n");
}

/** `teezos <name> <tool> --help`: what it does and what it takes. */
export function formatToolHelp(connection: string, tool: ToolInfo): string {
	const lines = [`teezos ${connection} ${tool.name} key=value …   (or --json '{…}')`, "", tool.description.trim() || "(no description)"];
	const schema = (typeof tool.inputSchema === "object" && tool.inputSchema !== null ? tool.inputSchema : {}) as Record<string, unknown>;
	const props = (typeof schema["properties"] === "object" && schema["properties"] !== null ? schema["properties"] : {}) as Record<string, Record<string, unknown>>;
	const required = Array.isArray(schema["required"]) ? (schema["required"] as unknown[]) : [];
	const names = Object.keys(props);
	if (names.length > 0) {
		lines.push("", "Arguments:");
		for (const name of names) {
			const p = props[name] ?? {};
			const type = isText(p["type"]) ? p["type"] : Array.isArray(p["enum"]) ? `one of ${(p["enum"] as unknown[]).join("|")}` : "any";
			const desc = isText(p["description"]) ? ` ${firstLine(p["description"])}` : "";
			lines.push(`- ${name} (${type}${required.includes(name) ? ", required" : ""}):${desc}`);
		}
	}
	return lines.join("\n");
}

/** A tool's result as text: text parts as they are, anything else named. */
export function formatToolResult(result: unknown): { readonly text: string; readonly failed: boolean } {
	const r = (typeof result === "object" && result !== null ? result : {}) as Record<string, unknown>;
	const content = Array.isArray(r["content"]) ? (r["content"] as Record<string, unknown>[]) : [];
	const parts = content.map((c) => {
		if (c["type"] === "text" && isText(c["text"])) return c["text"];
		if (c["type"] === "resource" && typeof c["resource"] === "object" && c["resource"] !== null) {
			const res = c["resource"] as Record<string, unknown>;
			return isText(res["text"]) ? res["text"] : `[resource ${isText(res["uri"]) ? res["uri"] : ""}]`;
		}
		return `[${isText(c["type"]) ? c["type"] : "content"} omitted]`;
	});
	if (parts.length === 0 && r["structuredContent"] !== undefined) parts.push(JSON.stringify(r["structuredContent"], null, 1));
	const text = parts.join("\n").trim() || "(no output)";
	const MAX = 60_000;
	return { text: text.length > MAX ? `${text.slice(0, MAX)}\n… (cut: ${text.length - MAX} more characters)` : text, failed: r["isError"] === true };
}

/** Added to every chat's TeezOS note while connections are on: names only, the rest on demand. */
export function connectionsContext(names: readonly string[], how: { readonly cli: string } | { readonly powershell: string }): string {
	const call = "cli" in how ? "`teezos …` in your shell" : "the PowerShell line below (arguments as an array in place of ARGS)";
	return [
		`## Connected services (TeezOS): ${names.join(", ")}`,
		`Use them with ${call}: \`teezos tools\` lists them; \`teezos NAME\` lists a service's tools; \`teezos NAME TOOL --help\` shows a tool's arguments; \`teezos NAME TOOL key=value …\` (or \`--json '{…}'\`) calls it. Prefer these over guessing. Keys are held by TeezOS; never ask the user for them.`,
		...("cli" in how ? [`If \`teezos\` is not found, run it by its full path: ${how.cli}`] : [how.powershell, "For example ARGS = 'tools', or 'context7','resolve-library-id','libraryName=react'."]),
	].join("\n");
}
