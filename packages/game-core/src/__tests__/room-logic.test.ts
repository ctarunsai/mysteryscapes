import { describe, it, expect } from "vitest";
import {
  createRoomState,
  addPlayer,
  removePlayer,
  setPlayerReady,
  startGameWithSeed,
  attemptPuzzle,
  useHint,
  addChatMessage,
  toClientState,
} from "../room-logic";
import type { PlayerCustomization } from "../types";

function makeCustomization(name: string): PlayerCustomization {
  return { name, color: "#e74c3c", body: "default", hat: "none" };
}

describe("Room Logic", () => {
  it("creates a room in lobby phase", () => {
    const state = createRoomState("ABCDE");
    expect(state.phase).toBe("lobby");
    expect(state.players).toHaveLength(0);
  });

  it("adds players up to max 4", () => {
    let state = createRoomState("ABCDE");
    state = addPlayer(state, "p1", makeCustomization("A")) as any;
    state = addPlayer(state, "p2", makeCustomization("B")) as any;
    state = addPlayer(state, "p3", makeCustomization("C")) as any;
    state = addPlayer(state, "p4", makeCustomization("D")) as any;
    expect(state.players).toHaveLength(4);

    const result = addPlayer(state, "p5", makeCustomization("E"));
    expect(typeof result).toBe("string"); // Error message
  });

  it("prevents duplicate players", () => {
    let state = createRoomState("ABCDE");
    state = addPlayer(state, "p1", makeCustomization("A")) as any;
    const result = addPlayer(state, "p1", makeCustomization("A"));
    expect(typeof result).toBe("string");
  });

  it("removes players", () => {
    let state = createRoomState("ABCDE");
    state = addPlayer(state, "p1", makeCustomization("A")) as any;
    state = addPlayer(state, "p2", makeCustomization("B")) as any;
    state = removePlayer(state, "p1");
    expect(state.players).toHaveLength(1);
    expect(state.players[0].id).toBe("p2");
  });

  it("requires 2+ players and all ready to start", () => {
    let state = createRoomState("ABCDE");
    state = addPlayer(state, "p1", makeCustomization("A")) as any;
    state = setPlayerReady(state, "p1", true);
    expect(typeof startGameWithSeed(state, 42)).toBe("string"); // Not enough players

    state = addPlayer(state, "p2", makeCustomization("B")) as any;
    expect(typeof startGameWithSeed(state, 42)).toBe("string"); // p2 not ready

    state = setPlayerReady(state, "p2", true);
    const result = startGameWithSeed(state, 42);
    expect(typeof result).not.toBe("string");
    expect((result as any).phase).toBe("playing");
  });

  it("solving all puzzles escapes the room", () => {
    let state = createRoomState("ABCDE");
    state = addPlayer(state, "p1", makeCustomization("A")) as any;
    state = addPlayer(state, "p2", makeCustomization("B")) as any;
    state = setPlayerReady(state, "p1", true);
    state = setPlayerReady(state, "p2", true);
    state = startGameWithSeed(state, 42) as any;

    expect(state.phase).toBe("playing");
    expect(state.run).toBeTruthy();

    for (const puzzle of state.run!.puzzles) {
      const { state: newState, correct } = attemptPuzzle(state, puzzle.id, puzzle.answer);
      expect(correct).toBe(true);
      state = newState;
    }

    expect(state.phase).toBe("escaped");
    expect(state.score).toBeGreaterThan(0);
    expect(state.coinsRewarded).toBeGreaterThan(0);
  });

  it("wrong answers don't advance", () => {
    let state = createRoomState("ABCDE");
    state = addPlayer(state, "p1", makeCustomization("A")) as any;
    state = addPlayer(state, "p2", makeCustomization("B")) as any;
    state = setPlayerReady(state, "p1", true);
    state = setPlayerReady(state, "p2", true);
    state = startGameWithSeed(state, 42) as any;

    const puzzle = state.run!.puzzles[0];
    const { correct } = attemptPuzzle(state, puzzle.id, "WRONG_ANSWER");
    expect(correct).toBe(false);
  });

  it("hints work and have a limit", () => {
    let state = createRoomState("ABCDE");
    state = addPlayer(state, "p1", makeCustomization("A")) as any;
    state = addPlayer(state, "p2", makeCustomization("B")) as any;
    state = setPlayerReady(state, "p1", true);
    state = setPlayerReady(state, "p2", true);
    state = startGameWithSeed(state, 42) as any;

    const puzzle = state.run!.puzzles[0];
    for (let i = 0; i < 3; i++) {
      const { state: newState, hint } = useHint(state, puzzle.id);
      expect(hint).toBeTruthy();
      state = newState;
    }
    expect(state.hintsUsed).toBe(3);

    const { hint } = useHint(state, puzzle.id);
    expect(hint).toBeNull();
  });

  it("chat messages are stored", () => {
    let state = createRoomState("ABCDE");
    state = addChatMessage(state, "p1", "Hello!");
    expect(state.chatMessages).toHaveLength(1);
    expect(state.chatMessages[0].text).toBe("Hello!");
  });
});
