# Ads

The goal is to earn from ads **without ruining co-op play**. Ads are optional rewards or sit at natural breaks. They never interrupt a puzzle, and the game must work fully with ads off, unfilled, or blocked.

> **Status.** The **server side is implemented** in game-core (`room.ts`, `scoring.ts`): rewarded hint tokens (`hint` with `viaAd: true`, capped by `MAX_AD_HINTS = 2` per run) and rewarded bonus coins (`claim_bonus`, `ceil(coins × 0.5)`, once per player per escaped run). The client ad **config** exists (`apps/client/src/config.ts`). The adapters in `apps/client/src/ads/` were being written when this doc was drafted, so treat the interface below as the **contract for that work**. If the implementation differs, update this file in the same change.

## Placements

| Placement id | Type | When it may show | Reward / effect | Server message |
| --- | --- | --- | --- | --- |
| `hint_boost` | Rewarded (opt-in) | The player opens the hint panel and has no free hint tokens left (2 per run, `START_HINT_TOKENS`). Offered at most twice per run. | +1 hint token, spent immediately on the next hint tier | `{ type: "hint", viaAd: true }` |
| `bonus_coins` | Rewarded (opt-in) | Results screen after an escape | +50% of that run's coins for **that player** | `{ type: "claim_bonus" }` |
| `between_rooms` | Interstitial / midgame / commercial break | When leaving the **results screen** for the next room (after the host sends `next_room`), or when starting the next run from the lobby | none | none (client only) |

### Placement rules (hard rules, enforced in one place: the client `AdManager`)

1. **Never mid-puzzle.** No interstitial while `view.phase === "playing"`. Interstitials are only allowed on the `results → lobby` transition or right before the next `start`. `AdManager.showInterstitial()` must check the phase itself and silently do nothing during play, so no caller can get this wrong.
2. **Rewarded ads are always opt-in.** A button with a video icon, a clear "watch an ad to get X" label, and an equally visible "no thanks". Never auto-play one.
3. **Only reward on a completed ad.** Send the server message only after the provider reports the ad was viewed (`showRewarded()` resolved `true`). On an error, an unfilled ad, a dismissal, or an ad blocker: no reward, and show a gentle "no ad available right now, try later".
4. **Never chain ads.** One ad per reward, and no interstitial right after a rewarded ad (Poki and CrazyGames handle some of this timing, but don't rely on that).
5. **Frequency cap.** At most one interstitial per room transition, and never more often than `INTERSTITIAL_COOLDOWN_MS` (90 s by default in `config.ts`). Portals add their own caps (CrazyGames: at most one midgame every 3 minutes) and may skip a requested break; that's fine.
6. **Pause and mute only the local player.** In a team game, the room keeps going for teammates while one player watches a rewarded ad. Mute game audio and block input for that player while the ad plays, and restore both after it (including on error).
7. **The game must work with ads blocked or disabled.** Ad-blocked players can still play everything; rewarded buttons are hidden or disabled with a note, never left clickable with no effect.
8. **Keep the rewards cosmetic or convenience only.** No ad-only content, and no puzzle that needs an ad to solve.

> **Note on rewarded hints during play.** CrazyGames' rules say the rewarded request button "should not appear on an active gameplay screen", and that players should have a non-ad alternative (for example, buying the reward with coins). For the CrazyGames build: show the ad offer only inside the separate **hint panel** (a modal, not the room HUD), and consider adding a "buy a hint with coins" option. That needs a server rule; it isn't implemented yet. If QA still objects, turn off `hint_boost` for that build with config and keep only `bonus_coins` and `between_rooms`.

### A note on trust

Portal SDKs report "ad viewed" only to the browser, and the server can't verify it. That's why rewards are small and capped on the server (`MAX_AD_HINTS` per run, one `claim_bonus` per player per run, and only in the `results` phase after an escape). A modified client can at most claim these capped rewards without watching. That's acceptable for cosmetics-only coins.

## Ad provider interface (`apps/client/src/ads/`)

```ts
export type AdPlacement = "hint_boost" | "bonus_coins" | "between_rooms";

export interface AdProvider {
  readonly name: "none" | "dev" | "crazygames" | "poki" | "adsense";
  /** Load/initialise the SDK. Must resolve (never reject) even if the SDK fails or is blocked. */
  init(): Promise<void>;
  /** True if rewarded ads can currently be offered (SDK ready, not blocked, not in a disabled environment). */
  rewardedAvailable(): boolean;
  /** Resolves true only if the ad was watched to completion and the reward should be granted. */
  showRewarded(placement: AdPlacement): Promise<boolean>;
  /** Natural-break ad. Resolves when finished, skipped, unfilled or failed. Never rejects. */
  showInterstitial(placement: AdPlacement): Promise<void>;
  /** Optional lifecycle hooks some portals want (Poki gameplayStart/Stop, CrazyGames gameplay events). */
  gameplayStart?(): void;
  gameplayStop?(): void;
  loadingFinished?(): void;
}
```

`AdManager` wraps the active provider and adds the rules above: the phase check, frequency cap, mute/pause hooks, and "try later" toasts. Game code only ever calls `AdManager`.

Providers:

| Provider | File (suggested) | Behaviour |
| --- | --- | --- |
| `none` | `none.ts` | `rewardedAvailable() = false`; every call resolves immediately. Rewarded buttons are hidden. Use this for production until a portal or AdSense is approved. |
| `dev` | `dev.ts` | **Development placeholder** (the `config.ts` default). Shows a full-screen overlay (length `?adms=`, default 3 s) "AD PLACEHOLDER (rewarded: hint_boost)" with **Finish** and **Skip** buttons, so you can test both reward paths and the mute/pause handling. Never ship it to production. |
| `crazygames` | `crazygames.ts` | CrazyGames HTML5 SDK v3 |
| `poki` | `poki.ts` | Poki HTML5 SDK |
| `adsense` | `adsense.ts` | Google H5 Games Ads (Ad Placement API) |

## Configuration

Chosen at **client build time** in `apps/client/src/config.ts`, so each portal build is a separate artifact:

| Setting | Values | Status |
| --- | --- | --- |
| `VITE_AD_PROVIDER` | `dev` (**default**), `none`, `crazygames`, `poki`, `adsense` | In `config.ts` |
| `VITE_ADSENSE_CLIENT` | `ca-pub-…` (your AdSense publisher id, required for `adsense`) | In `config.ts` |
| `?ads=<provider>` URL param | overrides `VITE_AD_PROVIDER` for testing | In `config.ts` |
| `?adms=<ms>` URL param | dev placeholder ad length (default 3000 ms; e2e uses a short value) | In `config.ts` |
| `?adcooldown=<ms>` URL param | minimum gap between interstitials (`INTERSTITIAL_COOLDOWN_MS`, default 90 000 ms) | In `config.ts` |
| `VITE_AD_PLACEMENTS` (turn off individual placements per build) and `VITE_ADSENSE_TEST=on` (adds `data-adbreak-test="on"`) | — | **Proposed**, not implemented |

> **Production builds must set `VITE_AD_PROVIDER` explicitly.** The default is `dev`, which would show placeholder ads to real players. Use `none` until a portal or AdSense is approved. `deploy.yml` should pass `VITE_AD_PROVIDER=none` (or a repo variable). Consider whether `?ads=` should be ignored in production builds so players can't switch providers.

The provider script tags are **injected at runtime** by each provider's `init()`, not hard-coded in `index.html`. That way a `none` build makes no third-party requests, and each portal build loads only its own SDK. (CrazyGames only allows ads requested through its own SDK; check each portal's rules.)

Example builds:

```bash
VITE_AD_PROVIDER=crazygames npm run build -w @mysteryscapes/client   # upload apps/client/dist to CrazyGames
VITE_AD_PROVIDER=poki       npm run build -w @mysteryscapes/client   # upload to Poki for Developers
VITE_AD_PROVIDER=adsense VITE_ADSENSE_CLIENT=ca-pub-XXXXXXXX npm run build -w @mysteryscapes/client   # your own site / Pages
```

## Provider notes and how to apply

Read each platform's own terms for revenue share and payouts. This document doesn't state them.

### CrazyGames

- **SDK:** add `<script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>`, then `await window.CrazyGames.SDK.init()`. Ads: `window.CrazyGames.SDK.ad.requestAd("rewarded" | "midgame", { adStarted, adFinished, adError })`. Grant rewards only in `adFinished`. Handle `adError` codes (`unfilled`, `adblock`, `adCooldown`, `adsDisabled`, `other`) by continuing the game. Check `SDK.environment` and skip calls when it's `"disabled"` (the SDK is disabled outside CrazyGames domains and `localhost`). Docs: [SDK intro](https://docs.crazygames.com/sdk/intro/), [video ads](https://docs.crazygames.com/sdk/video-ads/).
- **Mapping:** `hint_boost`/`bonus_coins` → `"rewarded"`; `between_rooms` → `"midgame"`.
- **Checklist before applying:**
  - [ ] Read the [requirements](https://docs.crazygames.com/requirements/intro/), [ads requirements](https://docs.crazygames.com/requirements/ads/), and [multiplayer requirements](https://docs.crazygames.com/requirements/multiplayer/). The multiplayer rules cover invite/join via the SDK, showing CrazyGames usernames, instant multiplayer, and chat moderation (a profanity filter is the minimum).
  - [ ] The game works with ads disabled. During **Basic Launch** ads are off (`adsDisabled`), so no rewarded buttons may do nothing and nothing may freeze between rooms.
  - [ ] Audio is muted on `adStarted` and restored on `adFinished`/`adError`. Input is blocked while an ad is requested.
  - [ ] No midgame ad on navigation buttons (menu, settings, shop).
  - [ ] Test locally on `localhost` (local mode shows overlay ads) and with their Preview tool.
  - [ ] Submit through the developer portal ([docs home](https://docs.crazygames.com/), [FAQ](https://docs.crazygames.com/faq/)).

### Poki

- **SDK:** `<script src="https://game-cdn.poki.com/scripts/v2/poki-sdk.js"></script>` and `PokiSDK.init()` (continue loading even if it rejects). Call `PokiSDK.gameLoadingFinished()` once loaded, and `gameplayStart()`/`gameplayStop()` around play (start a run / reach results or the lobby). Use `PokiSDK.commercialBreak()` for natural breaks and `PokiSDK.rewardedBreak().then(success => …)` for rewarded ads (grant only if `success`). Disable audio and keyboard during breaks, and stop arrow keys and space from scrolling the page. Docs: [Poki HTML5 SDK](https://sdk.poki.com/html5).
- **Mapping:** `hint_boost`/`bonus_coins` → `rewardedBreak()`; `between_rooms` → `commercialBreak()` right before the next `gameplayStart()`. Not every break shows an ad; Poki decides.
- **Checklist before applying:**
  - [ ] Read the [Poki for Developers guide](https://developers.poki.com/guide) and [developers.poki.com](https://developers.poki.com/).
  - [ ] All five SDK steps are integrated (init, loading finished, gameplay events, commercial break, rewarded break).
  - [ ] Invite links use `PokiSDK.shareableURL()` and read params with `PokiSDK.getURLParam()` (useful for room-code invites).
  - [ ] Upload the build to the Poki Inspector, test it, then send a review request.

### Google H5 Games Ads (AdSense, for your own site such as Cloudflare Pages)

- **Access is by application** and needs an approved AdSense account ([how to sign up](https://developers.google.com/ad-placement/docs/beta)). Approval isn't guaranteed.
- **Tag:** the Ad Placement API comes with the AdSense script:
  ```html
  <script async data-adbreak-test="on"
    src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-XXXXXXXX"
    crossorigin="anonymous"></script>
  <script>
    window.adsbygoogle = window.adsbygoogle || [];
    const adBreak = adConfig = function (o) { adsbygoogle.push(o); };
  </script>
  ```
  (`data-adbreak-test="on"` is for testing only; the proposed `VITE_ADSENSE_TEST` would toggle it.) Source: [example](https://developers.google.com/ad-placement/docs/example).
- **API:** `adBreak({ type, name, beforeAd, afterAd, beforeReward, adDismissed, adViewed, adBreakDone })` and `adConfig({ preloadAdBreaks, sound })` ([API reference](https://developers.google.com/ad-placement/apis), [placement types](https://developers.google.com/ad-placement/docs/placement-types)). The API decides whether an ad shows at all, and if none is available, no callbacks except `adBreakDone` fire.
- **Mapping:** `between_rooms` → `type: "next"`. Rewarded → `type: "reward"`: in `beforeReward(showAdFn)` show our opt-in button, which calls `showAdFn()`. Grant the reward only in `adViewed`; `adDismissed` means no reward. Resolve `showRewarded()` in `adBreakDone` if neither fired (no ad available). Mute in `beforeAd`, unmute in `afterAd`, and call `adConfig({ sound })` when the player toggles sound.
- **Checklist before applying:**
  - [ ] The site is live on your own domain (a custom domain on Pages is recommended; see [DEPLOY.md §7](DEPLOY.md#7-custom-domain-optional-free-apart-from-the-domain-itself)) with a privacy policy and contact page.
  - [ ] AdSense account approved for the site, then apply for H5 Games Ads.
  - [ ] Consent: serve a Google-certified consent message (CMP) for EEA/UK visitors as AdSense requires.
  - [ ] Test with test ads (`data-adbreak-test="on"`), then build without it for production.

## Testing ads

- `npm run dev` uses the `dev` placeholder. Check "Finish" (reward granted, one server message), "Skip" (no reward), and that no interstitial ever appears while a puzzle is active.
- e2e: the play-through should run with `?ads=dev&adms=200` (or `?ads=none`) and assert that a `hint_boost` reward adds exactly one hint, that a third ad hint is refused by the server ("No more ad hints this run"), and that `claim_bonus` works once per player.
- Server rules are already unit-tested in `packages/game-core/test/room.test.ts` ("hints: free tokens, then rewarded-ad tokens, capped").
