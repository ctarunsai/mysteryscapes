import type { PuzzleKind, RoomId } from "../types";

/** World is a fixed 960x540 logical canvas; clients scale it. */
export const WORLD = { width: 960, height: 540 } as const;

export interface RoomObject {
  id: string;
  label: string;
  x: number; // centre
  y: number;
  w: number;
  h: number;
  color: number; // 0xRRGGBB
  kind: "hiding" | "device" | "door";
}

export interface StoryVariant {
  id: string;
  intro: string;
  ending: string;
  /** "Case closed" reveal shown only on the results screen (3-5 lines). */
  epilogue: string[];
}

export interface RoomSkin {
  combination_lock: { title: string; prompt: string; noun: string };
  symbol_match: { title: string; prompt: string; words: string[]; palette: string[] };
  sequence_order: { title: string; prompt: string; items: string[] };
  cipher: { title: string; prompt: string; words: string[]; keys: string[] };
}

export interface RoomDef {
  id: RoomId;
  name: string;
  tagline: string;
  /** Target escape time; going over lowers stars but never ends the run (soft timer). */
  targetSeconds: number;
  puzzleSlots: number;
  pool: PuzzleKind[];
  devices: Record<PuzzleKind, string>; // which object hosts each puzzle kind
  objects: RoomObject[];
  floor: { top: number; bottom: number }; // walkable band (y range)
  palette: { wall: number; floor: number; trim: number; accent: number };
  stories: StoryVariant[];
  skin: RoomSkin;
}

const STUDY: RoomDef = {
  id: "study",
  name: "The Study",
  tagline: "A dusty professor's study. Learn the ropes and crack your first two-person code.",
  targetSeconds: 8 * 60,
  puzzleSlots: 3,
  pool: ["combination_lock", "symbol_match", "sequence_order", "cipher"],
  devices: {
    combination_lock: "safe",
    symbol_match: "astro_clock",
    sequence_order: "display_case",
    cipher: "typewriter",
  },
  floor: { top: 330, bottom: 520 },
  palette: { wall: 0x3b2a20, floor: 0x5a3e2b, trim: 0x8a6a3a, accent: 0xe8c66a },
  objects: [
    { id: "bookshelf", label: "Bookshelf", x: 90, y: 200, w: 120, h: 220, color: 0x6b4226, kind: "hiding" },
    { id: "portrait", label: "Portrait", x: 260, y: 140, w: 90, h: 110, color: 0x8c5a3c, kind: "hiding" },
    { id: "astro_clock", label: "Astronomical Clock", x: 400, y: 190, w: 90, h: 200, color: 0x4a3b6b, kind: "device" },
    { id: "door", label: "Locked Door", x: 520, y: 210, w: 100, h: 180, color: 0x2e1d12, kind: "door" },
    { id: "fireplace", label: "Fireplace", x: 660, y: 240, w: 150, h: 120, color: 0x5c2f1f, kind: "hiding" },
    { id: "safe", label: "Wall Safe", x: 820, y: 150, w: 90, h: 80, color: 0x5d6770, kind: "device" },
    { id: "globe", label: "Globe", x: 880, y: 330, w: 70, h: 90, color: 0x2f6f73, kind: "hiding" },
    { id: "desk", label: "Desk", x: 300, y: 420, w: 170, h: 70, color: 0x7a4b2a, kind: "hiding" },
    { id: "typewriter", label: "Typewriter", x: 300, y: 370, w: 60, h: 30, color: 0x333333, kind: "device" },
    { id: "rug", label: "Rug", x: 560, y: 470, w: 200, h: 60, color: 0x7d2b2b, kind: "hiding" },
    { id: "armchair", label: "Armchair", x: 760, y: 440, w: 90, h: 90, color: 0x2f4f2f, kind: "hiding" },
    { id: "plant", label: "Potted Fern", x: 60, y: 440, w: 60, h: 100, color: 0x2e6b2e, kind: "hiding" },
    { id: "display_case", label: "Display Case", x: 150, y: 360, w: 80, h: 60, color: 0x7f9fa6, kind: "device" },
  ],
  stories: [
    {
      id: "study_heir",
      intro: "Professor Ashdown vanished the night before naming her heir. Her study locked itself behind you.",
      ending: "Behind the last lock: a will naming the gardener, who quietly kept the professor's research alive.",
      epilogue: [
        "Professor Ashdown was never missing. She was testing who would come looking.",
        "The will names Mr. Pell, the gardener, who kept her notebooks safe through every winter.",
        "Her heirs wanted the house. Pell wanted the research to go on.",
        "She leaves the study to all of you, \"for the next curious minds.\"",
      ],
    },
    {
      id: "study_forgery",
      intro: "Someone swapped the professor's star atlas for a forgery. The real one is still in this room, and so are you.",
      ending: "The forger was the professor's own nephew. The real atlas was inside the clock all along.",
      epilogue: [
        "The forged atlas had one star too many, a mistake no astronomer would make.",
        "Young Edmund needed money and knew a buyer for the original.",
        "He hid the real atlas inside the astronomical clock, meaning to collect it later.",
        "You found it first. The atlas goes back on its shelf, and Edmund owes the professor an apology.",
      ],
    },
    {
      id: "study_prank",
      intro: "Your old teacher invited you for tea, then the door clicked shut. 'One last exam,' says a note on the desk.",
      ending: "The professor steps out from behind the bookshelf, beaming. 'Top marks. Same time next year?'",
      epilogue: [
        "Every clue was planted by the professor herself.",
        "She wanted to see her old students solve one more puzzle, together this time.",
        "Tea is still warm on the sideboard.",
        "Your report card: \"Excellent teamwork. Talks things through. Top marks.\"",
      ],
    },
  ],
  skin: {
    combination_lock: { title: "The Professor's Safe", prompt: "A 4-digit wall safe. Its code is scattered around the study.", noun: "safe code" },
    symbol_match: {
      title: "Astronomical Clock",
      prompt: "The clock dial wants a sequence of symbols. One of you has the word order, others have codebook pages.",
      words: ["MOON", "SUN", "KEY", "OWL", "ROSE", "STAR", "CROWN", "EYE"],
      palette: ["☾", "☀", "✦", "◆", "▲", "●", "♣", "♥"],
    },
    sequence_order: {
      title: "Curiosity Cabinet",
      prompt: "Place the artefacts in the right order. Each of you knows only part of the rule.",
      items: ["Inkwell", "Compass", "Hourglass", "Feather", "Lantern", "Skull"],
    },
    cipher: {
      title: "The Typewriter",
      prompt: "A scrambled word must be typed. Someone has the message, someone else has the key word.",
      words: ["ATLAS", "QUILL", "RAVEN", "EMBER", "MANOR", "ORBIT", "PRISM", "SCROLL"],
      keys: ["OWL", "ASH", "ELM", "IVY", "FOG", "INK"],
    },
  },
};

const LIGHTHOUSE: RoomDef = {
  id: "lighthouse",
  name: "Lighthouse Cellar",
  tagline: "Storm outside, a flickering lamp, and messages that only make sense together.",
  targetSeconds: 10 * 60,
  puzzleSlots: 3,
  pool: ["combination_lock", "symbol_match", "sequence_order", "cipher"],
  devices: {
    combination_lock: "sea_chest",
    symbol_match: "signal_lamp",
    sequence_order: "tide_gears",
    cipher: "telegraph",
  },
  floor: { top: 340, bottom: 520 },
  palette: { wall: 0x1f2d3a, floor: 0x2b3a44, trim: 0x4f6a7a, accent: 0x7fd4ff },
  objects: [
    { id: "barrels", label: "Barrels", x: 80, y: 300, w: 110, h: 120, color: 0x6a4a2a, kind: "hiding" },
    { id: "nets", label: "Fishing Nets", x: 220, y: 150, w: 120, h: 110, color: 0x5b6b4b, kind: "hiding" },
    { id: "signal_lamp", label: "Signal Lamp", x: 370, y: 170, w: 80, h: 140, color: 0xb0882a, kind: "device" },
    { id: "door", label: "Storm Hatch", x: 500, y: 200, w: 110, h: 170, color: 0x23303a, kind: "door" },
    { id: "porthole", label: "Porthole", x: 630, y: 130, w: 80, h: 80, color: 0x2a5a7a, kind: "hiding" },
    { id: "telegraph", label: "Telegraph", x: 760, y: 220, w: 80, h: 70, color: 0x444444, kind: "device" },
    { id: "logbook", label: "Logbook Shelf", x: 880, y: 200, w: 90, h: 180, color: 0x5a3b28, kind: "hiding" },
    { id: "anchor", label: "Old Anchor", x: 880, y: 440, w: 90, h: 100, color: 0x55606a, kind: "hiding" },
    { id: "crate", label: "Supply Crate", x: 690, y: 450, w: 110, h: 80, color: 0x7a5a32, kind: "hiding" },
    { id: "tide_gears", label: "Tide Gears", x: 470, y: 450, w: 120, h: 80, color: 0x8a7a5a, kind: "device" },
    { id: "ropes", label: "Coiled Ropes", x: 270, y: 460, w: 100, h: 60, color: 0x9a8058, kind: "hiding" },
    { id: "sea_chest", label: "Sea Chest", x: 110, y: 460, w: 100, h: 70, color: 0x4a3020, kind: "device" },
    { id: "tide_chart", label: "Tide Chart", x: 640, y: 300, w: 90, h: 70, color: 0xc8b88a, kind: "hiding" },
  ],
  stories: [
    {
      id: "lh_keeper",
      intro: "The keeper hasn't lit the lamp in three nights and ships are drifting toward the rocks. The hatch slams behind you.",
      ending: "The keeper was trapped on the gallery above. Together you relight the lamp just as a trawler rounds the point.",
      epilogue: [
        "Old Tom the keeper went up to fix the lamp and the gallery door jammed behind him.",
        "For three nights he waved a lantern that no one saw.",
        "With the lamp lit again, the trawler Maryanne turns away from the rocks.",
        "Tom insists on making everyone cocoa before you leave.",
      ],
    },
    {
      id: "lh_smugglers",
      intro: "Smugglers use this cellar for their cargo. They locked you in when you came looking for your missing friend.",
      ending: "The telegraph reaches the coast guard. The smugglers' boat is met at the harbour, and your friend is safe.",
      epilogue: [
        "The \"fish crates\" were full of stolen ship's instruments.",
        "Your friend had followed the smugglers and been locked in the store room above.",
        "The coast guard meets their boat at first light.",
        "The instruments go back to the harbour museum, and your friend gets a medal.",
      ],
    },
    {
      id: "lh_ghost",
      intro: "Locals say a drowned navigator still signals from this lighthouse. Tonight, the lamp blinks a message just for you.",
      ending: "The 'ghost' was a stuck relay sending an old distress call. You finish the message it never could.",
      epilogue: [
        "There was no drowned navigator, only a relay stuck since a storm forty years ago.",
        "It had been tapping out half of an old distress call ever since.",
        "You finish the message, and the old circuit finally goes quiet.",
        "Somewhere out at sea, a lighthouse log records: \"Signal answered.\"",
      ],
    },
  ],
  skin: {
    combination_lock: { title: "The Sea Chest", prompt: "A brass 4-digit lock on the keeper's sea chest.", noun: "chest code" },
    symbol_match: {
      title: "Signal Lamp",
      prompt: "Flash the right signal flags in order. One of you knows the message, others hold pages of the flag book.",
      words: ["GULL", "WAVE", "SHELL", "STORM", "WHALE", "TIDE", "REEF", "MAST"],
      palette: ["▲", "■", "●", "◆", "★", "✚", "☾", "♠"],
    },
    sequence_order: {
      title: "Tide Gears",
      prompt: "Set the gears in the right order to open the flood gate. The rule is split between you.",
      items: ["Brass gear", "Iron gear", "Copper gear", "Silver gear", "Oak wheel"],
    },
    cipher: {
      title: "Telegraph",
      prompt: "Key in the decoded word. One of you has the intercepted message, another the key word.",
      words: ["BEACON", "HARBOR", "SIGNAL", "ANCHOR", "KEEPER", "STORMS", "COMPASS"],
      keys: ["SEA", "OAR", "BAY", "SKY", "RAY", "FIN"],
    },
  },
};

export const ROOMS: Record<RoomId, RoomDef> = { study: STUDY, lighthouse: LIGHTHOUSE };
export const ROOM_IDS: RoomId[] = ["study", "lighthouse"];

export function getRoom(id: RoomId): RoomDef {
  const room = ROOMS[id];
  if (!room) throw new Error(`Unknown room ${id}`);
  return room;
}

export function hidingSpots(room: RoomDef): RoomObject[] {
  return room.objects.filter((o) => o.kind === "hiding");
}
