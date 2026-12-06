import type { BodyId, Customization, HatId, RoleId } from "../types";
import { isCleanName } from "../safety";

export interface RoleDef {
  id: RoleId;
  name: string;
  blurb: string;
}

export const ROLES: RoleDef[] = [
  { id: "detective", name: "Detective", blurb: "Spots tiny details. Keeps the team's notes straight." },
  { id: "engineer", name: "Engineer", blurb: "Opens panels and runs the decoder machines." },
  { id: "navigator", name: "Navigator", blurb: "Reads maps, charts and orders of things." },
  { id: "medium", name: "Medium", blurb: "Senses what others miss. Very good at guessing (badly)." },
];

export interface CosmeticItem {
  id: string; // e.g. "hat:crown"
  slot: "color" | "body" | "hat";
  value: string;
  name: string;
  cost: number; // 0 = free
}

export const COLORS: { id: string; name: string; hex: string; cost: number }[] = [
  { id: "ruby", name: "Ruby", hex: "#e05252", cost: 0 },
  { id: "sky", name: "Sky", hex: "#4aa3ff", cost: 0 },
  { id: "mint", name: "Mint", hex: "#46c48b", cost: 0 },
  { id: "sun", name: "Sunflower", hex: "#f2c94c", cost: 0 },
  { id: "violet", name: "Violet", hex: "#9b6bff", cost: 0 },
  { id: "coral", name: "Coral", hex: "#ff8a65", cost: 0 },
  { id: "gold", name: "Gold", hex: "#ffd700", cost: 40 },
  { id: "midnight", name: "Midnight", hex: "#2c3e8f", cost: 25 },
  { id: "neon", name: "Neon", hex: "#39ff14", cost: 60 },
];

const BODIES: { id: BodyId; name: string; cost: number }[] = [
  { id: "classic", name: "Classic", cost: 0 },
  { id: "round", name: "Round", cost: 0 },
  { id: "tall", name: "Tall", cost: 15 },
  { id: "tiny", name: "Tiny", cost: 15 },
];

const HATS: { id: HatId; name: string; cost: number }[] = [
  { id: "none", name: "No hat", cost: 0 },
  { id: "cap", name: "Cap", cost: 0 },
  { id: "beanie", name: "Beanie", cost: 0 },
  { id: "detective", name: "Detective Hat", cost: 20 },
  { id: "tophat", name: "Top Hat", cost: 30 },
  { id: "wizard", name: "Wizard Hat", cost: 45 },
  { id: "crown", name: "Golden Crown", cost: 80 },
];

export const COSMETICS: CosmeticItem[] = [
  ...COLORS.map((c) => ({ id: `color:${c.id}`, slot: "color" as const, value: c.id, name: c.name, cost: c.cost })),
  ...BODIES.map((b) => ({ id: `body:${b.id}`, slot: "body" as const, value: b.id, name: b.name, cost: b.cost })),
  ...HATS.map((h) => ({ id: `hat:${h.id}`, slot: "hat" as const, value: h.id, name: h.name, cost: h.cost })),
];

export function cosmeticById(id: string): CosmeticItem | undefined {
  return COSMETICS.find((c) => c.id === id);
}

export function colorHex(id: string): string {
  return COLORS.find((c) => c.id === id)?.hex ?? "#cccccc";
}

export const DEFAULT_CUSTOMIZATION: Customization = { name: "Player", color: "sky", body: "classic", hat: "none" };

/** 3D character look (all free). Hex values are sRGB. */
export const SKIN_TONES: { id: string; name: string; hex: string }[] = [
  { id: "porcelain", name: "Porcelain", hex: "#f1d3c2" },
  { id: "peach", name: "Peach", hex: "#e3b598" },
  { id: "honey", name: "Honey", hex: "#c98e63" },
  { id: "caramel", name: "Caramel", hex: "#a86b45" },
  { id: "umber", name: "Umber", hex: "#7a4a30" },
  { id: "ebony", name: "Ebony", hex: "#4e2f20" },
];
export const HAIR_COLORS: { id: string; name: string; hex: string }[] = [
  { id: "black", name: "Black", hex: "#1a1614" },
  { id: "brown", name: "Brown", hex: "#4a2f1f" },
  { id: "auburn", name: "Auburn", hex: "#7a3220" },
  { id: "blonde", name: "Blonde", hex: "#c9a36a" },
  { id: "silver", name: "Silver", hex: "#b9b6b0" },
];
export const OUTFIT_COLORS: { id: string; name: string; hex: string }[] = [
  { id: "charcoal", name: "Charcoal", hex: "#3a3a3e" },
  { id: "tweed", name: "Tweed", hex: "#7b6748" },
  { id: "navy", name: "Navy", hex: "#22324f" },
  { id: "burgundy", name: "Burgundy", hex: "#6a2231" },
  { id: "forest", name: "Forest", hex: "#2f4a35" },
  { id: "cream", name: "Cream", hex: "#d9cdb4" },
];
const LOOK_IDS = { skin: SKIN_TONES, hair: HAIR_COLORS, outfit: OUTFIT_COLORS } as const;
export function lookHex(slot: keyof typeof LOOK_IDS, id: string | undefined): string | null {
  return LOOK_IDS[slot].find((x) => x.id === id)?.hex ?? null;
}

/** Quick looks in the lobby: 4 presets per role (only free items, so anyone can pick them). */
export interface LookPreset {
  id: string;
  name: string;
  body: BodyId;
  hat: HatId;
  skin: string;
  hair: string;
  outfit: string;
}
export const LOOK_PRESETS: Record<RoleId, LookPreset[]> = {
  detective: [
    { id: "det-1", name: "Gumshoe", body: "classic", hat: "cap", skin: "peach", hair: "brown", outfit: "tweed" },
    { id: "det-2", name: "Night Owl", body: "round", hat: "none", skin: "umber", hair: "black", outfit: "charcoal" },
    { id: "det-3", name: "Sharp Eye", body: "classic", hat: "beanie", skin: "porcelain", hair: "auburn", outfit: "navy" },
    { id: "det-4", name: "Old Hand", body: "round", hat: "none", skin: "caramel", hair: "silver", outfit: "burgundy" },
  ],
  engineer: [
    { id: "eng-1", name: "Tinkerer", body: "round", hat: "beanie", skin: "honey", hair: "black", outfit: "forest" },
    { id: "eng-2", name: "Gearhead", body: "classic", hat: "cap", skin: "ebony", hair: "black", outfit: "navy" },
    { id: "eng-3", name: "Fixer", body: "round", hat: "none", skin: "peach", hair: "blonde", outfit: "charcoal" },
    { id: "eng-4", name: "Spark", body: "classic", hat: "none", skin: "caramel", hair: "auburn", outfit: "burgundy" },
  ],
  navigator: [
    { id: "nav-1", name: "Cartographer", body: "classic", hat: "none", skin: "umber", hair: "brown", outfit: "cream" },
    { id: "nav-2", name: "Wayfinder", body: "round", hat: "cap", skin: "porcelain", hair: "blonde", outfit: "forest" },
    { id: "nav-3", name: "Stargazer", body: "classic", hat: "beanie", skin: "honey", hair: "black", outfit: "navy" },
    { id: "nav-4", name: "Old Salt", body: "round", hat: "none", skin: "peach", hair: "silver", outfit: "tweed" },
  ],
  medium: [
    { id: "med-1", name: "Seer", body: "classic", hat: "none", skin: "porcelain", hair: "black", outfit: "burgundy" },
    { id: "med-2", name: "Dreamer", body: "round", hat: "beanie", skin: "caramel", hair: "auburn", outfit: "cream" },
    { id: "med-3", name: "Whisperer", body: "classic", hat: "none", skin: "ebony", hair: "silver", outfit: "charcoal" },
    { id: "med-4", name: "Oracle", body: "round", hat: "cap", skin: "honey", hair: "brown", outfit: "forest" },
  ],
};

/** Validate + clamp a customization against what the profile owns. Never trusts the client. */
export function sanitizeCustomization(input: Partial<Customization> | undefined, unlocked: string[]): Customization {
  const owns = (slot: string, value: unknown): boolean => {
    const item = COSMETICS.find((c) => c.slot === slot && c.value === value);
    return !!item && (item.cost === 0 || unlocked.includes(item.id));
  };
  const rawName = typeof input?.name === "string" ? input.name : "";
  const cleaned = rawName.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 16);
  const name = cleaned && isCleanName(cleaned) ? cleaned : "Player";
  return {
    name,
    color: owns("color", input?.color) ? (input!.color as string) : DEFAULT_CUSTOMIZATION.color,
    body: owns("body", input?.body) ? (input!.body as BodyId) : DEFAULT_CUSTOMIZATION.body,
    hat: owns("hat", input?.hat) ? (input!.hat as HatId) : DEFAULT_CUSTOMIZATION.hat,
    // optional 3D look: kept only when it is a known id (free items, no wallet check needed)
    ...(lookHex("skin", input?.skin) ? { skin: input!.skin } : {}),
    ...(lookHex("hair", input?.hair) ? { hair: input!.hair } : {}),
    ...(lookHex("outfit", input?.outfit) ? { outfit: input!.outfit } : {}),
  };
}

export const EMOTES = ["👋", "😂", "😱", "🤔", "🎉", "👍", "😡", "💡"] as const;
export const QUICK_PHRASES = [
  "Look here!",
  "I've got a number!",
  "What does yours say?",
  "I found a clue",
  "Nothing here",
  "Ready to try?",
  "Wait!",
  "Nice one!",
] as const;
