import { describe, expect, it, vi } from "vitest";
import { MIRROR_TOKEN_COMMAND, newMirrorToken, pushMirrorToken } from "./setup.ts";

describe("mirror setup", () => {
	it("makes a fresh 43-character token each time", () => {
		const a = newMirrorToken();
		expect(a).toMatch(/^[\w-]{43}$/);
		expect(newMirrorToken()).not.toBe(a);
	});

	it("sends the token on stdin, never in the arguments", async () => {
		const ssh = vi.fn(async () => ({ ok: true, output: "" }));
		const result = await pushMirrorToken("secret-token", ssh);
		expect(result.ok).toBe(true);
		const [args, stdin] = ssh.mock.calls[0] as unknown as [string[], string];
		expect(args).toContain(MIRROR_TOKEN_COMMAND);
		expect(args.join(" ")).not.toContain("secret-token");
		expect(stdin).toBe("secret-token\n");
	});

	it("explains a failure", async () => {
		const result = await pushMirrorToken("t", async () => ({ ok: false, output: "Permission denied (publickey)." }));
		expect(result).toEqual({ ok: false, message: "Could not reach the phone server: Permission denied (publickey)." });
	});
});
