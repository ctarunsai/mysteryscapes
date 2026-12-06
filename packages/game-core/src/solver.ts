import type { GeneratedRun, PuzzleDefinition } from "./types.js";

export interface SolveResult {
  solvable: boolean;
  requiresMultiplePlayers: boolean;
  errors: string[];
}

/**
 * Verify that a generated run is solvable and requires co-op.
 * - Every puzzle has an answer
 * - Every puzzle's clues are distributed across ≥2 distinct players
 * - Clue content actually contains the info needed to derive the answer
 * - No single player has all clues for any puzzle
 */
export function checkSolvability(run: GeneratedRun): SolveResult {
  const errors: string[] = [];
  let allRequireMultiple = true;

  for (const puzzle of run.puzzles) {
    if (!puzzle.answer || puzzle.answer.trim() === "") {
      errors.push(`Puzzle "${puzzle.id}" has no answer`);
    }

    if (puzzle.clues.length === 0) {
      errors.push(`Puzzle "${puzzle.id}" has no clues`);
    }

    const playerSet = new Set(puzzle.clues.map((c) => c.assignedToPlayer));
    if (playerSet.size < 2) {
      errors.push(
        `Puzzle "${puzzle.id}" only uses ${playerSet.size} player(s) — must need ≥2`
      );
      allRequireMultiple = false;
    }

    if (!verifyClueCoverage(puzzle)) {
      errors.push(
        `Puzzle "${puzzle.id}" clues may not contain enough information to solve`
      );
    }
  }

  if (run.puzzles.length === 0) {
    errors.push("Run has no puzzles");
  }

  return {
    solvable: errors.length === 0,
    requiresMultiplePlayers: allRequireMultiple,
    errors,
  };
}

function verifyClueCoverage(puzzle: PuzzleDefinition): boolean {
  const answerParts = puzzle.answer.split(/[,]/);
  switch (puzzle.type) {
    case "combination_lock": {
      const digits = puzzle.answer.split("");
      return digits.every((d) => puzzle.clues.some((c) => c.text.includes(d)));
    }
    case "symbol_matching": {
      const symbols = puzzle.answer.split("");
      return symbols.every((s) => puzzle.clues.some((c) => c.text.includes(s)));
    }
    case "ordering_sequence": {
      return answerParts.every((item) =>
        puzzle.clues.some((c) => c.text.includes(item))
      );
    }
    case "cipher": {
      // Check shift value and encrypted text are present in clues
      const hasShift = puzzle.clues.some((c) => /shift is \d+/.test(c.text));
      const hasEncrypted = puzzle.clues.some((c) => c.text.includes('"'));
      return hasShift && hasEncrypted;
    }
    case "jigsaw_code": {
      const fragments = [
        puzzle.answer.slice(0, 2),
        puzzle.answer.slice(2, 4),
        puzzle.answer.slice(4, 6),
      ];
      return fragments.every((f) => puzzle.clues.some((c) => c.text.includes(f)));
    }
    case "color_mix": {
      return answerParts.every((color) =>
        puzzle.clues.some((c) => c.text.includes(color.trim()))
      );
    }
    default:
      return true;
  }
}

/** Hand-checked fallback layouts when generation repeatedly fails */
export const FALLBACK_LAYOUTS: Record<string, { puzzleIds: string[] }> = {
  haunted_mansion: {
    puzzleIds: [
      "combination_lock",
      "symbol_matching",
      "ordering_sequence",
      "cipher",
    ],
  },
  space_station: {
    puzzleIds: [
      "combination_lock",
      "jigsaw_code",
      "cipher",
      "symbol_matching",
    ],
  },
};
