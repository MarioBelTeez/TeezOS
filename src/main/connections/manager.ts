import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { TOOLS } from "./tools.ts";
import { OAUTH_PREFIX, TOKENS, authProvider, browserSignIn, forgetSignIn } from "./oauth.ts";
import { MAX_CONNECTIONS, PRESETS, formatToolHelp, formatToolResult, formatTools, parseConnection, parseToolArgs, type Connection, type ToolInfo } from "../../shared/connections.ts";

/**
 * Runs the user's connections. Each is an MCP server: started (stdio) or
 * reached (http) the first time an AI asks for it, kept while in use, closed
 * after ten idle minutes or when its settings change. A stdio server gets only
 * the basic environment (PATH, the user folders) plus its own keys, never the
 * app's other secrets or a chat's token.
 */

const IDLE_MS = 10 * 60_000;
const CONNECT_MS = 60_000;
const CALL_MS = 120_000;

export type SecretsAccess = {
	readonly get: (id: string) => Readonly<Record<string, string>>;
	readonly set: (id: string, values: Readonly<Record<string, string>>) => void;
	readonly remove: (id: string) => void;
};

/** The minimal surface of an MCP client this needs; a fake in tests. */
export type McpClient = {
	readonly listTools: () => Promise<readonly ToolInfo[]>;
	readonly callTool: (name: string, args: Record<string, unknown>) => Promise<unknown>;
	readonly close: () => Promise<void>;
};

export type Connect = (connection: Connection, secrets: Readonly<Record<string, string>>, signedIn?: OAuthClientProvider) => Promise<McpClient>;

type Live = { readonly client: Promise<McpClient>; tools: readonly ToolInfo[] | null; timer: ReturnType<typeof setTimeout> | null };

export type Answer = { readonly text: string; readonly failed: boolean };

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error(`${what} took longer than ${Math.round(ms / 1000)} s.`)), ms);
	});
	return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** The real connector: the MCP SDK's client over stdio or Streamable HTTP. */
export const connectMcp: Connect = async (connection, secrets, signedIn) => {
	const client = new Client({ name: "TeezOS", version: "1" });
	if (connection.transport === "stdio") {
		const env: Record<string, string> = { ...getDefaultEnvironment() };
		for (const key of connection.secretKeys) if (secrets[key]) env[key] = secrets[key] as string;
		await client.connect(new StdioClientTransport({ command: connection.command ?? "", args: [...(connection.args ?? [])], env, stderr: "ignore" }));
	} else {
		const token = connection.bearerKey ? secrets[connection.bearerKey] : undefined;
		const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
		// The SDK's own class, typed looser than `exactOptionalPropertyTypes` accepts.
		const transport = new StreamableHTTPClientTransport(new URL(connection.url ?? ""), { requestInit: { headers }, ...(signedIn && !token ? { authProvider: signedIn } : {}) });
		await client.connect(transport as unknown as Parameters<typeof client.connect>[0]);
	}
	return {
		listTools: async () => {
			const tools: ToolInfo[] = [];
			let cursor: string | undefined;
			// Paged: some servers list hundreds. Ten pages is plenty and stops a loop.
			for (let page = 0; page < 10; page += 1) {
				const result = await client.listTools(cursor ? { cursor } : {});
				for (const t of result.tools) tools.push({ name: t.name, description: t.description ?? "", inputSchema: t.inputSchema });
				cursor = result.nextCursor;
				if (!cursor) break;
			}
			return tools;
		},
		callTool: (name, args) => client.callTool({ name, arguments: args }),
		close: () => client.close(),
	};
};

export class ConnectionManager {
	readonly #file: string;
	readonly #secrets: SecretsAccess;
	readonly #connect: Connect;
	readonly #live = new Map<string, Live>();
	#list: Connection[];
	readonly #signingIn = new Set<string>();

	readonly #find: (preset: string) => string | null;

	constructor(file: string, secrets: SecretsAccess, connect: Connect = connectMcp, find: (preset: string) => string | null = () => null) {
		this.#find = find;
		this.#file = file;
		this.#secrets = secrets;
		this.#connect = connect;
		this.#list = this.#load();
	}

	#load(): Connection[] {
		if (!existsSync(this.#file)) return [];
		try {
			const raw: unknown = JSON.parse(readFileSync(this.#file, "utf8"));
			const items = Array.isArray(raw) ? raw : [];
			const seen = new Set<string>();
			const out: Connection[] = [];
			for (const item of items) {
				const c = parseConnection(item);
				if (c && !seen.has(c.id)) {
					seen.add(c.id);
					out.push(c);
				}
			}
			return out.slice(0, MAX_CONNECTIONS);
		} catch {
			try {
				renameSync(this.#file, `${this.#file}.corrupt`);
			} catch {
				// Could not move it aside; starting empty is still right.
			}
			return [];
		}
	}

	#save(): void {
		const temp = `${this.#file}.tmp`;
		writeFileSync(temp, JSON.stringify(this.#list, null, 2), "utf8");
		renameSync(temp, this.#file);
	}

	list(): readonly Connection[] {
		return this.#list;
	}

	enabled(): readonly Connection[] {
		return this.#list.filter((c) => c.enabled);
	}

	/** Which of a connection's keys are set (never their values). */
	keysSet(id: string): readonly string[] {
		const values = this.#secrets.get(id);
		return Object.keys(values).filter((k) => values[k] && !k.startsWith(OAUTH_PREFIX));
	}

	signedIn(id: string): boolean {
		return Boolean(this.#secrets.get(id)[TOKENS]);
	}

	/** Settings → Sign in. `open` shows the service's page in the user's browser. */
	async signIn(id: string, open: (url: URL) => void, run: typeof browserSignIn = browserSignIn): Promise<Answer> {
		const connection = this.#list.find((c) => c.id === id);
		if (!connection || connection.transport !== "http") return { text: "That connection has no sign-in.", failed: true };
		if (this.#signingIn.has(id)) return { text: "A sign-in is already open in your browser.", failed: true };
		this.#signingIn.add(id);
		try {
			await run(id, connection.url ?? "", this.#secrets, open);
			// Removed or pointed elsewhere while the browser was open: keep no token.
			if (this.#list.find((c) => c.id === id)?.url !== connection.url) {
				forgetSignIn(id, this.#secrets);
				return { text: "That connection changed during the sign-in, so it was not kept.", failed: true };
			}
			this.#list = this.#list.map((c) => (c.id === id ? { ...c, enabled: true } : c));
			this.#save();
			await this.#drop(id);
			return { text: "Signed in.", failed: false };
		} catch (cause) {
			return { text: describe(cause, connection), failed: true };
		} finally {
			this.#signingIn.delete(id);
		}
	}

	/**
	 * Adds or replaces a connection. `secrets`: values to set; a key given as ""
	 * is cleared, a key left out keeps its saved value.
	 */
	save(raw: unknown, secrets: Readonly<Record<string, string>> = {}): Connection | { readonly error: string } {
		const connection = parseConnection(raw);
		if (!connection) return { error: "That connection is not valid: check its name, command or https address." };
		const index = this.#list.findIndex((c) => c.id === connection.id);
		if (index < 0 && this.#list.length >= MAX_CONNECTIONS) return { error: `At most ${MAX_CONNECTIONS} connections.` };
		const current = { ...this.#secrets.get(connection.id) };
		for (const key of connection.secretKeys) {
			const value = secrets[key];
			if (value === undefined) continue;
			if (value === "") delete current[key];
			else current[key] = value.trim();
		}
		// Keys the connection no longer lists go.
		// A sign-in belongs to one address: it must not follow the connection to another.
		const moved = index < 0 || this.#list[index]?.url !== connection.url;
		for (const key of Object.keys(current)) if (key.startsWith(OAUTH_PREFIX) ? moved : !connection.secretKeys.includes(key)) delete current[key];
		this.#secrets.set(connection.id, current);
		this.#list = index < 0 ? [...this.#list, connection] : this.#list.map((c, i) => (i === index ? connection : c));
		this.#save();
		void this.#drop(connection.id);
		return connection;
	}

	remove(id: string): void {
		this.#list = this.#list.filter((c) => c.id !== id);
		this.#save();
		this.#secrets.remove(id);
		void this.#drop(id);
	}

	/** Connects (if needed) and lists the tools: the Settings page's Test button. */
	async test(id: string): Promise<Answer> {
		const connection = this.#list.find((c) => c.id === id);
		if (!connection) return { text: `No connection ${id}.`, failed: true };
		try {
			const tools = await this.#tools(connection);
			return { text: `Connected: ${tools.length} tools (${tools.slice(0, 6).map((t) => t.name).join(", ")}${tools.length > 6 ? ", …" : ""}).`, failed: false };
		} catch (cause) {
			void this.#drop(id);
			return { text: describe(cause, connection), failed: true };
		}
	}

	/** `teezos tools`. */
	toolsList(): Answer {
		const on = this.enabled();
		if (on.length === 0) return { text: "No connections are on. The user can add them in Settings → Connections.", failed: false };
		return { text: ["Connections:", ...on.map((c) => `- ${c.id}: ${c.name}. teezos ${c.id} lists its tools.`)].join("\n"), failed: false };
	}

	/** `teezos <id> [tool [--help | args…]]`. */
	async run(id: string, rest: readonly string[]): Promise<Answer> {
		const connection = this.enabled().find((c) => c.id === id);
		if (!connection) return { text: `No connection ${id} is on. teezos tools lists them.`, failed: true };
		try {
			const tools = await this.#tools(connection);
			const [toolName, ...args] = rest;
			if (!toolName) return { text: formatTools(id, tools), failed: false };
			const tool = tools.find((t) => t.name === toolName);
			if (!tool) return { text: `${id} has no tool ${toolName}. teezos ${id} lists them.`, failed: true };
			if (args[0] === "--help" || args[0] === "-h") return { text: formatToolHelp(id, tool), failed: false };
			const parsed = parseToolArgs(args);
			if (!parsed.ok) return { text: parsed.error, failed: true };
			const live = this.#live.get(id);
			if (!live) return { text: "The connection closed; try again.", failed: true };
			const client = await live.client;
			this.#touch(id);
			const result = await withTimeout(client.callTool(tool.name, parsed.args), CALL_MS, `${id} ${tool.name}`);
			return formatToolResult(result);
		} catch (cause) {
			void this.#drop(id);
			return { text: `${connection.name}: ${describe(cause, connection)}`, failed: true };
		}
	}

	/** A program TeezOS knows is run by its full path, so PATH does not matter. */
	#located(connection: Connection): Connection {
		const found = connection.command === TOOLS[connection.preset]?.command ? this.#find(connection.preset) : null;
		if (!found) return connection;
		if (found.endsWith(".js") || found.endsWith(".mjs")) return { ...connection, command: "node", args: [found, ...(connection.args ?? [])] };
		return { ...connection, command: found };
	}

	/** Only once signed in: before that, a 401 is reported rather than starting a sign-in. */
	#provider(connection: Connection): OAuthClientProvider | undefined {
		return connection.transport === "http" && this.signedIn(connection.id) ? authProvider(connection.id, this.#secrets, "http://127.0.0.1/callback") : undefined;
	}

	async #tools(connection: Connection): Promise<readonly ToolInfo[]> {
		let live = this.#live.get(connection.id);
		if (!live) {
			const client = withTimeout(this.#connect(this.#located(connection), this.#secrets.get(connection.id), this.#provider(connection)), CONNECT_MS, `Connecting to ${connection.name}`);
			live = { client, tools: null, timer: null };
			this.#live.set(connection.id, live);
		}
		this.#touch(connection.id);
		if (!live.tools) live.tools = await (await live.client).listTools();
		return live.tools;
	}

	#touch(id: string): void {
		const live = this.#live.get(id);
		if (!live) return;
		if (live.timer) clearTimeout(live.timer);
		live.timer = setTimeout(() => void this.#drop(id), IDLE_MS);
		live.timer.unref?.();
	}

	async #drop(id: string): Promise<void> {
		const live = this.#live.get(id);
		if (!live) return;
		this.#live.delete(id);
		if (live.timer) clearTimeout(live.timer);
		try {
			await (await live.client).close();
		} catch {
			// It was not connected, or is gone already.
		}
	}

	async closeAll(): Promise<void> {
		await Promise.all([...this.#live.keys()].map((id) => this.#drop(id)));
	}
}

function describe(cause: unknown, connection: Connection): string {
	const message = cause instanceof Error ? cause.message : String(cause);
	const requires = PRESETS.find((p) => p.id === connection.preset)?.requires;
	if (requires && /ENOENT|not recognized|Connection closed/i.test(message)) return `${connection.name} isn't installed or did not start. ${requires}`;
	if (connection.transport === "http" && !connection.bearerKey && /invalid_(grant|client)|InvalidGrant|InvalidClient/i.test(`${cause instanceof Error ? cause.constructor.name : ""} ${message}`)) return "Sign in again in Settings → Connections.";
	if (connection.transport === "http" && !connection.bearerKey && /401|unauthori[sz]ed/i.test(message)) return "Sign in in Settings → Connections.";
	if (/ENOENT|not recognized|spawn .* ENOENT/i.test(message)) return `Its program was not found (${message}). For npx servers, Node.js must be installed.`;
	if (/401|unauthori[sz]ed|invalid.*token/i.test(message)) return `The service refused the key (${message.slice(0, 200)}).`;
	return message.slice(0, 400);
}
