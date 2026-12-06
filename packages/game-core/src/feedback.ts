/**
 * Player feedback to the developers (POST /api/feedback). Shared by the 2D and 3D clients and the server.
 * Never include the run seed: only a short one-way hash of it, so a report can be grouped without leaking answers.
 */
/** "report" entries are written by the server only (player reports from the in-game Report button). */
export type FeedbackKind = "rating" | "bug" | "idea" | "report" | "error";
/** Kinds a client may POST to /api/feedback. */
export const FEEDBACK_KINDS: readonly FeedbackKind[] = ["rating", "bug", "idea"];
export const FEEDBACK_MAX_TEXT = 1000;

export interface FeedbackPayload {
  kind: FeedbackKind;
  stars?: 1 | 2 | 3 | 4 | 5;
  text?: string; // <= 1000 chars, plain text (HTML is stripped server-side)
  roomId?: string;
  levelId?: string;
  /** Short hex hash of the run id (never the seed). */
  runSeedHash?: string;
  protocolVersion?: number;
  client: "2d" | "3d" | "server";
  userAgent?: string;
  viewport?: string; // "1600x960"
  contact?: string; // optional email
  /** Random per-device guest id (rate limiting only; stored hashed). */
  guestId?: string;
}

/** Stored record (what GET /api/feedback returns). */
export interface FeedbackEntry extends Omit<FeedbackPayload, "guestId"> {
  id: string;
  at: number;
  guestHash?: string;
  /** kind "report": who was reported, from which room, and their recent (already filtered) chat lines. */
  report?: { roomCode: string; reporterName: string; targetName: string; targetProfileHash: string; lines: string[] };
  /** kind "error": automatic client error report (POST /api/errors). Scrubbed of PII; no guest id, no names, no chat. */
  error?: ClientErrorInfo;
}

/** Reliability: where an automatic client error came from. */
export const ERROR_SOURCES = ["error", "rejection", "webgl", "ws", "load", "render"] as const;
export type ErrorSource = (typeof ERROR_SOURCES)[number];
export const ERROR_MAX_MESSAGE = 300;
export const ERROR_MAX_STACK = 1500;
export interface ClientErrorInfo {
  source: ErrorSource;
  message: string;
  stack?: string;
  /** How many times this same error happened in this session before it was sent (client-side dedupe). */
  count?: number;
  /** Build id of the client (short git sha or "dev"). */
  release?: string;
  /** Game phase when it happened: menu, lobby, playing, results. */
  phase?: string;
}
/** POST /api/errors body. */
export interface ClientErrorPayload extends ClientErrorInfo {
  client: "2d" | "3d";
  roomId?: string;
  protocolVersion?: number;
  userAgent?: string;
  viewport?: string;
}

/**
 * Strip anything that could identify a person from an error text: emails, phone-like digit runs, long tokens/ids,
 * URL query strings and fragments (invite links carry room codes and tokens), and 5-char room codes.
 */
export function scrubPII(text: string): string {
  return String(text ?? "")
    .replace(/[^\s@<>"'()]{1,64}@[^\s@<>"'()]{1,190}\.[a-z]{2,24}/gi, "[email]")
    .replace(/(https?:\/\/[^\s?#"')]*)[?#][^\s"')]*/gi, "$1")
    .replace(/[A-Za-z0-9_-]{20,}/g, (m) => (/\d/.test(m) ? "[id]" : m))
    .replace(/\+?\d[\d\s().-]{7,}\d/g, "[number]")
    .replace(/\b(?=[A-Z0-9]{5}\b)(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{5}\b/g, "[code]");
}

/** Store a player report next to normal feedback (GET /api/feedback?kind=report). */
export function reportToFeedback(r: { roomCode: string; reporterName: string; targetName: string; targetProfileHash: string; reason: string; lines: string[]; at: number }, id: string): FeedbackEntry {
  return {
    id,
    at: r.at,
    kind: "report",
    client: "server",
    text: r.reason || "(no reason given)",
    report: { roomCode: r.roomCode, reporterName: r.reporterName, targetName: r.targetName, targetProfileHash: r.targetProfileHash, lines: r.lines },
  };
}

/** FNV-1a 32-bit hex: a short, one-way-enough tag for grouping reports by run. */
export function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
