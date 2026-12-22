import { describe, expect, test } from "vitest";
import { parseRoute, pathFor, TABS } from "./route.ts";

describe("route", () => {
	test("opens on PC", () => {
		expect(parseRoute("/")).toEqual({ tab: "pc", id: null });
		expect(parseRoute("/nonsense")).toEqual({ tab: "pc", id: null });
	});

	test("reads the paths notifications open", () => {
		expect(parseRoute("/chat/1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed")).toEqual({ tab: "chat", id: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed" });
		expect(parseRoute("/chat")).toEqual({ tab: "chat", id: null });
		expect(parseRoute("/pc/chat-1")).toEqual({ tab: "pc", id: "chat-1" });
		expect(parseRoute("/pc")).toEqual({ tab: "pc", id: null });
		expect(parseRoute("/server")).toEqual({ tab: "server", id: null });
		expect(parseRoute("/agents/r_12-a")).toEqual({ tab: "agents", id: "r_12-a" });
		expect(parseRoute("/agents")).toEqual({ tab: "agents", id: null });
		expect(parseRoute("/feed")).toEqual({ tab: "feed", id: null });
	});

	test("drops ids that are not plain", () => {
		expect(parseRoute("/agents/..%2Fx")).toEqual({ tab: "agents", id: null });
	});

	test("writes paths back", () => {
		expect(pathFor({ tab: "pc", id: null })).toBe("/");
		expect(pathFor({ tab: "pc", id: "abc" })).toBe("/pc/abc");
		expect(pathFor({ tab: "chat", id: null })).toBe("/chat");
		expect(pathFor({ tab: "chat", id: "abc" })).toBe("/chat/abc");
		expect(pathFor({ tab: "agents", id: "r1" })).toBe("/agents/r1");
		expect(pathFor({ tab: "server", id: null })).toBe("/server");
	});

	test("the tabs are PC, Chat, Agents, Feed, Server: Runs is gone, its old links open Agents", () => {
		expect(TABS.map((tab) => tab.label)).toEqual(["PC", "Chat", "Agents", "Feed", "Server"]);
		expect(parseRoute("/runs/r_12-a")).toEqual({ tab: "agents", id: "r_12-a" });
		expect(parseRoute("/runs")).toEqual({ tab: "agents", id: null });
	});
});
