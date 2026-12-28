/**
 * Browser sign-in for connections. The MCP SDK does the OAuth; this keeps the
 * tokens in the encrypted secrets and catches the redirect on 127.0.0.1.
 */

import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { auth, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { SecretsAccess } from "./manager.ts";

/** Secret names that are sign-in state, not keys the user typed. */
export const OAUTH_PREFIX = "oauth:";
export const TOKENS = "oauth:tokens";
const CLIENT = "oauth:client";
const WAIT_MS = 5 * 60_000;

export class SignInNeeded extends Error {
	constructor() {
		super("Sign in again in Settings → Connections.");
	}
}

/** Without `open`, a request to sign in is refused: an AI's call never opens a browser. */
export function authProvider(id: string, secrets: SecretsAccess, redirect: string, open?: (url: URL) => void, state = ""): OAuthClientProvider {
	let verifier = "";
	const read = <T>(key: string): T | undefined => {
		try {
			const raw = secrets.get(id)[key];
			return raw ? (JSON.parse(raw) as T) : undefined;
		} catch {
			return undefined;
		}
	};
	const write = (key: string, value: unknown): void => secrets.set(id, { ...secrets.get(id), [key]: JSON.stringify(value) });
	return {
		redirectUrl: redirect,
		clientMetadata: { client_name: "TeezOS", redirect_uris: [redirect], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" },
		state: () => state,
		clientInformation: () => read(CLIENT),
		saveClientInformation: (info) => write(CLIENT, info),
		tokens: () => read(TOKENS),
		saveTokens: (tokens) => write(TOKENS, tokens),
		redirectToAuthorization: (url) => {
			if (!open) throw new SignInNeeded();
			open(url);
		},
		saveCodeVerifier: (value) => {
			verifier = value;
		},
		codeVerifier: () => verifier,
	};
}

export function forgetSignIn(id: string, secrets: SecretsAccess): void {
	secrets.set(id, Object.fromEntries(Object.entries(secrets.get(id)).filter(([key]) => !key.startsWith(OAUTH_PREFIX))));
}

/** Waits for the service to send the browser back with a code. A wrong `state` is ignored. */
export async function listenForCode(state: string, waitMs = WAIT_MS): Promise<{ readonly redirect: string; readonly code: Promise<string>; readonly close: () => void }> {
	let done: (code: string) => void;
	let fail: (error: Error) => void;
	const code = new Promise<string>((resolve, reject) => {
		done = resolve;
		fail = reject;
	});
	// Handled by the caller; this stops an early refusal counting as unhandled.
	code.catch(() => undefined);
	const server = createServer((request, response) => {
		const url = URL.parse(request.url ?? "/", "http://127.0.0.1");
		if (!url || url.pathname !== "/callback" || url.searchParams.get("state") !== state) {
			response.writeHead(400).end("Not a TeezOS sign-in.");
			return;
		}
		const got = url.searchParams.get("code");
		response.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(got ? "Signed in. You can close this tab and go back to TeezOS." : "Sign-in was not completed. Go back to TeezOS.");
		if (got) done(got);
		else fail(new Error("The service did not sign you in."));
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const timer = setTimeout(() => fail(new Error("Sign-in timed out.")), waitMs);
	const address = server.address();
	return {
		redirect: `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/callback`,
		code,
		close: () => {
			clearTimeout(timer);
			server.close();
		},
	};
}

/** The whole sign-in: open the browser, wait for the redirect, store the tokens. */
export async function browserSignIn(id: string, serverUrl: string, secrets: SecretsAccess, open: (url: URL) => void): Promise<void> {
	const state = randomBytes(24).toString("hex");
	const callback = await listenForCode(state);
	try {
		// A new port each time, so the service needs a new registration.
		forgetSignIn(id, secrets);
		const provider = authProvider(id, secrets, callback.redirect, open, state);
		if ((await auth(provider, { serverUrl })) === "AUTHORIZED") return;
		await auth(provider, { serverUrl, authorizationCode: await callback.code });
	} finally {
		callback.close();
	}
}
