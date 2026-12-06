import { AD_RULES, canShowInterstitial, type AdStats } from "@mysteryscapes/game-core";

/** Per-profile ad pacing stats, kept on this device (no accounts yet). */
const KEY = "mysteryscapes.adpacing.v1";

export function loadAdStats(): AdStats {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as AdStats | null;
    if (s && typeof s.roomsFinished === "number") return { roomsFinished: s.roomsFinished, lastInterstitialAt: s.lastInterstitialAt || 0 };
  } catch {
    /* ignore */
  }
  return { roomsFinished: 0, lastInterstitialAt: 0 };
}

export function saveAdStats(s: AdStats): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* private mode */
  }
}

export function noteRoomFinished(): void {
  const s = loadAdStats();
  saveAdStats({ ...s, roomsFinished: s.roomsFinished + 1 });
}

/** The single interstitial gate used by both clients. Rules can be relaxed for tests via URL params. */
export function pacingAllows(now: number, rules: { MIN_INTERSTITIAL_GAP_MS: number; NO_INTERSTITIAL_FIRST_ROOMS: number } = AD_RULES): boolean {
  return canShowInterstitial(loadAdStats(), now, rules);
}
