/**
 * Reliability: POST /api/errors (automatic client error reports). Stored next to feedback as kind "error"
 * (admin-readable with the same ADMIN_TOKEN: GET /api/errors or GET /api/feedback?kind=error).
 * No PII: no guest id, names, chat or room codes are stored; texts are scrubbed again server-side.
 */
import { ERROR_MAX_MESSAGE, ERROR_MAX_STACK, ERROR_SOURCES, scrubPII, type ClientErrorInfo, type ErrorSource, type FeedbackEntry } from "@mysteryscapes/game-core";
import { RateLimiter } from "./security";
import { stripText, type FeedbackStore } from "./feedback";

export const ERRORS_MAX_BODY = 4096;
const ID = /^[a-z0-9_-]{1,40}$/i;

export type ErrorValidation = { ok: true; value: Omit<FeedbackEntry, "id" | "at"> } | { ok: false; error: string };

export function validateClientError(body: unknown): ErrorValidation {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Expected a JSON object" };
  const b = body as Record<string, unknown>;
  if (b.client !== "2d" && b.client !== "3d") return { ok: false, error: "client must be 2d or 3d" };
  if (!ERROR_SOURCES.includes(b.source as ErrorSource)) return { ok: false, error: `source must be one of ${ERROR_SOURCES.join(", ")}` };
  const message = scrubPII(stripText(b.message, ERROR_MAX_MESSAGE));
  if (!message) return { ok: false, error: "message is required" };
  const info: ClientErrorInfo = { source: b.source as ErrorSource, message };
  const stack = scrubPII(stripText(b.stack, ERROR_MAX_STACK));
  if (stack) info.stack = stack;
  const count = Number(b.count);
  if (Number.isInteger(count) && count > 1) info.count = Math.min(count, 10_000);
  if (typeof b.release === "string" && /^[a-z0-9._-]{1,40}$/i.test(b.release)) info.release = b.release;
  if (typeof b.phase === "string" && /^[a-z_]{1,20}$/.test(b.phase)) info.phase = b.phase;
  const out: Omit<FeedbackEntry, "id" | "at"> = { kind: "error", client: b.client, text: `[${info.source}] ${message}`.slice(0, 1000), error: info };
  if (typeof b.roomId === "string" && ID.test(b.roomId)) out.roomId = b.roomId;
  if (Number.isInteger(b.protocolVersion) && (b.protocolVersion as number) >= 0 && (b.protocolVersion as number) < 1000) out.protocolVersion = b.protocolVersion as number;
  const ua = stripText(b.userAgent, 300);
  if (ua) out.userAgent = ua;
  if (typeof b.viewport === "string" && /^\d{2,5}x\d{2,5}$/.test(b.viewport)) out.viewport = b.viewport;
  return { ok: true, value: out };
}

/** Error-report limits: per IP 10/min + 150/day (clients also dedupe and cap themselves at 8 per page load). */
export function errorLimiters() {
  return [new RateLimiter(10, 60_000), new RateLimiter(150, 86_400_000)];
}

export async function acceptClientError(
  body: unknown,
  ctx: { ip: string; now: number; store: FeedbackStore; limiters: ReturnType<typeof errorLimiters>; id: string },
): Promise<{ status: number; body: Record<string, unknown>; retryAfter?: number }> {
  const v = validateClientError(body);
  if (!v.ok) return { status: 400, body: { error: v.error } };
  for (const l of ctx.limiters) if (!l.take(ctx.ip, ctx.now)) return { status: 429, body: { error: "rate limited" }, retryAfter: l.retryAfterSeconds(ctx.ip, ctx.now) };
  const entry: FeedbackEntry = { id: ctx.id, at: ctx.now, ...v.value };
  await ctx.store.add(entry);
  return { status: 201, body: { ok: true, id: entry.id } };
}
