/**
 * Client-side parts of the "approved now" items that need no shared code yet:
 * notebook grouping (A11), lockout message parsing (A4), share text fallback (A2) and the optional
 * result extras (A7 epilogue, A8 awards). Optional fields are read defensively so this works against
 * today's server and picks up the shared game-core additions when they land.
 */
import { formatShareText, type PuzzlePublic, type ViewClue, type ViewResult, type ViewRun } from "@mysteryscapes/game-core";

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
    const lbl = list[0].puzzleLabel;
    const idx = list[0].puzzleIndex ?? solvedIdx;
    const title = current ? `Lock ${run.puzzleIndex + 1} · ${cur!.title} (now)` : idx >= 0 ? `Lock ${idx + 1}${lbl ? ` · ${lbl}` : ""} · opened ✔` : "Earlier notes";
    groups.push({ puzzleId, title, current, clues: list });
  }
  const rank = (g: ClueGroup) => (g.current ? 1e6 : (g.clues[0].puzzleIndex ?? run.solved.indexOf(g.puzzleId)));
  return groups.sort((a, b) => rank(b) - rank(a));
}

/** A4: the server rejects guesses during a lockout with e.g. "Locked for 10 s". */
export function lockoutSecondsFromError(message: string): number {
  const m = /locked for (\d+)\s*s/i.exec(message);
  return m ? Math.min(600, Number(m[1])) : 0;
}

export interface ResultExtras {
  epilogue?: string[];
  awards?: { playerId: string; awardId: string; title?: string; line?: string }[];
  puzzles?: { wrong: number; hinted: boolean }[];
  daily?: { key: string } | null;
  players?: number;
}

export const AWARD_NAMES: Record<string, string> = {
  searcher: "🔍 Master Searcher",
  codebreaker: "🗝️ Code Whisperer",
  chatter: "💬 Chatterbox",
  pointer: "📍 Eagle Eye",
  emoter: "🎭 Morale Officer",
  steady: "🧘 Steady Hands",
};

/**
 * A2: spoiler-free share text (no answers, no culprit), via game-core's shared `formatShareText`.
 */
export function shareText(r: ViewResult & ResultExtras, players: number, url: string): string {
  return formatShareText({ roomId: r.roomId, stars: r.stars, elapsedSeconds: r.elapsedSeconds, hintsUsed: r.hintsUsed, players: r.players ?? players, puzzles: r.puzzles, dailyKey: r.daily?.key, url });
}
