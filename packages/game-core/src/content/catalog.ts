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
