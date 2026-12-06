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
  /** Round 2 kinds (only rooms whose pool uses them define them). */
  grid_cells?: { title: string; prompt: string; noun: string };
  color_mix?: { title: string; prompt: string; noun: string; pigments: string[] };
}

export interface RoomDef {
  id: RoomId;
  name: string;
  tagline: string;
  /** Target escape time; going over lowers stars but never ends the run (soft timer). */
  targetSeconds: number;
  puzzleSlots: number;
  pool: PuzzleKind[];
  devices: Partial<Record<PuzzleKind, string>>; // which object hosts each puzzle kind in the pool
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


const CONSERVATORY: RoomDef = {
  id: "conservatory",
  name: "The Moonlit Conservatory",
  tagline: "A Victorian glasshouse at midnight. Plant the seed tray, mix the dyes and find the way out.",
  targetSeconds: 9 * 60,
  puzzleSlots: 3,
  pool: ["grid_cells", "color_mix", "combination_lock", "cipher", "sequence_order"],
  devices: {
    grid_cells: "seed_tray",
    color_mix: "dye_bench",
    combination_lock: "tool_locker",
    cipher: "herbarium",
    sequence_order: "orchid_shelf",
  },
  floor: { top: 362, bottom: 536 },
  palette: { wall: 0x1d3a3a, floor: 0x6b4a3a, trim: 0xd8e2dc, accent: 0xe8b04a },
  objects: [
    { id: "palm", label: "Potted Palm", x: 112, y: 258, w: 220, h: 310, color: 0x2e6b3e, kind: "hiding" },
    { id: "statue", label: "Cherub Statue", x: 50, y: 340, w: 90, h: 145, color: 0x9a9a8a, kind: "hiding" },
    { id: "birdcage", label: "Birdcage", x: 252, y: 143, w: 70, h: 126, color: 0xb08d3c, kind: "hiding" },
    { id: "seed_tray", label: "Seed Tray", x: 286, y: 312, w: 230, h: 124, color: 0x7a5a3a, kind: "device" },
    { id: "door", label: "Glass Door", x: 482, y: 222, w: 140, h: 278, color: 0xa8c8c8, kind: "door" },
    { id: "dye_bench", label: "Dye Bench", x: 633, y: 297, w: 150, h: 117, color: 0x5a3a2a, kind: "device" },
    { id: "tool_locker", label: "Tool Locker", x: 770, y: 235, w: 128, h: 225, color: 0x2f5a3a, kind: "device" },
    { id: "orchid_shelf", label: "Orchid Shelf", x: 872, y: 205, w: 176, h: 160, color: 0x8a6a4a, kind: "device" },
    { id: "herbarium", label: "Herbarium Book", x: 865, y: 360, w: 160, h: 160, color: 0xe8dcb8, kind: "device" },
    { id: "fountain", label: "Stone Fountain", x: 318, y: 418, w: 188, h: 104, color: 0x8a8a80, kind: "hiding" },
    { id: "wicker_chair", label: "Wicker Chair", x: 712, y: 382, w: 132, h: 154, color: 0xe0dccc, kind: "hiding" },
    { id: "flower_pots", label: "Flower Pots", x: 811, y: 448, w: 66, h: 100, color: 0xb0603a, kind: "hiding" },
    { id: "watering_can", label: "Watering Can", x: 886, y: 474, w: 132, h: 112, color: 0x9aa0a0, kind: "hiding" },
    { id: "ferns", label: "Fern Pots", x: 80, y: 458, w: 170, h: 165, color: 0x2e6b2e, kind: "hiding" },
  ],
  stories: [
    {
      id: "cons_bloom",
      intro: "The moon orchid blooms once every twelve years, tonight. Someone locked the glasshouse to keep it to themselves, with you inside.",
      ending: "The orchid opens as the last lock clicks. The botanist's apprentice wanted everyone to see it, not just the collectors.",
      epilogue: [
        "The collector Lord Vane paid to have the conservatory sealed for the bloom.",
        "His plan: cut the orchid at midnight and sell it before dawn.",
        "The apprentice, Nell, hid the clues so only a team could open the doors again.",
        "By morning the whole town has seen the moon orchid, and Vane's carriage leaves empty.",
      ],
    },
    {
      id: "cons_seeds",
      intro: "Seeds from a lost island garden vanished from the botanical society. The trail ends here, among the ferns.",
      ending: "The seeds were never stolen: the old gardener planted them, a few in every tray, to keep them alive.",
      epilogue: [
        "The society wanted the seeds locked in a vault, as a trophy.",
        "Old Mr. Brannigan knew seeds in a vault are just dust waiting to happen.",
        "So he planted them, one tray at a time, and left notes for whoever came looking.",
        "The island garden grows again, right here under the glass.",
      ],
    },
    {
      id: "cons_ghost",
      intro: "Visitors swear a lady in grey waters the plants at midnight. Tonight the doors locked themselves, and the watering can is still dripping.",
      ending: "The 'ghost' was the conservatory's own automatic watering pipe, built by its first owner and forgotten for a century.",
      epilogue: [
        "Agatha Fern built this glasshouse in 1871, along with a clockwork watering system.",
        "When the pipes rusted shut, the town forgot it existed.",
        "Tonight's storm knocked it back to life, and its valves rattled every lock in the house.",
        "The 'lady in grey' turns out to be a very old, very loyal machine.",
      ],
    },
  ],
  skin: {
    combination_lock: { title: "Tool Locker", prompt: "A brass 4-wheel padlock on the gardener's tool locker.", noun: "padlock code" },
    symbol_match: {
      title: "Plant Labels",
      prompt: "Match the plant labels to their symbols.",
      words: ["FERN", "IVY", "ROSE", "LILY", "MOSS", "SAGE", "MINT", "PALM"],
      palette: ["▲", "■", "●", "◆", "★", "✚", "☾", "♠"],
    },
    sequence_order: {
      title: "Orchid Shelf",
      prompt: "Put the prize orchids back on the shelf in their show order. The rule is split between you.",
      items: ["Moth orchid", "Ghost orchid", "Slipper orchid", "Vanilla orchid", "Tiger orchid"],
    },
    cipher: {
      title: "Herbarium",
      prompt: "The botanist wrote the password in code. One of you has the coded entry, another the key word.",
      words: ["ORCHID", "LOTUS", "BLOSSOM", "THISTLE", "BRAMBLE", "SAFFRON", "VIOLET"],
      keys: ["SAP", "ROOT", "BUD", "OAK", "ELM", "DEW"],
    },
    grid_cells: {
      title: "Seed Tray",
      prompt: "Plant one seed in every row and every column of the tray. Each of you holds some of the gardener's planting rules.",
      noun: "seed",
    },
    color_mix: {
      title: "Dye Bench",
      prompt: "Fill the four vials with the right dyes, left to right. Some of you have the recipes, others the mixing chart.",
      noun: "vial",
      pigments: ["Moonpetal", "Ashroot", "Emberleaf", "Frostmoss", "Duskberry", "Sunthistle"],
    },
  },
};

export const ROOMS: Record<RoomId, RoomDef> = { study: STUDY, lighthouse: LIGHTHOUSE, conservatory: CONSERVATORY };
export const ROOM_IDS: RoomId[] = ["study", "lighthouse", "conservatory"];

export function getRoom(id: RoomId): RoomDef {
  const room = ROOMS[id];
  if (!room) throw new Error(`Unknown room ${id}`);
  return room;
}

export function hidingSpots(room: RoomDef): RoomObject[] {
  return room.objects.filter((o) => o.kind === "hiding");
}
