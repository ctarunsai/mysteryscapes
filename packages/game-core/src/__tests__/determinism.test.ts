import { describe, it, expect } from "vitest";
import { generateRun } from "../generator";
import { createRng } from "../rng";

describe("Determinism", () => {
  it("same seed produces identical runs", () => {
    const run1 = generateRun({ seed: 42, playerCount: 3 });
    const run2 = generateRun({ seed: 42, playerCount: 3 });

    expect(run1.roomThemeId).toBe(run2.roomThemeId);
    expect(run1.storyVariant).toBe(run2.storyVariant);
    expect(run1.puzzles.length).toBe(run2.puzzles.length);

    for (let i = 0; i < run1.puzzles.length; i++) {
      expect(run1.puzzles[i].id).toBe(run2.puzzles[i].id);
      expect(run1.puzzles[i].answer).toBe(run2.puzzles[i].answer);
      expect(run1.puzzles[i].type).toBe(run2.puzzles[i].type);
      expect(run1.puzzles[i].clues.length).toBe(run2.puzzles[i].clues.length);
      for (let j = 0; j < run1.puzzles[i].clues.length; j++) {
        expect(run1.puzzles[i].clues[j].text).toBe(run2.puzzles[i].clues[j].text);
        expect(run1.puzzles[i].clues[j].assignedToPlayer).toBe(
          run2.puzzles[i].clues[j].assignedToPlayer
        );
      }
    }
  });

  it("same seed + same playerCount is deterministic across 100 iterations", () => {
    const baseline = generateRun({ seed: 12345, playerCount: 2 });
    for (let i = 0; i < 100; i++) {
      const run = generateRun({ seed: 12345, playerCount: 2 });
      expect(run.roomThemeId).toBe(baseline.roomThemeId);
      expect(run.puzzles.map((p) => p.answer)).toEqual(
        baseline.puzzles.map((p) => p.answer)
      );
    }
  });

  it("RNG is deterministic", () => {
    const rng1 = createRng(999);
    const rng2 = createRng(999);
    for (let i = 0; i < 1000; i++) {
      expect(rng1()).toBe(rng2());
    }
  });
});
