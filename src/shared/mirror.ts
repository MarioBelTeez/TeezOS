import type { UiEvent } from "../main/claude/events.ts";
import { MAX_IMAGES, validateImages, validateThumbs, type ChatImage } from "./images.ts";
import type { ApprovalRequest } from "../main/claude/service.ts";
import { addApproval, addNotice, addUserMessage, decideApproval, EMPTY_CHAT, reduceChat, type Card, type ChatView } from "../renderer/chat/reduce.ts";

/**
 * Phone mirror: the PC's live chats, watched and continued from TeezOS Phone.
 *
 * The chat stays on the PC, with the PC's permissions. The PC dials out to the
 * phone server and holds one connection: updates go up (`MirrorUpdate`), the
 * phone's commands come down (`MirrorCommand`). The server keeps the latest
 * state of every chat, folded with the same reducer the window uses, so the
 * phone draws a PC chat exactly as the desktop does.
 */

/** The phone server, as the PC reaches it over the tailnet. Set TEEZ_PHONE_URL to your own server's https URL. */
/** Empty in the public build: each user enters their own phone server in Settings → Chat → Phone mirror. */
export const MIRROR_DEFAULT_URL = "";

/** The header the PC proves itself with, on top of the tailnet identity. */
export const MIRROR_TOKEN_HEADER = "x-teez-mirror-token";

/** Most chats one PC may mirror, and most cards kept per chat (the oldest go first). */
export const MIRROR_MAX_CHATS = 40;
export const MIRROR_MAX_CARDS = 600;
/** Longest message the phone may send to a PC chat. */
export const MIRROR_MAX_TEXT = 20_000;

/**
 * What the PC can do beyond the first version, said when it opens its command
 * stream. A PC that does not say "images" (TeezOS before pictures from the
 * phone) is never sent one: it would drop the picture without a word.
 */
export const MIRROR_FEATURES_HEADER = "x-teez-mirror-features";
export const MIRROR_FEATURE_IMAGES = "images";
/**
 * Acknowledgements: a command carries an id, and the PC confirms each one it
 * acted on (`POST /api/mirror/pc/ack`), so the phone knows a message arrived
 * rather than trusting a connection that may be half dead. Said both ways: the
 * PC in its features header, the server in the same header on the command
 * stream (a PC never acks to a server that would answer 404).
 */
export const MIRROR_FEATURE_ACKS = "acks";
/** How long the phone's request waits for the PC's acknowledgement. */
export const MIRROR_ACK_MS = 10_000;
export const MIRROR_NOT_DELIVERED = "Not delivered: the PC did not confirm it. Check that TeezOS is open on the PC, then retry.";

/** The phone's own refusal, before anything reaches the PC: Codex chats take text only. */
export const MIRROR_CODEX_NO_IMAGES = "Codex chats take text only. Send the picture to a Claude or Antigravity chat.";
export const MIRROR_PC_NO_IMAGES = "TeezOS on the PC is too old to receive pictures from the phone. Update it, then try again.";

export type MirrorAgent = "claude" | "agy" | "codex";

/** What happens in a PC chat: the agent's own events, plus what the PC itself adds. */
export type MirrorEvent =
	| UiEvent
	/** `images`: small copies (data: URLs) of pictures sent with the message, when there are any. */
	| { readonly kind: "mirror-user"; readonly text: string; readonly images?: readonly string[] }
	| { readonly kind: "mirror-approval"; readonly request: ApprovalRequest }
	| { readonly kind: "mirror-decided"; readonly requestId: string; readonly decision: "allow" | "deny" }
	/** A line from the PC about the chat, not from the agent: why a message from the phone was refused. */
	| { readonly kind: "mirror-notice"; readonly text: string };

export type MirrorChatInfo = {
	readonly id: string;
	readonly title: string;
	readonly agent: MirrorAgent;
	readonly workspace: string;
	readonly model: string;
	readonly updatedAt: number;
};

/** One chat in full: what the phone needs to draw it from scratch. */
export type MirrorSnapshot = MirrorChatInfo & {
	readonly cards: readonly Card[];
	readonly running: boolean;
	readonly sessionId: string;
};

/** A chat as the phone's list shows it. */
export type MirrorListItem = MirrorChatInfo & { readonly running: boolean; readonly waiting: boolean };

/** PC → server. */
export type MirrorUpdate =
	| { readonly type: "open"; readonly chat: MirrorSnapshot }
	| { readonly type: "event"; readonly chatId: string; readonly event: MirrorEvent; readonly title: string; readonly updatedAt: number }
	| { readonly type: "closed"; readonly chatId: string };

/** Server → PC: what the phone asked for. `id`: set when the PC acknowledges commands (a retry keeps the same id). */
export type MirrorCommand = MirrorCommandBody & { readonly id?: string };
type MirrorCommandBody =
	/** `images` (checked like the PC composer's) and their `thumbs` only when pictures were sent; `text` may then be empty. */
	| { readonly type: "send"; readonly chatId: string; readonly text: string; readonly images?: readonly ChatImage[]; readonly thumbs?: readonly string[] }
	| { readonly type: "stop"; readonly chatId: string }
	| {
			readonly type: "approve";
			readonly chatId: string;
			readonly requestId: string;
			readonly decision: "allow" | "deny";
			readonly updatedInput?: Record<string, unknown>;
	  };

/** Keeps the newest cards; a long chat drops its oldest rather than growing without end. */
function capCards(view: ChatView): ChatView {
	if (view.cards.length <= MIRROR_MAX_CARDS) return view;
	return { ...view, cards: view.cards.slice(view.cards.length - MIRROR_MAX_CARDS) };
}

/** Only inline pictures are drawn: a card never makes the phone or the PC fetch anything. */
function shownImages(images: unknown): string[] {
	if (!Array.isArray(images)) return [];
	return images.filter((src): src is string => typeof src === "string" && src.startsWith("data:image/")).slice(0, MAX_IMAGES);
}

/** Folds one mirror event into a chat, the way the window would. */
export function foldMirror(view: ChatView, event: MirrorEvent): ChatView {
	switch (event.kind) {
		case "mirror-user":
			return capCards(addUserMessage(view, event.text, shownImages(event.images)));
		case "mirror-approval":
			return capCards(addApproval(view, event.request));
		case "mirror-decided":
			return decideApproval(view, event.requestId, event.decision);
		case "mirror-notice":
			return capCards(addNotice(view, typeof event.text === "string" ? event.text.slice(0, 500) : ""));
		default:
			return capCards(reduceChat(view, event));
	}
}

/** A chat rebuilt from a snapshot's cards, ready to fold what comes after it. */
export function viewFromCards(cards: readonly Card[], running: boolean, sessionId: string): ChatView {
	const highest = cards.reduce((max, card) => Math.max(max, Number(card.id.slice(1)) || 0), 0);
	const last = cards.at(-1);
	return {
		...EMPTY_CHAT,
		cards,
		nextId: highest + 1,
		sessionId,
		running,
		pending: running ? 1 : 0,
		// A reply mid-stream when the snapshot was taken keeps growing in its own card.
		streamingId: running && last?.kind === "assistant" ? last.id : null,
	};
}

/** True while the chat has an approval or a question nobody has answered. */
export function isWaiting(cards: readonly Card[]): boolean {
	return cards.some((card) => card.kind === "approval" && card.decision === "pending");
}

/** A chat's title from its first message, as the window names its tabs. */
export function mirrorTitle(text: string): string {
	const clean = text.replace(/\s+/g, " ").trim();
	return clean ? clean.slice(0, 60) : "New chat";
}

const CHAT_ID = /^[\w-]{1,80}$/;
const REQUEST_ID = /^[\w.:-]{1,200}$/;
const isBag = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export function isMirrorChatId(value: unknown): value is string {
	return typeof value === "string" && CHAT_ID.test(value);
}

const COMMAND_ID = /^[\w-]{8,80}$/;
export function isMirrorCommandId(value: unknown): value is string {
	return typeof value === "string" && COMMAND_ID.test(value);
}

/** The features in a comma-separated features header. */
export function mirrorFeatures(header: string | readonly string[] | null | undefined): Set<string> {
	const value = Array.isArray(header) ? header.join(",") : typeof header === "string" ? header : "";
	return new Set(value.split(",").map((feature) => feature.trim()).filter(Boolean));
}

/** A command from the server, checked field by field: anything else is dropped. */
export function parseMirrorCommand(raw: unknown): MirrorCommand | null {
	const body = parseCommandBody(raw);
	if (!body || !isBag(raw)) return null;
	return isMirrorCommandId(raw["id"]) ? { ...body, id: raw["id"] } : body;
}

function parseCommandBody(raw: unknown): MirrorCommandBody | null {
	if (!isBag(raw) || !isMirrorChatId(raw["chatId"])) return null;
	const chatId = raw["chatId"];
	switch (raw["type"]) {
		case "send": {
			const text = typeof raw["text"] === "string" ? raw["text"].trim() : "";
			const images = validateImages(raw["images"]);
			if (images === null || text.length > MIRROR_MAX_TEXT) return null;
			if (images.length === 0) return text ? { type: "send", chatId, text } : null;
			const thumbs = validateThumbs(raw["thumbs"], images.length);
			return { type: "send", chatId, text, images, ...(thumbs.length > 0 ? { thumbs } : {}) };
		}
		case "stop":
			return { type: "stop", chatId };
		case "approve": {
			const requestId = raw["requestId"];
			const decision = raw["decision"];
			if (typeof requestId !== "string" || !REQUEST_ID.test(requestId)) return null;
			if (decision !== "allow" && decision !== "deny") return null;
			const updatedInput = raw["updatedInput"];
			return isBag(updatedInput) ? { type: "approve", chatId, requestId, decision, updatedInput } : { type: "approve", chatId, requestId, decision };
		}
		default:
			return null;
	}
}

const AGENTS: readonly MirrorAgent[] = ["claude", "agy", "codex"];
const text = (value: unknown, max: number): string | null => (typeof value === "string" && value.length <= max ? value : null);

function parseInfo(raw: Record<string, unknown>): MirrorChatInfo | null {
	const title = text(raw["title"], 200);
	const workspace = text(raw["workspace"], 200);
	const model = text(raw["model"], 120);
	const agent = AGENTS.find((a) => a === raw["agent"]);
	const updatedAt = raw["updatedAt"];
	if (!isMirrorChatId(raw["id"]) || title === null || workspace === null || model === null || !agent) return null;
	if (typeof updatedAt !== "number" || !Number.isFinite(updatedAt)) return null;
	return { id: raw["id"], title, agent, workspace, model, updatedAt };
}

/**
 * An update from the PC. The PC is trusted (it holds the token), so the cards
 * and events are only checked for shape, not rebuilt: the server folds events
 * with the shared reducer and the phone draws cards as text, never as HTML.
 */
export function parseMirrorUpdate(raw: unknown): MirrorUpdate | null {
	if (!isBag(raw)) return null;
	switch (raw["type"]) {
		case "open": {
			const chat = raw["chat"];
			if (!isBag(chat)) return null;
			const info = parseInfo(chat);
			const cards = chat["cards"];
			const sessionId = text(chat["sessionId"], 200);
			if (!info || !Array.isArray(cards) || sessionId === null || typeof chat["running"] !== "boolean") return null;
			if (!cards.every((card) => isBag(card) && typeof card["id"] === "string" && typeof card["kind"] === "string")) return null;
			return { type: "open", chat: { ...info, cards: (cards as Card[]).slice(-MIRROR_MAX_CARDS), running: chat["running"], sessionId } };
		}
		case "event": {
			const event = raw["event"];
			const title = text(raw["title"], 200);
			const updatedAt = raw["updatedAt"];
			if (!isMirrorChatId(raw["chatId"]) || !isBag(event) || typeof event["kind"] !== "string" || title === null) return null;
			if (typeof updatedAt !== "number" || !Number.isFinite(updatedAt)) return null;
			return { type: "event", chatId: raw["chatId"], event: event as MirrorEvent, title, updatedAt };
		}
		case "closed":
			return isMirrorChatId(raw["chatId"]) ? { type: "closed", chatId: raw["chatId"] } : null;
		default:
			return null;
	}
}

/**
 * One node of the PC's agent tree as the phone's Agents tab draws it: the
 * PC's own Agents-view reducer (`renderer/agents/tree.ts`), run on the phone
 * server over the events the PC already relays. Compact on purpose: no steps
 * log, no tool output or file contents, only the latest step's one-line summary.
 */
export type MirrorAgentNode = {
	readonly id: string;
	readonly parentId: string | null;
	readonly kind: "chat" | "subagent" | "antigravity" | "automation";
	readonly title: string;
	readonly model: string;
	readonly status: "running" | "done" | "failed" | "cancelled";
	readonly startedAt: number;
	readonly endedAt: number | null;
	/** The latest step, one line. */
	readonly current: string;
	/** 0 for a root. */
	readonly depth: number;
	/** The PC chat this node belongs to (tap opens it in the PC tab). */
	readonly chatId: string | null;
	/** The chat waits on an approval or a question (roots only). */
	readonly waiting: boolean;
};

export type MirrorAgents = { readonly connected: boolean; readonly now: number; readonly nodes: readonly MirrorAgentNode[] };

/** Most nodes one answer carries; the newest roots come first. */
export const MIRROR_MAX_AGENT_NODES = 300;
export const MIRROR_AGENT_STEP_CHARS = 140;
