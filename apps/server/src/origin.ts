/**
 * Origin allow-list for the public API + WebSocket upgrade.
 * ALLOWED_ORIGIN is a comma-separated list; entries may be "*", an exact origin, or a wildcard host
 * such as "https://*.mysteryscapes.pages.dev" (Cloudflare Pages preview deployments).
 */
export function parseAllowList(raw: string | undefined): string[] {
  const list = (raw ?? "*")
    .split(",")
    .map((s) => s.trim().replace(/\/$/, ""))
    .filter(Boolean);
  return list.length ? list : ["*"];
}

export function isOriginAllowed(origin: string | null, allow: string[]): boolean {
  if (allow.includes("*")) return true;
  if (!origin) return true; // non-browser clients (no Origin header) are not a CSRF vector
  const o = origin.replace(/\/$/, "");
  return allow.some((a) => {
    if (a === o) return true;
    const m = a.match(/^(https?):\/\/\*\.(.+)$/);
    if (!m) return false;
    try {
      const u = new URL(o);
      return u.protocol === `${m[1]}:` && u.hostname.endsWith(`.${m[2]}`) && u.port === "";
    } catch {
      return false;
    }
  });
}

/** CORS headers: reflect the request origin when it is allowed. */
export function corsHeaders(origin: string | null, allow: string[]): Record<string, string> {
  const h: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
  if (allow.includes("*")) h["Access-Control-Allow-Origin"] = "*";
  else if (origin && isOriginAllowed(origin, allow)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}
