/**
 * Spoiler-free share text (Wordle style): stars, time, hints and one emoji per lock. Never answers or culprits.
 * 🔓 clean · 🟡 hinted · 🔴 wrong codes on that lock.
 */
import { getRoom } from "./content/rooms";
import { dailyLabel } from "./daily";
import type { RoomId } from "./types";

export interface ShareInput {
  roomId: RoomId;
  stars: number;
  elapsedSeconds: number;
  hintsUsed: number;
  players: number;
  puzzles?: { wrong: number; hinted: boolean }[];
  dailyKey?: string;
  url?: string;
}

const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function formatShareText(r: ShareInput): string {
  const room = getRoom(r.roomId).name;
  const daily = r.dailyKey ? ` (Daily ${dailyLabel(r.dailyKey)})` : "";
  const stars = "⭐".repeat(Math.max(0, Math.min(3, r.stars))) + "☆".repeat(3 - Math.max(0, Math.min(3, r.stars)));
  const locks = (r.puzzles ?? []).map((p) => (p.wrong > 0 ? "🔴" : p.hinted ? "🟡" : "🔓")).join("");
  const line1 = `Mysteryscapes: ${room}${daily} ${stars} ${mmss(r.elapsedSeconds)} | ${r.hintsUsed} ${r.hintsUsed === 1 ? "hint" : "hints"} | ${r.players} players`;
  const line2 = `🔍${locks}🚪 ${r.url ?? "https://mysteryscapes.pages.dev"}`;
  return `${line1}\n${line2}`;
}
