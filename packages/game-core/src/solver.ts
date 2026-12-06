import type { Fact, GeneratedRun, PuzzleInstance } from "./types";
import { getTemplate } from "./puzzles";
import { getRoom } from "./content/rooms";

/** A single player must be left with at least this many possible answers (so nobody can solve alone). */
export const MIN_SOLO_CANDIDATES = 3;

export interface PuzzleCheck {
  puzzleId: string;
  solvableByTeam: boolean;
  teamAnswer: string | null;
  holders: number;
  soloCandidates: number[]; // per player slot, capped at MIN_SOLO_CANDIDATES
  needsTeam: boolean;
  errors: string[];
}

export interface RunCheck {
  ok: boolean;
  solvable: boolean;
  coop: boolean;
  puzzles: PuzzleCheck[];
  errors: string[];
}

/** What a team (or a subset of players) can conclude from the clues it holds. */
export function solvePuzzle(p: PuzzleInstance, facts: Fact[], cap = 2): string[] {
  return getTemplate(p.pub.kind).candidates(p.pub.input, facts, cap);
}

export function checkPuzzle(p: PuzzleInstance, playerCount: number, validObjects: Set<string>): PuzzleCheck {
  const errors: string[] = [];
  const all = p.fragments.map((f) => f.fact);
  const team = solvePuzzle(p, all, 2);
  const solvableByTeam = team.length === 1 && team[0] === p.answer;
  if (!solvableByTeam) errors.push(`${p.pub.id}: team cannot uniquely derive the answer (got ${team.length} candidates)`);

  const holderSet = new Set(p.fragments.map((f) => f.holder));
  if (holderSet.size < 2) errors.push(`${p.pub.id}: clues held by fewer than 2 players`);
  for (const f of p.fragments) {
    if (f.holder < 0 || f.holder >= playerCount) errors.push(`${f.id}: holder ${f.holder} out of range`);
    if (!validObjects.has(f.objectId)) errors.push(`${f.id}: hidden in unknown object ${f.objectId}`);
    if (!f.text) errors.push(`${f.id}: empty clue text`);
  }

  const soloCandidates: number[] = [];
  for (let slot = 0; slot < playerCount; slot++) {
    const mine = p.fragments.filter((f) => f.holder === slot).map((f) => f.fact);
    soloCandidates.push(solvePuzzle(p, mine, MIN_SOLO_CANDIDATES).length);
  }
  const needsTeam = soloCandidates.every((c) => c >= MIN_SOLO_CANDIDATES) && holderSet.size >= 2;
  if (!needsTeam) errors.push(`${p.pub.id}: a single player can (nearly) solve it alone: ${soloCandidates.join("/")}`);

  return { puzzleId: p.pub.id, solvableByTeam, teamAnswer: team.length === 1 ? team[0] : null, holders: holderSet.size, soloCandidates, needsTeam, errors };
}

/** Validates a whole run: every puzzle solvable by the team, none solvable by one player, clues in valid spots. */
export function checkRun(run: GeneratedRun): RunCheck {
  const room = getRoom(run.roomId);
  const validObjects = new Set(room.objects.filter((o) => o.kind === "hiding").map((o) => o.id));
  const puzzles = run.puzzles.map((p) => checkPuzzle(p, run.playerCount, validObjects));
  const errors = puzzles.flatMap((p) => p.errors);
  if (run.puzzles.length === 0) errors.push("run has no puzzles");
  const ids = new Set(run.puzzles.map((p) => p.pub.id));
  if (ids.size !== run.puzzles.length) errors.push("duplicate puzzle ids");
  const solvable = run.puzzles.length > 0 && puzzles.every((p) => p.solvableByTeam);
  const coop = puzzles.every((p) => p.needsTeam);
  return { ok: errors.length === 0, solvable, coop, puzzles, errors };
}

/**
 * What a team can conclude from the public puzzle plus a pooled set of clue facts.
 * Used by bots/tests (and could power an "assistant" later). Returns null unless the answer is unique.
 */
export function deduceAnswer(pub: { kind: PuzzleInstance["pub"]["kind"]; input: PuzzleInstance["pub"]["input"] }, facts: Fact[]): string | null {
  const c = getTemplate(pub.kind).candidates(pub.input, facts, 2);
  return c.length === 1 ? c[0] : null;
}
