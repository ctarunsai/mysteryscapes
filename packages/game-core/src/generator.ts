import type { GeneratedRun, PuzzleInstance, PuzzleKind, RoomId } from "./types";
import { GENERATOR_VERSION } from "./types";
import { createRng, deriveSeed, pick, pickN, shuffle } from "./rng";
import { getRoom, hidingSpots } from "./content/rooms";
import { getTemplate } from "./puzzles";
import { hintSpecs } from "./puzzles/template";
import { checkRun } from "./solver";
import { buildFallbackRun } from "./fallback";
import { placeFragments } from "./placement";

export const MAX_GENERATION_ATTEMPTS = 20;

export interface GenerateOptions {
  seed: number;
  playerCount: number;
  roomId: RoomId;
  attempt?: number;
}

/**
 * Deterministic: the same (seed, playerCount, roomId, attempt) always yields the same run.
 * Randomises story, puzzle selection + order, answers, clue wording, clue-to-player split and clue hiding spots.
 */
export function generateRun(opts: GenerateOptions): GeneratedRun {
  const attempt = opts.attempt ?? 0;
  const room = getRoom(opts.roomId);
  const rng = createRng(deriveSeed(opts.seed, "run", opts.roomId, opts.playerCount, attempt));
  const story = pick(room.stories, rng);
  const kinds: PuzzleKind[] = pickN(room.pool, room.puzzleSlots, rng);
  const playerOrder = shuffle(
    Array.from({ length: opts.playerCount }, (_, i) => i),
    rng,
  );
  const spots = hidingSpots(room).map((o) => o.id);
  let holderCursor = 0;

  const puzzles: PuzzleInstance[] = kinds.map((kind, index) => {
    const id = `p${index}`;
    const prng = createRng(deriveSeed(opts.seed, "puzzle", opts.roomId, attempt, index, kind));
    const built = getTemplate(kind).build(prng, room);
    const facts = shuffle(built.facts, prng);
    const holders = facts.map(() => playerOrder[holderCursor++ % opts.playerCount]);
    const objectIds = pickN(spots, Math.min(spots.length, facts.length), prng);
    while (objectIds.length < facts.length) objectIds.push(pick(spots, prng));
    return {
      pub: { id, kind, title: built.title, prompt: built.prompt, objectId: room.devices[kind]!, input: built.input },
      answer: built.answer,
      fragments: placeFragments(id, facts, holders, objectIds, room),
      hints: hintSpecs(built.method),
    };
  });

  return {
    seed: opts.seed >>> 0,
    generatorVersion: GENERATOR_VERSION,
    attempt,
    fallback: false,
    roomId: room.id,
    storyId: story.id,
    playerCount: opts.playerCount,
    puzzles,
  };
}

export interface ValidRunResult {
  run: GeneratedRun;
  attempts: number; // how many generated candidates were tried
  rejected: string[][]; // solver errors for each rejected attempt
}

/** Generate + validate; retry up to 20 times, then fall back to the hand-checked layout. */
export function generateValidRun(seed: number, playerCount: number, roomId: RoomId): ValidRunResult {
  const rejected: string[][] = [];
  for (let attempt = 0; attempt < MAX_GENERATION_ATTEMPTS; attempt++) {
    const run = generateRun({ seed, playerCount, roomId, attempt });
    const check = checkRun(run);
    if (check.ok) return { run, attempts: attempt + 1, rejected };
    rejected.push(check.errors);
  }
  return { run: buildFallbackRun(roomId, playerCount, seed), attempts: MAX_GENERATION_ATTEMPTS, rejected };
}
