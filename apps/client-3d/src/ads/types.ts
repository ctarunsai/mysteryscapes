export type RewardedPlacement = "hint_boost" | "bonus_coins";
export type InterstitialPlacement = "between_rooms";
export type RewardedOutcome = "rewarded" | "skipped" | "unavailable";

/** Every ad network adapter implements this. Keep adapters thin; policy lives in AdManager. */
export interface AdProvider {
  readonly name: string;
  init(): Promise<void>;
  isReady(): boolean;
  showRewarded(placement: RewardedPlacement): Promise<RewardedOutcome>;
  showInterstitial(placement: InterstitialPlacement): Promise<boolean>; // true if an ad was shown
  gameplayStart?(): void; // portals (Poki/CrazyGames) want to know when real gameplay happens
  gameplayStop?(): void;
}

export function loadScript(src: string, attrs: Record<string, string> = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    for (const [k, v] of Object.entries(attrs)) s.setAttribute(k, v);
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(s);
  });
}
