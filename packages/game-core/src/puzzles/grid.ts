import type { Fact, InputSpec } from "../types";
import { randInt, shuffle } from "../rng";
import type { PuzzleTemplate } from "./template";
import { permutations } from "./template";

/**
 * Seed Tray (grid placement). A 4x4 tray gets exactly one seed per row and per column, so the answer is a
 * permutation: row r -> column perm[r]. Clues are split between players: a fixed cell, an empty cell,
 * "row a's seed is left of row b's" and "rows a and b use neighbouring columns".
 * Canonical answer: "0:2,1:0,2:3,3:1" (row:column for every row, rows ascending).
 */
export const GRID_SIZE = 4;
export const COLUMN_NAMES = ["A", "B", "C", "D", "E", "F"];

export function gridAnswer(perm: number[]): string {
  return perm.map((c, r) => `${r}:${c}`).join(",");
}

/** "0:2,1:0,..." (any order, spaces ok) -> canonical string, or "" when it is not one-per-row/column. */
export function normalizeGrid(raw: string, size = GRID_SIZE): string {
  const perm = new Array<number>(size).fill(-1);
  const used = new Set<number>();
  for (const part of String(raw ?? "").split(",")) {
    const m = part.trim().match(/^(\d+)\s*:\s*(\d+)$/);
    if (!m) continue;
    const r = Number(m[1]), c = Number(m[2]);
    if (r >= size || c >= size || perm[r] !== -1 || used.has(c)) return "";
    perm[r] = c;
    used.add(c);
  }
  return perm.every((c) => c >= 0) ? gridAnswer(perm) : "";
}

function holds(perm: number[], f: Fact): boolean {
  switch (f.k) {
    case "cell":
      return perm[f.r] === f.c;
    case "no_cell":
      return perm[f.r] !== f.c;
    case "grid_left":
      return perm[f.a] < perm[f.b];
    case "grid_adj":
      return Math.abs(perm[f.a] - perm[f.b]) === 1;
    default:
      return true;
  }
}

const ALL = permutations([0, 1, 2, 3]);

function solve(facts: Fact[], cap: number): string[] {
  const out: string[] = [];
  for (const p of ALL) {
    if (facts.every((f) => holds(p, f))) out.push(gridAnswer(p));
    if (out.length >= cap) break;
  }
  return out;
}

export const seedTray: PuzzleTemplate = {
  kind: "grid_cells",
  build(rng, room) {
    const perm = shuffle([0, 1, 2, 3], rng);
    // Pool of true relational facts; at most one direct cell so nobody can short-cut it alone.
    const pool: Fact[] = [];
    for (let a = 0; a < GRID_SIZE; a++)
      for (let b = 0; b < GRID_SIZE; b++) {
        if (a === b) continue;
        if (perm[a] < perm[b]) pool.push({ k: "grid_left", a, b });
        if (a < b && Math.abs(perm[a] - perm[b]) === 1) pool.push({ k: "grid_adj", a, b });
      }
    for (let r = 0; r < GRID_SIZE; r++) for (let c = 0; c < GRID_SIZE; c++) if (perm[r] !== c) pool.push({ k: "no_cell", r, c });
    const anchorRow = randInt(rng, 0, GRID_SIZE - 1);
    const facts: Fact[] = [{ k: "cell", r: anchorRow, c: perm[anchorRow] }];
    for (const f of shuffle(pool, rng)) {
      if (solve(facts, 2).length === 1) break;
      const before = solve(facts, 25).length;
      const after = solve([...facts, f], 25).length;
      if (after < before) facts.push(f);
    }
    // drop redundant clues (keeps the set small and every clue meaningful)
    for (let i = facts.length - 1; i >= 0; i--) {
      const rest = facts.filter((_, j) => j !== i);
      if (rest.length && solve(rest, 2).length === 1) facts.splice(i, 1);
    }
    const skin = room.skin.grid_cells!;
    return {
      title: skin.title,
      prompt: skin.prompt,
      input: { type: "grid", rows: GRID_SIZE, cols: GRID_SIZE },
      answer: gridAnswer(perm),
      facts,
      method: "Every row and every column gets exactly one seed. Pool your rules: start from the fixed seed, cross out the empty cells, then use 'left of' and 'next to' to place the rest.",
    };
  },
  candidates(_input: InputSpec, facts: Fact[], cap: number) {
    return solve(facts, cap);
  },
  describe(f, room) {
    const row = (r: number) => `row ${r + 1}`;
    const col = (c: number) => `column ${COLUMN_NAMES[c]}`;
    const noun = room.skin.grid_cells?.noun ?? "seed";
    if (f.k === "cell") return `The ${noun} in ${row(f.r)} goes in ${col(f.c)}.`;
    if (f.k === "no_cell") return `Leave ${row(f.r)}, ${col(f.c)} empty.`;
    if (f.k === "grid_left") return `The ${noun} in ${row(f.a)} sits somewhere left of the ${noun} in ${row(f.b)}.`;
    if (f.k === "grid_adj") return `The ${noun}s in ${row(f.a)} and ${row(f.b)} are in neighbouring columns.`;
    return "";
  },
};
