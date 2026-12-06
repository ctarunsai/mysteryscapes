export const WRONG_GUESS_PENALTY_SECONDS = 15;
export const START_HINT_TOKENS = 2;
export const MAX_AD_HINTS = 2;
/** Alternative to watching an ad: buy one hint token with coins (server-checked against the wallet). */
export const HINT_COIN_COST = 15;
export const BONUS_COIN_MULTIPLIER = 0.5;

/**
 * Escalating wrong-guess lockout (anti brute-force), per puzzle and team-wide: after LOCKOUT_FREE_STRIKES wrong
 * codes, each further wrong code locks the device for 5 s, doubling, capped at 60 s. Reset when the lock opens.
 */
export const LOCKOUT_FREE_STRIKES = 3;
export const LOCKOUT_BASE_MS = 5_000;
export const LOCKOUT_MAX_MS = 60_000;
export function lockoutMs(strikes: number): number {
  if (strikes < LOCKOUT_FREE_STRIKES) return 0;
  return Math.min(LOCKOUT_MAX_MS, LOCKOUT_BASE_MS * 2 ** (strikes - LOCKOUT_FREE_STRIKES));
}

/** Ad pacing (client policy; the server only enforces the rewarded caps above). */
export const AD_RULES = {
  MIN_INTERSTITIAL_GAP_MS: 300_000,
  NO_INTERSTITIAL_FIRST_ROOMS: 2,
} as const;

export interface AdStats {
  roomsFinished: number;
  lastInterstitialAt: number; // 0 = never
}

/** Interstitials only between rooms (caller), never in a new profile's first rooms, and at most one per 5 min. */
export function canShowInterstitial(stats: AdStats, now: number, rules: { MIN_INTERSTITIAL_GAP_MS: number; NO_INTERSTITIAL_FIRST_ROOMS: number } = AD_RULES): boolean {
  if (stats.roomsFinished < rules.NO_INTERSTITIAL_FIRST_ROOMS) return false;
  if (stats.lastInterstitialAt && now - stats.lastInterstitialAt < rules.MIN_INTERSTITIAL_GAP_MS) return false;
  return true;
}

export interface ScoreInput {
  elapsedSeconds: number; // includes wrong-guess penalties
  targetSeconds: number;
  wrongGuesses: number;
  hintsUsed: number;
  puzzles: number;
}

export interface ScoreResult {
  stars: 1 | 2 | 3;
  score: number;
  coins: number;
}

/** Soft timer: going over the target never ends the run, it only lowers stars and score. */
export function scoreRun(i: ScoreInput): ScoreResult {
  let stars = i.elapsedSeconds <= i.targetSeconds ? 3 : i.elapsedSeconds <= i.targetSeconds * 1.5 ? 2 : 1;
  if (i.hintsUsed >= 3) stars -= 1;
  if (i.wrongGuesses >= 8) stars -= 1;
  stars = Math.max(1, Math.min(3, stars));
  const timeBonus = Math.max(0, Math.round((i.targetSeconds - i.elapsedSeconds) * 2));
  const noHintBonus = i.hintsUsed === 0 ? 200 : 0;
  const score = Math.max(100, 1000 + timeBonus + noHintBonus - i.wrongGuesses * 25 - i.hintsUsed * 50);
  const coins = stars * 10 + i.puzzles * 5 + (i.hintsUsed === 0 ? 10 : 0);
  return { stars: stars as 1 | 2 | 3, score, coins };
}

export function bonusCoins(coins: number): number {
  return Math.ceil(coins * BONUS_COIN_MULTIPLIER);
}
