/**
 * Player feedback to the developers (POST /api/feedback). Shared by the 2D and 3D clients and the server.
 * Never include the run seed: only a short one-way hash of it, so a report can be grouped without leaking answers.
 */
/** "report" entries are written by the server only (player reports from the in-game Report button). */
export type FeedbackKind = "rating" | "bug" | "idea" | "report";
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
