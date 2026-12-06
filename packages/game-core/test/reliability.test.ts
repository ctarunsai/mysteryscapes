import { describe, it, expect } from "vitest";
import { addPlayer, expireDisconnected, migrateHost, setConnected, removePlayer, HOST_HANDOFF_MS, MAX_PLAYERS, scrubPII } from "../src/index";
import { lobbyWith, startedRoom } from "./helpers";

const cust = { name: "Late", color: "sky", body: "classic" as const, hat: "none" as const };

describe("reliability: host migration", () => {
  it("hands the host role to a connected teammate after the host is gone for HOST_HANDOFF_MS", () => {
    const { s, ctx } = lobbyWith(3);
    expect(s.hostId).toBe("pl0");
    setConnected(s, "pl0", false, ctx.now);
    ctx.advance(HOST_HANDOFF_MS - 1000);
    expect(migrateHost(s, ctx.now).changed).toBe(false);
    expect(s.hostId).toBe("pl0");
    ctx.advance(2000);
    const r = expireDisconnected(s, ctx.now);
    expect(r.changed).toBe(true);
    expect(s.hostId).toBe("pl1");
    expect(r.events.some((e) => e.event.e === "info" && /P1 is now the host/.test(e.event.text))).toBe(true);
    // the old host comes back as a normal player
    setConnected(s, "pl0", true, ctx.now);
    expect(migrateHost(s, ctx.now).changed).toBe(false);
    expect(s.hostId).toBe("pl1");
  });
  it("skips disconnected teammates and keeps the host when nobody else is connected", () => {
    const { s, ctx } = lobbyWith(3);
    setConnected(s, "pl0", false, ctx.now);
    setConnected(s, "pl1", false, ctx.now);
    ctx.advance(HOST_HANDOFF_MS + 1);
    migrateHost(s, ctx.now);
    expect(s.hostId).toBe("pl2");
    const t = lobbyWith(1);
    setConnected(t.s, "pl0", false, t.ctx.now);
    t.ctx.advance(HOST_HANDOFF_MS + 1);
    expect(migrateHost(t.s, t.ctx.now).changed).toBe(false);
  });
  it("works mid-run too (the host can be away on a phone call)", () => {
    const { s, ctx } = startedRoom(2);
    setConnected(s, "pl0", false, ctx.now);
    ctx.advance(HOST_HANDOFF_MS + 1);
    migrateHost(s, ctx.now);
    expect(s.hostId).toBe("pl1");
  });
  it("a host who leaves hands over at once", () => {
    const { s } = lobbyWith(2);
    removePlayer(s, "pl0");
    expect(s.hostId).toBe("pl1");
  });
});

describe("reliability: joining edge cases", () => {
  it("a full lobby refuses a 5th player with a clear message", () => {
    const { s, ctx } = lobbyWith(MAX_PLAYERS);
    const r = addPlayer(s, { id: "x", token: "t", profileId: "profile-late-xyz", customization: cust }, ctx.now);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/full/i);
  });
  it("a stranger arriving mid-run is told a run is in progress (client then waits for the lobby)", () => {
    const { s, ctx } = startedRoom(2);
    const r = addPlayer(s, { id: "x", token: "t", profileId: "profile-late-xyz", customization: cust }, ctx.now);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/in progress/i);
  });
  it("a player whose seat expired mid-run takes the same seat back (late rejoin)", () => {
    const { s, ctx } = startedRoom(2);
    removePlayer(s, "pl1");
    const r = addPlayer(s, { id: "pl9", token: "t9", profileId: "profile-1-xyz", customization: cust }, ctx.now);
    expect(r.ok).toBe(true);
    expect(s.players.find((p) => p.id === "pl9")?.left).toBe(false);
  });
});

describe("reliability: scrubPII", () => {
  it("is idempotent and leaves plain messages alone", () => {
    const m = "TypeError: Cannot read properties of undefined (reading 'x')";
    expect(scrubPII(m)).toBe(m);
    const once = scrubPII("a@b.co K7QP2 https://x.dev/?room=K7QP2");
    expect(scrubPII(once)).toBe(once);
  });
});
