/** Character sprite metadata (written by tools/characters/pack_sprites.py) + colour helpers. */
import type { Anim, Facing, RoleId } from "@mysteryscapes/game-core";
import { colorHex } from "@mysteryscapes/game-core";

export interface SpriteMeta {
  frameWidth: number;
  frameHeight: number;
  originX: number;
  originY: number;
  heightPx: number;
  dirs: Facing[];
  anims: Record<Anim, { frames: number; sheet: string; tint: string }>;
}

export const CHAR_BASE = "/assets/characters/";
export const ROLE_IDS: RoleId[] = ["detective", "engineer", "navigator", "medium"];
export const ANIM_FPS: Record<Anim, number> = { walk: 13, idle: 3, inspect: 9 };

let metaCache: Record<string, SpriteMeta> | null = null;
export async function loadCharacterMeta(): Promise<Record<string, SpriteMeta>> {
  if (metaCache) return metaCache;
  const r = await fetch(CHAR_BASE + "characters.json");
  metaCache = (await r.json()) as Record<string, SpriteMeta>;
  return metaCache;
}

/** Real fabric never looks like a pure UI colour: mute the cosmetic colour toward a warm grey. */
export function fabricTint(colorId: string): number {
  const hex = colorHex(colorId).replace("#", "");
  const n = parseInt(hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex, 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const mix = (c: number, grey: number) => Math.round(c * 0.72 + grey * 0.28);
  return (mix(r, 150) << 16) | (mix(g, 140) << 8) | mix(b, 128);
}

export function cssColor(n: number): string {
  return "#" + n.toString(16).padStart(6, "0");
}
