/**
 * Reliability: automatic client error reporting (POST /api/errors). Catches window errors, unhandled promise
 * rejections, WebGL context loss and WebSocket failures. Never sends names, chat, guest ids or room codes
 * (scrubPII runs here and again on the server). Dedupes by message and sends at most MAX_PER_LOAD reports.
 */
import { PROTOCOL_VERSION, scrubPII, type ClientErrorPayload, type ErrorSource } from "@mysteryscapes/game-core";
import { apiUrl } from "./config";

export const MAX_PER_LOAD = 8;
const RELEASE = ((import.meta.env.VITE_RELEASE as string | undefined) ?? "dev").slice(0, 12);

export interface ErrorContext {
  phase?: string;
  roomId?: string;
}

type Sender = (body: ClientErrorPayload) => void;

/** Pure-ish reporter core (unit-tested): dedupe, cap, scrub, then hand the payload to a sender. */
export class ErrorReporter {
  private seen = new Map<string, { count: number; sentAt: number }>();
  sent = 0;
  readonly log: ClientErrorPayload[] = [];
  context: () => ErrorContext = () => ({});
  constructor(
    private send: Sender,
    private env: () => { userAgent: string; viewport: string } = () => ({ userAgent: navigator.userAgent, viewport: `${innerWidth}x${innerHeight}` }),
    private now: () => number = () => Date.now(),
  ) {}

  report(source: ErrorSource, err: unknown, extra?: string): boolean {
    const e = err as { message?: unknown; stack?: unknown; reason?: unknown } | null;
    let message = typeof err === "string" ? err : String(e?.message ?? e?.reason ?? err ?? "unknown");
    if (extra) message = `${message} (${extra})`;
    message = scrubPII(message).slice(0, 300);
    if (!message || /ResizeObserver loop|Script error\.?$/i.test(message)) return false; // browser noise / opaque cross-origin
    const key = `${source}|${message}`;
    const prev = this.seen.get(key);
    const now = this.now();
    if (prev) {
      prev.count++;
      // same error again: resend only once more after 60 s, with the count
      if (now - prev.sentAt < 60_000 || prev.count > 50) return false;
    }
    if (this.sent >= MAX_PER_LOAD) return false;
    const stack = typeof e?.stack === "string" ? scrubPII(e.stack).slice(0, 1500) : undefined;
    const ctx = this.context();
    const env = this.env();
    const body: ClientErrorPayload = {
      client: "3d",
      source,
      message,
      ...(stack ? { stack } : {}),
      ...(prev ? { count: prev.count } : {}),
      release: RELEASE,
      ...(ctx.phase ? { phase: ctx.phase } : {}),
      ...(ctx.roomId ? { roomId: ctx.roomId } : {}),
      protocolVersion: PROTOCOL_VERSION,
      userAgent: env.userAgent.slice(0, 300),
      viewport: env.viewport,
    };
    this.seen.set(key, { count: prev?.count ?? 1, sentAt: now });
    this.sent++;
    this.log.push(body);
    try {
      this.send(body);
    } catch {
      /* never let reporting throw */
    }
    return true;
  }
}

function beacon(body: ClientErrorPayload): void {
  const url = apiUrl("/api/errors");
  const data = JSON.stringify(body);
  void fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: data, keepalive: true }).catch(() => {});
}

export const errors = new ErrorReporter(beacon);

/** Install global handlers once (main.ts). */
export function installErrorHandlers(): void {
  window.addEventListener("error", (ev) => {
    // resource load errors (img/script) bubble here without an Error object
    if (!(ev instanceof ErrorEvent)) return;
    errors.report("error", ev.error ?? ev.message, ev.filename ? `${scrubPII(ev.filename).split("/").pop()}:${ev.lineno}` : undefined);
  });
  window.addEventListener("unhandledrejection", (ev) => errors.report("rejection", ev.reason));
}
