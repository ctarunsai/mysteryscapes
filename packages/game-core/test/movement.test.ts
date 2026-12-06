import { describe, it, expect } from "vitest";
import {
  FLOOR_PLANS, ROOMS, ROOM_IDS, MOVE_LIMITS, characterHeightAt, constrainStep, dist, facingFromVector, findPath, isWalkable,
  lineWalkable, nearestWalkable, objectsInReach, pointInPolygon, speedAt, toClientView, type FloorPlan,
} from "../src/index";
import { send, startedRoom } from "./helpers";

const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];

/** A tiny room with a wall-to-almost-wall obstacle to force a detour. */
const toy: FloorPlan = {
  walkable: [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }, { x: 0, y: 100 }],
  obstacles: [[{ x: 90, y: -10 }, { x: 110, y: -10 }, { x: 110, y: 80 }, { x: 90, y: 80 }]],
  spawn: [{ x: 20, y: 20 }],
  approach: { lamp: { x: 180, y: 20, facing: "N" } },
  depth: { yBack: 0, yFront: 100, hBack: 50, hFront: 100 },
};

describe("geometry", () => {
  it("point in polygon", () => {
    expect(pointInPolygon({ x: 5, y: 5 }, square)).toBe(true);
    expect(pointInPolygon({ x: 15, y: 5 }, square)).toBe(false);
    expect(pointInPolygon({ x: -1, y: 5 }, square)).toBe(false);
  });
  it("obstacles are not walkable; nearestWalkable snaps out of them", () => {
    expect(isWalkable(toy, { x: 100, y: 40 })).toBe(false);
    const p = nearestWalkable(toy, { x: 100, y: 40 });
    expect(isWalkable(toy, p)).toBe(true);
    expect(dist(p, { x: 100, y: 40 })).toBeLessThan(20);
    const q = nearestWalkable(toy, { x: 500, y: 50 });
    expect(isWalkable(toy, q)).toBe(true);
    expect(q.x).toBeLessThanOrEqual(200);
  });
  it("lineWalkable detects crossing an obstacle", () => {
    expect(lineWalkable(toy, { x: 20, y: 20 }, { x: 180, y: 20 })).toBe(false);
    expect(lineWalkable(toy, { x: 20, y: 90 }, { x: 180, y: 90 })).toBe(true);
  });
});

describe("pathfinding", () => {
  it("goes around an obstacle and every leg is walkable", () => {
    const from = { x: 20, y: 20 };
    const path = findPath(toy, from, { x: 180, y: 20 });
    expect(path.length).toBeGreaterThan(1);
    expect(path.at(-1)).toEqual({ x: 180, y: 20 });
    let prev = from;
    for (const p of path) {
      expect(lineWalkable(toy, prev, p)).toBe(true);
      prev = p;
    }
    // detour must dip below the obstacle (y > 80)
    expect(path.some((p) => p.y > 80)).toBe(true);
  });
  it("straight line when nothing is in the way", () => {
    expect(findPath(toy, { x: 20, y: 90 }, { x: 180, y: 95 })).toEqual([{ x: 180, y: 95 }]);
  });
  it("targets inside obstacles snap to the nearest reachable spot", () => {
    const path = findPath(toy, { x: 20, y: 20 }, { x: 100, y: 10 });
    expect(path.length).toBeGreaterThan(0);
    expect(isWalkable(toy, path.at(-1)!)).toBe(true);
  });
});

describe("perspective, facing, reach", () => {
  it("characters are smaller and slower at the back", () => {
    expect(characterHeightAt(toy, 0)).toBe(50);
    expect(characterHeightAt(toy, 100)).toBe(100);
    expect(speedAt(toy, 0)).toBeLessThan(speedAt(toy, 100));
  });
  it("8-way facing", () => {
    expect(facingFromVector(1, 0)).toBe("E");
    expect(facingFromVector(-1, 0)).toBe("W");
    expect(facingFromVector(0, 1)).toBe("S");
    expect(facingFromVector(0, -1)).toBe("N");
    expect(facingFromVector(1, 1)).toBe("SE");
    expect(facingFromVector(-1, -1)).toBe("NW");
    expect(facingFromVector(0, 0, "W")).toBe("W");
  });
  it("objectsInReach sorts by distance and respects the radius", () => {
    expect(objectsInReach(toy, { x: 170, y: 25 })).toEqual(["lamp"]);
    expect(objectsInReach(toy, { x: 20, y: 20 })).toEqual([]);
  });
  it("constrainStep caps speed and never leaves the floor", () => {
    const a = { x: 20, y: 90 };
    const far = constrainStep(toy, a, { x: 190, y: 90 }, 100);
    expect(dist(a, far)).toBeLessThanOrEqual((MOVE_LIMITS.maxSpeed * MOVE_LIMITS.speedSlack * 100) / 1000 + 0.2);
    const out = constrainStep(toy, a, { x: 25, y: 400 }, 1000);
    expect(isWalkable(toy, out)).toBe(true);
  });
});

describe("room floor plans (real art)", () => {
  for (const id of ROOM_IDS) {
    const plan = FLOOR_PLANS[id];
    it(`${id}: every spawn and approach point is walkable, and every object has one`, () => {
      for (const s of plan.spawn) expect(isWalkable(plan, s), JSON.stringify(s)).toBe(true);
      for (const o of ROOMS[id].objects) {
        const a = plan.approach[o.id];
        expect(a, o.id).toBeDefined();
        expect(isWalkable(plan, a), `${id}.${o.id}`).toBe(true);
      }
    });
    it(`${id}: every approach point is reachable from every spawn`, () => {
      for (const s of plan.spawn) {
        for (const [oid, a] of Object.entries(plan.approach)) {
          const path = findPath(plan, s, a);
          expect(path.length, `${oid} from ${JSON.stringify(s)}`).toBeGreaterThan(0);
          expect(dist(path.at(-1)!, a)).toBeLessThan(1);
        }
      }
    });
  }
});

describe("pose / inspecting protocol", () => {
  it("pose is validated, relayed as an event, and does not trigger a full state broadcast", () => {
    const { s, ids, ctx } = startedRoom(2);
    const before = { ...s.players[0].pos };
    ctx.advance(200);
    const r = send(s, ids[0], { type: "pose", x: before.x + 20, y: before.y - 10, facing: "NE", anim: "walk" }, ctx);
    expect(r.ok).toBe(true);
    expect(r.changed).toBe(false);
    expect(r.events).toHaveLength(1);
    const ev = r.events[0].event;
    expect(ev.e).toBe("pose");
    if (ev.e === "pose") {
      expect(ev.facing).toBe("NE");
      expect(ev.anim).toBe("walk");
      expect(ev.x).toBeCloseTo(before.x + 20, 0);
    }
    const v = toClientView(s, ids[1], null, ctx.now);
    expect(v.players[0].facing).toBe("NE");
    expect(v.players[0].anim).toBe("walk");
  });
  it("teleports are clamped and floods are dropped", () => {
    const { s, ids, ctx } = startedRoom(2);
    ctx.advance(100);
    const start = { ...s.players[0].pos };
    send(s, ids[0], { type: "pose", x: 900, y: 500, facing: "E", anim: "walk" }, ctx);
    const moved = dist(start, s.players[0].pos);
    expect(moved).toBeLessThanOrEqual((MOVE_LIMITS.maxSpeed * MOVE_LIMITS.speedSlack * 100) / 1000 + 1);
    ctx.advance(5);
    const flood = send(s, ids[0], { type: "pose", x: 10, y: 10, facing: "W", anim: "walk" }, ctx);
    expect(flood.ok).toBe(true);
    expect(flood.events).toHaveLength(0);
  });
  it("positions always stay on the walkable floor, even with garbage input", () => {
    const { s, ids, ctx } = startedRoom(2, "lighthouse");
    const plan = FLOOR_PLANS.lighthouse;
    for (const [x, y] of [[-500, -500], [480, 450], [5000, 5], [160, 440]]) {
      ctx.advance(2000);
      send(s, ids[0], { type: "pose", x, y, facing: "S", anim: "walk" }, ctx);
      expect(isWalkable(plan, s.players[0].pos), JSON.stringify(s.players[0].pos)).toBe(true);
    }
    expect(send(s, ids[0], { type: "pose", x: NaN, y: 1, facing: "S", anim: "walk" }, ctx).ok).toBe(false);
    // bad facing/anim values are ignored rather than stored
    ctx.advance(500);
    send(s, ids[0], { type: "pose", x: 400, y: 500, facing: "UP" as never, anim: "dance" as never }, ctx);
    expect(s.players[0].anim).toBe("idle");
  });
  it("inspecting state is shared (object id only) and cleared by walking", () => {
    const { s, ids, ctx } = startedRoom(3);
    const r = send(s, ids[1], { type: "inspecting", objectId: "desk" }, ctx);
    expect(r.ok).toBe(true);
    expect(r.events[0]).toEqual({ to: "all", event: { e: "inspecting", playerId: ids[1], objectId: "desk" } });
    expect(toClientView(s, ids[0], null, ctx.now).players[1].inspecting).toBe("desk");
    expect(send(s, ids[1], { type: "inspecting", objectId: "not-a-thing" }, ctx).ok).toBe(false);
    ctx.advance(300);
    send(s, ids[1], { type: "pose", x: s.players[1].pos.x + 5, y: s.players[1].pos.y, facing: "E", anim: "walk" }, ctx);
    expect(toClientView(s, ids[0], null, ctx.now).players[1].inspecting).toBeNull();
    expect(send(s, ids[1], { type: "inspecting", objectId: null }, ctx).ok).toBe(true);
  });
  it("inspect moves the character to the object's approach spot and faces it", () => {
    const { s, ids, ctx } = startedRoom(2);
    send(s, ids[0], { type: "inspect", objectId: "globe" }, ctx);
    const a = FLOOR_PLANS.study.approach.globe;
    expect(s.players[0].pos).toEqual({ x: a.x, y: a.y });
    expect(s.players[0].facing).toBe(a.facing);
  });
  it("spawns are on the floor plan and players don't overlap", () => {
    const { s } = startedRoom(4, "lighthouse");
    const plan = FLOOR_PLANS.lighthouse;
    for (const p of s.players) expect(isWalkable(plan, p.pos)).toBe(true);
    expect(new Set(s.players.map((p) => `${p.pos.x},${p.pos.y}`)).size).toBe(4);
  });
  it("pose outside of a run is rejected", () => {
    const { s, ids, ctx } = startedRoom(2);
    send(s, ids[0], { type: "abandon" }, ctx);
    expect(send(s, ids[0], { type: "pose", x: 1, y: 1, facing: "S", anim: "idle" }, ctx).ok).toBe(false);
  });
});

describe("copy fixes from the review", () => {
  it("wrong-answer message reads as a penalty, and hint lists names with commas", async () => {
    const { s, ids, ctx } = startedRoom(3);
    ctx.advance(2000);
    const r = send(s, ids[0], { type: "submit", puzzleId: s.progress!.run.puzzles[0].pub.id, answer: "0000000" }, ctx);
    const info = r.events.find((e) => e.event.e === "info")!.event;
    expect(info.e === "info" && info.text).toMatch(/\+15 s penalty/);
    const h = send(s, ids[0], { type: "hint" }, ctx);
    const hint = h.events[0].event;
    if (hint.e === "hint" && /held by/.test(hint.text)) expect(hint.text).not.toMatch(/ and .* and /);
  });
});
