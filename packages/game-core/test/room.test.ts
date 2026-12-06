import { describe, it, expect } from "vitest";
import {
  ROOM_IDS,
  toClientView, setConnected, expireDisconnected, getRoom, scoreRun, normalizeAnswer, RECONNECT_GRACE_MS,
  WRONG_GUESS_PENALTY_SECONDS, START_HINT_TOKENS, MAX_AD_HINTS, HINT_COIN_COST, addPlayer,
} from "../src/index";
import { lobbyWith, send, startedRoom, solveCurrentPuzzle } from "./helpers";

describe("lobby", () => {
  it("first player is host, roles default unique, max 4 players", () => {
    const { s, ctx } = lobbyWith(4);
    expect(s.hostId).toBe("pl0");
    expect(new Set(s.players.map((p) => p.role)).size).toBe(4);
    const r = addPlayer(s, { id: "x", token: "t", profileId: "profile-x-123", customization: { name: "X", color: "sky", body: "classic", hat: "none" } }, ctx.now);
    expect(r.ok).toBe(false);
  });
  it("roles cannot be duplicated", () => {
    const { s, ctx } = lobbyWith(2);
    const r = send(s, "pl1", { type: "select_role", role: s.players[0].role }, ctx);
    expect(r.ok).toBe(false);
  });
  it("start needs host, 2+ players and everyone ready", () => {
    const one = lobbyWith(1);
    send(one.s, "pl0", { type: "set_ready", ready: true }, one.ctx);
    expect(send(one.s, "pl0", { type: "start" }, one.ctx).error).toMatch(/2 players/);
    const { s, ctx } = lobbyWith(3);
    send(s, "pl0", { type: "set_ready", ready: true }, ctx);
    expect(send(s, "pl0", { type: "start" }, ctx).ok).toBe(false);
    send(s, "pl1", { type: "set_ready", ready: true }, ctx);
    send(s, "pl2", { type: "set_ready", ready: true }, ctx);
    expect(send(s, "pl1", { type: "start" }, ctx).error).toMatch(/host/);
    expect(send(s, "pl0", { type: "start" }, ctx).ok).toBe(true);
    expect(s.phase).toBe("playing");
    expect(s.progress!.run.playerCount).toBe(3);
  });
  it("host leaving in lobby passes host on", () => {
    const { s, ctx } = lobbyWith(3);
    setConnected(s, "pl0", false, ctx.now);
    ctx.advance(RECONNECT_GRACE_MS.lobby + 1);
    expireDisconnected(s, ctx.now);
    expect(s.players.map((p) => p.id)).toEqual(["pl1", "pl2"]);
    expect(s.hostId).toBe("pl1");
  });
});

describe("playing", () => {
  it("inspect reveals only the inspecting player's own clues", () => {
    const { s, ids, ctx } = startedRoom(3);
    const puzzle = s.progress!.run.puzzles[0];
    const f = puzzle.fragments[0];
    const owner = s.players.find((p) => p.slot === f.holder)!;
    const other = s.players.find((p) => p.slot !== f.holder)!;
    const r1 = send(s, other.id, { type: "inspect", objectId: f.objectId }, ctx);
    const theirs = r1.events.find((e) => e.event.e === "inspect")!;
    expect(theirs.to).toBe(other.id);
    expect(JSON.stringify(theirs)).not.toContain(f.text);
    const r2 = send(s, owner.id, { type: "inspect", objectId: f.objectId }, ctx);
    expect(JSON.stringify(r2.events)).toContain(f.text);
    expect(toClientView(s, owner.id, null, ctx.now).myClues.map((c) => c.id)).toContain(f.id);
    expect(toClientView(s, other.id, null, ctx.now).myClues.map((c) => c.id)).not.toContain(f.id);
    void ids;
  });
  it("wrong guesses cost the team time", () => {
    const { s, ctx } = startedRoom(2);
    const r = send(s, "pl0", { type: "submit", puzzleId: "p0", answer: "definitely wrong" }, ctx);
    expect(r.ok).toBe(true);
    expect(s.progress!.wrongGuesses).toBe(1);
    expect(toClientView(s, "pl0", null, ctx.now).run!.penaltySeconds).toBe(WRONG_GUESS_PENALTY_SECONDS);
    expect(send(s, "pl0", { type: "submit", puzzleId: "p0", answer: "x" }, ctx).error).toMatch(/fast/);
  });
  it("hints: free tokens, then rewarded-ad tokens, capped", () => {
    const { s, ctx } = startedRoom(2);
    for (let i = 0; i < START_HINT_TOKENS; i++) expect(send(s, "pl0", { type: "hint", viaAd: false }, ctx).ok).toBe(true);
    expect(send(s, "pl0", { type: "hint", viaAd: false }, ctx).ok).toBe(false);
    expect(send(s, "pl0", { type: "hint", viaAd: true }, ctx).ok).toBe(true); // 3rd tier for puzzle 0
    expect(send(s, "pl0", { type: "hint", viaAd: true }, ctx).error).toMatch(/No more hints/);
    const v = toClientView(s, "pl1", null, ctx.now).run!;
    expect(v.hints.length).toBe(3);
    expect(v.adHintsLeft).toBe(MAX_AD_HINTS - 1);
    // coins alternative deducts from the wallet via an effect
    const { s: s2, ctx: c2 } = startedRoom(2);
    send(s2, "pl0", { type: "hint" }, c2);
    send(s2, "pl0", { type: "hint" }, c2);
    const bought = send(s2, "pl1", { type: "hint", viaCoins: true }, c2);
    expect(bought.ok).toBe(true);
    expect(bought.effects[0]).toMatchObject({ fx: "award", amount: -HINT_COIN_COST, profileId: "profile-1-xyz" });
    // hints never contain the answer
    expect(v.hints.join(" ")).not.toContain(s.progress!.run.puzzles[0].answer);
  });
  it("full run with 2/3/4 players escapes and awards coins to everyone", () => {
    for (const n of [2, 3, 4])
      for (const roomId of ["study", "lighthouse"] as const) {
        const { s, ids, ctx } = startedRoom(n, roomId);
        let last;
        for (let i = 0; i < 3; i++) {
          last = solveCurrentPuzzle(s, ids, ctx);
          expect(last.ok).toBe(true);
        }
        expect(s.phase).toBe("results");
        expect(s.result!.escaped).toBe(true);
        const awards = last!.effects.filter((e) => e.fx === "award");
        expect(awards.length).toBe(n);
        expect(last!.effects.some((e) => e.fx === "record_run" && e.record.seed === s.progress!.run.seed)).toBe(true);
        // bonus coins once
        expect(send(s, ids[1], { type: "claim_bonus" }, ctx).effects[0]).toMatchObject({ fx: "award" });
        expect(send(s, ids[1], { type: "claim_bonus" }, ctx).ok).toBe(false);
        // next room: back to lobby with the other room preselected
        expect(send(s, ids[1], { type: "next_room" }, ctx).ok).toBe(false);
        expect(send(s, ids[0], { type: "next_room" }, ctx).ok).toBe(true);
        expect(s.phase).toBe("lobby");
        expect(s.selectedRoom).toBe(ROOM_IDS[(ROOM_IDS.indexOf(roomId) + 1) % ROOM_IDS.length]);
        expect(s.players.every((p) => !p.ready)).toBe(true);
      }
  });
  it("a player who drops mid-run can be expired; their clues go to teammates and the run stays solvable", () => {
    const { s, ids, ctx } = startedRoom(3);
    setConnected(s, "pl2", false, ctx.now);
    ctx.advance(RECONNECT_GRACE_MS.playing - 1000);
    expireDisconnected(s, ctx.now);
    expect(s.players.find((p) => p.id === "pl2")!.left).toBe(false);
    ctx.advance(2000);
    expireDisconnected(s, ctx.now);
    expect(s.players.find((p) => p.id === "pl2")!.left).toBe(true);
    const slot2 = s.players.find((p) => p.id === "pl2")!.slot;
    expect(s.progress!.run.puzzles.flatMap((p) => p.fragments).some((f) => f.holder === slot2)).toBe(false);
    for (let i = 0; i < 3; i++) expect(solveCurrentPuzzle(s, ids.slice(0, 2), ctx).ok).toBe(true);
    expect(s.phase).toBe("results");
  });
  it("reconnect within grace keeps the player", () => {
    const { s, ctx } = startedRoom(2);
    setConnected(s, "pl1", false, ctx.now);
    ctx.advance(10_000);
    setConnected(s, "pl1", true, ctx.now);
    ctx.advance(RECONNECT_GRACE_MS.playing * 2);
    expireDisconnected(s, ctx.now);
    expect(s.players.every((p) => !p.left)).toBe(true);
  });
  it("chat is sanitised and rate limited; emotes and pings validated", () => {
    const { s, ctx } = startedRoom(2);
    const r = send(s, "pl0", { type: "chat", text: "  hi\u0007 <b>there</b> " + "x".repeat(500) }, ctx);
    expect(r.ok).toBe(true);
    expect(s.chat[0].text.length).toBeLessThanOrEqual(200);
    expect(s.chat[0].text).not.toContain("\u0007");
    for (let i = 0; i < 10; i++) send(s, "pl0", { type: "chat", text: "spam" }, ctx);
    expect(s.chat.length).toBe(6);
    expect(send(s, "pl0", { type: "emote", emote: "🎉" }, ctx).ok).toBe(true);
    expect(send(s, "pl0", { type: "emote", emote: "<script>" }, ctx).ok).toBe(false);
    const room = getRoom(s.progress!.run.roomId);
    expect(send(s, "pl0", { type: "ping", objectId: room.objects[0].id }, ctx).events[0].to).toBe("all");
    expect(send(s, "pl1", { type: "ping", objectId: "nope" }, ctx).ok).toBe(false);
  });
  it("host can abandon a run", () => {
    const { s, ctx } = startedRoom(2);
    expect(send(s, "pl1", { type: "abandon" }, ctx).ok).toBe(false);
    expect(send(s, "pl0", { type: "abandon" }, ctx).ok).toBe(true);
    expect(s.phase).toBe("lobby");
  });
});

describe("scoring + answers", () => {
  it("soft timer: going over lowers stars, never fails", () => {
    expect(scoreRun({ elapsedSeconds: 100, targetSeconds: 480, wrongGuesses: 0, hintsUsed: 0, puzzles: 3 }).stars).toBe(3);
    expect(scoreRun({ elapsedSeconds: 600, targetSeconds: 480, wrongGuesses: 0, hintsUsed: 0, puzzles: 3 }).stars).toBe(2);
    expect(scoreRun({ elapsedSeconds: 5000, targetSeconds: 480, wrongGuesses: 0, hintsUsed: 0, puzzles: 3 }).stars).toBe(1);
    expect(scoreRun({ elapsedSeconds: 100, targetSeconds: 480, wrongGuesses: 0, hintsUsed: 3, puzzles: 3 }).stars).toBe(2);
    const a = scoreRun({ elapsedSeconds: 100, targetSeconds: 480, wrongGuesses: 0, hintsUsed: 0, puzzles: 3 });
    const b = scoreRun({ elapsedSeconds: 100, targetSeconds: 480, wrongGuesses: 4, hintsUsed: 1, puzzles: 3 });
    expect(a.score).toBeGreaterThan(b.score);
    expect(a.coins).toBeGreaterThan(b.coins);
  });
  it("answer normalisation is forgiving about formatting", () => {
    expect(normalizeAnswer("combination_lock", "4 7-1 9")).toBe("4719");
    expect(normalizeAnswer("cipher", " at las ")).toBe("ATLAS");
    expect(normalizeAnswer("sequence_order", "A, B ,C")).toBe("A,B,C");
  });
});
