/**
 * POST /api/feedback validation + storage, transport-agnostic (Node dev server and Cloudflare Worker share it).
 * Plain text only: HTML tags and control characters are stripped, lengths are capped, unknown fields dropped.
 */
import { FEEDBACK_KINDS, FEEDBACK_MAX_TEXT, type FeedbackEntry, type FeedbackPayload } from "@mysteryscapes/game-core";
import { RateLimiter } from "./security";

export const FEEDBACK_MAX_BODY = 4096;

export function stripText(raw: unknown, max: number): string {
  return String(raw ?? "")
    .replace(/<[^>]*>?/g, "") // tags (and a dangling "<...")
    .replace(/[<>]/g, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .slice(0, max);
}

const EMAIL = /^[^\s@<>]{1,64}@[^\s@<>]{1,190}\.[a-z]{2,24}$/i;
const ID = /^[a-z0-9_-]{1,40}$/i;

export type FeedbackValidation = { ok: true; value: Omit<FeedbackEntry, "id" | "at" | "guestHash">; guestId?: string } | { ok: false; error: string };

export function validateFeedback(body: unknown): FeedbackValidation {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Expected a JSON object" };
  const b = body as Record<string, unknown>;
  if (!FEEDBACK_KINDS.includes(b.kind as FeedbackPayload["kind"])) return { ok: false, error: "kind must be rating, bug or idea" };
  if (b.client !== "2d" && b.client !== "3d") return { ok: false, error: "client must be 2d or 3d" };
  if (typeof b.text === "string" && b.text.length > FEEDBACK_MAX_TEXT) return { ok: false, error: `text is limited to ${FEEDBACK_MAX_TEXT} characters` };
  const out: Omit<FeedbackEntry, "id" | "at" | "guestHash"> = { kind: b.kind as FeedbackPayload["kind"], client: b.client };
  if (b.stars !== undefined && b.stars !== null) {
    const s = Number(b.stars);
    if (!Number.isInteger(s) || s < 1 || s > 5) return { ok: false, error: "stars must be 1-5" };
    out.stars = s as 1 | 2 | 3 | 4 | 5;
  }
  const text = stripText(b.text, FEEDBACK_MAX_TEXT);
  if (text) out.text = text;
  if (out.kind === "rating" && out.stars === undefined) return { ok: false, error: "a rating needs stars" };
  if (out.kind !== "rating" && !text) return { ok: false, error: "please describe the bug or idea" };
  for (const k of ["roomId", "levelId"] as const) if (typeof b[k] === "string" && ID.test(b[k] as string)) out[k] = b[k] as string;
  if (typeof b.runSeedHash === "string" && /^[0-9a-f]{4,16}$/i.test(b.runSeedHash)) out.runSeedHash = b.runSeedHash.toLowerCase();
  if (Number.isInteger(b.protocolVersion) && (b.protocolVersion as number) >= 0 && (b.protocolVersion as number) < 1000) out.protocolVersion = b.protocolVersion as number;
  const ua = stripText(b.userAgent, 300);
  if (ua) out.userAgent = ua;
  if (typeof b.viewport === "string" && /^\d{2,5}x\d{2,5}$/.test(b.viewport)) out.viewport = b.viewport;
  if (typeof b.contact === "string" && b.contact.trim()) {
    const c = b.contact.trim();
    if (!EMAIL.test(c)) return { ok: false, error: "contact must be an email address (or leave it empty)" };
    out.contact = c;
  }
  const guestId = typeof b.guestId === "string" && /^[A-Za-z0-9_-]{6,64}$/.test(b.guestId) ? b.guestId : undefined;
  return { ok: true, value: out, guestId };
}

/** Feedback limits: per IP 5/min + 40/day, per guest 3/min + 20/day. */
export function feedbackLimiters() {
  return {
    ip: [new RateLimiter(5, 60_000), new RateLimiter(40, 86_400_000)],
    guest: [new RateLimiter(3, 60_000), new RateLimiter(20, 86_400_000)],
  };
}

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time-ish token check for the admin endpoint ("Authorization: Bearer <ADMIN_TOKEN>"). No token configured = endpoint disabled. */
export function adminAuthorized(header: string | null | undefined, token: string | undefined): boolean {
  if (!token || token.length < 16) return false;
  const got = (header ?? "").replace(/^Bearer\s+/i, "");
  if (got.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i++) diff |= got.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

export interface FeedbackStore {
  add(e: FeedbackEntry): Promise<void>;
  list(opts: { limit: number; since?: number; kind?: string }): Promise<FeedbackEntry[]>;
  /** Admin clean-up (e.g. live-test probes). */
  remove(id: string): Promise<boolean>;
}

export class MemoryFeedbackStore implements FeedbackStore {
  readonly items: FeedbackEntry[] = [];
  constructor(private cap = 5000) {}
  async add(e: FeedbackEntry): Promise<void> {
    this.items.push(e);
    if (this.items.length > this.cap) this.items.splice(0, this.items.length - this.cap);
  }
  async remove(id: string): Promise<boolean> {
    const i = this.items.findIndex((e) => e.id === id);
    if (i < 0) return false;
    this.items.splice(i, 1);
    return true;
  }
  async list(o: { limit: number; since?: number; kind?: string }): Promise<FeedbackEntry[]> {
    return this.items
      .filter((e) => (!o.since || e.at > o.since) && (!o.kind || e.kind === o.kind))
      .slice(-o.limit)
      .reverse();
  }
}

/** Shared request flow used by both servers once the body has been read. */
export async function acceptFeedback(
  body: unknown,
  ctx: { ip: string; now: number; store: FeedbackStore; limiters: ReturnType<typeof feedbackLimiters>; id: string },
): Promise<{ status: number; body: Record<string, unknown>; retryAfter?: number }> {
  const v = validateFeedback(body);
  if (!v.ok) return { status: 400, body: { error: v.error } };
  for (const l of ctx.limiters.ip)
    if (!l.take(ctx.ip, ctx.now)) return { status: 429, body: { error: "Thanks! That's a lot of feedback at once, please try again later." }, retryAfter: l.retryAfterSeconds(ctx.ip, ctx.now) };
  const guestHash = v.guestId ? (await sha256Hex(`mysteryscapes-feedback|${v.guestId}`)).slice(0, 16) : undefined;
  if (guestHash)
    for (const l of ctx.limiters.guest)
      if (!l.take(guestHash, ctx.now)) return { status: 429, body: { error: "Thanks! That's a lot of feedback at once, please try again later." }, retryAfter: l.retryAfterSeconds(guestHash, ctx.now) };
  const entry: FeedbackEntry = { id: ctx.id, at: ctx.now, ...v.value, ...(guestHash ? { guestHash } : {}) };
  await ctx.store.add(entry);
  return { status: 201, body: { ok: true, id: entry.id } };
}
