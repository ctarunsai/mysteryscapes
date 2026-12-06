import type { Fact, GeneratedRun, InputSpec, PuzzleInstance, PuzzleKind, RoomId } from "./types";
import { GENERATOR_VERSION } from "./types";
import { getRoom } from "./content/rooms";
import { vigenereEncrypt } from "./puzzles/cipher";
import { DYE_COLORS } from "./puzzles/colormix";
import { hintSpecs } from "./puzzles/template";
import { placeFragments } from "./placement";

interface CuratedPuzzle {
  kind: PuzzleKind;
  input: InputSpec;
  answer: string;
  facts: Fact[];
  spots: string[];
  method: string;
}

/**
 * Hand-checked layouts used only if 20 generated attempts all fail validation.
 * Clue order is chosen so that holder = (index + offset) % players is co-op for 2, 3 and 4 players
 * (verified by the unit tests).
 */
const CURATED: Partial<Record<RoomId, { storyId: string; puzzles: CuratedPuzzle[] }>> = {
  study: {
    storyId: "study_prank",
    puzzles: [
      {
        kind: "combination_lock",
        input: { type: "digits", length: 4 },
        answer: "3814",
        facts: [
          { k: "digit", pos: 0, digit: 3 },
          { k: "digit", pos: 1, digit: 8 },
          { k: "digit", pos: 2, digit: 1 },
          { k: "digit", pos: 3, digit: 4 },
        ],
        spots: ["bookshelf", "globe", "rug", "portrait"],
        method: "Each clue gives one digit of the safe code by position. Read yours out in order.",
      },
      {
        kind: "cipher",
        input: { type: "word", length: 5 },
        answer: "ATLAS",
        facts: [
          { k: "ciphertext", text: vigenereEncrypt("ATLAS", "OWL") },
          { k: "cipher_key", key: "OWL" },
        ],
        spots: ["desk", "fireplace"],
        method: "Shift each letter of the message BACK by its key letter (A=0, B=1, …), repeating the key word.",
      },
      {
        kind: "sequence_order",
        input: { type: "order", items: ["Compass", "Feather", "Hourglass", "Inkwell"] },
        answer: "Compass,Inkwell,Feather,Hourglass",
        facts: [
          { k: "position", item: "Compass", pos: 0 },
          { k: "before", a: "Inkwell", b: "Feather" },
          { k: "before", a: "Feather", b: "Hourglass" },
        ],
        spots: ["armchair", "plant", "bookshelf"],
        method: "Start with the item that has a fixed slot, then apply the 'before' rules.",
      },
    ],
  },
  lighthouse: {
    storyId: "lh_keeper",
    puzzles: [
      {
        kind: "symbol_match",
        input: { type: "symbols", palette: ["▲", "■", "●", "◆", "★", "✚", "☾", "♠"], length: 3 },
        answer: "▲●★",
        facts: [
          { k: "word_order", words: ["GULL", "WAVE", "SHELL"] },
          { k: "glyph_map", word: "GULL", symbol: "▲" },
          { k: "glyph_map", word: "WAVE", symbol: "●" },
          { k: "glyph_map", word: "SHELL", symbol: "★" },
          { k: "glyph_map", word: "TIDE", symbol: "■" },
        ],
        spots: ["nets", "barrels", "porthole", "crate", "anchor"],
        method: "Whoever has the word order reads it out; codebook holders say which symbol each word uses.",
      },
      {
        kind: "combination_lock",
        input: { type: "digits", length: 4 },
        answer: "5207",
        facts: [
          { k: "digit", pos: 0, digit: 5 },
          { k: "digit_rel", pos: 1, ofPos: 3, delta: -5 },
          { k: "digit", pos: 2, digit: 0 },
          { k: "digit", pos: 3, digit: 7 },
        ],
        spots: ["logbook", "ropes", "tide_chart", "barrels"],
        method: "Each clue gives one digit by position; one digit is given relative to another.",
      },
      {
        kind: "cipher",
        input: { type: "word", length: 6 },
        answer: "BEACON",
        facts: [
          { k: "ciphertext", text: vigenereEncrypt("BEACON", "SEA") },
          { k: "cipher_key", key: "SEA" },
        ],
        spots: ["anchor", "nets"],
        method: "Shift each letter of the message BACK by its key letter (A=0, B=1, …), repeating the key word.",
      },
    ],
  },
};

CURATED.conservatory = {
  storyId: "cons_bloom",
  puzzles: [
    {
      kind: "grid_cells",
      input: { type: "grid", rows: 4, cols: 4 },
      answer: "0:1,1:3,2:0,3:2",
      // found by search; unique only when pooled, co-op for 2/3/4 players (see many-seeds.test.ts)
      facts: [
        { k: "grid_adj", a: 0, b: 2 },
        { k: "no_cell", r: 3, c: 3 },
        { k: "grid_left", a: 2, b: 0 },
        { k: "grid_adj", a: 1, b: 3 },
        { k: "no_cell", r: 0, c: 0 },
        { k: "grid_left", a: 0, b: 1 },
      ],
      spots: ["palm", "fountain", "wicker_chair", "ferns", "statue", "birdcage"],
      method: "Every row and every column gets exactly one seed. Start from the fixed seed, then use the other rules.",
    },
    {
      kind: "color_mix",
      input: { type: "colors", palette: DYE_COLORS, length: 4 },
      answer: "TEAL,GOLD,CRIMSON,TEAL",
      facts: [
        { k: "recipe", pos: 0, a: "Moonpetal", b: "Ashroot" },
        { k: "mix", a: "Moonpetal", b: "Ashroot", out: "TEAL" },
        { k: "recipe", pos: 1, a: "Emberleaf", b: "Sunthistle" },
        { k: "mix", a: "Emberleaf", b: "Sunthistle", out: "GOLD" },
        { k: "recipe", pos: 2, a: "Duskberry", b: "Ashroot" },
        { k: "mix", a: "Duskberry", b: "Ashroot", out: "CRIMSON" },
        { k: "recipe", pos: 3, a: "Frostmoss", b: "Moonpetal" },
        { k: "mix", a: "Frostmoss", b: "Moonpetal", out: "TEAL" },
      ],
      spots: ["statue", "birdcage", "flower_pots", "watering_can", "palm", "fountain", "wicker_chair", "ferns"],
      method: "Recipe holders say each vial's two pigments; chart holders say what those two make.",
    },
    {
      kind: "combination_lock",
      input: { type: "digits", length: 4 },
      answer: "6142",
      facts: [
        { k: "digit", pos: 0, digit: 6 },
        { k: "digit", pos: 1, digit: 1 },
        { k: "digit", pos: 2, digit: 4 },
        { k: "digit", pos: 3, digit: 2 },
      ],
      spots: ["birdcage", "watering_can", "statue", "flower_pots"],
      method: "Each clue gives one digit of the padlock code by position. Read yours out in order.",
    },
  ],
};

export function buildFallbackRun(roomId: RoomId, playerCount: number, seed: number): GeneratedRun {
  const room = getRoom(roomId);
  const curated = CURATED[roomId]!;
  let offset = 0;
  const puzzles: PuzzleInstance[] = curated.puzzles.map((c, index) => {
    const id = `p${index}`;
    const holders = c.facts.map((_, i) => (i + offset) % playerCount);
    offset += c.facts.length;
    const skin = room.skin[c.kind] as { title: string; prompt: string };
    return {
      pub: { id, kind: c.kind, title: skin.title, prompt: skin.prompt, objectId: room.devices[c.kind]!, input: c.input },
      answer: c.answer,
      fragments: placeFragments(id, c.facts, holders, c.spots, room),
      hints: hintSpecs(c.method),
    };
  });
  return {
    seed: seed >>> 0,
    generatorVersion: GENERATOR_VERSION,
    attempt: -1,
    fallback: true,
    roomId,
    storyId: curated.storyId,
    playerCount,
    puzzles,
  };
}
