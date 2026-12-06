/**
 * Achievements + daily escape streak, stored server-side on the guest profile (ProfileDO on Cloudflare).
 * Positive-only. Counters only move on server-confirmed escapes (the room's "progress" effect), never on client claims.
 * Streak days use the server's UTC date (same clock as the Daily Case).
 */
import type { RoomId } from "./types";
import { ROOM_IDS } from "./content/rooms";
import { dailyKey } from "./daily";

export interface AchievementDef {
  id: string;
  name: string;
  desc: string;
  icon: string;
}

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: "first_escape", name: "First Escape", desc: "Escape your first room.", icon: "🗝️" },
  { id: "three_stars", name: "Star Detective", desc: "Escape with 3 stars.", icon: "⭐" },
  { id: "no_hints", name: "Sharp Minds", desc: "Escape without using a hint.", icon: "🧠" },
  { id: "flawless", name: "Clean Sweep", desc: "Escape without a single wrong code.", icon: "✨" },
  { id: "speedy", name: "Quick Thinkers", desc: "Escape in under half the target time.", icon: "⏱️" },
  { id: "daily_case", name: "Daily Detective", desc: "Solve a Daily Case.", icon: "📅" },
  { id: "full_house", name: "Full House", desc: "Escape with a team of four.", icon: "👥" },
  { id: "grand_tour", name: "Grand Tour", desc: "Escape every room at least once.", icon: "🏛️" },
  { id: "streak_3", name: "On a Roll", desc: "Escape on 3 days in a row.", icon: "🔥" },
  { id: "streak_7", name: "Week of Mysteries", desc: "Escape on 7 days in a row.", icon: "🏆" },
  { id: "veteran", name: "Veteran", desc: "Escape 10 rooms.", icon: "🎖️" },
];

export function achievementById(id: string): AchievementDef | undefined {
  return ACHIEVEMENTS.find((a) => a.id === id);
}

export interface Streak {
  count: number;
  best: number;
  lastDay: string; // UTC "YYYY-MM-DD" of the last escape
}

export interface ProgressStats {
  escapes: number;
  rooms: string[]; // distinct room ids escaped
}

/** The parts of a profile this module owns (all optional so old stored profiles still load). */
export interface ProgressFields {
  achievements?: string[];
  streak?: Streak;
  stats?: ProgressStats;
  tutorialDone?: boolean;
}

export interface EscapeInfo {
  roomId: RoomId;
  stars: number;
  hintsUsed: number;
  wrongGuesses: number;
  elapsedSeconds: number;
  targetSeconds: number;
  players: number;
  daily: boolean;
}

function prevDay(key: string): string {
  return new Date(Date.parse(`${key}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

/** Pure: applies one escape to the profile's progress fields. Returns the new fields and newly unlocked ids. */
export function applyEscape<P extends ProgressFields>(profile: P, info: EscapeInfo, now: number): { profile: P; unlocked: string[] } {
  const day = dailyKey(now);
  const had = new Set(profile.achievements ?? []);
  const stats: ProgressStats = { escapes: (profile.stats?.escapes ?? 0) + 1, rooms: [...new Set([...(profile.stats?.rooms ?? []), info.roomId])] };
  const old = profile.streak;
  let streak: Streak;
  if (old && old.lastDay === day) streak = { ...old };
  else if (old && old.lastDay === prevDay(day)) streak = { count: old.count + 1, best: Math.max(old.best, old.count + 1), lastDay: day };
  else streak = { count: 1, best: Math.max(old?.best ?? 0, 1), lastDay: day };

  const earned: string[] = ["first_escape"];
  if (info.stars >= 3) earned.push("three_stars");
  if (info.hintsUsed === 0) earned.push("no_hints");
  if (info.wrongGuesses === 0) earned.push("flawless");
  if (info.elapsedSeconds > 0 && info.elapsedSeconds <= info.targetSeconds / 2) earned.push("speedy");
  if (info.daily) earned.push("daily_case");
  if (info.players >= 4) earned.push("full_house");
  if (ROOM_IDS.every((r) => stats.rooms.includes(r))) earned.push("grand_tour");
  if (streak.count >= 3) earned.push("streak_3");
  if (streak.count >= 7) earned.push("streak_7");
  if (stats.escapes >= 10) earned.push("veteran");
  const unlocked = earned.filter((id) => !had.has(id));
  return { profile: { ...profile, stats, streak, achievements: [...had, ...unlocked] }, unlocked };
}

/** Streak as the player should see it today: a streak whose last day is older than yesterday has lapsed. */
export function currentStreak(streak: Streak | undefined, now: number): number {
  if (!streak) return 0;
  const day = dailyKey(now);
  return streak.lastDay === day || streak.lastDay === prevDay(day) ? streak.count : 0;
}
