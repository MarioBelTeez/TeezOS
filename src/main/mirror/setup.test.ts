import { describe, expect, it, vi } from "vitest";
import { MIRROR_TOKEN_COMMAND, mirrorTokenCommand, newMirrorToken, pushMirrorToken } from "./setup.ts";

describe("mirror setup", () => {
	it("makes a fresh 43-character token each time", () => {
		const a = newMirrorToken();
		expect(a).toMatch(/^[\w-]{43}$/);
		expect(newMirrorToken()).not.toBe(a);
	});

	it("sends the token on stdin, never in the arguments", async () => {
		const ssh = vi.fn(async () => ({ ok: true, output: "" }));
		const result = await pushMirrorToken("secret-token", ssh, "pve");
		expect(result.ok).toBe(true);
		const [args, stdin] = ssh.mock.calls[0] as unknown as [string[], string];
		expect(args).toContain(MIRROR_TOKEN_COMMAND);
		expect(args.join(" ")).not.toContain("secret-token");
		expect(stdin).toBe("secret-token\n");
	});

	it("explains a failure", async () => {
		const result = await pushMirrorToken("t", async () => ({ ok: false, output: "Permission denied (publickey)." }), "pve");
		expect(result).toEqual({ ok: false, message: "Could not reach the phone server: Permission denied (publickey)." });
	});

	it("uses the SSH host and container from Settings (container 104 by default)", async () => {
		const ssh = vi.fn(async () => ({ ok: true, output: "" }));
		await pushMirrorToken("t", ssh, "pve");
		await pushMirrorToken("t", ssh, "homelab", 210);
		const args = ssh.mock.calls.map((call) => (call as unknown as [string[]])[0]);
		expect(args[0]?.slice(-2)).toEqual(["pve", MIRROR_TOKEN_COMMAND]);
		expect(MIRROR_TOKEN_COMMAND).toContain("pct exec 104 --");
		expect(args[1]?.slice(-3)).toEqual(["--", "homelab", mirrorTokenCommand(210)]);
		expect(mirrorTokenCommand(210)).toContain("pct exec 210 --");
	});

	it("refuses a missing or unsafe host and a bad container without running ssh", async () => {
		const ssh = vi.fn(async () => ({ ok: true, output: "" }));
		expect((await pushMirrorToken("t", ssh, "")).message).toMatch(/Show token/);
		expect((await pushMirrorToken("t", ssh, "-oProxyCommand=x")).ok).toBe(false);
		expect((await pushMirrorToken("t", ssh, "pve", 7)).ok).toBe(false);
		expect(ssh).not.toHaveBeenCalled();
		expect(() => mirrorTokenCommand(1.5)).toThrow();
	});
});
