import { randomBytes } from "node:crypto";
import { isContainerId, isSshAlias, PHONE_DEFAULT_CT, PHONE_DEFAULT_SSH, PHONE_TOKEN_FILE } from "../../shared/phone-server.ts";
import { sshWithInput, type SshWithInput } from "../phone/push-keys.ts";

/**
 * Puts this PC's mirror token on the phone server, over the SSH path the
 * Server view and the Feed keys already use (`ssh <host>`, then
 * `pct exec <container>`; pve and 104 unless Settings say otherwise). The
 * token goes on stdin, never in the arguments, a log or the process list.
 * The server reads the file on each request, so no restart is needed.
 */

const TOKEN_FILE = PHONE_TOKEN_FILE;
/** The command run on the Proxmox host: the token from stdin into the container's file, swapped in whole. */
export function mirrorTokenCommand(container: number = PHONE_DEFAULT_CT): string {
	if (!isContainerId(container)) throw new Error(`Not a container id: ${container}`);
	return `pct exec ${container} -- sh -c 'umask 077 && cat > ${TOKEN_FILE}.tmp && chown teezphone:teezphone ${TOKEN_FILE}.tmp && mv ${TOKEN_FILE}.tmp ${TOKEN_FILE}'`;
}
export const MIRROR_TOKEN_COMMAND = mirrorTokenCommand(PHONE_DEFAULT_CT);
const MAX_ERROR = 300;

/** 32 random bytes, URL-safe: 43 characters. */
export function newMirrorToken(): string {
	return randomBytes(32).toString("base64url");
}

export async function pushMirrorToken(
	token: string,
	ssh: SshWithInput = sshWithInput,
	alias: string = PHONE_DEFAULT_SSH,
	container: number = PHONE_DEFAULT_CT,
): Promise<{ ok: boolean; message: string }> {
	if (!isSshAlias(alias)) return { ok: false, message: "No SSH host is set for the phone server: put the token on it by hand (Show token)." };
	if (!isContainerId(container)) return { ok: false, message: `Not a container id: ${container}` };
	const args = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "StrictHostKeyChecking=yes", "--", alias, mirrorTokenCommand(container)];
	const result = await ssh(args, `${token}\n`);
	if (result.ok) return { ok: true, message: "Phone mirror is set up on the phone server." };
	const detail = result.output.trim().slice(0, MAX_ERROR);
	return { ok: false, message: `Could not reach the phone server: ${detail || "ssh failed"}` };
}
