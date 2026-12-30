import { beforeEach, expect, test, vi } from "vitest";
import { parseSavedTabs } from "./open-tabs.ts";

/** Each start of the app: fresh modules, the same localStorage, a fake main process. */
type Store = typeof import("../state/chats.ts")["useChats"];
const storage = new Map<string, string>();
let gone: Set<string>;
let created: Record<string, unknown>[];
let transcripts: string[];

async function start(): Promise<Store> {
	vi.resetModules();
	created = [];
	transcripts = [];
	vi.stubGlobal("localStorage", { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v) });
	vi.stubGlobal("window", {
		confirm: () => true,
		teez: {
			settings: { get: async () => ({ agent: { defaultAgent: "claude", claudeModel: "opus", claudePermission: "auto", claudeEffort: "", agyModel: "g", agyPermission: "ask", agyEffort: "low", codexModel: "", codexPermission: "ask", codexEffort: "medium" } }) },
			chat: {
				create: async (r: Record<string, unknown>) => {
					created.push(r);
					return `chat-${created.length}`;
				},
				worktree: async (chatId: string) => {
					const idx = Number(chatId.replace("chat-", "")) - 1;
					const req = created[idx];
					const wt = req?.["existingWorktree"] as { id: string; branch: string; path: string } | undefined;
					if (!wt || gone.has(wt.id)) return null;
					return wt;
				},
				close: () => {},
				send: () => {},
			},
			sessions: {
				transcriptFile: async (_w: string, id: string) => (gone.has(id) ? null : `${id}.jsonl`),
				transcript: async (_w: string, id: string) => {
					transcripts.push(id);
					return [{ kind: "user", text: `asked in ${id}` }, { kind: "text", sessionId: id, text: "answer" }];
				},
			},
		},
	});
	const { useChats } = await import("../state/chats.ts");
	useChats.subscribe((s) => s.saveTabs());
	return useChats;
}
const titles = (s: Store, ws = "w"): string[] => (s.getState().orderByWorkspace[ws] ?? []).map((id) => s.getState().chats[id]?.title ?? "?");
const active = (s: Store, ws = "w") => s.getState().chats[s.getState().activeByWorkspace[ws] ?? ""];

/** Three chats, the second in front. */
async function session(): Promise<void> {
	const s = await start();
	const st = s.getState();
	await st.openChat("w", { agent: "claude", resume: "s1", title: "One" });
	const two = await st.openChat("w", { agent: "codex", resume: "s2", title: "Two", model: "api:ollama:qwen3:8b", permission: "ask", effort: "high" });
	await st.openChat("w", { agent: "claude", resume: "s3", title: "Three", lead: true });
	st.activate("w", two as string);
}

beforeEach(() => {
	storage.clear();
	gone = new Set();
});

test("reopening brings back every tab, in order, as it was, with the same one in front", async () => {
	await session();
	const s = await start();
	await s.getState().ensureChat("w");
	expect(titles(s)).toEqual(["One", "Two", "Three"]);
	expect(active(s)).toMatchObject({ title: "Two", agent: "codex", model: "api:ollama:qwen3:8b", effort: "high", sessionId: "s2" });
	expect(created.map((c) => [c["resume"], c["role"]])).toEqual([["s1", undefined], ["s2", undefined], ["s3", "lead"]]);
});

test("a conversation is read when its tab is shown, once, and goes before anything newer", async () => {
	await session();
	const s = await start();
	const id = (await s.getState().ensureChat("w")) as string;
	expect(transcripts).toEqual([]);
	s.getState().send(id, "newer");
	await Promise.all([s.getState().loadHistory(id), s.getState().loadHistory(id)]);
	expect(transcripts).toEqual(["s2"]);
	const cards = s.getState().chats[id]?.cards ?? [];
	expect(cards.map((c) => ("text" in c ? c.text : ""))).toEqual(["asked in s2", "answer", "newer"]);
	expect(new Set(cards.map((c) => c.id)).size).toBe(3);
});

test("closed tabs stay closed and deleted sessions get no tab", async () => {
	await session();
	const again = await start();
	const id = (await again.getState().ensureChat("w")) as string;
	again.getState().close(id);
	gone.add("s1");
	const s = await start();
	await s.getState().ensureChat("w");
	expect(titles(s)).toEqual(["Three"]);
});

test("starting twice at once, or opening something else first, neither doubles nor loses tabs", async () => {
	await session();
	const s = await start();
	await Promise.all([s.getState().ensureChat("w"), s.getState().ensureChat("w"), s.getState().openChat("w", { resume: "s4", title: "Four" })]);
	expect(titles(s)).toEqual(["One", "Two", "Three", "Four"]);
});

test("a project not opened this time keeps its tabs for next time", async () => {
	await session();
	const other = await start();
	await other.getState().ensureChat("elsewhere");
	const s = await start();
	await s.getState().ensureChat("w");
	expect(titles(s)).toEqual(["One", "Two", "Three"]);
});

test("with nothing saved, or something unreadable, there is one new chat", async () => {
	storage.set("teezos.openTabs", "{broken");
	const s = await start();
	await s.getState().ensureChat("w");
	expect(titles(s)).toEqual(["New chat"]);
	expect(parseSavedTabs({ tabs: [{ agent: "gpt" }, 3], active: 0 })).toBeNull();
});

test("reattaches an isolated worktree tab on restart, and drops it if its worktree was deleted", async () => {
	const wt = { id: "feat-1a2b3c", branch: "teezos/feat-1a2b3c", path: "C:\\worktrees\\feat-1a2b3c" };
	const first = await start();
	await first.getState().openChat("w", { agent: "claude", resume: "s-wt", title: "Isolated task", existingWorktree: wt });
	await first.getState().openChat("w", { agent: "claude", resume: "s-main", title: "Main task" });

	const second = await start();
	await second.getState().ensureChat("w");
	expect(titles(second)).toEqual(["Isolated task", "Main task"]);
	const wtChat = Object.values(second.getState().chats).find((c) => c.title === "Isolated task");
	expect(wtChat?.worktree).toEqual(wt);

	// If the worktree folder was deleted while TeezOS was closed, the tab is skipped instead of running on main.
	gone.add("feat-1a2b3c");
	const third = await start();
	await third.getState().ensureChat("w");
	expect(titles(third)).toEqual(["Main task"]);
});
