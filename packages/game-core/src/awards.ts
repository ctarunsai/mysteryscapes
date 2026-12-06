/**
 * Team awards for the results screen: positive-only superlatives from simple per-player counters.
 * Deterministic, at most one award per player, ties broken by slot order, never shaming.
 */
export interface PlayerCounters {
  playerId: string;
  slot: number;
  searches: number;
  clues: number;
  correctGuesses: number;
  messages: number;
  pings: number;
  emotes: number;
}

export type AwardId = "code_whisperer" | "master_searcher" | "clue_keeper" | "chatterbox" | "pathfinder" | "morale_officer" | "steady_hand";

export interface Award {
  playerId: string;
  awardId: AwardId;
  title: string;
  line: string;
}

const DEFS: {
  id: AwardId;
  title: string;
  line: string;
  score: (c: PlayerCounters) => number;
}[] = [
  {
    id: "code_whisperer",
    title: "Code Whisperer",
    line: "Opened the most locks.",
    score: (c) => c.correctGuesses,
  },
  {
    id: "master_searcher",
    title: "Master Searcher",
    line: "Looked in every nook and cranny.",
    score: (c) => c.searches,
  },
  {
    id: "clue_keeper",
    title: "Clue Keeper",
    line: "Found the most clues.",
    score: (c) => c.clues,
  },
  {
    id: "chatterbox",
    title: "Chatterbox",
    line: "Kept the whole team talking.",
    score: (c) => c.messages,
  },
  {
    id: "pathfinder",
    title: "Pathfinder",
    line: "Pointed the team the right way.",
    score: (c) => c.pings,
  },
  {
    id: "morale_officer",
    title: "Morale Officer",
    line: "Kept spirits high.",
    score: (c) => c.emotes,
  },
];

export function computeAwards(players: PlayerCounters[], max = 4): Award[] {
  const sorted = [...players].sort((a, b) => a.slot - b.slot);
  const taken = new Set<string>();
  const out: Award[] = [];
  for (const d of DEFS) {
    if (out.length >= max) break;
    let best: PlayerCounters | null = null;
    for (const p of sorted) {
      if (taken.has(p.playerId)) continue;
      if (d.score(p) > 0 && (!best || d.score(p) > d.score(best))) best = p;
    }
    if (best) {
      taken.add(best.playerId);
      out.push({
        playerId: best.playerId,
        awardId: d.id,
        title: d.title,
        line: d.line,
      });
    }
  }
  // nobody is left out: everyone else gets a warm catch-all (still within the cap)
  for (const p of sorted) {
    if (out.length >= max) break;
    if (!taken.has(p.playerId)) {
      taken.add(p.playerId);
      out.push({
        playerId: p.playerId,
        awardId: "steady_hand",
        title: "Steady Hand",
        line: "Calm under pressure, every time.",
      });
    }
  }
  return out;
}
