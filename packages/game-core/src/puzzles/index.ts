import type { PuzzleKind } from "../types";
import type { PuzzleTemplate } from "./template";
import { combinationLock } from "./combination";
import { symbolMatch } from "./symbols";
import { sequenceOrder } from "./sequence";
import { cipherPuzzle } from "./cipher";
import { seedTray } from "./grid";
import { dyeBench } from "./colormix";

export const TEMPLATES: Record<PuzzleKind, PuzzleTemplate> = {
  combination_lock: combinationLock,
  symbol_match: symbolMatch,
  sequence_order: sequenceOrder,
  cipher: cipherPuzzle,
  grid_cells: seedTray,
  color_mix: dyeBench,
};

export function getTemplate(kind: PuzzleKind): PuzzleTemplate {
  return TEMPLATES[kind];
}

export type { PuzzleTemplate, BuiltPuzzle } from "./template";
export { vigenereDecrypt, vigenereEncrypt } from "./cipher";
export { GRID_SIZE, COLUMN_NAMES, gridAnswer, normalizeGrid } from "./grid";
export { DYE_COLORS, DYE_VIALS, normalizeColors } from "./colormix";
