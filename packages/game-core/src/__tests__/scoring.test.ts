import { describe, it, expect } from "vitest";
import { calculateScore, calculateCoins } from "../scoring";

describe("Scoring", () => {
  it("escaped with time remaining gives bonus", () => {
    const score = calculateScore({
      puzzlesSolved: 4,
      totalPuzzles: 4,
      hintsUsed: 0,
      timeRemainingMs: 300000,
      totalTimeMs: 600000,
      escaped: true,
    });
    expect(score).toBeGreaterThan(400);
  });

  it("hints reduce score", () => {
    const noHints = calculateScore({
      puzzlesSolved: 4,
      totalPuzzles: 4,
      hintsUsed: 0,
      timeRemainingMs: 300000,
      totalTimeMs: 600000,
      escaped: true,
    });
    const withHints = calculateScore({
      puzzlesSolved: 4,
      totalPuzzles: 4,
      hintsUsed: 3,
      timeRemainingMs: 300000,
      totalTimeMs: 600000,
      escaped: true,
    });
    expect(noHints).toBeGreaterThan(withHints);
  });

  it("failed run gives partial score", () => {
    const score = calculateScore({
      puzzlesSolved: 2,
      totalPuzzles: 4,
      hintsUsed: 0,
      timeRemainingMs: 0,
      totalTimeMs: 600000,
      escaped: false,
    });
    expect(score).toBe(100);
  });

  it("coins calculation", () => {
    expect(calculateCoins(650, true)).toBeGreaterThan(10);
    expect(calculateCoins(100, false)).toBeGreaterThanOrEqual(0);
    expect(calculateCoins(0, false)).toBe(0);
  });
});
