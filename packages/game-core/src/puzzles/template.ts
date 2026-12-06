import type { Fact, HintSpec, InputSpec, PuzzleKind } from "../types";
import type { RoomDef } from "../content/rooms";
import type { Rng } from "../rng";

export interface BuiltPuzzle {
  title: string;
  prompt: string;
  input: InputSpec;
  answer: string;
  facts: Fact[];
  method: string; // tier-3 hint text: how to combine, never the answer
}

export interface PuzzleTemplate {
  kind: PuzzleKind;
  /** Create an instance (answer + atomic facts) from a seeded RNG and the room skin. */
  build(rng: Rng, room: RoomDef): BuiltPuzzle;
  /**
   * Solver: list answers consistent with the input spec and the given facts, stopping at `cap`.
   * Must be a faithful logical model of what a human holding exactly these facts could conclude.
   */
  candidates(input: InputSpec, facts: Fact[], cap: number): string[];
  /** Human readable clue text for a fact. */
  describe(fact: Fact, room: RoomDef): string;
}

export function hintSpecs(method: string): HintSpec[] {
  return [{ t: "holders" }, { t: "places" }, { t: "method", text: method }];
}

/** Placeholder candidate list meaning "at least cap answers, can't enumerate cheaply". */
export function manyCandidates(cap: number): string[] {
  return Array.from({ length: cap }, (_, i) => `?${i}`);
}

export function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items.slice()];
  const out: T[][] = [];
  items.forEach((item, i) => {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const p of permutations(rest)) out.push([item, ...p]);
  });
  return out;
}
