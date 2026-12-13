// A tiny MCP server for tests: one tool that echoes, one that reports a key from its environment.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({ name: "echo", version: "1" });
server.registerTool("echo", { description: "Says the text back.\nSecond line.", inputSchema: { text: z.string().describe("What to say"), times: z.number().optional() } }, async ({ text, times }) => ({
	content: [{ type: "text", text: Array(times ?? 1).fill(text).join(" ") }],
}));
server.registerTool("whoami", { description: "Which key it was given, and whether it can see other secrets.", inputSchema: {} }, async () => ({
	content: [{ type: "text", text: `key=${process.env.ECHO_KEY ?? "none"} other=${process.env.TEEZOS_TOKEN ?? "none"}` }],
}));
server.registerTool("fail", { description: "Always fails.", inputSchema: {} }, async () => ({ content: [{ type: "text", text: "nope" }], isError: true }));
await server.connect(new StdioServerTransport());
