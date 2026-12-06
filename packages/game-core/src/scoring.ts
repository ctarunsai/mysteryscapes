export interface ScoreParams {
  puzzlesSolved: number;
  totalPuzzles: number;
  hintsUsed: number;
  timeRemainingMs: number;
  totalTimeMs: number;
  escaped: boolean;
}

export function calculateScore(params: ScoreParams): number {
  if (!params.escaped) {
    return Math.floor(params.puzzlesSolved * 50);
  }
  const baseScore = params.totalPuzzles * 100;
  const timeBonus = Math.floor((params.timeRemainingMs / params.totalTimeMs) * 500);
  const hintPenalty = params.hintsUsed * 50;
  return Math.max(0, baseScore + timeBonus - hintPenalty);
}

export function calculateCoins(score: number, escaped: boolean): number {
  if (!escaped) return Math.floor(score / 50);
  const base = 10;
  const bonus = Math.floor(score / 100);
  return base + bonus;
}
