import { describe, it, expect } from "vitest";
import { generateRun } from "../generator";
import { toClientState, createRoomState, addPlayer, setPlayerReady, startGameWithSeed } from "../room-logic";
import type { PlayerCustomization, ClientRoomState } from "../types";

describe("No answer leak to clients", () => {
  function makeCustomization(name: string): PlayerCustomization {
    return { name, color: "#fff", body: "default", hat: "none" };
  }

  it("client state does not contain puzzle answers", () => {
    let state = createRoomState("TEST1");
    state = addPlayer(state, "p1", makeCustomization("Alice")) as any;
    state = addPlayer(state, "p2", makeCustomization("Bob")) as any;
    state = setPlayerReady(state, "p1", true);
    state = setPlayerReady(state, "p2", true);
    state = startGameWithSeed(state, 42) as any;

    const clientState = toClientState(state);
    const json = JSON.stringify(clientState);

    // Verify no answer appears in the client state
    for (const puzzle of state.run!.puzzles) {
      expect(json).not.toContain(`"answer"`);
      // The answer itself should not appear as a standalone value
      // (it may appear in clue text that belongs to a specific player, that's fine)
    }
  });

  it("client puzzle object has no answer field", () => {
    let state = createRoomState("TEST2");
    state = addPlayer(state, "p1", makeCustomization("Alice")) as any;
    state = addPlayer(state, "p2", makeCustomization("Bob")) as any;
    state = setPlayerReady(state, "p1", true);
    state = setPlayerReady(state, "p2", true);
    state = startGameWithSeed(state, 123) as any;

    const clientState = toClientState(state);
    if (clientState.currentPuzzle) {
      expect(clientState.currentPuzzle).not.toHaveProperty("answer");
      expect(Object.keys(clientState.currentPuzzle)).not.toContain("answer");
    }
  });

  it("private clues only go to assigned player", () => {
    let state = createRoomState("TEST3");
    state = addPlayer(state, "p1", makeCustomization("Alice")) as any;
    state = addPlayer(state, "p2", makeCustomization("Bob")) as any;
    state = addPlayer(state, "p3", makeCustomization("Charlie")) as any;
    state = setPlayerReady(state, "p1", true);
    state = setPlayerReady(state, "p2", true);
    state = setPlayerReady(state, "p3", true);
    state = startGameWithSeed(state, 42) as any;

    // Each player should have clues but not ALL clues
    for (const player of state.players) {
      const totalClues = state.run!.puzzles.flatMap((p) => p.clues).length;
      expect(player.privateClues.length).toBeGreaterThan(0);
      expect(player.privateClues.length).toBeLessThan(totalClues);
    }
  });
});
