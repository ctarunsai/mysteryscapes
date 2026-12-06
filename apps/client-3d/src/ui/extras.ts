/**
 * Client-side parts of the "approved now" items that need no shared code yet:
 * notebook grouping (A11), lockout message parsing (A4), share text fallback (A2) and the optional
 * result extras (A7 epilogue, A8 awards). Optional fields are read defensively so this works against
 * today's server and picks up the shared game-core additions when they land.
 */
import type { PuzzlePublic, ViewClue, ViewResult, ViewRun } from "@mysteryscapes/game-core";

export interface ClueGroup {
  puzzleId: string;
  title: string;
  current: boolean;
  clues: ViewClue[];
}

/** A11: clues grouped by lock, the current lock first, then solved locks newest first. */
export function groupCluesByLock(clues: ViewClue[], run: Pick<ViewRun, "solved" | "puzzleIndex">, cur: Pick<PuzzlePublic, "id" | "title"> | null): ClueGroup[] {
  const by = new Map<string, ViewClue[]>();
  for (const c of clues) {
    const list = by.get(c.puzzleId);
    if (list) list.push(c);
    else by.set(c.puzzleId, [c]);
  }
  const groups: ClueGroup[] = [];
  for (const [puzzleId, list] of by) {
    const solvedIdx = run.solved.indexOf(puzzleId);
    const current = puzzleId === cur?.id;
    const title = current ? `Lock ${run.puzzleIndex + 1} · ${cur!.title} (now)` : solvedIdx >= 0 ? `Lock ${solvedIdx + 1} · opened ✔` : "Earlier notes";
    groups.push({ puzzleId, title, current, clues: list });
  }
  const rank = (g: ClueGroup) => (g.current ? 1e6 : run.solved.indexOf(g.puzzleId));
  return groups.sort((a, b) => rank(b) - rank(a));
}

/** A4: the server rejects guesses during a lockout with e.g. "Locked for 10 s". */
export function lockoutSecondsFromError(message: string): number {
  const m = /locked for (\d+)\s*s/i.exec(message);
  return m ? Math.min(600, Number(m[1])) : 0;
}

export interface ResultExtras {
  epilogue?: string[];
  awards?: { playerId: string; awardId: string; title?: string }[];
  puzzles?: { wrong: number; hinted: boolean }[];
  daily?: { key: string } | null;
}

export const AWARD_NAMES: Record<string, string> = {
  searcher: "🔍 Master Searcher",
  codebreaker: "🗝️ Code Whisperer",
  chatter: "💬 Chatterbox",
  pointer: "📍 Eagle Eye",
  emoter: "🎭 Morale Officer",
  steady: "🧘 Steady Hands",
};

function fmt(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * A2: spoiler-free share text (no answers, no culprit). Same format as the planned game-core
 * `formatShareText`; replace with the shared function once it exists.
 */
export function shareText(r: ViewResult & ResultExtras, roomName: string, players: number, url: string): string {
  const daily = r.daily?.key ? ` (Daily ${r.daily.key})` : "";
  const stars = "⭐".repeat(r.stars) || "—";
  const locks = r.puzzles?.length ? r.puzzles.map((p) => (p.wrong > 0 ? "🔴" : p.hinted ? "🟡" : "🔓")).join("") : "";
  const tail = r.escaped ? "🚪" : "⌛";
  return `Mysteryscapes: ${roomName}${daily} ${stars} ${fmt(r.elapsedSeconds)} | ${r.hintsUsed} hint${r.hintsUsed === 1 ? "" : "s"} | ${players} players\n🔍${locks}${tail} ${url}`;
}
