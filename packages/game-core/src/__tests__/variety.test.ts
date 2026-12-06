import { describe, it, expect } from "vitest";
import { generateRun } from "../generator";

describe("Variety", () => {
  it("different seeds produce different answers", () => {
    const seeds = [1, 2, 3, 100, 999, 54321, 100000];
    const answerSets = seeds.map((seed) => {
      const run = generateRun({ seed, playerCount: 3 });
      return run.puzzles.map((p) => p.answer).join("|");
    });

    const unique = new Set(answerSets);
    // At least 50% should be unique (realistically nearly all will be)
    expect(unique.size).toBeGreaterThanOrEqual(Math.floor(seeds.length * 0.5));
  });

  it("different seeds produce different puzzle orders", () => {
    const runs = Array.from({ length: 20 }, (_, i) =>
      generateRun({ seed: i * 1000, playerCount: 2 })
    );
    const typeOrders = runs.map((r) => r.puzzles.map((p) => p.type).join(","));
    const unique = new Set(typeOrders);
    expect(unique.size).toBeGreaterThan(1);
  });

  it("different seeds pick different story variants", () => {
    const variants = new Set<string>();
    for (let seed = 0; seed < 50; seed++) {
      const run = generateRun({ seed, playerCount: 2, roomThemeId: "haunted_mansion" });
      variants.add(run.storyVariant);
    }
    expect(variants.size).toBeGreaterThan(1);
  });

  it("different seeds assign clues to different players", () => {
    const distributions = new Set<string>();
    for (let seed = 0; seed < 30; seed++) {
      const run = generateRun({ seed, playerCount: 3 });
      const dist = run.puzzles
        .flatMap((p) => p.clues.map((c) => c.assignedToPlayer))
        .join(",");
      distributions.add(dist);
    }
    expect(distributions.size).toBeGreaterThan(1);
  });

  it("both room themes are selected across many seeds", () => {
    const themes = new Set<string>();
    for (let seed = 0; seed < 100; seed++) {
      const run = generateRun({ seed, playerCount: 2 });
      themes.add(run.roomThemeId);
    }
    expect(themes.has("haunted_mansion")).toBe(true);
    expect(themes.has("space_station")).toBe(true);
  });
});
