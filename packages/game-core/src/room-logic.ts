import type {
  RoomState,
  ClientRoomState,
  ClientPlayer,
  ClientPuzzle,
  Player,
  PlayerCustomization,
  PlayerRole,
  ChatMessage,
  PrivateClue,
  GeneratedRun,
} from "./types.js";
import { generateRun } from "./generator.js";
import { checkSolvability, FALLBACK_LAYOUTS } from "./solver.js";
import { calculateScore, calculateCoins } from "./scoring.js";
import { getTemplatesForRoom, PUZZLE_TEMPLATES } from "./puzzles.js";

export function createRoomState(roomCode: string): RoomState {
  return {
    roomCode,
    phase: "lobby",
    players: [],
    run: null,
    solvedPuzzleIds: [],
    currentPuzzleIndex: 0,
    timerStartedAt: null,
    timerDurationMs: 0,
    hintsUsed: 0,
    maxHints: 3,
    chatMessages: [],
    emotes: [],
    pings: [],
    score: 0,
    coinsRewarded: 0,
  };
}

export function addPlayer(
  state: RoomState,
  playerId: string,
  customization: PlayerCustomization
): RoomState | string {
  if (state.phase !== "lobby") return "Game already in progress";
  if (state.players.length >= 4) return "Room is full (max 4 players)";
  if (state.players.some((p) => p.id === playerId)) return "Already in room";

  const roles: PlayerRole[] = ["investigator", "decoder", "scout", "analyst"];
  const usedRoles = new Set(state.players.map((p) => p.role));
  const defaultRole = roles.find((r) => !usedRoles.has(r)) ?? "investigator";

  return {
    ...state,
    players: [
      ...state.players,
      {
        id: playerId,
        customization,
        role: defaultRole,
        ready: false,
        connected: true,
        privateClues: [],
        coins: 0,
      },
    ],
  };
}

export function removePlayer(state: RoomState, playerId: string): RoomState {
  return {
    ...state,
    players: state.players.filter((p) => p.id !== playerId),
  };
}

export function setPlayerReady(
  state: RoomState,
  playerId: string,
  ready: boolean
): RoomState {
  return {
    ...state,
    players: state.players.map((p) =>
      p.id === playerId ? { ...p, ready } : p
    ),
  };
}

export function setPlayerRole(
  state: RoomState,
  playerId: string,
  role: PlayerRole
): RoomState {
  return {
    ...state,
    players: state.players.map((p) =>
      p.id === playerId ? { ...p, role } : p
    ),
  };
}

export function setPlayerConnected(
  state: RoomState,
  playerId: string,
  connected: boolean
): RoomState {
  return {
    ...state,
    players: state.players.map((p) =>
      p.id === playerId ? { ...p, connected } : p
    ),
  };
}

export function startGame(state: RoomState): RoomState | string {
  if (state.phase !== "lobby") return "Not in lobby";
  if (state.players.length < 2) return "Need at least 2 players";
  if (!state.players.every((p) => p.ready)) return "Not all players are ready";

  const seed = Date.now();
  const run = generateValidRun(seed, state.players.length);
  if (!run) return "Failed to generate a valid run";

  const playersWithClues = assignClues(state.players, run);
  const theme =
    run.roomThemeId === "haunted_mansion"
      ? { timerMinutes: 10 }
      : { timerMinutes: 12 };

  return {
    ...state,
    phase: "playing",
    run,
    players: playersWithClues,
    timerStartedAt: Date.now(),
    timerDurationMs: theme.timerMinutes * 60 * 1000,
    currentPuzzleIndex: 0,
    solvedPuzzleIds: [],
    hintsUsed: 0,
    score: 0,
    coinsRewarded: 0,
  };
}

export function startGameWithSeed(
  state: RoomState,
  seed: number,
  roomThemeId?: string
): RoomState | string {
  if (state.phase !== "lobby") return "Not in lobby";
  if (state.players.length < 2) return "Need at least 2 players";
  if (!state.players.every((p) => p.ready)) return "Not all players are ready";

  const run = generateValidRun(seed, state.players.length, roomThemeId);
  if (!run) return "Failed to generate a valid run";

  const playersWithClues = assignClues(state.players, run);
  const theme =
    run.roomThemeId === "haunted_mansion"
      ? { timerMinutes: 10 }
      : { timerMinutes: 12 };

  return {
    ...state,
    phase: "playing",
    run,
    players: playersWithClues,
    timerStartedAt: Date.now(),
    timerDurationMs: theme.timerMinutes * 60 * 1000,
    currentPuzzleIndex: 0,
    solvedPuzzleIds: [],
    hintsUsed: 0,
    score: 0,
    coinsRewarded: 0,
  };
}

function generateValidRun(
  seed: number,
  playerCount: number,
  roomThemeId?: string
): GeneratedRun | null {
  for (let attempt = 0; attempt < 20; attempt++) {
    const run = generateRun({
      seed: seed + attempt,
      playerCount,
      roomThemeId,
    });
    const result = checkSolvability(run);
    if (result.solvable && result.requiresMultiplePlayers) {
      return run;
    }
  }

  // Fallback to hand-checked layout
  const themeId = roomThemeId ?? "haunted_mansion";
  const fallback = FALLBACK_LAYOUTS[themeId];
  if (!fallback) return null;

  const run = generateRun({ seed, playerCount, roomThemeId: themeId });
  return run;
}

function assignClues(players: Player[], run: GeneratedRun): Player[] {
  const clueMap = new Map<number, PrivateClue[]>();
  for (let i = 0; i < players.length; i++) {
    clueMap.set(i, []);
  }

  for (const puzzle of run.puzzles) {
    for (const clue of puzzle.clues) {
      const playerIdx = clue.assignedToPlayer % players.length;
      clueMap.get(playerIdx)!.push({
        puzzleId: puzzle.id,
        clueText: clue.text,
        clueIndex: clue.assignedToPlayer,
      });
    }
  }

  return players.map((p, i) => ({
    ...p,
    privateClues: clueMap.get(i) ?? [],
  }));
}

export function attemptPuzzle(
  state: RoomState,
  puzzleId: string,
  answer: string
): { state: RoomState; correct: boolean; message: string } {
  if (state.phase !== "playing" || !state.run) {
    return { state, correct: false, message: "Game not in progress" };
  }

  const puzzle = state.run.puzzles.find((p) => p.id === puzzleId);
  if (!puzzle) {
    return { state, correct: false, message: "Puzzle not found" };
  }

  if (state.solvedPuzzleIds.includes(puzzleId)) {
    return { state, correct: false, message: "Already solved" };
  }

  const normalizedAnswer = answer.trim().toLowerCase();
  const normalizedCorrect = puzzle.answer.trim().toLowerCase();

  if (normalizedAnswer === normalizedCorrect) {
    const newSolved = [...state.solvedPuzzleIds, puzzleId];
    const allSolved = newSolved.length === state.run.puzzles.length;
    const nextIndex = Math.min(
      state.currentPuzzleIndex + 1,
      state.run.puzzles.length - 1
    );

    if (allSolved) {
      const timeRemaining = state.timerStartedAt
        ? Math.max(
            0,
            state.timerDurationMs - (Date.now() - state.timerStartedAt)
          )
        : 0;
      const score = calculateScore({
        puzzlesSolved: newSolved.length,
        totalPuzzles: state.run.puzzles.length,
        hintsUsed: state.hintsUsed,
        timeRemainingMs: timeRemaining,
        totalTimeMs: state.timerDurationMs,
        escaped: true,
      });
      const coins = calculateCoins(score, true);

      return {
        state: {
          ...state,
          solvedPuzzleIds: newSolved,
          currentPuzzleIndex: nextIndex,
          phase: "escaped",
          score,
          coinsRewarded: coins,
        },
        correct: true,
        message: "All puzzles solved! You escaped!",
      };
    }

    return {
      state: {
        ...state,
        solvedPuzzleIds: newSolved,
        currentPuzzleIndex: nextIndex,
      },
      correct: true,
      message: "Correct! Moving to next puzzle.",
    };
  }

  return { state, correct: false, message: "Incorrect answer. Try again!" };
}

export function useHint(
  state: RoomState,
  puzzleId: string
): { state: RoomState; hint: string | null } {
  if (state.phase !== "playing" || !state.run) {
    return { state, hint: null };
  }
  if (state.hintsUsed >= state.maxHints) {
    return { state, hint: null };
  }

  const puzzle = state.run.puzzles.find((p) => p.id === puzzleId);
  if (!puzzle) return { state, hint: null };

  const hints = generateHints(puzzle);
  const hintIndex = Math.min(state.hintsUsed, hints.length - 1);

  return {
    state: { ...state, hintsUsed: state.hintsUsed + 1 },
    hint: hints[hintIndex],
  };
}

function generateHints(puzzle: { type: string; answer: string }): string[] {
  const answer = puzzle.answer;
  switch (puzzle.type) {
    case "combination_lock":
      return [
        `The code has ${answer.length} digits.`,
        `The first digit is ${answer[0]}.`,
        `The code starts with ${answer.slice(0, 2)}.`,
      ];
    case "cipher":
      return [
        "Try a Caesar cipher — shift each letter backwards.",
        `The answer has ${answer.length} letters.`,
        `It starts with "${answer[0]}".`,
      ];
    default:
      return [
        "Look at all the clues your team has collected.",
        `The answer has ${answer.length} characters.`,
        `It starts with "${answer.slice(0, 2)}".`,
      ];
  }
}

export function checkTimer(state: RoomState): RoomState {
  if (
    state.phase !== "playing" ||
    !state.timerStartedAt ||
    !state.run
  )
    return state;

  const elapsed = Date.now() - state.timerStartedAt;
  if (elapsed >= state.timerDurationMs) {
    const score = calculateScore({
      puzzlesSolved: state.solvedPuzzleIds.length,
      totalPuzzles: state.run.puzzles.length,
      hintsUsed: state.hintsUsed,
      timeRemainingMs: 0,
      totalTimeMs: state.timerDurationMs,
      escaped: false,
    });
    const coins = calculateCoins(score, false);

    return {
      ...state,
      phase: "failed",
      score,
      coinsRewarded: coins,
    };
  }

  return state;
}

export function addChatMessage(
  state: RoomState,
  playerId: string,
  text: string
): RoomState {
  const message: ChatMessage = { playerId, text, timestamp: Date.now() };
  return {
    ...state,
    chatMessages: [...state.chatMessages.slice(-99), message],
  };
}

export function toClientState(state: RoomState): ClientRoomState {
  const currentPuzzle =
    state.run && state.phase === "playing"
      ? state.run.puzzles[state.currentPuzzleIndex]
      : null;

  return {
    roomCode: state.roomCode,
    phase: state.phase,
    players: state.players.map(toClientPlayer),
    roomThemeId: state.run?.roomThemeId ?? null,
    storyVariant: state.run?.storyVariant ?? null,
    puzzleCount: state.run?.puzzles.length ?? 0,
    currentPuzzleIndex: state.currentPuzzleIndex,
    currentPuzzle: currentPuzzle
      ? toClientPuzzle(currentPuzzle, state.solvedPuzzleIds)
      : null,
    solvedPuzzleIds: state.solvedPuzzleIds,
    timerStartedAt: state.timerStartedAt,
    timerDurationMs: state.timerDurationMs,
    hintsUsed: state.hintsUsed,
    maxHints: state.maxHints,
    chatMessages: state.chatMessages,
    score: state.score,
    coinsRewarded: state.coinsRewarded,
  };
}

function toClientPlayer(p: Player): ClientPlayer {
  return {
    id: p.id,
    customization: p.customization,
    role: p.role,
    ready: p.ready,
    connected: p.connected,
    coins: p.coins,
  };
}

function toClientPuzzle(
  p: { id: string; type: string; name: string; description: string; difficulty: 1 | 2 | 3 },
  solvedIds: string[]
): ClientPuzzle {
  return {
    id: p.id,
    type: p.type as ClientPuzzle["type"],
    name: p.name,
    description: p.description,
    difficulty: p.difficulty,
    solved: solvedIds.includes(p.id),
  };
}

export function getPrivateCluesForPlayer(
  state: RoomState,
  playerIndex: number
): PrivateClue[] {
  const player = state.players[playerIndex];
  return player?.privateClues ?? [];
}
