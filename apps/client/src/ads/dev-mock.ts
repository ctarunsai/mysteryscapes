import type { AdProvider, InterstitialPlacement, RewardedOutcome, RewardedPlacement } from "./types";

/** Visible placeholder ads for development and testing. No network calls, no real ads. */
export class DevMockAdProvider implements AdProvider {
  readonly name = "dev";
  constructor(private durationMs: number) {}
  async init(): Promise<void> {}
  isReady(): boolean {
    return true;
  }

  private overlay(kind: "rewarded" | "interstitial", placement: string): Promise<RewardedOutcome> {
    return new Promise((resolve) => {
      const el = document.createElement("div");
      el.className = "ad-overlay";
      el.dataset.testid = `ad-overlay-${kind}`;
      const box = document.createElement("div");
      box.className = "ad-box";
      const tag = document.createElement("div");
      tag.className = "ad-tag";
      tag.textContent = "Advertisement · dev placeholder";
      const title = document.createElement("div");
      title.className = "ad-title";
      title.textContent = kind === "rewarded" ? `Rewarded ad (${placement})` : "Interstitial ad (between rooms)";
      const body = document.createElement("div");
      body.className = "ad-body";
      body.textContent = "Your real ad (CrazyGames, Poki or AdSense) will appear here once ads are switched on.";
      const timer = document.createElement("div");
      timer.className = "ad-timer";
      const actions = document.createElement("div");
      actions.className = "ad-actions";
      const close = document.createElement("button");
      close.className = "btn ghost";
      close.dataset.testid = "ad-close";
      close.textContent = kind === "rewarded" ? "Close (no reward)" : "Skip";
      close.disabled = kind === "interstitial";
      const claim = document.createElement("button");
      claim.className = "btn primary";
      claim.dataset.testid = "ad-claim";
      claim.textContent = kind === "rewarded" ? "Claim reward" : "Continue";
      claim.disabled = true;
      actions.append(close, claim);
      box.append(tag, title, body, timer, actions);
      el.append(box);
      document.body.append(el);
      const end = Date.now() + this.durationMs;
      const done = (r: RewardedOutcome) => {
        clearInterval(iv);
        el.remove();
        resolve(r);
      };
      const iv = setInterval(() => {
        const left = Math.max(0, end - Date.now());
        timer.textContent = left > 0 ? `Ad ends in ${Math.ceil(left / 1000)}s` : "Ad finished";
        if (left === 0) {
          claim.disabled = false;
          close.disabled = false;
        }
      }, 100);
      close.onclick = () => done("skipped");
      claim.onclick = () => done("rewarded");
    });
  }

  showRewarded(placement: RewardedPlacement): Promise<RewardedOutcome> {
    return this.overlay("rewarded", placement);
  }
  async showInterstitial(placement: InterstitialPlacement): Promise<boolean> {
    await this.overlay("interstitial", placement);
    return true;
  }
}

/** Ads switched off entirely. Rewarded buttons are hidden by the UI when unavailable. */
export class NoAdsProvider implements AdProvider {
  readonly name = "none";
  async init(): Promise<void> {}
  isReady(): boolean {
    return false;
  }
  async showRewarded(): Promise<RewardedOutcome> {
    return "unavailable";
  }
  async showInterstitial(): Promise<boolean> {
    return false;
  }
}
