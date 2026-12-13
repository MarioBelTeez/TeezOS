import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Orchestrator } from "./service.ts";
import { startOrchestratorServer, type OrchestratorServer } from "./server.ts";

let server: OrchestratorServer;
let chatToken: string;
let leadToken: string;
const ran: string[][] = [];

beforeAll(async () => {
	const orchestrator = new Orchestrator({
		create: () => ({ chatId: "w", model: "", permission: "default", effort: "" }),
		send: () => true,
		stop: () => undefined,
		workspaces: () => [{ id: "ws", name: "W" }],
		workspaceOf: () => "ws",
		providers: async () => [],
		usage: async () => ({ claudeUsage: null, agyUsage: null }),
		announce: () => undefined,
	});
	chatToken = orchestrator.newToken(false);
	orchestrator.bindLead(chatToken, "plain-chat");
	leadToken = orchestrator.newToken(true);
	orchestrator.bindLead(leadToken, "lead-chat");
	server = await startOrchestratorServer(orchestrator, {
		toolsList: () => ({ text: "Connections:\n- echo", failed: false }),
		has: (id) => id === "echo",
		run: async (id, rest) => {
			ran.push([id, ...rest]);
			return rest[0] === "bad" ? { text: "it broke", failed: true } : { text: `ran ${rest.join(" ")}`, failed: false };
		},
	});
});
afterAll(() => server.close());

const run = async (token: string, args: string[]) => {
	const res = await fetch(`${server.url}/run`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ args }) });
	return { status: res.status, body: (await res.json()) as { text?: string; failed?: boolean; error?: string } };
};

describe("token scope", () => {
	it("any chat can use connections", async () => {
		expect((await run(chatToken, ["tools"])).body.text).toContain("- echo");
		expect((await run(chatToken, ["echo", "search", "q=x"])).body).toEqual({ text: "ran search q=x" });
		expect((await run(chatToken, ["echo", "bad"])).body).toEqual({ text: "teezos: it broke", failed: true });
		expect(ran).toContainEqual(["echo", "search", "q=x"]);
	});

	it("only the Lead can start workers", async () => {
		const refused = await run(chatToken, ["spawn", "--agent", "claude", "x"]);
		expect(refused.body).toMatchObject({ failed: true });
		expect(refused.body.text).toContain("only works in a Teez Orchestrator chat");
		const direct = await fetch(`${server.url}/status`, { headers: { authorization: `Bearer ${chatToken}` } });
		expect(direct.status).toBe(403);
		expect((await run(leadToken, ["spawn", "--agent", "claude", "x"])).body.text).toContain("Started w1");
		expect((await run(leadToken, ["echo", "q"])).body.text).toBe("ran q");
	});
});
