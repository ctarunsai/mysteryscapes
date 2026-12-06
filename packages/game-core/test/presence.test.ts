import { describe, it, expect } from "vitest";
import {
  toClientView, sanitizePose, normalizeYaw, setConnected, removePlayer, createRoom, getRoom,
  POSE_MIN_INTERVAL_MS, POSE_COORD_LIMIT, type GameEvent, type RoomState,
} from "../src/index";
import { lobbyWith, send, startedRoom, solveCurrentPuzzle } from "./helpers";

const poseEvents = (r: { events: { to: string; event: GameEvent }[] }) => r.events.filter((e) => e.event.e === "pose3d");

describe("presence: sanitizePose", () => {
  it("accepts finite numbers, rounds, clamps and normalises yaw", () => {
    expect(sanitizePose({ x: 1.23456, z: -2.5, ry: 0.5, anim: "walk" })).toEqual({ x: 1.235, z: -2.5, ry: 0.5, anim: "walk" });
    const far = sanitizePose({ x: 1e9, z: -1e9, ry: 0, anim: "idle" })!;
    expect(far.x).toBe(POSE_COORD_LIMIT);
    expect(far.z).toBe(-POSE_COORD_LIMIT);
    expect(sanitizePose({ x: 0, z: 0, ry: 3 * Math.PI })!.ry).toBeCloseTo(Math.PI, 3);
  });
  it("rejects NaN/Infinity/strings and whitelists animations", () => {
    expect(sanitizePose({ x: NaN, z: 0, ry: 0 })).toBeNull();
    expect(sanitizePose({ x: 0, z: Infinity, ry: 0 })).toBeNull();
    expect(sanitizePose({ x: "abc", z: 0, ry: 0 })).toBeNull();
    expect(sanitizePose({ x: 0, z: 0, ry: 0, anim: "<script>" })!.anim).toBe("idle");
    expect(sanitizePose({ x: "1", z: "2", ry: "0", anim: "run" })).toEqual({ x: 1, z: 2, ry: 0, anim: "run" });
  });
  it("normalizeYaw keeps angles in (-PI, PI]", () => {
    for (const a of [-10, -Math.PI, -1, 0, 1, Math.PI, 7, 100]) {
      const n = normalizeYaw(a);
      expect(n).toBeGreaterThan(-Math.PI - 1e-9);
      expect(n).toBeLessThanOrEqual(Math.PI + 1e-9);
      expect(Math.cos(n)).toBeCloseTo(Math.cos(a), 6);
    }
  });
});

describe("presence: pose relay", () => {
  it("relays a sanitised pose to everyone as an event, without a state change", () => {
    const { s, ctx } = startedRoom(2);
    ctx.advance(1000);
    const r = send(s, "pl0", { type: "pose3d", x: 1.5, z: -0.25, ry: 1, anim: "walk" }, ctx);
    expect(r.ok).toBe(true);
    expect(r.changed).toBe(false); // no full broadcast / snapshot
    const ev = poseEvents(r);
    expect(ev).toHaveLength(1);
    expect(ev[0].to).toBe("all");
    expect(ev[0].event).toMatchObject({ e: "pose3d", playerId: "pl0", pose: { x: 1.5, z: -0.25, ry: 1, anim: "walk" } });
    // stored for late joiners / reconnects
    expect(toClientView(s, "pl1", null, ctx.now).players.find((p) => p.id === "pl0")!.pose3d).toEqual({ x: 1.5, z: -0.25, ry: 1, anim: "walk" });
  });
  it("rate-limits silently (no error spam) and accepts again after the interval", () => {
    const { s, ctx } = startedRoom(2);
    ctx.advance(1000);
    expect(poseEvents(send(s, "pl0", { type: "pose3d", x: 1, z: 1, ry: 0 }, ctx))).toHaveLength(1);
    const burst = send(s, "pl0", { type: "pose3d", x: 2, z: 2, ry: 0 }, ctx);
    expect(burst.ok).toBe(true);
    expect(poseEvents(burst)).toHaveLength(0);
    expect(s.players[0].pose3d!.x).toBe(1);
    ctx.advance(POSE_MIN_INTERVAL_MS);
    expect(poseEvents(send(s, "pl0", { type: "pose3d", x: 1.1, z: 1, ry: 0 }, ctx))).toHaveLength(1);
    expect(s.players[0].pose3d!.x).toBe(1.1);
  });
  it("rejects garbage poses and quietly drops poses outside a run", () => {
    const { s, ctx } = startedRoom(2);
    ctx.advance(1000);
    expect(send(s, "pl0", { type: "pose3d", x: NaN, z: 0, ry: 0 }, ctx).ok).toBe(false);
    const lobby = lobbyWith(2);
    const r = send(lobby.s, "pl0", { type: "pose3d", x: 1, z: 1, ry: 0 }, lobby.ctx);
    expect(r.ok).toBe(true);
    expect(r.events).toHaveLength(0);
    expect(lobby.s.players[0].pose3d ?? null).toBeNull();
  });
  it("pose events never carry private data", () => {
    const { s, ctx } = startedRoom(3);
    for (const p of s.players) for (const o of getRoom("study").objects) send(s, p.id, { type: "inspect", objectId: o.id }, ctx);
    ctx.advance(1000);
    const r = send(s, "pl1", { type: "pose3d", x: 0, z: 0, ry: 0, anim: "inspect" }, ctx);
    const wire = JSON.stringify(r.events);
    for (const pz of s.progress!.run.puzzles) {
      expect(wire).not.toContain(pz.answer);
      for (const f of pz.fragments) expect(wire).not.toContain(f.text);
    }
    expect(wire).not.toContain("tok1");
    expect(wire).not.toContain("profile-1");
  });
});

describe("presence: 3D speed cap", () => {
  it("clamps teleport-sized steps to the max walking speed", () => {
    const { s, ctx } = startedRoom(2);
    ctx.advance(1000);
    send(s, "pl0", { type: "pose3d", x: 0, z: 0, ry: 0 }, ctx);
    ctx.advance(100);
    send(s, "pl0", { type: "pose3d", x: 50, z: 0, ry: 0 }, ctx);
    expect(s.players[0].pose3d!.x).toBeLessThan(1);
    expect(s.players[0].pose3d!.x).toBeGreaterThan(0.3);
    ctx.advance(100);
    send(s, "pl0", { type: "pose3d", x: s.players[0].pose3d!.x + 0.25, z: 0.1, ry: 0 }, ctx); // normal walking passes through
    expect(s.players[0].pose3d!.z).toBe(0.1);
  });
});

describe("presence: inspecting", () => {
  it("broadcasts who inspects which public object, validates ids, dedupes and closes", () => {
    const { s, ctx } = startedRoom(2);
    const r = send(s, "pl1", { type: "inspecting", objectId: "safe" }, ctx);
    expect(r.ok).toBe(true);
    expect(r.events).toEqual([{ to: "all", event: { e: "inspecting", playerId: "pl1", objectId: "safe" } }]);
    expect(toClientView(s, "pl0", null, ctx.now).players.find((p) => p.id === "pl1")!.inspecting).toBe("safe");
    expect(send(s, "pl1", { type: "inspecting", objectId: "safe" }, ctx).events).toHaveLength(0); // no-op
    expect(send(s, "pl1", { type: "inspecting", objectId: "nope" }, ctx).ok).toBe(false);
    const close = send(s, "pl1", { type: "inspecting", objectId: null }, ctx);
    expect(close.events[0].event).toEqual({ e: "inspecting", playerId: "pl1", objectId: null });
    expect(s.players[1].inspecting).toBeNull();
  });
  it("is not allowed in the lobby", () => {
    const { s, ctx } = lobbyWith(2);
    expect(send(s, "pl0", { type: "inspecting", objectId: "safe" }, ctx).ok).toBe(false);
  });
  it("clears on disconnect and when a player leaves mid-run", () => {
    const { s, ctx } = startedRoom(3);
    send(s, "pl1", { type: "inspecting", objectId: "desk" }, ctx);
    setConnected(s, "pl1", false, ctx.now);
    expect(s.players[1].inspecting).toBeNull();
    ctx.advance(1000);
    send(s, "pl2", { type: "inspecting", objectId: "rug" }, ctx);
    removePlayer(s, "pl2");
    expect(s.players.find((p) => p.id === "pl2")!.inspecting).toBeNull();
  });
});

describe("presence: lifecycle", () => {
  it("pose and inspecting reset when a new run starts / after results / on abandon", () => {
    const { s, ids, ctx } = startedRoom(2);
    ctx.advance(1000);
    send(s, "pl0", { type: "pose3d", x: 2, z: 2, ry: 0 }, ctx);
    send(s, "pl0", { type: "inspecting", objectId: "globe" }, ctx);
    let guard = 0;
    while (s.phase === "playing" && guard++ < 10) solveCurrentPuzzle(s, ids, ctx);
    expect(s.phase).toBe("results");
    expect(send(s, "pl0", { type: "next_room" }, ctx).ok).toBe(true);
    expect(s.players[0].pose3d).toBeNull();
    expect(s.players[0].inspecting).toBeNull();
    for (const id of ids) send(s, id, { type: "set_ready", ready: true }, ctx);
    expect(send(s, "pl0", { type: "start" }, ctx).ok).toBe(true);
    ctx.advance(1000);
    send(s, "pl1", { type: "pose3d", x: 1, z: 1, ry: 0 }, ctx);
    send(s, "pl0", { type: "abandon" }, ctx);
    expect(s.players[1].pose3d).toBeNull();
  });
  it("views of rooms restored from older snapshots (no presence fields) still serialise", () => {
    const { s, ctx } = startedRoom(2);
    const old = JSON.parse(JSON.stringify(s)) as RoomState;
    for (const p of old.players) {
      delete (p as Partial<typeof p>).pose3d;
      delete (p as Partial<typeof p>).inspecting;
      delete (p as Partial<typeof p>).lastPose3dAt;
    }
    const v = toClientView(old, "pl0", null, ctx.now);
    expect(v.players[0].pose3d).toBeNull();
    expect(v.players[0].inspecting).toBeNull();
    ctx.advance(1000);
    expect(poseEvents(send(old, "pl0", { type: "pose3d", x: 1, z: 1, ry: 0 }, ctx))).toHaveLength(1);
    void createRoom;
  });
});
