import type { AdProvider } from "./types.js";

/** No-op ad provider for development. Always succeeds. */
export class NoopAdProvider implements AdProvider {
  showRewarded(_placement: string): Promise<boolean> {
    console.log(`[Ads/Noop] Rewarded ad requested at "${_placement}" — auto-granted`);
    return Promise.resolve(true);
  }

  showInterstitial(_placement: string): Promise<void> {
    console.log(`[Ads/Noop] Interstitial ad at "${_placement}" — skipped`);
    return Promise.resolve();
  }

  isAvailable(): boolean {
    return false;
  }
}

/**
 * Ad integration points.
 * Rewarded placements: "hint_boost", "bonus_coins"
 * Interstitial placements: "between_rooms" (never mid-puzzle)
 *
 * To plug in a real provider (CrazyGames, Poki, AdSense for Games):
 * 1. Implement AdProvider interface
 * 2. Register via setAdProvider()
 * 3. Configure via environment / build flag
 */
let activeProvider: AdProvider = new NoopAdProvider();

export function setAdProvider(provider: AdProvider): void {
  activeProvider = provider;
}

export function getAdProvider(): AdProvider {
  return activeProvider;
}

export type AdPlacement =
  | "hint_boost"
  | "bonus_coins"
  | "between_rooms";
