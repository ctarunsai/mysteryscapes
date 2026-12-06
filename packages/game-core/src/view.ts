import type { ClientView, ViewClue, Wallet } from "./protocol";
import { GLINT_DELAY_MS, type RoomState } from "./room";
import { getRoom } from "./content/rooms";
import { MAX_AD_HINTS, WRONG_GUESS_PENALTY_SECONDS } from "./scoring";
import { dailyKey, dailyRoomId } from "./daily";

/**
 * The ONLY function that turns server state into something sent over the wire.
 * Strips: seed, answers, other players' clues, tokens, profile ids, undiscovered clues.
 */
export function toClientView(s: RoomState, playerId: string, wallet: Wallet | null, now: number): ClientView {
  const me = s.players.find((p) => p.id === playerId);
  const pr = s.progress;
  const current = pr ? pr.run.puzzles[pr.puzzleIndex] : null;
  const myClues: ViewClue[] = [];
  const notebook: ViewClue[] = [];
  if (pr && me && current) {
    // myClues = the current puzzle only (unchanged v1 meaning); notebook = the player's own clues from solved puzzles.
    const room = getRoom(pr.run.roomId);
    const order = [pr.puzzleIndex, ...pr.run.puzzles.map((_, i) => i).filter((i) => i < pr.puzzleIndex).reverse()];
    for (const idx of order) {
      const pz = pr.run.puzzles[idx];
      const label = room.objects.find((o) => o.id === pz.pub.objectId)?.label ?? pz.pub.title;
      for (const f of pz.fragments) {
        if (f.holder === me.slot && me.discovered.includes(f.id)) {
          const clue = { id: f.id, puzzleId: f.puzzleId, objectId: f.objectId, text: f.text, fact: JSON.parse(JSON.stringify(f.fact)), puzzleLabel: label, puzzleIndex: idx };
          (idx === pr.puzzleIndex ? myClues : notebook).push(clue);
        }
      }
    }
  }
  return {
    roomCode: s.code,
    phase: s.phase,
    you: playerId,
    hostId: s.hostId,
    selectedRoom: s.selectedRoom,
    roomsCompleted: s.roomsCompleted,
    players: s.players.map((p) => ({
      id: p.id,
      customization: { ...p.customization },
      role: p.role,
      ready: p.ready,
      connected: p.connected,
      left: p.left,
      isHost: p.id === s.hostId,
      pos: { ...p.pos },
      facing: p.facing ?? "S",
      anim: p.anim ?? "idle",
      pose3d: p.pose3d ? { ...p.pose3d } : null,
      inspecting: p.inspecting ?? null,
      away: !p.left && (!p.connected || p.away === true),
    })),
    run:
      pr && s.phase === "playing"
        ? {
            runId: pr.runId,
            roomId: pr.run.roomId,
            storyId: pr.run.storyId,
            puzzleIndex: pr.puzzleIndex,
            puzzleCount: pr.run.puzzles.length,
            current: current ? JSON.parse(JSON.stringify(current.pub)) : null,
            solved: [...pr.solved],
            startedAt: pr.startedAt,
            targetSeconds: getRoom(pr.run.roomId).targetSeconds,
            penaltySeconds: pr.wrongGuesses * WRONG_GUESS_PENALTY_SECONDS,
            wrongGuesses: pr.wrongGuesses,
            hintsUsed: pr.hintsUsed,
            hintTokens: pr.hintTokens,
            adHintsLeft: MAX_AD_HINTS - pr.adHintsUsed,
            hints: current ? [...(pr.revealed[current.pub.id] ?? [])] : [],
            searched: Object.entries(pr.searched).map(([objectId, by]) => ({ objectId, by: [...by] })),
            ...myClueInfo(s, playerId, now),
            ...(current && (pr.lockUntil?.[current.pub.id] ?? 0) > now ? { lockedUntil: pr.lockUntil![current.pub.id] } : {}),
            ...(current ? { strikes: pr.strikes?.[current.pub.id] ?? 0 } : {}),
            ...(pr.dailyKey ? { daily: { key: pr.dailyKey } } : {}),
          }
        : null,
    myClues,
    ...(notebook.length ? { notebook } : {}),
    result: s.result
      ? {
          escaped: s.result.escaped,
          roomId: s.result.roomId,
          storyId: s.result.storyId,
          elapsedSeconds: s.result.elapsedSeconds,
          stars: s.result.stars,
          score: s.result.score,
          coins: s.result.coins,
          bonusClaimed: s.result.bonusClaimedBy.includes(playerId),
          wrongGuesses: s.result.wrongGuesses,
          hintsUsed: s.result.hintsUsed,
          ...(s.result.puzzles ? { puzzles: s.result.puzzles.map((p) => ({ ...p })) } : {}),
          ...(s.result.awards ? { awards: s.result.awards.map((a) => ({ ...a })) } : {}),
          // the story reveal is only ever sent on the results screen
          ...(s.phase === "results" && s.result.epilogue ? { epilogue: [...s.result.epilogue] } : {}),
          ...(s.result.dailyKey ? { daily: { key: s.result.dailyKey } } : {}),
          ...(s.result.players ? { players: s.result.players } : {}),
        }
      : null,
    chat: s.chat.map((c) => ({ ...c })),
    chatMode: s.chatMode ?? "filtered",
    wallet,
    serverNow: now,
    daily: { key: dailyKey(now), roomId: dailyRoomId(dailyKey(now)) },
  };
}

/** Playtest 1: the player's own clue progress for the current lock, and (after a delay) where their unfound clues are. */
function myClueInfo(s: RoomState, playerId: string, now: number): { myClueCount?: { found: number; total: number }; glintAt?: number; glint?: string[] } {
  const pr = s.progress;
  const me = s.players.find((p) => p.id === playerId);
  const cur = pr ? pr.run.puzzles[pr.puzzleIndex] : null;
  if (!pr || !me || !cur) return {};
  const mine = cur.fragments.filter((f) => f.holder === me.slot);
  const unfound = mine.filter((f) => !me.discovered.includes(f.id));
  const out: { myClueCount: { found: number; total: number }; glintAt?: number; glint?: string[] } = { myClueCount: { found: mine.length - unfound.length, total: mine.length } };
  if (!unfound.length) return out;
  const hinted = (pr.revealed[cur.pub.id]?.length ?? 0) > 0;
  const glintAt = hinted ? Math.min(now, (pr.puzzleStartedAt ?? pr.startedAt) + GLINT_DELAY_MS) : (pr.puzzleStartedAt ?? pr.startedAt) + GLINT_DELAY_MS;
  out.glintAt = glintAt;
  if (now >= glintAt) out.glint = [...new Set(unfound.map((f) => f.objectId))];
  return out;
}
