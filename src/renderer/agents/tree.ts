import type { UiEvent } from "../../main/claude/events.ts";
import { effortOfModel } from "../../shared/effort.ts";
import { summarize } from "../chat/summarize.ts";

/**
 * The Agents view's tree, as a pure reducer over the chat events the window
 * already receives and the automation runs it polls. Every open chat that
 * has worked is a root; a Claude `Agent`/`Task` call is a subagent under it
 * (and a subagent's own calls are that subagent's steps); a shell call that
 * runs `agy` is an Antigravity node; a `codex exec` run is a Codex node, told by
 * the log it writes; a run on the server is a root of its own.
 *
 * Events arrive once per token while a chat streams, so anything that does
 * not change the tree returns the very same object: no allocation, no render.
 */

export type AgentNodeKind = "chat" | "subagent" | "antigravity" | "codex" | "automation";
export type AgentStatus = "running" | "done" | "failed" | "cancelled";
/** `seq` counts up per node and survives the 200-step cap, so a list can key on it. */
export type AgentStep = { readonly at: number; readonly text: string; readonly seq: number };
export type AgentNode = {
	readonly id: string;
	readonly parentId: string | null;
	readonly kind: AgentNodeKind;
	readonly title: string;
	readonly model: string;
	/** The level it thinks at (shared/effort.ts); absent while unknown, or when its model takes none. */
	readonly effort?: string | undefined;
	readonly status: AgentStatus;
	readonly startedAt: number;
	readonly endedAt: number | null;
	readonly current: string;
	readonly steps: readonly AgentStep[];
	/** It works on after its launch, so its parent's end does not end it. */
	readonly background?: boolean;
	readonly activeTools?: Readonly<Record<string, string>>;
	readonly durationMs?: number | undefined;
};
export type AgentTree = { readonly nodes: Readonly<Record<string, AgentNode>>; readonly order: readonly string[] };
export type ChatMeta = { readonly chatId: string; readonly title: string; readonly agent: "claude" | "agy" | "codex"; readonly model: string; readonly effort?: string };
export type AgentRun = {
	readonly id: string;
	readonly jobName: string;
	readonly status: string;
	readonly startedAt: number;
	readonly finishedAt: number | null;
	readonly model?: string;
};

export const EMPTY_TREE: AgentTree = { nodes: {}, order: [] };

/** A finished root stays in view (and in memory) this long. */
export const HIDE_AFTER_MS = 30 * 60_000;
/** A node's log keeps its latest steps. */
export const MAX_STEPS = 200;
/** A root keeps its newest finished descendants; older ones leave with their subtrees. */
export const MAX_FINISHED_PER_ROOT = 50;
/** An agent's command that failed this shortly before Stop was told was ended by it. */
const STOP_MS = 2000;
const SAYS_CHARS = 120;
const AGY_TITLE_CHARS = 60;
/** Deeper than this is not a tree a session builds; it stops a walk on bad data. */
const MAX_DEPTH = 64;

export const chatRootId = (chatId: string): string => `chat:${chatId}`;
const toolId = (toolUseId: string): string => `tool:${toolUseId}`;
const runId = (id: string): string => `run:${id}`;
/** An agent a shell command runs; `run:` is the server's. */
const agentRunId = (id: string): string => `run-agent:${id}`;

/**
 * `agy` (or `agy.exe`, by path or the PowerShell call operator) in command
 * position: at the start or after `;`, `&`, `|`, `(` or a newline. As an
 * argument (`echo agy`) or a part of a word (`agyle`) it is not a run.
 */
const AGY_COMMAND = /(?:^|[;&|(\n])\s*(?:&\s*)?["']?(?:[^\s"';&|()]*[\\/])?agy(?:\.exe)?["']?(?=$|[\s;&|)])/i;

export function isAgyCommand(command: string): boolean {
	return AGY_COMMAND.test(command);
}

/**
 * An `agy` command that runs a prompt (headless: `-p`, `--prompt` or `--print`).
 * `agy --help`, `agy models` and the like start nothing, so they are not runs.
 */
export function isAgyRun(command: string): boolean {
	const match = AGY_COMMAND.exec(command);
	if (!match) return false;
	return /(?:^|\s)(?:-p|--prompt|--print)(?=$|\s|=)/.test(command.slice(match.index + match[0].length));
}

/** The prompt given with `-p`/`--prompt` when it is written inline; null when it comes from a file or stdin. */
function agyPrompt(args: string): string | null {
	const flag = /(?:^|\s)(?:-p|--prompt)(?:\s+|=)/.exec(args);
	if (!flag) return null;
	const rest = args.slice(flag.index + flag[0].length);
	const quote = rest[0];
	if (quote === '"' || quote === "'") {
		const close = rest.indexOf(quote, 1);
		return rest.slice(1, close === -1 ? undefined : close);
	}
	if (!rest || "($-@".includes(rest[0] ?? "")) return null;
	return rest.split(/\s/, 1)[0] ?? null;
}

/** A command's own words: up to where the next command begins, without what stands in quotes or brackets and may hold others. */
function ownWords(args: string): string {
	let own = "";
	for (let i = 0; i < args.length; i++) {
		const c = args[i]!;
		const next = args[i + 1] ?? "";
		if ((c === "\\" || c === "`") && next) {
			// Before a line's end it joins the lines.
			own += next === "\n" || next === "\r" ? " " : c + next;
			i += next === "\r" && args[i + 2] === "\n" ? 2 : 1;
		} else if (c === '"' || c === "'") {
			let end = i + 1;
			while (end < args.length && args[end] !== c) end += c === '"' && (args[end] === "\\" || args[end] === "`") ? 2 : 1;
			const quoted = args.slice(i, end + 1);
			own += /[\s;&|]/.test(quoted) ? '""' : quoted;
			i = end;
		} else if (c === "(") {
			let depth = 1;
			while (depth > 0 && ++i < args.length) depth += args[i] === "(" ? 1 : args[i] === ")" ? -1 : 0;
			own += "()";
		} else if (";|\n)".includes(c) || (c === "&" && !/[<>]/.test(args[i - 1] ?? "") && next !== ">")) return own;
		else own += c;
	}
	return own;
}

function agyTitle(command: string): { readonly title: string; readonly model: string; readonly effort: string } {
	const match = AGY_COMMAND.exec(command);
	const args = match ? command.slice(match.index + match[0].length) : command;
	const prompt = agyPrompt(args);
	const firstLine = prompt?.split(/\r?\n/, 1)[0]?.trim() ?? "";
	// Its own options: not those a prompt talks about, nor another command's after it.
	const options = ownWords(args);
	const model = /(?:^|\s)(?:--model|-m)(?:\s+|=)["']?([\w.:-]+)/.exec(options)?.[1] ?? "";
	const effort = effortOfModel(model) || (/(?:^|\s)--effort(?:\s+|=)["']?([a-z]+)/.exec(options)?.[1] ?? "");
	return { title: firstLine ? firstLine.slice(0, AGY_TITLE_CHARS) : "Antigravity run", model, effort };
}

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
const str = (value: unknown): string => (typeof value === "string" ? value : "");

function newNode(id: string, parentId: string | null, kind: AgentNodeKind, title: string, model: string, now: number): AgentNode {
	return { id, parentId, kind, title, model, status: "running", startedAt: now, endedAt: null, current: "", steps: [] };
}

function withStep(node: AgentNode, text: string, now: number): AgentNode {
	const step: AgentStep = { at: now, text, seq: (node.steps.at(-1)?.seq ?? -1) + 1 };
	const kept = node.steps.length >= MAX_STEPS ? node.steps.slice(node.steps.length - MAX_STEPS + 1) : node.steps;
	return { ...node, steps: [...kept, step], current: text };
}

function put(tree: AgentTree, node: AgentNode): AgentTree {
	const isNew = !tree.nodes[node.id];
	return { nodes: { ...tree.nodes, [node.id]: node }, order: isNew ? [...tree.order, node.id] : tree.order };
}

/** True when `id` is `ancestor` or sits somewhere under it. */
function isWithin(tree: AgentTree, id: string, ancestor: string): boolean {
	let current: string | null = id;
	for (let depth = 0; current !== null && depth < MAX_DEPTH; depth += 1) {
		if (current === ancestor) return true;
		current = tree.nodes[current]?.parentId ?? null;
	}
	return false;
}

/** True when `id` (or an ancestor below `stopAt`) is a background subagent. */
function isWithinBackground(tree: AgentTree, id: string, stopAt: string): boolean {
	let current: string | null = id;
	for (let depth = 0; current !== null && current !== stopAt && depth < MAX_DEPTH; depth += 1) {
		const node: AgentNode | undefined = tree.nodes[current];
		if (node?.background) return true;
		current = node?.parentId ?? null;
	}
	return false;
}

/** Ends `id` and everything still running under it with `status`; the same tree when nothing ran. */
function closeSubtree(tree: AgentTree, id: string, status: AgentStatus, now: number, preserveBackground = false): AgentTree {
	let nodes: Record<string, AgentNode> | null = null;
	for (const nodeId of tree.order) {
		const node = tree.nodes[nodeId];
		if (!node || node.status !== "running" || !isWithin(tree, nodeId, id)) continue;
		if (preserveBackground && nodeId !== id && isWithinBackground(tree, nodeId, id)) continue;
		nodes ??= { ...tree.nodes };
		nodes[nodeId] = { ...node, status, endedAt: now, activeTools: {} };
	}
	return nodes ? { nodes, order: tree.order } : tree;
}

/**
 * Keeps the tree small for a session that runs all day. Dropped, each with
 * everything under it, but never while something under it still runs:
 *  - roots and descendants that finished more than HIDE_AFTER_MS ago;
 *  - a root's finished descendants beyond its newest MAX_FINISHED_PER_ROOT.
 * The same tree when nothing goes.
 */
export function prune(tree: AgentTree, now: number): AgentTree {
	const children = childrenOf(tree);
	const running = new Map<string, boolean>();
	const runsWithin = (id: string, depth = 0): boolean => {
		const known = running.get(id);
		if (known !== undefined) return known;
		const result =
			tree.nodes[id]?.status === "running" || (depth < MAX_DEPTH && (children[id] ?? []).some((child) => runsWithin(child, depth + 1)));
		running.set(id, result);
		return result;
	};
	const isStale = (node: AgentNode): boolean => node.endedAt !== null && now - node.endedAt > HIDE_AFTER_MS;

	const recent = recentAncestors(tree, now);
	const drop = new Set<string>();
	for (const id of tree.order) {
		const root = tree.nodes[id];
		if (!root || root.parentId !== null) continue;
		if (isStale(root) && !recent.has(id)) {
			drop.add(id);
			continue;
		}
		// The root's finished descendants, newest first.
		const finished: AgentNode[] = [];
		const queue = [...(children[id] ?? [])];
		for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
			const node = tree.nodes[next];
			if (!node) continue;
			if (node.endedAt !== null) finished.push(node);
			queue.push(...(children[next] ?? []));
		}
		finished.sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
		finished.forEach((node, index) => {
			if (((isStale(node) && !recent.has(node.id)) || index >= MAX_FINISHED_PER_ROOT) && !runsWithin(node.id)) drop.add(node.id);
		});
	}
	if (drop.size === 0) return tree;

	const dropped = (id: string): boolean => {
		let current: string | null = id;
		for (let depth = 0; current !== null && depth < MAX_DEPTH; depth += 1) {
			if (drop.has(current)) return true;
			current = tree.nodes[current]?.parentId ?? null;
		}
		return false;
	};
	const order = tree.order.filter((id) => !dropped(id));
	const nodes: Record<string, AgentNode> = {};
	for (const id of order) {
		const node = tree.nodes[id];
		if (node) nodes[id] = node;
	}
	return { nodes, order };
}

/** The chat's root, running and named after the chat. The same tree when it already is. */
function ensureRunning(tree: AgentTree, meta: ChatMeta, now: number): AgentTree {
	const id = chatRootId(meta.chatId);
	const root = tree.nodes[id];
	const effort = meta.effort || undefined;
	if (!root) return put(prune(tree, now), { ...newNode(id, null, "chat", meta.title, meta.model, now), effort });
	if (root.status === "running") {
		if (root.title === meta.title && root.model === meta.model && root.effort === effort) return tree;
		return put(tree, { ...root, title: meta.title, model: meta.model, effort });
	}
	// A new turn of a chat that finished one.
	return put(tree, { ...root, durationMs: undefined, title: meta.title, model: meta.model, effort, status: "running", startedAt: now, endedAt: null, current: "" });
}

/**
 * Marks a chat or Orchestrator worker running as soon as its turn is sent or
 * spawned, so extended-thinking models appear on the Live Map and Tree
 * immediately instead of staying invisible until their first tool call or text delta.
 */
export function startChat(tree: AgentTree, meta: ChatMeta, now: number): AgentTree {
	return ensureRunning(tree, meta, now);
}

/** A subagent's own messages say which model it runs on. The same tree when that is known. */
function withModel(tree: AgentTree, parentToolUseId: string | null, model: string | undefined): AgentTree {
	const node = parentToolUseId && model ? tree.nodes[toolId(parentToolUseId)] : undefined;
	return node && model && node.kind === "subagent" && node.model !== model ? put(tree, { ...node, model }) : tree;
}

/** The level an agent works at. It starts nothing: the chat may be idle, and an unknown agent is not news. */
function withEffort(tree: AgentTree, id: string, effort: string): AgentTree {
	const node = tree.nodes[id];
	// What an ended turn worked at stays: a level picked since is the next one's.
	if (!node || (node.kind === "chat" && node.status !== "running")) return tree;
	return node.effort !== (effort || undefined) ? put(tree, { ...node, effort: effort || undefined }) : tree;
}

function toolStart(tree: AgentTree, meta: ChatMeta, event: Extract<UiEvent, { kind: "tool-start" }>, now: number): AgentTree {
	const id = toolId(event.toolUseId);
	if (tree.nodes[id]) return tree;
	const parentKey = event.parentToolUseId ? toolId(event.parentToolUseId) : null;
	const keepRoot = parentKey !== null && Boolean(tree.nodes[parentKey]) && Boolean(tree.nodes[chatRootId(meta.chatId)]);
	let next = keepRoot ? tree : ensureRunning(tree, meta, now);
	const parentId = parentKey && next.nodes[parentKey] ? parentKey : chatRootId(meta.chatId);
	const parent = next.nodes[parentId];
	if (!parent) return next;

	const input = event.input;
	if (event.name === "Agent" || event.name === "Task") {
		const title = str(input["description"]) || str(input["subagent_type"]) || "Subagent";
		next = put(next, withStep(parent, `${event.name}: ${oneLine(title)}`, now));
		// With none named it runs on its parent's, until its first message says otherwise.
		const named = str(input["model"]);
		const model = named && named !== "inherit" ? named : parent.model;
		// With none named the level stays open until its first call tells it: its type can set another than its parent's.
		return put(next, { ...newNode(id, parentId, "subagent", oneLine(title), model, now), effort: str(input["effort"]) || undefined });
	}
	if (event.name === "invoke_subagent") {
		const title = str(input["Role"]) || str(input["TypeName"]) || str(input["description"]) || "Subagent";
		const rawModel = str(input["Model"]) || str(input["model"]);
		const model = !rawModel || rawModel === "inherit" ? meta.model : rawModel;
		next = put(next, withStep(parent, `${event.name}: ${oneLine(title)}`, now));
		// An inherited model comes with the chat's level; a Gemini model's id names its own.
		const effort = effortOfModel(model) || (model === meta.model ? meta.effort : "") || undefined;
		return put(next, { ...newNode(id, parentId, "subagent", oneLine(title), model, now), effort, background: true });
	}
	const command = str(input["command"]) || str(input["CommandLine"]);
	if ((event.name === "Bash" || event.name === "PowerShell" || event.name === "run_command") && isAgyRun(command)) {
		const { title, model, effort } = agyTitle(command);
		next = put(next, withStep(parent, `Antigravity: ${title}`, now));
		return put(next, { ...newNode(id, parentId, "antigravity", title, model, now), effort: effort || undefined });
	}
	const summary = oneLine(summarize(input));
	const logged = withStep(parent, summary ? `${event.name}: ${summary}` : event.name, now);
	return put(next, { ...logged, activeTools: { ...parent.activeTools, [id]: event.name } });
}

/**
 * An agent run as its own log tells it, whole each time. It never restarts the
 * chat's root: a background run goes on, and ends, after its turn.
 */
function agentRun(tree: AgentTree, meta: ChatMeta, event: Extract<UiEvent, { kind: "agent-run" }>, now: number): AgentTree {
	const id = agentRunId(event.runId);
	const { model, effort, startedAt, background, state: status } = event;
	const title = oneLine(event.title) || "Codex run";
	const running = status === "running";
	const durationMs = running ? undefined : event.durationMs;
	const known = tree.nodes[id];
	if (known) {
		if (
			known.status === status &&
			known.title === title &&
			known.model === model &&
			known.effort === effort &&
			known.startedAt === startedAt &&
			known.background === background &&
			known.durationMs === durationMs
		) {
			return tree;
		}
		const next = { ...known, title, model, effort, status, startedAt, background, durationMs };
		if (!running) return put(tree, { ...next, endedAt: known.startedAt === startedAt ? (known.endedAt ?? now) : now, activeTools: {} });
		// Resumed, or still alive after its turn was stopped: its log goes on.
		return put(tree, known.status === "running" ? next : { ...next, endedAt: null, current: "" });
	}

	// Told late (the phone's server was away): it ended when it ended, and long ago is not news.
	const endedAt = running ? null : Math.min(now, durationMs === undefined ? now : startedAt + durationMs);
	if (endedAt !== null && now - endedAt > HIDE_AFTER_MS) return tree;
	const rootId = chatRootId(meta.chatId);
	let next = tree;
	if (!next.nodes[rootId]) {
		// Only the phone's server gets here, restarted while a run went on or after it: whether the chat works too is not known from this.
		next = put(next, { ...newNode(rootId, null, "chat", meta.title, meta.model, now), effort: meta.effort || undefined, status: "done", endedAt: endedAt ?? now });
	}
	const parentKey = event.parentToolUseId ? toolId(event.parentToolUseId) : rootId;
	const parent = next.nodes[parentKey] ?? next.nodes[rootId];
	if (!parent) return tree;
	next = put(next, withStep(parent, `Codex: ${title}`, now));
	return put(next, { ...newNode(id, parent.id, "codex", title, model, startedAt), effort, status, background, durationMs, endedAt });
}

function agentRunStep(tree: AgentTree, event: Extract<UiEvent, { kind: "agent-run-step" }>, now: number): AgentTree {
	const node = tree.nodes[agentRunId(event.runId)];
	if (!node) return tree;
	const step = event.step;
	// Its log says when it was; read late, several come at once. Told again after the phone was away, one is there already.
	const at = Math.min(now, event.at ?? now);
	const add = (text: string): AgentNode => {
		const last = node.steps.at(-1);
		return event.again && last?.at === at && last.text === text ? node : withStep(node, text, at);
	};
	if (step.type === "says") {
		const text = oneLine(step.text).slice(0, SAYS_CHARS);
		const next = text ? add(`says: ${text}`) : node;
		return next === node ? tree : put(tree, next);
	}
	const id = toolId(step.id);
	if (step.type === "tool-start") {
		if (node.activeTools?.[id]) return tree;
		const summary = oneLine(summarize(step.input));
		const next = add(summary ? `${step.name}: ${summary}` : step.name);
		// A quick run can be over before its log is found: what it did is told after its end.
		return put(tree, node.status === "running" ? { ...next, activeTools: { ...node.activeTools, [id]: step.name } } : next);
	}
	if (!node.activeTools?.[id]) return tree;
	const activeTools = { ...node.activeTools };
	delete activeTools[id];
	return put(tree, { ...node, activeTools });
}

export function applyChatEvent(tree: AgentTree, meta: ChatMeta, event: UiEvent, now: number): AgentTree {
	switch (event.kind) {
		case "text-delta":
			return ensureRunning(tree, meta, now);
		case "tool-start":
			return toolStart(withModel(tree, event.parentToolUseId, event.model), meta, event, now);
		case "tool-end": {
			const owner = tree.nodes[event.parentToolUseId ? toolId(event.parentToolUseId) : chatRootId(meta.chatId)];
			if (owner?.activeTools?.[toolId(event.toolUseId)]) {
				const activeTools = { ...owner.activeTools };
				delete activeTools[toolId(event.toolUseId)];
				return put(tree, { ...owner, activeTools });
			}
			const node = tree.nodes[toolId(event.toolUseId)];
			if (!node || (node.kind !== "subagent" && node.kind !== "antigravity")) return tree;
			// Only a launch receipt: the agent works on until its task-state says otherwise.
			if (event.launched) return node.status === "running" && !node.background ? put(tree, { ...node, background: true }) : tree;
			return endAgent(tree, meta, node.id, event.isError ? "failed" : "done", now);
		}
		case "task-state": {
			const node = tree.nodes[toolId(event.toolUseId)];
			if (!node || (node.kind !== "subagent" && node.kind !== "antigravity")) return tree;
			if (event.state !== "running") {
				const closed = endAgent(tree, meta, node.id, event.state, now);
				const finished = closed.nodes[node.id];
				return finished && node.status === "running" && event.durationMs !== undefined
					? put(closed, { ...finished, durationMs: event.durationMs }) : closed;
			}
			if (node.status === "running") return node.background ? tree : put(tree, { ...node, background: true });
			// An agent resumed after it finished.
			return put(tree, { ...node, background: true, durationMs: undefined, status: "running", startedAt: now, endedAt: null, current: "" });
		}
		case "subagent-text": {
			const known = withModel(tree, event.parentToolUseId, event.model);
			const node = known.nodes[toolId(event.parentToolUseId)];
			const text = oneLine(event.text).slice(0, SAYS_CHARS);
			return node && text ? put(known, withStep(node, `says: ${text}`, now)) : known;
		}
		case "agent-effort":
			return withEffort(tree, event.parentToolUseId ? toolId(event.parentToolUseId) : chatRootId(meta.chatId), event.effort);
		case "agent-run":
			return agentRun(tree, meta, event, now);
		case "agent-run-step":
			return agentRunStep(tree, event, now);
		// A turn's end is a natural moment to let go of what finished long ago.
		case "turn-end":
			return endTurn(tree, meta.chatId, "done", now, event.durationMs);
		case "run-error":
			// It refuses one message; a turn already running carries on.
			if (event.reason === "bad-image") return tree;
			return endTurn(tree, meta.chatId, "failed", now);
		case "turn-cancelled":
			return endTurn(stoppedFirst(tree, chatRootId(meta.chatId), now), meta.chatId, "cancelled", now, event.durationMs);
		default:
			return tree;
	}
}

/** Ends an agent. A background agent that a Claude agent started works on, and reports its own end. */
function endAgent(tree: AgentTree, meta: ChatMeta, id: string, status: AgentStatus, now: number): AgentTree {
	return closeSubtree(tree, id, status, now, meta.agent === "claude" && status === "done");
}

/** Stop ends a command with an error first, which looked like a failure of the agent it ran. */
function stoppedFirst(tree: AgentTree, rootId: string, now: number): AgentTree {
	const root = tree.nodes[rootId];
	// Stopped before it did anything: what failed was in an earlier turn.
	if (root?.status !== "running") return tree;
	const since = Math.max(now - STOP_MS, root.startedAt);
	let nodes: Record<string, AgentNode> | null = null;
	for (const id of tree.order) {
		const node = tree.nodes[id];
		if (node?.kind !== "antigravity" || node.status !== "failed" || (node.endedAt ?? 0) < since || !isWithin(tree, id, rootId)) continue;
		nodes ??= { ...tree.nodes };
		nodes[id] = { ...node, status: "cancelled" };
	}
	return nodes ? { nodes, order: tree.order } : tree;
}

function endTurn(tree: AgentTree, chatId: string, status: AgentStatus, now: number, durationMs?: number): AgentTree {
	const id = chatRootId(chatId);
	let closed = closeSubtree(tree, id, status, now, status === "done");
	const root = closed.nodes[id];
	// Chat and Tree use the same reported turn duration. Keep receipt time for map exits and pruning.
	if (root && tree.nodes[id]?.status === "running" && durationMs !== undefined && durationMs > 0) {
		closed = put(closed, { ...root, durationMs });
	}
	return closed === tree ? tree : prune(closed, now);
}

/** A chat closed while it worked: nothing more will arrive for it. */
export function endChat(tree: AgentTree, chatId: string, now: number): AgentTree {
	return endTurn(tree, chatId, "cancelled", now);
}

function runStatus(status: string): AgentStatus {
	if (status === "running") return "running";
	if (status === "ok" || status === "done") return "done";
	if (status === "cancelled") return "cancelled";
	return "failed";
}

/** Upserts the server's runs as `run:<id>` roots; the same tree when the poll changed nothing. */
export function applyRuns(tree: AgentTree, runs: readonly AgentRun[], now: number): AgentTree {
	let next = tree;
	for (const run of runs) {
		const status = runStatus(run.status);
		const endedAt = status === "running" ? null : (run.finishedAt ?? now);
		const id = runId(run.id);
		const existing = next.nodes[id];
		if (!existing && endedAt !== null && now - endedAt > HIDE_AFTER_MS) continue;
		const model = run.model ?? "";
		if (
			existing &&
			existing.status === status &&
			existing.endedAt === endedAt &&
			existing.title === run.jobName &&
			existing.model === model &&
			existing.startedAt === run.startedAt
		) {
			continue;
		}
		const base = existing ?? newNode(id, null, "automation", run.jobName, model, run.startedAt);
		next = put(next, { ...base, title: run.jobName, model, status, startedAt: run.startedAt, endedAt });
	}
	return prune(next, now);
}

/** A long background job keeps its branch available for a full history window after its own finish. */
function recentAncestors(tree: AgentTree, now: number): Set<string> {
	const recent = new Set<string>();
	for (const id of tree.order) {
		const node = tree.nodes[id];
		if (!node || (node.endedAt !== null && now - node.endedAt > HIDE_AFTER_MS)) continue;
		let parent = node.parentId;
		while (parent && !recent.has(parent)) {
			recent.add(parent);
			parent = tree.nodes[parent]?.parentId ?? null;
		}
	}
	return recent;
}

/** Roots to draw, newest first; finished ones leave after HIDE_AFTER_MS, unless an agent under them still works. */
export function visibleRoots(tree: AgentTree, now: number): AgentNode[] {
	const roots: AgentNode[] = [];
	const recent = recentAncestors(tree, now);
	for (const id of tree.order) {
		const node = tree.nodes[id];
		if (node && node.parentId === null && (node.endedAt === null || now - node.endedAt <= HIDE_AFTER_MS || recent.has(id))) roots.push(node);
	}
	return roots.sort((a, b) => b.startedAt - a.startedAt);
}

/** Each node's children in the order they started. */
export function childrenOf(tree: AgentTree): Readonly<Record<string, readonly string[]>> {
	const children: Record<string, string[]> = {};
	for (const id of tree.order) {
		const parentId = tree.nodes[id]?.parentId;
		if (!parentId) continue;
		(children[parentId] ??= []).push(id);
	}
	return children;
}
