/**
 * Player feedback to the developers. Shape of the shared endpoint (owned by the shared server code):
 * POST /api/feedback {kind, stars?, text<=1000, roomId?, levelId?, runSeedHash?, protocolVersion, client:"3d",
 * userAgent, viewport, contact?}. If the endpoint is missing (older server) the report is kept locally and retried.
 */
import { PROTOCOL_VERSION } from "@mysteryscapes/game-core";

export type FeedbackKind = "rating" | "bug" | "idea";
export interface FeedbackInput {
  kind: FeedbackKind;
  stars?: number;
  text?: string;
  roomId?: string;
  levelId?: string;
  runSeedHash?: string;
  contact?: string;
}
export interface FeedbackPayload extends FeedbackInput {
  text: string;
  protocolVersion: number;
  client: "3d";
  userAgent: string;
  viewport: string;
}

export const FEEDBACK_MAX = 1000;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const PENDING = "mysteryscapes3d.feedback.pending";

export function buildFeedback(i: FeedbackInput, env: { userAgent: string; viewport: string }): FeedbackPayload {
  const p: FeedbackPayload = {
    kind: i.kind,
    text: (i.text ?? "").trim().slice(0, FEEDBACK_MAX),
    protocolVersion: PROTOCOL_VERSION,
    client: "3d",
    userAgent: env.userAgent.slice(0, 300),
    viewport: env.viewport,
  };
  if (i.kind === "rating" && i.stars) p.stars = Math.max(1, Math.min(5, Math.round(i.stars)));
  for (const k of ["roomId", "levelId", "runSeedHash"] as const) if (i[k]) p[k] = String(i[k]).slice(0, 80);
  const c = i.contact?.trim();
  if (c && EMAIL.test(c)) p.contact = c;
  return p;
}

/** Short non-reversible tag for a run (lets the developer group reports without exposing the seed/run id). */
export function runSeedHash(runId: string): string {
  let h = 2166136261;
  for (let i = 0; i < runId.length; i++) h = Math.imul(h ^ runId.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

async function post(p: FeedbackPayload): Promise<boolean> {
  try {
    const { apiUrl } = await import("../config"); // lazy: config reads location (keeps this module testable in node)
    const r = await fetch(apiUrl("/api/feedback"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(p) });
    return r.ok;
  } catch {
    return false;
  }
}

function pending(): FeedbackPayload[] {
  try {
    return (JSON.parse(localStorage.getItem(PENDING) ?? "[]") as FeedbackPayload[]).slice(-10);
  } catch {
    return [];
  }
}

/** Sends now; on failure keeps it (max 10) for the next attempt. Resolves true when delivered. */
export async function sendFeedback(i: FeedbackInput): Promise<boolean> {
  const p = buildFeedback(i, { userAgent: navigator.userAgent, viewport: `${innerWidth}x${innerHeight}@${devicePixelRatio || 1}` });
  const ok = await post(p);
  const queue = pending();
  if (!ok) queue.push(p);
  const left: FeedbackPayload[] = [];
  if (ok) for (const q of queue) if (!(await post(q))) left.push(q);
  try {
    localStorage.setItem(PENDING, JSON.stringify(ok ? left : queue.slice(-10)));
  } catch {
    /* ignore */
  }
  return ok;
}
