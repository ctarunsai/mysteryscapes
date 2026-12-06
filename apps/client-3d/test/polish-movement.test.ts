import { describe, expect, it } from "vitest";
import { promptScore, cameraClearance, findPath, walkGrid, type Bounds2, type TallCollider } from "../src/three/movement";

const room: Bounds2 = { kind: "rect", minX: -5, maxX: 5, minZ: -4, maxZ: 4 };

describe("camera collision (no clipping into tall furniture)", () => {
  const bookcase: TallCollider = { kind: "box", minX: -1, maxX: 1, minZ: 1, maxZ: 1.5, h: 2.2 };
  const table: TallCollider = { kind: "box", minX: -1, maxX: 1, minZ: 1, maxZ: 1.5, h: 0.8 };
  const target = { x: 0, y: 1.4, z: 0 }, cam = { x: 0, y: 2.0, z: 3 };
  it("pulls the camera in front of a tall bookcase", () => {
    const t = cameraClearance(target, cam, [bookcase], room);
    expect(t).toBeLessThan(0.34);
    expect(t).toBeGreaterThan(0.15);
  });
  it("lets the camera pass over a low table", () => {
    expect(cameraClearance(target, cam, [table], room)).toBe(1);
  });
  it("stops at the room bounds and is 1 for a clear view", () => {
    expect(cameraClearance(target, { x: 0, y: 2, z: 6 }, [], room)).toBeLessThan(0.7);
    expect(cameraClearance(target, cam, [], room)).toBe(1);
  });
});

describe("tap-to-walk pathing", () => {
  const wall: TallCollider = { kind: "box", minX: -3, maxX: 3, minZ: -0.2, maxZ: 0.2 };
  const g = walkGrid([wall], room, 0.3, 0.2);
  it("walks straight when nothing is in the way", () => {
    const p = findPath({ x: -2, z: 2 }, { x: 2, z: 2 }, g);
    expect(p).toHaveLength(1);
    expect(p[0]).toEqual({ x: 2, z: 2 });
  });
  it("goes around furniture with a few legs, never through it", () => {
    const p = findPath({ x: 0, z: 2 }, { x: 0, z: -2 }, g);
    expect(p.length).toBeGreaterThan(1);
    expect(p.length).toBeLessThan(6);
    expect(p[p.length - 1]).toEqual({ x: 0, z: -2 });
    for (const w of p) expect(Math.abs(w.x) > 3.2 || Math.abs(w.z) > 0.45).toBe(true);
  });
  it("taps inside furniture walk to the nearest free spot", () => {
    const p = findPath({ x: 0, z: 2 }, { x: 0, z: 0 }, g);
    expect(p.length).toBeGreaterThan(0);
    const end = p[p.length - 1];
    expect(Math.abs(end.z)).toBeGreaterThan(0.45);
  });
});

describe("prompt scoring", () => {
  it("standing on a spot's reach point names it even when facing a neighbour", () => {
    // own spot: 0.05 m away but facing 90° off; neighbour: 0.6 m away, straight ahead
    expect(promptScore(0.05, Math.PI / 2)).toBeLessThan(promptScore(0.6, 0));
  });
  it("from a distance, facing still breaks near-ties", () => {
    expect(promptScore(1.0, 0)).toBeLessThan(promptScore(0.9, Math.PI / 2));
  });
});
