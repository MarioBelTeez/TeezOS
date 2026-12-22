import { describe, expect, it } from "vitest";
import { MIRROR_DEFAULT_URL } from "./mirror.ts";
import { DEFAULT_MODULES, normalizeModules } from "./modules.ts";
import { isContainerId, isSshAlias, manualTokenCommand, normalizePhoneUrl, PHONE_TOKEN_FILE } from "./phone-server.ts";

describe("normalizePhoneUrl", () => {
	it("takes an https address, without a trailing slash", () => {
		expect(normalizePhoneUrl(" https://teez-phone.example.ts.net/ ")).toBe("https://teez-phone.example.ts.net");
		expect(normalizePhoneUrl("https://proxy.example:8443/teez/")).toBe("https://proxy.example:8443/teez");
		expect(normalizePhoneUrl("http://localhost:7430")).toBe("http://localhost:7430");
		expect(normalizePhoneUrl("")).toBe("");
	});

	it("refuses plain http elsewhere, credentials, queries, and non-URLs", () => {
		expect(normalizePhoneUrl("http://teez-phone.example")).toBeNull();
		expect(normalizePhoneUrl("https://user:pw@teez-phone.example")).toBeNull();
		expect(normalizePhoneUrl("https://teez-phone.example/?x=1")).toBeNull();
		expect(normalizePhoneUrl("teez-phone.example")).toBeNull();
		expect(normalizePhoneUrl("javascript:alert(1)")).toBeNull();
		expect(normalizePhoneUrl(42)).toBeNull();
		expect(normalizePhoneUrl(`https://${"a".repeat(300)}.example`)).toBeNull();
	});
});

describe("ssh host and container", () => {
	it("never lets a host be read as an ssh option or carry shell characters", () => {
		expect(isSshAlias("pve")).toBe(true);
		expect(isSshAlias("root@10.0.0.5")).toBe(true);
		expect(isSshAlias("-oProxyCommand=x")).toBe(false);
		expect(isSshAlias("pve; rm -rf /")).toBe(false);
		expect(isSshAlias("")).toBe(false);
	});

	it("takes Proxmox container ids only", () => {
		expect(isContainerId(104)).toBe(true);
		expect(isContainerId(99)).toBe(false);
		expect(isContainerId(104.5)).toBe(false);
		expect(isContainerId("104")).toBe(false);
	});
});

describe("manualTokenCommand", () => {
	it("writes the token to the server's file, private and swapped in whole", () => {
		const command = manualTokenCommand("abc_DEF-123");
		expect(command).toContain("umask 077");
		expect(command).toContain("'abc_DEF-123'");
		expect(command).toContain(`mv ${PHONE_TOKEN_FILE}.tmp ${PHONE_TOKEN_FILE}`);
	});
});

describe("phone server settings", () => {
	it("default to today's setup, so nothing changes for the owner", () => {
		expect(DEFAULT_MODULES.chat).toMatchObject({ phoneUrl: MIRROR_DEFAULT_URL, phoneSsh: "", phoneCt: 104 });
		expect(normalizeModules({}, []).chat).toMatchObject({ phoneUrl: MIRROR_DEFAULT_URL, phoneSsh: "", phoneCt: 104 });
	});

	it("keep a valid change, a cleared URL or host, and fall back on anything bad", () => {
		const chat = (raw: Record<string, unknown>) => normalizeModules({ chat: raw }, []).chat;
		expect(chat({ phoneUrl: "https://mine.example/", phoneSsh: "homelab", phoneCt: 210 })).toMatchObject({ phoneUrl: "https://mine.example", phoneSsh: "homelab", phoneCt: 210 });
		expect(chat({ phoneUrl: "", phoneSsh: "" })).toMatchObject({ phoneUrl: "", phoneSsh: "" });
		expect(chat({ phoneUrl: "http://insecure.example", phoneSsh: "-oX", phoneCt: 5 })).toMatchObject({ phoneUrl: MIRROR_DEFAULT_URL, phoneSsh: "", phoneCt: 104 });
	});
});
