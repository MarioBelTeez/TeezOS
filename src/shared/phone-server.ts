import { MIRROR_DEFAULT_URL } from "./mirror.ts";

/**
 * Where this PC finds its TeezOS Phone server, as Settings → Chat → Phone
 * mirror sets it. The URL is what the PC dials (any https address it can
 * reach: a tailnet name, a reverse proxy). The SSH host and container are
 * only for the one-click setup on a Proxmox box (`ssh <host>` then
 * `pct exec <container>`); without an SSH host, the token is shown to put on
 * the server by hand. Defaults are the owner's setup; the public build ships
 * MIRROR_DEFAULT_URL empty, so a new user starts by entering their own.
 */

export const PHONE_DEFAULT_URL = MIRROR_DEFAULT_URL;
export const PHONE_DEFAULT_SSH = "";
export const PHONE_DEFAULT_CT = 104;
export const PHONE_CT_MIN = 100;
export const PHONE_CT_MAX = 999_999_999;
/** Where the phone server reads the PC's token (its secrets folder, TEEZ_PHONE_SECRETS). */
export const PHONE_TOKEN_FILE = "/etc/teez-phone/mirror-token";
export const PHONE_MAX_URL = 300;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The phone server's address as the PC dials it, without a trailing slash;
 * "" when cleared; null when it is not one (https only, or http on this PC
 * for testing). No credentials, query or fragment.
 */
export function normalizePhoneUrl(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const text = raw.trim();
	if (text === "") return "";
	if (text.length > PHONE_MAX_URL) return null;
	let url: URL;
	try {
		url = new URL(text);
	} catch {
		return null;
	}
	const secure = url.protocol === "https:" || (url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname));
	if (!secure || url.hostname === "" || url.username || url.password || url.search || url.hash) return null;
	return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

/** An ssh host or alias from ~/.ssh/config: never starting with "-" (an option), no spaces or shell characters. */
export function isSshAlias(value: unknown): value is string {
	return typeof value === "string" && /^[A-Za-z0-9_][\w.@-]{0,63}$/.test(value);
}

export function isContainerId(value: unknown): value is number {
	return typeof value === "number" && Number.isInteger(value) && value >= PHONE_CT_MIN && value <= PHONE_CT_MAX;
}

/** The shell lines that put a token on the phone server by hand, as root on the machine (or container) running it. */
export function manualTokenCommand(token: string): string {
	return [
		`umask 077 && printf '%s\\n' '${token}' > ${PHONE_TOKEN_FILE}.tmp`,
		`chown teezphone:teezphone ${PHONE_TOKEN_FILE}.tmp && mv ${PHONE_TOKEN_FILE}.tmp ${PHONE_TOKEN_FILE}`,
	].join("\n");
}
