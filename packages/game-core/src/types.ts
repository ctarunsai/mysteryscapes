/** Bump whenever generation output for a given seed changes. Recorded with every run. */
export const GENERATOR_VERSION = "2.1.0";

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;

export type RoleId = "detective" | "engineer" | "navigator" | "medium";
export type BodyId = "classic" | "round" | "tall" | "tiny";
export type HatId = "none" | "cap" | "beanie" | "tophat" | "detective" | "crown" | "wizard";
export type RoomId = "study" | "lighthouse" | "conservatory";
export type PuzzleKind = "combination_lock" | "symbol_match" | "sequence_order" | "cipher" | "grid_cells" | "color_mix";

export interface Customization {
  name: string;
  color: string; // colour id from catalog
  body: BodyId;
  hat: HatId;
  /** 3D look (optional, free): ids from SKIN_TONES / HAIR_COLORS / OUTFIT_COLORS. Missing = the model's own look. */
  skin?: string;
  hair?: string;
  outfit?: string;
}

/** A single atomic piece of information. Structured so the solver can reason about it. */
export type Fact =
  | { k: "digit"; pos: number; digit: number }
  | { k: "digit_rel"; pos: number; ofPos: number; delta: number } // d[pos] = d[ofPos] + delta
  | { k: "glyph_map"; word: string; symbol: string }
  | { k: "word_order"; words: string[] }
  | { k: "before"; a: string; b: string } // a placed somewhere before b
  | { k: "position"; item: string; pos: number } // 0-based slot
  | { k: "not_position"; item: string; pos: number }
  | { k: "adjacent"; a: string; b: string }
  | { k: "ciphertext"; text: string }
  | { k: "cipher_key"; key: string }
  // Seed Tray (grid_cells): one mark per row and column
  | { k: "cell"; r: number; c: number }
  | { k: "no_cell"; r: number; c: number }
  | { k: "grid_left"; a: number; b: number } // row a's mark is left of row b's
  | { k: "grid_adj"; a: number; b: number } // rows a and b use neighbouring columns
  // Dye Bench (color_mix)
  | { k: "recipe"; pos: number; a: string; b: string }
  | { k: "mix"; a: string; b: string; out: string };

export type InputSpec =
  | { type: "digits"; length: number }
  | { type: "symbols"; palette: string[]; length: number }
  | { type: "order"; items: string[] }
  | { type: "word"; length: number }
  /** v3: tap one cell per row/column; answer "row:col,..." */
  | { type: "grid"; rows: number; cols: number }
  /** v3: pick a colour per slot; answer "NAME,NAME,..." */
  | { type: "colors"; palette: { name: string; hex: string }[]; length: number };

/** What every player is allowed to see about a puzzle. */
export interface PuzzlePublic {
  id: string; // "p0", "p1", ... never derived from the seed
  kind: PuzzleKind;
  title: string;
  prompt: string;
  objectId: string; // room object where the device sits
  input: InputSpec;
}

/** A private clue: belongs to one player (holder = player slot) and is hidden in one room object. */
export interface Fragment {
  id: string; // "p0f2"
  puzzleId: string;
  holder: number; // player slot index (0-based)
  objectId: string;
  fact: Fact;
  text: string;
}

export type HintSpec =
  | { t: "holders" } // who holds clues for this puzzle
  | { t: "places" } // where the clues are hidden
  | { t: "method"; text: string }; // how to combine clues (never the answer)

export interface PuzzleInstance {
  pub: PuzzlePublic;
  answer: string; // canonical answer, server-only
  fragments: Fragment[];
  hints: HintSpec[];
}

export interface GeneratedRun {
  seed: number; // server-only
  generatorVersion: string;
  attempt: number; // which retry produced it (0-based)
  fallback: boolean; // true when the curated layout was used
  roomId: RoomId;
  storyId: string;
  playerCount: number;
  puzzles: PuzzleInstance[];
}

export interface Vec2 {
  x: number;
  y: number;
}
