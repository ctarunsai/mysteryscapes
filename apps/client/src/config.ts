/** Where the room server lives. Empty = same origin (local single-port server or Vite proxy). */
const RAW = (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim() ?? "";
export const SERVER_HTTP = RAW.replace(/\/$/, "");

export function wsUrl(code: string): string {
  if (SERVER_HTTP) return SERVER_HTTP.replace(/^http/, "ws") + `/ws/${code}`;
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}/ws/${code}`;
}

export function apiUrl(path: string): string {
  return `${SERVER_HTTP}${path}`;
}

const params = new URLSearchParams(location.search);

export type AdProviderName = "dev" | "none" | "crazygames" | "poki" | "adsense";
/**
 * VITE_AD_PROVIDER at build time; `?ads=` overrides for testing. Player (production) builds default to "none" so the
 * striped dev placeholder never shows to real players; the dev placeholder is the default only under `vite dev`.
 */
export const AD_PROVIDER = ((params.get("ads") ?? import.meta.env.VITE_AD_PROVIDER ?? (import.meta.env.DEV ? "dev" : "none")) as AdProviderName);
/** Dev mock ad length (ms). `?adms=500` speeds it up for tests. */
export const DEV_AD_MS = Number(params.get("adms") ?? 3000);
export const ADSENSE_CLIENT = (import.meta.env.VITE_ADSENSE_CLIENT as string | undefined) ?? "";
/** Ad pacing (game-core AD_RULES): >= 5 min between interstitials, none in a new profile's first 2 rooms. Params are test overrides. */
export const INTERSTITIAL_COOLDOWN_MS = Number(params.get("adcooldown") ?? 300_000);
export const INTERSTITIAL_FIRST_ROOMS = Number(params.get("adfirst") ?? 2);
export const INVITE_CODE = (params.get("room") ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 5);
