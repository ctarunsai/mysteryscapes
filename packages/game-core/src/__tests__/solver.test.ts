import { describe, it, expect } from "vitest";
import { generateRun } from "../generator";
import { checkSolvability } from "../solver";

describe("Solver", () => {
  it("generated runs are solvable", () => {
    for (let seed = 0; seed < 50; seed++) {
      for (const playerCount of [2, 3, 4]) {
        const run = generateRun({ seed, playerCount });
        const result = checkSolvability(run);
        expect(result.solvable).toBe(true);
        if (!result.solvable) {
          console.error(`Seed ${seed}, ${playerCount} players:`, result.errors);
        }
      }
    }
  });

  it("every generated run requires 2+ players", () => {
    for (let seed = 0; seed < 50; seed++) {
      for (const playerCount of [2, 3, 4]) {
        const run = generateRun({ seed, playerCount });
        const result = checkSolvability(run);
        expect(result.requiresMultiplePlayers).toBe(true);
      }
    }
  });

  it("every puzzle has non-empty answer", () => {
    for (let seed = 0; seed < 30; seed++) {
      const run = generateRun({ seed, playerCount: 2 });
      for (const puzzle of run.puzzles) {
        expect(puzzle.answer).toBeTruthy();
        expect(puzzle.answer.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("every puzzle has clues from at least 2 distinct players", () => {
    for (let seed = 0; seed < 30; seed++) {
      for (const playerCount of [2, 3, 4]) {
        const run = generateRun({ seed, playerCount });
        for (const puzzle of run.puzzles) {
          const players = new Set(puzzle.clues.map((c) => c.assignedToPlayer));
          expect(players.size).toBeGreaterThanOrEqual(2);
        }
      }
    }
  });

  it("detects invalid runs with single-player puzzles", () => {
    const run = generateRun({ seed: 42, playerCount: 2 });
    // Tamper: assign all clues to player 0
    const tampered = {
      ...run,
      puzzles: run.puzzles.map((p) => ({
        ...p,
        clues: p.clues.map((c) => ({ ...c, assignedToPlayer: 0 })),
      })),
    };
    const result = checkSolvability(tampered);
    expect(result.requiresMultiplePlayers).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });
});
