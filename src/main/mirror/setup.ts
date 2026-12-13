import { randomBytes } from "node:crypto";
import { sshWithInput, type SshWithInput } from "../phone/push-keys.ts";

/**
 * Puts this PC's mirror token on the phone server, over the SSH path the
 * Server view and the Feed keys already use (`ssh pve`, then CT 104). The
 * token goes on stdin, never in the arguments, a log or the process list.
 * The server reads the file on each request, so no restart is needed.
 */

const TOKEN_FILE = "/etc/teez-phone/mirror-token";
export const MIRROR_TOKEN_COMMAND = `pct exec 104 -- sh -c 'umask 077 && cat > ${TOKEN_FILE}.tmp && chown teezphone:teezphone ${TOKEN_FILE}.tmp && mv ${TOKEN_FILE}.tmp ${TOKEN_FILE}'`;
const MAX_ERROR = 300;

/** 32 random bytes, URL-safe: 43 characters. */
export function newMirrorToken(): string {
	return randomBytes(32).toString("base64url");
}

export async function pushMirrorToken(token: string, ssh: SshWithInput = sshWithInput, alias = "pve"): Promise<{ ok: boolean; message: string }> {
	const args = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "StrictHostKeyChecking=yes", "--", alias, MIRROR_TOKEN_COMMAND];
	const result = await ssh(args, `${token}\n`);
	if (result.ok) return { ok: true, message: "Phone mirror is set up on the phone server." };
	const detail = result.output.trim().slice(0, MAX_ERROR);
	return { ok: false, message: `Could not reach the phone server: ${detail || "ssh failed"}` };
}
