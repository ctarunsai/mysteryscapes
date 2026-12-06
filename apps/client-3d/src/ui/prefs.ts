/** Player preferences (A5 accessibility) and between-room stats (A10 ad pacing), persisted locally. */
export interface Prefs {
  textScale: 1 | 1.15 | 1.3;
  reducedMotion: boolean;
  lookSensitivity: number; // 0.5..2
  invertY: boolean;
  toggleInteract: boolean; // E opens AND closes a close-up (instead of Esc only)
  autoLowGraphics: boolean; // A6: drop to low when the frame rate stays under 30 fps
  tutorialDone: boolean;
  /** Round 2 juice pack: sound + music volume (0..1) and vibration on phones. */
  volume: number;
  music: number;
  haptics: boolean;
}

const KEY = "mysteryscapes3d.prefs.v1";
export const DEFAULT_PREFS: Prefs = {
  textScale: 1,
  reducedMotion: typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches,
  lookSensitivity: 1,
  invertY: false,
  toggleInteract: true,
  autoLowGraphics: true,
  tutorialDone: false,
  volume: 0.8,
  music: 0.45,
  haptics: true,
};

export function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return sanitizePrefs(JSON.parse(raw));
  } catch {
    /* ignore */
  }
  return { ...DEFAULT_PREFS };
}

export function sanitizePrefs(p: Partial<Prefs> | null | undefined): Prefs {
  const o = { ...DEFAULT_PREFS, ...(p ?? {}) };
  return {
    textScale: ([1, 1.15, 1.3] as const).includes(o.textScale) ? o.textScale : 1,
    reducedMotion: !!o.reducedMotion,
    lookSensitivity: Number.isFinite(o.lookSensitivity) ? Math.min(2, Math.max(0.5, o.lookSensitivity)) : 1,
    invertY: !!o.invertY,
    toggleInteract: o.toggleInteract !== false,
    autoLowGraphics: o.autoLowGraphics !== false,
    tutorialDone: !!o.tutorialDone,
    volume: Number.isFinite(o.volume) ? Math.min(1, Math.max(0, o.volume)) : 0.8,
    music: Number.isFinite(o.music) ? Math.min(1, Math.max(0, o.music)) : 0.45,
    haptics: o.haptics !== false,
  };
}

export function savePrefs(p: Prefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* private mode */
  }
}

export function applyPrefsToDocument(p: Prefs): void {
  const d = document.documentElement;
  d.style.setProperty("--text-scale", String(p.textScale));
  d.classList.toggle("reduced-motion", p.reducedMotion);
}

/* ---------- A10: ad pacing guard ---------- */
import { AD_RULES, canShowInterstitial, type AdStats } from "@mysteryscapes/game-core";
export type { AdStats };
const ADKEY = "mysteryscapes3d.adstats.v1";
export const AD_MIN_ROOMS = AD_RULES.NO_INTERSTITIAL_FIRST_ROOMS;
export const AD_MIN_GAP_MS = AD_RULES.MIN_INTERSTITIAL_GAP_MS;

/** Pure gate (shared with the 2D client): only between rooms (caller), never in the first two rooms, ≥ 5 min apart. */
export { canShowInterstitial };

export function loadAdStats(): AdStats {
  try {
    const s = JSON.parse(localStorage.getItem(ADKEY) ?? "null") as Partial<AdStats> | null;
    return { roomsFinished: Number(s?.roomsFinished) || 0, lastInterstitialAt: Number(s?.lastInterstitialAt) || 0 };
  } catch {
    return { roomsFinished: 0, lastInterstitialAt: 0 };
  }
}
export function saveAdStats(s: AdStats): void {
  try {
    localStorage.setItem(ADKEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

/* ---------- A6: sustained low frame-rate detector ---------- */
/** Feed one fps sample per second; returns true once fps stayed below `threshold` for `seconds` consecutive samples. */
export class LowFpsWatch {
  private below = 0;
  fired = false;
  constructor(private threshold = 30, private seconds = 3) {}
  sample(fps: number): boolean {
    if (this.fired) return false;
    this.below = fps > 0 && fps < this.threshold ? this.below + 1 : 0;
    if (this.below >= this.seconds) {
      this.fired = true;
      return true;
    }
    return false;
  }
  reset(): void {
    this.below = 0;
    this.fired = false;
  }
}
