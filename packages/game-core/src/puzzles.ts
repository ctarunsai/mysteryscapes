import type { PuzzleDefinition, ClueDefinition, PuzzleType } from "./types.js";
import { createRng, shuffleArray, pickRandom, pickN } from "./rng.js";

/**
 * Puzzle template: a factory that produces a PuzzleDefinition given a seed
 * and player count. Every puzzle must require ≥2 players by splitting clues.
 */
interface PuzzleTemplate {
  type: PuzzleType;
  roomThemes: string[];
  generate(seed: number, playerCount: number, puzzleIndex: number): PuzzleDefinition;
}

function distributeClues(
  clueTexts: string[],
  playerCount: number,
  rng: () => number
): ClueDefinition[] {
  const playerIndices = Array.from({ length: playerCount }, (_, i) => i);
  const shuffledPlayers = shuffleArray(playerIndices, rng);
  const playersUsed = new Set<number>();

  return clueTexts.map((text, i) => {
    let playerIdx: number;
    if (playersUsed.size < 2 && i < 2) {
      // First two clues go to different players to ensure co-op
      do {
        playerIdx = shuffledPlayers[i % shuffledPlayers.length];
      } while (playersUsed.has(playerIdx) && playersUsed.size < playerCount);
    } else {
      playerIdx = shuffledPlayers[i % playerCount];
    }
    playersUsed.add(playerIdx);
    return { text, assignedToPlayer: playerIdx, clueIndex: i };
  });
}

const SYMBOLS = ["★", "◆", "▲", "●", "■", "♦", "♠", "♣", "♥", "⬟", "⬡", "☽"];
const COLORS = ["red", "blue", "green", "yellow", "purple", "orange", "white", "cyan"];

const COMBINATION_LOCK: PuzzleTemplate = {
  type: "combination_lock",
  roomThemes: ["haunted_mansion", "space_station"],
  generate(seed, playerCount, puzzleIndex) {
    const rng = createRng(seed + puzzleIndex * 1000);
    const digits = Array.from({ length: 4 }, () => Math.floor(rng() * 10));
    const answer = digits.join("");

    const clueTexts = [
      `The first digit is ${digits[0]}. You see it scratched on a mirror.`,
      `The second digit is ${digits[1]}. It's written in dust on the shelf.`,
      `The third digit is ${digits[2]}. It appears in a coded note.`,
      `The last digit is ${digits[3]}. It's on the back of a photograph.`,
    ];

    return {
      id: `combo_${puzzleIndex}_${seed}`,
      type: "combination_lock",
      name: "Combination Lock",
      description: "Find the 4-digit code to unlock the box. Each team member has a clue with one digit.",
      answer,
      clues: distributeClues(clueTexts, playerCount, rng),
      minPlayersNeeded: 2,
      difficulty: 1,
      roomTheme: "",
    };
  },
};

const SYMBOL_MATCHING: PuzzleTemplate = {
  type: "symbol_matching",
  roomThemes: ["haunted_mansion", "space_station"],
  generate(seed, playerCount, puzzleIndex) {
    const rng = createRng(seed + puzzleIndex * 1000 + 100);
    const selectedSymbols = pickN(SYMBOLS, 4, rng);
    const answer = selectedSymbols.join("");

    const clueTexts = [
      `Position 1 shows the symbol: ${selectedSymbols[0]}. You find it carved on a wall.`,
      `Position 2 shows the symbol: ${selectedSymbols[1]}. It glows on a pendant.`,
      `Position 3 shows the symbol: ${selectedSymbols[2]}. Etched into a floor tile.`,
      `Position 4 shows the symbol: ${selectedSymbols[3]}. Projected on the ceiling.`,
    ];

    return {
      id: `symbol_${puzzleIndex}_${seed}`,
      type: "symbol_matching",
      name: "Symbol Sequence",
      description: "Arrange 4 symbols in the correct order. Each player can see one symbol's position.",
      answer,
      clues: distributeClues(clueTexts, playerCount, rng),
      minPlayersNeeded: 2,
      difficulty: 2,
      roomTheme: "",
    };
  },
};

const ORDERING_SEQUENCE: PuzzleTemplate = {
  type: "ordering_sequence",
  roomThemes: ["haunted_mansion"],
  generate(seed, playerCount, puzzleIndex) {
    const rng = createRng(seed + puzzleIndex * 1000 + 200);
    const items = ["candle", "book", "key", "skull", "mirror"];
    const correctOrder = shuffleArray(items, rng).slice(0, 4);
    const answer = correctOrder.join(",");

    const clueTexts = [
      `"${correctOrder[0]}" must come first — it's described in the diary's first entry.`,
      `"${correctOrder[1]}" follows second — the ghost points to it after the first.`,
      `"${correctOrder[2]}" is third — the clock chimes when you place it.`,
      `"${correctOrder[3]}" is last — the final page of the journal confirms it.`,
    ];

    return {
      id: `order_${puzzleIndex}_${seed}`,
      type: "ordering_sequence",
      name: "Ritual Order",
      description: "Place four items in the correct ritual sequence. Clues are split among the team.",
      answer,
      clues: distributeClues(clueTexts, playerCount, rng),
      minPlayersNeeded: 2,
      difficulty: 2,
      roomTheme: "haunted_mansion",
    };
  },
};

const CIPHER_PUZZLE: PuzzleTemplate = {
  type: "cipher",
  roomThemes: ["space_station", "haunted_mansion"],
  generate(seed, playerCount, puzzleIndex) {
    const rng = createRng(seed + puzzleIndex * 1000 + 300);
    const words = ["ESCAPE", "UNLOCK", "BREACH", "LAUNCH", "POWER", "OMEGA", "DELTA", "SIGMA"];
    const word = pickRandom(words, rng);
    const shift = Math.floor(rng() * 25) + 1;
    const encrypted = word
      .split("")
      .map((c) => String.fromCharCode(((c.charCodeAt(0) - 65 + shift) % 26) + 65))
      .join("");
    const answer = word;

    const half = Math.ceil(encrypted.length / 2);
    const clueTexts = [
      `The encrypted message starts with: "${encrypted.slice(0, half)}". Found on a terminal screen.`,
      `The encrypted message ends with: "${encrypted.slice(half)}". Printed on a data chip.`,
      `The Caesar cipher shift is ${shift}. Noted in the engineer's log.`,
    ];

    return {
      id: `cipher_${puzzleIndex}_${seed}`,
      type: "cipher",
      name: "Encrypted Transmission",
      description:
        "Decrypt the encoded message. One player has part of the ciphertext, another has the rest, and someone knows the shift.",
      answer,
      clues: distributeClues(clueTexts, playerCount, rng),
      minPlayersNeeded: 2,
      difficulty: 3,
      roomTheme: "",
    };
  },
};

const JIGSAW_CODE: PuzzleTemplate = {
  type: "jigsaw_code",
  roomThemes: ["space_station"],
  generate(seed, playerCount, puzzleIndex) {
    const rng = createRng(seed + puzzleIndex * 1000 + 400);
    const codeLen = 6;
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const code = Array.from({ length: codeLen }, () => chars[Math.floor(rng() * chars.length)]).join("");
    const answer = code;

    const piece1 = code.slice(0, 2);
    const piece2 = code.slice(2, 4);
    const piece3 = code.slice(4, 6);

    const clueTexts = [
      `Fragment A reads "${piece1}". Found on a circuit board.`,
      `Fragment B reads "${piece2}". Etched on an escape pod panel.`,
      `Fragment C reads "${piece3}". Displayed on the navigation console.`,
    ];

    return {
      id: `jigsaw_${puzzleIndex}_${seed}`,
      type: "jigsaw_code",
      name: "Override Code Fragments",
      description: "Piece together the 6-character override code from fragments scattered across the station.",
      answer,
      clues: distributeClues(clueTexts, playerCount, rng),
      minPlayersNeeded: 2,
      difficulty: 1,
      roomTheme: "space_station",
    };
  },
};

const COLOR_MIX: PuzzleTemplate = {
  type: "color_mix",
  roomThemes: ["haunted_mansion", "space_station"],
  generate(seed, playerCount, puzzleIndex) {
    const rng = createRng(seed + puzzleIndex * 1000 + 500);
    const selected = pickN(COLORS, 3, rng);
    const answer = selected.join(",");

    const clueTexts = [
      `The first potion color is ${selected[0]}. The ghost whispered it to you.`,
      `The second color is ${selected[1]}. You see it in the stained glass reflection.`,
      `The third color is ${selected[2]}. It's the color of the flame in the final candle.`,
    ];

    return {
      id: `color_${puzzleIndex}_${seed}`,
      type: "color_mix",
      name: "Chromatic Key",
      description: "Mix three colors in order to create the key. Each player knows one color.",
      answer,
      clues: distributeClues(clueTexts, playerCount, rng),
      minPlayersNeeded: 2,
      difficulty: 2,
      roomTheme: "",
    };
  },
};

export const PUZZLE_TEMPLATES: PuzzleTemplate[] = [
  COMBINATION_LOCK,
  SYMBOL_MATCHING,
  ORDERING_SEQUENCE,
  CIPHER_PUZZLE,
  JIGSAW_CODE,
  COLOR_MIX,
];

export function getTemplatesForRoom(roomThemeId: string): PuzzleTemplate[] {
  return PUZZLE_TEMPLATES.filter(
    (t) => t.roomThemes.includes(roomThemeId) || t.roomThemes.length === 0
  );
}
