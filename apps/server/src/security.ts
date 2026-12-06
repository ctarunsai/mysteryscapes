/** Small, transport-agnostic helpers shared by the Node server and the Cloudflare Worker. */

/** Fixed-window-ish token bucket keyed by client (IP). In-memory: per process / per Worker isolate (best effort). */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    readonly limit: number,
    readonly windowMs: number,
    private maxKeys = 10_000,
  ) {}
  /** Returns true when the call is allowed (and records it). */
  take(key: string, now: number): boolean {
    const arr = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (arr.length >= this.limit) {
      this.hits.set(key, arr);
      return false;
    }
    arr.push(now);
    this.hits.set(key, arr);
    if (this.hits.size > this.maxKeys) {
      // drop the oldest keys so a flood of spoofed keys can't grow memory without bound
      for (const k of [...this.hits.keys()].slice(0, this.hits.size - this.maxKeys)) this.hits.delete(k);
    }
    return true;
  }
  retryAfterSeconds(key: string, now: number): number {
    const arr = this.hits.get(key) ?? [];
    if (arr.length < this.limit) return 0;
    return Math.max(1, Math.ceil((this.windowMs - (now - arr[0])) / 1000));
  }
}

/** Room creation limits per client (defaults: 6 per minute and 30 per hour). */
export function roomCreationLimiters(perMinute = 6, perHour = 30): RateLimiter[] {
  return [new RateLimiter(perMinute, 60_000), new RateLimiter(perHour, 3_600_000)];
}

export function takeAll(limiters: RateLimiter[], key: string, now: number): { ok: boolean; retryAfter: number } {
  for (const l of limiters) {
    if (!l.take(key, now)) return { ok: false, retryAfter: l.retryAfterSeconds(key, now) };
  }
  return { ok: true, retryAfter: 0 };
}

/**
 * ALLOWED_ORIGIN: "*" (default, dev) or a comma-separated list such as
 * "https://mysteryscapes.pages.dev,https://mysteryscapes.example.com".
 */
export function parseAllowedOrigins(raw: string | undefined | null): string[] | "*" {
  const v = (raw ?? "*").trim();
  if (!v || v === "*") return "*";
  return v
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

/** Is a browser Origin allowed? Same-origin requests (origin === host origin) are always allowed. */
export function originAllowed(allowed: string[] | "*", origin: string | null | undefined, selfOrigin?: string): boolean {
  if (allowed === "*") return true;
  if (!origin) return false; // browsers always send Origin on WebSocket upgrades; scripts without one are refused
  const o = origin.replace(/\/+$/, "");
  if (selfOrigin && o === selfOrigin) return true;
  return allowed.includes(o);
}

/** Value for Access-Control-Allow-Origin. */
export function corsOrigin(allowed: string[] | "*", origin: string | null | undefined): string {
  if (allowed === "*") return "*";
  const o = (origin ?? "").replace(/\/+$/, "");
  return allowed.includes(o) ? o : allowed[0];
}
