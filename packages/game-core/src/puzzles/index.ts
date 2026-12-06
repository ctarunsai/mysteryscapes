import type { PuzzleKind } from "../types";
import type { PuzzleTemplate } from "./template";
import { combinationLock } from "./combination";
import { symbolMatch } from "./symbols";
import { sequenceOrder } from "./sequence";
import { cipherPuzzle } from "./cipher";

export const TEMPLATES: Record<PuzzleKind, PuzzleTemplate> = {
  combination_lock: combinationLock,
  symbol_match: symbolMatch,
  sequence_order: sequenceOrder,
  cipher: cipherPuzzle,
};

export function getTemplate(kind: PuzzleKind): PuzzleTemplate {
  return TEMPLATES[kind];
}

export type { PuzzleTemplate, BuiltPuzzle } from "./template";
export { vigenereDecrypt, vigenereEncrypt } from "./cipher";
