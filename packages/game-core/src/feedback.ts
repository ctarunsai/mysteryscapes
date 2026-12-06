/**
 * Player feedback to the developers (POST /api/feedback). Shared by the 2D and 3D clients and the server.
 * Never include the run seed: only a short one-way hash of it, so a report can be grouped without leaking answers.
 */
export type FeedbackKind = "rating" | "bug" | "idea";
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
  client: "2d" | "3d";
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
