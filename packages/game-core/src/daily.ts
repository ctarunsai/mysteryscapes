/**
 * Daily Case: one date-seeded case per team size per UTC day, the same for every team of that size.
 * The key comes from the SERVER clock only. GENERATOR_VERSION is mixed into the seed, so bumping it
 * intentionally changes that day's case.
 */
import { GENERATOR_VERSION, type RoomId } from "./types";
import { ROOM_IDS } from "./content/rooms";
import { deriveSeed } from "./rng";

/** UTC calendar day, "YYYY-MM-DD". */
export function dailyKey(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function dailyRoomId(key: string): RoomId {
  return ROOM_IDS[deriveSeed(0x0da11, "daily-room", key) % ROOM_IDS.length];
}

export function dailySeed(key: string, teamSize: number): number {
  return deriveSeed(0x0da11, GENERATOR_VERSION, "daily", key, teamSize);
}

/** "6 Dec" style label for a daily key (UTC). */
export function dailyLabel(key: string): string {
  const d = new Date(`${key}T00:00:00Z`);
  return `${d.getUTCDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()]}`;
}
