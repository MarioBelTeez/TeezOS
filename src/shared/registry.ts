/**
 * The official MCP registry, read with suspicion: anyone may publish there.
 * Only https addresses and version-pinned npm packages are offered, and all
 * text is stripped to plain characters.
 */

import { CATALOG } from "./catalog.ts";
import { RESERVED_IDS, isServiceUrl } from "./connections.ts";

export const REGISTRY_URL = "https://registry.modelcontextprotocol.io/v0.1/servers";

export type RegistryEntry = {
	/** The publisher's full name, e.g. "com.example/notes". */
	readonly name: string;
	readonly title: string;
	readonly description: string;
	readonly transport: "http" | "stdio";
	readonly url?: string;
	readonly command?: string;
	readonly args?: readonly string[];
	readonly secretKeys: readonly string[];
	readonly bearerKey?: string;
};

type Bag = Record<string, unknown>;
const bag = (v: unknown): Bag => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Bag) : {});
const list = (v: unknown): Bag[] => (Array.isArray(v) ? v.map(bag) : []);
/** Control and direction-changing characters can disguise what a line says. */
const plain = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, max) : "");

const PACKAGE = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const ENV = /^[A-Z][A-Z0-9_]{0,63}$/;
/** Names that change how programs run rather than hold a key. */
const UNSAFE_ENV = /^(PATH|PATHEXT|COMSPEC|NODE_.*|NPM_.*|LD_.*|DYLD_.*)$/;

type How = Pick<RegistryEntry, "transport" | "url" | "command" | "args" | "secretKeys" | "bearerKey">;

function remote(server: Bag): How | null {
	for (const r of list(server["remotes"])) {
		const raw = typeof r["url"] === "string" ? r["url"] : "";
		// Normalised, so line breaks cannot put words into the "Add?" warning.
		const url = URL.canParse(raw) && !raw.includes("{") ? new URL(raw).href : "";
		if (r["type"] !== "streamable-http" || !url.startsWith("https://") || url.length > 200 || !isServiceUrl(url)) continue;
		const required = list(r["headers"]).filter((h) => h["isRequired"] === true);
		if (required.some((h) => String(h["name"]).toLowerCase() !== "authorization")) continue;
		return required.length > 0 ? { transport: "http", url, secretKeys: ["TOKEN"], bearerKey: "TOKEN" } : { transport: "http", url, secretKeys: [] };
	}
	return null;
}

function npmPackage(server: Bag): How | null {
	for (const p of list(server["packages"])) {
		const id = typeof p["identifier"] === "string" ? p["identifier"] : "";
		const version = typeof p["version"] === "string" ? p["version"] : "";
		if (p["registryType"] !== "npm" || bag(p["transport"])["type"] !== "stdio" || !PACKAGE.test(id) || !VERSION.test(version)) continue;
		if (list(p["packageArguments"]).some((a) => a["isRequired"] === true)) continue;
		const names = list(p["environmentVariables"]).map((e) => (typeof e["name"] === "string" ? e["name"] : ""));
		if (names.some((n) => UNSAFE_ENV.test(n))) continue;
		return { transport: "stdio", command: "npx", args: ["-y", `${id}@${version}`], secretKeys: names.filter((n) => ENV.test(n)).slice(0, 10) };
	}
	return null;
}

export function parseRegistry(body: unknown): RegistryEntry[] {
	const out: RegistryEntry[] = [];
	for (const item of list(bag(body)["servers"])) {
		const server = bag(item["server"]);
		const name = plain(server["name"], 120);
		const how = remote(server) ?? npmPackage(server);
		if (!name || !how || out.some((e) => e.name === name)) continue;
		out.push({ name, title: plain(server["title"], 60) || name.split("/").at(-1)!, description: plain(server["description"], 200), ...how });
	}
	return out;
}

/** A command name for a registry entry that takes no catalogue, reserved or used id. */
export function registryId(name: string, taken: ReadonlySet<string>): string {
	const base =
		(name.split("/").at(-1) ?? "")
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^[^a-z]+|-+$/g, "")
			.slice(0, 28) || "server";
	const used = (id: string): boolean => taken.has(id) || RESERVED_IDS.includes(id) || CATALOG.some((p) => p.id === id);
	let id = base;
	for (let n = 2; used(id); n += 1) id = `${base}-${n}`;
	return id;
}
