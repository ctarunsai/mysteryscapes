import type { AdProvider, InterstitialPlacement, RewardedOutcome, RewardedPlacement } from "./types";
import { loadAdStats, pacingAllows, saveAdStats } from "./pacing";

/**
 * Ad policy, independent of the network:
 *  - interstitials ONLY between rooms, never while a puzzle run is active, never in a new profile's first rooms,
 *    and at most one per MIN_INTERSTITIAL_GAP_MS (game-core AD_RULES, persisted per device);
 *  - rewarded ads only when the player explicitly asks (hint / bonus coins);
 *  - game audio/input paused while an ad shows (onAdStart/onAdEnd hooks).
 */
export class AdManager {
  private gameplayActive = false;
  private lastInterstitialAt = -Infinity;
  private busy = false;
  onAdStart: () => void = () => {};
  onAdEnd: () => void = () => {};
  readonly log: string[] = [];

  constructor(
    readonly provider: AdProvider,
    private cooldownMs: number,
    private now: () => number = () => Date.now(),
    private firstRoomsFree = 2,
  ) {}

  async init(): Promise<void> {
    try {
      await this.provider.init();
    } catch (e) {
      this.log.push(`init failed: ${String(e)}`);
    }
  }

  setGameplay(active: boolean): void {
    if (active === this.gameplayActive) return;
    this.gameplayActive = active;
    if (active) this.provider.gameplayStart?.();
    else this.provider.gameplayStop?.();
  }

  get isGameplayActive(): boolean {
    return this.gameplayActive;
  }

  canShowInterstitial(): boolean {
    return (
      !this.gameplayActive &&
      !this.busy &&
      this.provider.isReady() &&
      this.now() - this.lastInterstitialAt >= this.cooldownMs &&
      pacingAllows(this.now(), { MIN_INTERSTITIAL_GAP_MS: this.cooldownMs, NO_INTERSTITIAL_FIRST_ROOMS: this.firstRoomsFree })
    );
  }

  async interstitial(placement: InterstitialPlacement): Promise<boolean> {
    if (!this.canShowInterstitial()) {
      this.log.push(`interstitial ${placement}: skipped (gameplay=${this.gameplayActive}, busy=${this.busy}, rooms=${loadAdStats().roomsFinished})`);
      return false;
    }
    this.busy = true;
    this.onAdStart();
    try {
      const shown = await this.provider.showInterstitial(placement);
      if (shown) {
        this.lastInterstitialAt = this.now();
        saveAdStats({ ...loadAdStats(), lastInterstitialAt: this.now() });
      }
      this.log.push(`interstitial ${placement}: ${shown ? "shown" : "not shown"}`);
      return shown;
    } catch {
      return false;
    } finally {
      this.busy = false;
      this.onAdEnd();
    }
  }

  canShowRewarded(): boolean {
    return !this.busy && this.provider.isReady();
  }

  async rewarded(placement: RewardedPlacement): Promise<RewardedOutcome> {
    if (!this.canShowRewarded()) return "unavailable";
    this.busy = true;
    this.onAdStart();
    try {
      const r = await this.provider.showRewarded(placement);
      this.log.push(`rewarded ${placement}: ${r}`);
      return r;
    } catch {
      return "unavailable";
    } finally {
      this.busy = false;
      this.onAdEnd();
    }
  }
}
