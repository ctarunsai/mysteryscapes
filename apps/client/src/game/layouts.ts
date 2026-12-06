/**
 * Art-specific data for the realistic 2D rooms: clickable hotspot outlines, foreground occluders (depth sorting),
 * close-up art per object and per-run lighting moods. Coordinates are 960x540 stage units (same as game-core).
 * The walkable floor itself lives in game-core (FLOOR_PLANS) because the server validates movement with it.
 */
import type { RoomId } from "@mysteryscapes/game-core";

export type Pt = [number, number];

export interface Occluder {
  /** Outline cut out of the background and drawn above characters standing behind it (y < baseline). */
  poly: Pt[];
  baseline: number;
}

export interface CloseupDef {
  image: string; // /assets/closeups/<file>
}

export interface LightMood {
  id: string;
  name: string;
  /** Colour-matrix tweaks applied to the whole scene. */
  brightness: number;
  saturation: number;
  hue: number;
  vignette: number;
  /** extra atmosphere */
  dust?: boolean;
  rain?: boolean;
  lightning?: boolean;
  mist?: boolean;
  flicker: number;
}

export interface RoomLayout {
  background: string;
  hotspots: Record<string, Pt[]>;
  occluders: Occluder[];
  closeups: Record<string, CloseupDef>;
  /** Flickering light sources (fire, lamps) for the "alive" feel. */
  lights: { x: number; y: number; r: number; color: number }[];
  moods: LightMood[];
  ambience: "study" | "lighthouse";
}

const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

export const LAYOUTS: Record<RoomId, RoomLayout> = {
  study: {
    background: "/assets/rooms/study.webp",
    hotspots: {
      bookshelf: rect(0, 0, 110, 315),
      portrait: rect(195, 60, 315, 160),
      astro_clock: [[369, 66], [394, 80], [396, 106], [388, 128], [369, 136], [350, 128], [342, 106], [346, 82]],
      door: [[428, 322], [428, 90], [446, 54], [494, 36], [542, 54], [561, 90], [561, 322]],
      fireplace: rect(606, 167, 810, 330),
      safe: rect(797, 92, 862, 166),
      globe: rect(862, 247, 960, 454),
      desk: rect(261, 253, 497, 388),
      typewriter: rect(384, 217, 466, 260),
      rug: [[247, 356], [675, 356], [789, 482], [82, 482]],
      armchair: [[712, 214], [889, 214], [889, 330], [880, 416], [701, 416], [701, 300]],
      plant: [[0, 289], [126, 300], [120, 360], [96, 414], [20, 414], [0, 370]],
      display_case: rect(114, 229, 248, 349),
    },
    occluders: [
      { poly: [[0, 289], [126, 300], [124, 360], [96, 416], [20, 416], [0, 370]], baseline: 414 },
      { poly: [[712, 212], [890, 212], [890, 330], [882, 418], [700, 418], [700, 300]], baseline: 412 },
      { poly: rect(860, 245, 960, 456), baseline: 454 },
      { poly: rect(259, 251, 499, 390), baseline: 388 },
    ],
    closeups: {
      desk: { image: "/assets/closeups/desk-letter.webp" },
      typewriter: { image: "/assets/closeups/typewriter.webp" },
      safe: { image: "/assets/closeups/wall-safe.webp" },
      astro_clock: { image: "/assets/closeups/astro-clock.webp" },
      display_case: { image: "/assets/closeups/display-case.webp" },
    },
    lights: [
      { x: 707, y: 300, r: 120, color: 0xff9a3c },
      { x: 330, y: 215, r: 70, color: 0xffd27a },
      { x: 602, y: 95, r: 55, color: 0xffcf80 },
    ],
    moods: [
      { id: "evening", name: "Late evening", brightness: 1.0, saturation: 1.0, hue: 0, vignette: 0.25, dust: true, flicker: 0.08 },
      { id: "midnight", name: "Past midnight", brightness: 0.82, saturation: 0.85, hue: -6, vignette: 0.42, dust: true, flicker: 0.12 },
      { id: "storm", name: "Stormy night", brightness: 0.9, saturation: 0.9, hue: -10, vignette: 0.35, lightning: true, flicker: 0.16 },
    ],
    ambience: "study",
  },
  lighthouse: {
    background: "/assets/rooms/lighthouse.webp",
    hotspots: {
      barrels: rect(0, 120, 170, 390),
      nets: rect(111, 52, 260, 285),
      signal_lamp: [[276, 130], [348, 130], [348, 240], [352, 370], [268, 370], [276, 240]],
      door: [[388, 344], [388, 140], [410, 116], [512, 116], [534, 140], [534, 344]],
      porthole: [[631, 122], [671, 138], [687, 178], [671, 218], [631, 234], [591, 218], [575, 178], [591, 138]],
      telegraph: rect(541, 236, 705, 386),
      tide_chart: rect(714, 90, 831, 249),
      logbook: rect(804, 86, 960, 225),
      anchor: [[880, 238], [930, 250], [946, 400], [900, 452], [820, 452], [791, 350], [860, 300]],
      crate: rect(670, 307, 829, 411),
      tide_gears: [[430, 480], [440, 400], [470, 345], [540, 334], [600, 345], [645, 400], [645, 480]],
      ropes: [[313, 430], [350, 388], [450, 392], [450, 440], [400, 461], [320, 455]],
      sea_chest: rect(58, 346, 279, 489),
    },
    occluders: [
      { poly: rect(56, 344, 281, 491), baseline: 489 },
      { poly: [[430, 482], [440, 400], [470, 343], [540, 332], [600, 343], [647, 400], [647, 482]], baseline: 480 },
      { poly: [[880, 236], [932, 248], [948, 400], [902, 454], [818, 454], [789, 350], [858, 298]], baseline: 452 },
      { poly: rect(539, 234, 707, 388), baseline: 386 },
      { poly: rect(668, 305, 831, 413), baseline: 411 },
    ],
    closeups: {
      logbook: { image: "/assets/closeups/ships-log.webp" },
      sea_chest: { image: "/assets/closeups/sea-chest.webp" },
      telegraph: { image: "/assets/closeups/telegraph.webp" },
      tide_gears: { image: "/assets/closeups/tide-gears.webp" },
      signal_lamp: { image: "/assets/closeups/signal-lamp.webp" },
    },
    lights: [
      { x: 302, y: 185, r: 90, color: 0xffb54a },
      { x: 630, y: 180, r: 70, color: 0x9fd8ff },
      { x: 610, y: 270, r: 45, color: 0xffb54a },
    ],
    moods: [
      { id: "gale", name: "Full gale", brightness: 0.95, saturation: 1.0, hue: 0, vignette: 0.32, rain: true, lightning: true, flicker: 0.14 },
      { id: "fog", name: "Sea fog", brightness: 1.02, saturation: 0.8, hue: 4, vignette: 0.3, mist: true, flicker: 0.07 },
      { id: "moon", name: "Clear moonlight", brightness: 1.06, saturation: 1.05, hue: -4, vignette: 0.25, dust: true, flicker: 0.05 },
    ],
    ambience: "lighthouse",
  },
};

/** Deterministic pick from the (public) run id so every player sees the same mood. */
export function moodFor(layout: RoomLayout, runId: string): LightMood {
  let h = 2166136261;
  for (const c of runId) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return layout.moods[(h >>> 0) % layout.moods.length];
}

/** Flavour text for searching a spot that holds nothing for you right now (never blank toasts). */
export const EMPTY_LINES: Record<string, string[]> = {
  bookshelf: ["Leather spines, dust, and a pressed flower. Nothing for you here right now.", "You run a finger along the shelf. Old atlases, no notes."],
  portrait: ["The painted manor stares back. Nothing tucked behind the frame for you.", "Only a faint varnish smell behind the canvas."],
  fireplace: ["Warm embers and soot. Whatever was here has burned away.", "The bricks are warm to the touch. Nothing hidden for you."],
  globe: ["The globe spins with a soft creak. No hidden slip this time.", "Faded oceans and old borders. Nothing for you."],
  desk: ["The drawers hold blank paper and a dry pen.", "A tidy desk. Nothing addressed to you yet."],
  rug: ["You lift a corner of the rug. Just floorboards.", "Only dust under the rug."],
  armchair: ["A lost button between the cushions, nothing more.", "The leather creaks. Nothing tucked away for you."],
  plant: ["Damp soil and a ceramic pot. Nothing buried here for you.", "The fern rustles. Nothing for you."],
  barrels: ["Salted fish, by the smell of it. Nothing for you.", "Empty barrels echo when you knock."],
  nets: ["Knotted rope and a dried starfish. Nothing for you.", "Tangled nets, no message caught in them."],
  porthole: ["Rain lashes the glass. The beam sweeps past.", "Just the storm outside."],
  tide_chart: ["Old soundings and pencil marks. Nothing new for you.", "The chart curls at the edges. Nothing for you."],
  logbook: ["Pages of weather reports. Nothing for you yet.", "The keeper's neat handwriting, but no clue for you."],
  anchor: ["Cold iron, flaking rust. Nothing for you.", "Barnacles, not clues."],
  crate: ["Candles and lamp oil. Nothing for you.", "Straw packing and a dented tin."],
  ropes: ["Heavy coils of wet rope. Nothing for you.", "You uncoil a length of rope. Nothing hidden."],
};
