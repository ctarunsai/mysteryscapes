import { describe, expect, it } from "vitest";
import { GLINT_DELAY_MS, RECONNECT_GRACE_MS, addPlayer, expireDisconnected, getRoom, setConnected, toClientView } from "../src/index";
import { send, startedRoom, lobbyWith } from "./helpers";

describe("playtest 1: a backgrounded teammate stays in the room", () => {
  it("grace periods are generous (5 min mid-run, 2 min in the lobby)", () => {
    expect(RECONNECT_GRACE_MS.playing).toBeGreaterThanOrEqual(300_000);
    expect(RECONNECT_GRACE_MS.lobby).toBeGreaterThanOrEqual(120_000);
  });
  it("a dropped player is still seated (shown as away) 4 minutes later, and comes back on reconnect", () => {
    const { s, ctx } = startedRoom(2);
    setConnected(s, "pl1", false, ctx.now);
    ctx.advance(240_000);
    expireDisconnected(s, ctx.now);
    const v = toClientView(s, "pl0", null, ctx.now);
    expect(v.players.find((p) => p.id === "pl1")).toMatchObject({ left: false, connected: false, away: true });
    setConnected(s, "pl1", true, ctx.now);
    expect(toClientView(s, "pl0", null, ctx.now).players.find((p) => p.id === "pl1")).toMatchObject({ connected: true, away: false });
  });
  it("presence away/back is relayed and never evicts while the socket is open", () => {
    const { s, ctx } = startedRoom(2);
    expect(send(s, "pl1", { type: "presence", away: true }, ctx).changed).toBe(true);
    expect(send(s, "pl1", { type: "presence", away: true }, ctx).changed).toBe(false);
    ctx.advance(60 * 60_000);
    expireDisconnected(s, ctx.now);
    expect(toClientView(s, "pl0", null, ctx.now).players.find((p) => p.id === "pl1")).toMatchObject({ left: false, away: true });
    send(s, "pl1", { type: "presence", away: false }, ctx);
    expect(toClientView(s, "pl0", null, ctx.now).players.find((p) => p.id === "pl1")!.away).toBe(false);
  });
  it("someone whose seat expired mid-run can take it back with the same profile (not a random stranger)", () => {
    const { s, ctx } = startedRoom(2);
    setConnected(s, "pl1", false, ctx.now);
    ctx.advance(RECONNECT_GRACE_MS.playing + 1000);
    expireDisconnected(s, ctx.now);
    expect(s.players.find((p) => p.id === "pl1")!.left).toBe(true);
    const cust = { name: "X", color: "sky", body: "classic", hat: "none" } as const;
    expect(addPlayer(s, { id: "plZ", token: "t", profileId: "someone-else-123", customization: cust }, ctx.now).ok).toBe(false);
    const r = addPlayer(s, { id: "plN", token: "newtok", profileId: "profile-1-xyz", customization: cust }, ctx.now);
    expect(r.ok).toBe(true);
    const back = s.players.find((p) => p.id === "plN")!;
    expect(back).toMatchObject({ left: false, connected: true, token: "newtok", customization: { name: "P1" } });
    expect(s.players.filter((p) => !p.left).length).toBe(2);
  });
  it("lobby join rules are unchanged", () => {
    const { s, ctx } = lobbyWith(1);
    expect(addPlayer(s, { id: "a", token: "t", profileId: "profile-a-xyz", customization: { name: "A", color: "sky", body: "classic", hat: "none" } }, ctx.now).ok).toBe(true);
  });
});

describe("playtest 1: clue discovery", () => {
  it("each player sees only their own clue count for the current lock", () => {
    const { s, ctx } = startedRoom(2);
    const cur = s.progress!.run.puzzles[0];
    for (const [i, id] of ["pl0", "pl1"].entries()) {
      const v = toClientView(s, id, null, ctx.now);
      const total = cur.fragments.filter((f) => f.holder === s.players[i].slot).length;
      expect(v.run!.myClueCount).toEqual({ found: 0, total });
    }
    const mine = cur.fragments.find((f) => f.holder === s.players[0].slot)!;
    send(s, "pl0", { type: "inspect", objectId: mine.objectId }, ctx);
    expect(toClientView(s, "pl0", null, ctx.now).run!.myClueCount!.found).toBeGreaterThanOrEqual(1);
  });
  it("the glint only lists the player's OWN unfound spots, and only after the delay (or a hint)", () => {
    const { s, ctx } = startedRoom(3);
    const cur = s.progress!.run.puzzles[0];
    const v0 = toClientView(s, "pl0", null, ctx.now);
    expect(v0.run!.glint).toBeUndefined();
    expect(v0.run!.glintAt).toBe(ctx.now + GLINT_DELAY_MS);
    ctx.advance(GLINT_DELAY_MS);
    for (const [i, id] of ["pl0", "pl1", "pl2"].entries()) {
      const v = toClientView(s, id, null, ctx.now);
      const own = new Set(cur.fragments.filter((f) => f.holder === s.players[i].slot).map((f) => f.objectId));
      expect(new Set(v.run!.glint ?? [])).toEqual(own);
      // nothing in the JSON points at teammates' spots
      const others = cur.fragments.filter((f) => f.holder !== s.players[i].slot && !own.has(f.objectId)).map((f) => f.objectId);
      for (const o of others) expect(v.run!.glint ?? []).not.toContain(o);
    }
    // found clues stop glinting
    for (const f of cur.fragments.filter((x) => x.holder === s.players[0].slot)) send(s, "pl0", { type: "inspect", objectId: f.objectId }, ctx);
    const after = toClientView(s, "pl0", null, ctx.now).run!;
    expect(after.glint).toBeUndefined();
    expect(after.myClueCount!.found).toBe(after.myClueCount!.total);
  });
  it("taking a hint makes the glint available straight away", () => {
    const { s, ctx } = startedRoom(2);
    ctx.advance(5000);
    expect(send(s, "pl0", { type: "hint" }, ctx).ok).toBe(true);
    const v = toClientView(s, "pl1", null, ctx.now).run!;
    if (v.myClueCount!.total > 0) expect(v.glint?.length).toBeGreaterThan(0);
  });
  it("the glint timer restarts when the next lock opens", () => {
    const { s, ctx } = startedRoom(2);
    const room = getRoom(s.progress!.run.roomId);
    expect(room).toBeTruthy();
    ctx.advance(GLINT_DELAY_MS + 1);
    s.progress!.puzzleStartedAt = ctx.now; // as set by the advance in submit()
    expect(toClientView(s, "pl0", null, ctx.now).run!.glint).toBeUndefined();
  });
});
