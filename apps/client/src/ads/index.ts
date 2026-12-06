import { AD_PROVIDER, ADSENSE_CLIENT, DEV_AD_MS, INTERSTITIAL_COOLDOWN_MS, INTERSTITIAL_FIRST_ROOMS, type AdProviderName } from "../config";
import { AdManager } from "./manager";
import { DevMockAdProvider, NoAdsProvider } from "./dev-mock";
import { AdSenseH5AdProvider, CrazyGamesAdProvider, PokiAdProvider } from "./portals";
import type { AdProvider } from "./types";

export function createAdProvider(name: AdProviderName): AdProvider {
  switch (name) {
    case "crazygames":
      return new CrazyGamesAdProvider();
    case "poki":
      return new PokiAdProvider();
    case "adsense":
      return new AdSenseH5AdProvider(ADSENSE_CLIENT, import.meta.env.DEV);
    case "none":
      return new NoAdsProvider();
    default:
      return new DevMockAdProvider(DEV_AD_MS);
  }
}

export function createAdManager(): AdManager {
  return new AdManager(createAdProvider(AD_PROVIDER), INTERSTITIAL_COOLDOWN_MS, () => Date.now(), INTERSTITIAL_FIRST_ROOMS);
}

export { AdManager };
export type { AdProvider };
