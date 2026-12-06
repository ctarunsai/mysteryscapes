/**
 * "Safe chat" (host switch, aimed at kids): messages may only use game words, numbers, single letters,
 * ALL-CAPS codes (cipher text) and the quick phrases. Profanity is still masked on top (filterText).
 */
import type { RoomId } from "./types";
import { QUICK_PHRASES, EMOTES } from "./content/catalog";
import { getRoom, ROOM_IDS } from "./content/rooms";
import { DYE_COLORS } from "./puzzles/colormix";
import { SYMBOL_NAMES } from "./content/symbols";

export type ChatMode = "filtered" | "safe";
export const CHAT_MODES: readonly ChatMode[] = ["filtered", "safe"];

const BASE = `a an the and or but if so i me my mine you your yours we us our it its is are was were be am this that these those here there
what where who which how why when yes no yeah yep nope ok okay k sure maybe not dont don't cant can't can could do does did done have has had got get
look looking see saw found find finding check checked try trying again same different also too only just still now then first second third fourth
fifth last next before after left right up down top bottom middle center centre front back near far behind under over on in at of to from with by
for all every each some none one two three four five six seven eight nine ten zero plus minus more less than equal equals
clue clues code codes number numbers digit digits letter letters word words key lock locked unlock door safe room rooms puzzle hint hints
row rows column columns col cell cells seed seeds vial vials colour color colours colors dye dyes mix mixing chart recipe pigment pigments
symbol symbols star moon circle square triangle diamond cross spade heart sun shape order item items slot position
red blue green yellow orange purple pink white black brown grey gray gold silver
says say said read reads reading write type typed enter press tap click open opened close shut search searched
hi hello hey bye thanks thank thx please pls sorry nice good great cool awesome wow yay haha lol gg well done wait stop go come ready help stuck
think know idea right wrong correct true false quick fast slow hurry team together
make makes made turn turns turned put puts place goes going gives give need needs needed want use used tell said ask mean means between beside next to its
my turn your turn whose has anyone everyone nobody someone something nothing thing things got it get it`;

function tokens(s: string): string[] {
  return s.toLowerCase().split(/[^a-z0-9']+/).filter(Boolean);
}

const cache = new Map<string, Set<string>>();

/** Allowed words for a room (base list + the room's own objects, puzzle words and quick phrases). */
export function safeVocabulary(roomId?: RoomId | null): Set<string> {
  const key = roomId ?? "*";
  const hit = cache.get(key);
  if (hit) return hit;
  const set = new Set<string>(tokens(BASE));
  for (const q of QUICK_PHRASES) tokens(q).forEach((t) => set.add(t));
  for (const c of DYE_COLORS) set.add(c.name.toLowerCase());
  for (const n of Object.values(SYMBOL_NAMES ?? {})) tokens(String(n)).forEach((t) => set.add(t));
  const rooms = roomId ? [roomId] : ROOM_IDS;
  for (const id of rooms) {
    const r = getRoom(id);
    const add = (s: string) => tokens(s).forEach((t) => set.add(t));
    add(r.name);
    r.objects.forEach((o) => add(o.label));
    const sk = r.skin;
    [sk.combination_lock.title, sk.combination_lock.noun, sk.symbol_match.title, sk.sequence_order.title, sk.cipher.title].forEach(add);
    sk.symbol_match.words.forEach(add);
    sk.sequence_order.items.forEach(add);
    sk.cipher.words.forEach(add);
    sk.cipher.keys.forEach(add);
    if (sk.grid_cells) add(sk.grid_cells.title);
    if (sk.color_mix) [sk.color_mix.title, ...sk.color_mix.pigments].forEach(add);
  }
  cache.set(key, set);
  return set;
}

/** true when every token of the message is allowed in Safe chat. */
export function isSafeChatText(text: string, roomId?: RoomId | null): boolean {
  if ((QUICK_PHRASES as readonly string[]).includes(text)) return true;
  if ((EMOTES as readonly string[]).includes(text)) return true;
  const vocab = safeVocabulary(roomId);
  const parts = text.split(/[\s,.;:!?()"/\-+=#&]+/).filter(Boolean);
  if (parts.length === 0) return false;
  for (const raw of parts) {
    const w = raw.replace(/^'+|'+$/g, "");
    if (!w) continue;
    if (/^\d{1,8}$/.test(w)) continue; // codes, counts
    if (/^[A-Za-z]$/.test(w)) continue; // single letters (columns, cipher letters)
    if (/^[A-Z]{2,10}$/.test(w)) continue; // ALL-CAPS codes (cipher text, words from clues)
    if (/^[A-Da-d][1-4]$/.test(w)) continue; // grid cells like B3
    if (/^\d+(st|nd|rd|th)$/i.test(w)) continue;
    if (/^[^\p{L}\p{N}]+$/u.test(w)) continue; // symbols (▲ ■ ●) and emoji-only tokens
    if (vocab.has(w.toLowerCase())) continue;
    return false;
  }
  return true;
}
