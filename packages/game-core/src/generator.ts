import type { GeneratedRun, PuzzleDefinition } from "./types.js";
import { GENERATOR_VERSION } from "./types.js";
import { createRng, pickRandom } from "./rng.js";
import { ROOM_THEMES } from "./rooms.js";
import { getTemplatesForRoom } from "./puzzles.js";

export interface GenerateOptions {
  seed: number;
  playerCount: number;
  roomThemeId?: string;
}

export function generateRun(opts: GenerateOptions): GeneratedRun {
  const rng = createRng(opts.seed);
  const theme = opts.roomThemeId
    ? ROOM_THEMES.find((r) => r.id === opts.roomThemeId)!
    : pickRandom(ROOM_THEMES, rng);
  const storyVariant = pickRandom(theme.storyVariants, rng);
  const templates = getTemplatesForRoom(theme.id);

  const puzzles: PuzzleDefinition[] = [];
  const usedTypes = new Set<string>();

  for (let slot = 0; slot < theme.puzzleSlots; slot++) {
    // Prefer variety: pick unused types first
    const unused = templates.filter((t) => !usedTypes.has(t.type));
    const pool = unused.length > 0 ? unused : templates;
    const template = pickRandom(pool, rng);
    usedTypes.add(template.type);

    const puzzle = template.generate(opts.seed, opts.playerCount, slot);
    puzzle.roomTheme = theme.id;
    puzzles.push(puzzle);
  }

  return {
    seed: opts.seed,
    generatorVersion: GENERATOR_VERSION,
    roomThemeId: theme.id,
    storyVariant,
    puzzles,
    playerCount: opts.playerCount,
  };
}
