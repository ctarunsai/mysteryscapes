/**
 * Stub adapters for real ad networks. They lazy-load the vendor SDK only when selected via VITE_AD_PROVIDER.
 * No account IDs are hard-coded. Verify against each vendor's current docs before going live.
 */
import { loadScript, type AdProvider, type InterstitialPlacement, type RewardedOutcome, type RewardedPlacement } from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyWin = Window & { CrazyGames?: any; PokiSDK?: any; adsbygoogle?: any[]; adBreak?: (o: any) => void; adConfig?: (o: any) => void };
const w = window as AnyWin;

/** CrazyGames HTML5 SDK v3 – https://docs.crazygames.com/ */
export class CrazyGamesAdProvider implements AdProvider {
  readonly name = "crazygames";
  private ready = false;
  async init() {
    await loadScript("https://sdk.crazygames.com/crazygames-sdk-v3.js");
    await w.CrazyGames.SDK.init();
    this.ready = true;
  }
  isReady() {
    return this.ready;
  }
  private request(type: "rewarded" | "midgame"): Promise<boolean> {
    return new Promise((resolve) => {
      w.CrazyGames.SDK.ad.requestAd(type, { adFinished: () => resolve(true), adError: () => resolve(false), adStarted: () => {} });
    });
  }
  async showRewarded(_p: RewardedPlacement): Promise<RewardedOutcome> {
    return (await this.request("rewarded")) ? "rewarded" : "skipped";
  }
  showInterstitial(_p: InterstitialPlacement) {
    return this.request("midgame");
  }
  gameplayStart() {
    w.CrazyGames?.SDK?.game?.gameplayStart?.();
  }
  gameplayStop() {
    w.CrazyGames?.SDK?.game?.gameplayStop?.();
  }
}

/** Poki SDK v2 – https://sdk.poki.com/ */
export class PokiAdProvider implements AdProvider {
  readonly name = "poki";
  private ready = false;
  async init() {
    await loadScript("https://game-cdn.poki.com/scripts/v2/poki-sdk.js");
    await w.PokiSDK.init();
    w.PokiSDK.gameLoadingFinished?.();
    this.ready = true;
  }
  isReady() {
    return this.ready;
  }
  async showRewarded(_p: RewardedPlacement): Promise<RewardedOutcome> {
    return (await w.PokiSDK.rewardedBreak()) ? "rewarded" : "skipped";
  }
  async showInterstitial(_p: InterstitialPlacement) {
    await w.PokiSDK.commercialBreak();
    return true;
  }
  gameplayStart() {
    w.PokiSDK?.gameplayStart?.();
  }
  gameplayStop() {
    w.PokiSDK?.gameplayStop?.();
  }
}

/** Google AdSense for Games / H5 Ad Placement API – https://developers.google.com/ad-placement */
export class AdSenseH5AdProvider implements AdProvider {
  readonly name = "adsense";
  private ready = false;
  constructor(private client: string, private testMode = true) {}
  async init() {
    if (!this.client) throw new Error("VITE_ADSENSE_CLIENT (ca-pub-…) not set");
    const attrs: Record<string, string> = { "data-ad-client": this.client, crossorigin: "anonymous" };
    if (this.testMode) attrs["data-adbreak-test"] = "on";
    await loadScript(`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(this.client)}`, attrs);
    w.adsbygoogle = w.adsbygoogle || [];
    w.adBreak = w.adConfig = (o: unknown) => w.adsbygoogle!.push(o);
    w.adConfig({ preloadAdBreaks: "on", sound: "on" });
    this.ready = true;
  }
  isReady() {
    return this.ready;
  }
  showRewarded(placement: RewardedPlacement): Promise<RewardedOutcome> {
    return new Promise((resolve) => {
      let outcome: RewardedOutcome = "unavailable";
      w.adBreak!({
        type: "reward",
        name: placement,
        beforeReward: (showAdFn: () => void) => showAdFn(),
        adDismissed: () => (outcome = "skipped"),
        adViewed: () => (outcome = "rewarded"),
        adBreakDone: () => resolve(outcome),
      });
    });
  }
  showInterstitial(placement: InterstitialPlacement): Promise<boolean> {
    return new Promise((resolve) => {
      w.adBreak!({ type: "next", name: placement, adBreakDone: (info: { breakStatus?: string }) => resolve(info?.breakStatus === "viewed") });
    });
  }
}
