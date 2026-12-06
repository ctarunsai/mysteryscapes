export const WRONG_GUESS_PENALTY_SECONDS = 15;
export const START_HINT_TOKENS = 2;
export const MAX_AD_HINTS = 2;
/** Alternative to watching an ad: buy one hint token with coins (server-checked against the wallet). */
export const HINT_COIN_COST = 15;
export const BONUS_COIN_MULTIPLIER = 0.5;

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
