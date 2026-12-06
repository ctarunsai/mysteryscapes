import type { ClientView, ViewClue, Wallet } from "./protocol";
import type { RoomState } from "./room";
import { getRoom } from "./content/rooms";
import { MAX_AD_HINTS, WRONG_GUESS_PENALTY_SECONDS } from "./scoring";

/**
 * The ONLY function that turns server state into something sent over the wire.
 * Strips: seed, answers, other players' clues, tokens, profile ids, undiscovered clues.
 */
export function toClientView(s: RoomState, playerId: string, wallet: Wallet | null, now: number): ClientView {
  const me = s.players.find((p) => p.id === playerId);
  const pr = s.progress;
  const current = pr ? pr.run.puzzles[pr.puzzleIndex] : null;
  const myClues: ViewClue[] = [];
  if (pr && me && current) {
    for (const f of current.fragments) {
      if (f.holder === me.slot && me.discovered.includes(f.id)) {
        myClues.push({ id: f.id, puzzleId: f.puzzleId, objectId: f.objectId, text: f.text, fact: JSON.parse(JSON.stringify(f.fact)) });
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
          }
        : null,
    myClues,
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
        }
      : null,
    chat: s.chat.map((c) => ({ ...c })),
    wallet,
    serverNow: now,
  };
}
