import { describe, expect, it } from "vitest";
import { angleDelta, clampToBounds, moveVector, resolve, shouldSendPose } from "../src/three/movement";

describe("movement", () => {
  it("moves away from the camera on forward, to camera-right on right", () => {
    const f = moveVector(1, 0, 0); // camera at +z looking -z
    expect(f.x).toBeCloseTo(0);
    expect(f.z).toBeCloseTo(-1);
    const r = moveVector(0, 1, 0);
    expect(r.x).toBeCloseTo(1);
    expect(r.z).toBeCloseTo(0);
    const turned = moveVector(1, 0, Math.PI / 2); // camera at +x looking -x
    expect(turned.x).toBeCloseTo(-1);
    expect(turned.z).toBeCloseTo(0);
  });
  it("normalises diagonals (no faster diagonal walking) and ignores dead input", () => {
    const d = moveVector(1, 1, 0.3);
    expect(Math.hypot(d.x, d.z)).toBeCloseTo(1);
    expect(moveVector(0, 0, 1)).toEqual({ x: 0, z: 0 });
  });
  it("pushes the player out of box and circle colliders", () => {
    const p = resolve({ x: 0.1, z: 0 }, 0.3, [{ kind: "box", minX: -0.5, maxX: 0.5, minZ: -0.5, maxZ: 0.5 }], { kind: "rect", minX: -5, maxX: 5, minZ: -5, maxZ: 5 });
    expect(Math.abs(p.x) >= 0.8 - 1e-9 || Math.abs(p.z) >= 0.8 - 1e-9).toBe(true);
    const q = resolve({ x: 0.2, z: 0 }, 0.3, [{ kind: "circle", x: 0, z: 0, r: 0.5 }], { kind: "circle", x: 0, z: 0, r: 5 });
    expect(Math.hypot(q.x, q.z)).toBeCloseTo(0.8);
  });
  it("keeps the player inside rect and round rooms", () => {
    expect(clampToBounds({ x: 9, z: -9 }, 0.3, { kind: "rect", minX: -5, maxX: 5, minZ: -4, maxZ: 4 })).toEqual({ x: 4.7, z: -3.7 });
    const c = clampToBounds({ x: 10, z: 0 }, 0.3, { kind: "circle", x: 0, z: 0, r: 5.2 });
    expect(c.x).toBeCloseTo(4.9);
  });
  it("angleDelta takes the short way round", () => {
    expect(angleDelta(3, -3)).toBeCloseTo(2 * Math.PI - 6);
    expect(angleDelta(0, 1)).toBeCloseTo(1);
  });
  it("throttles pose sends: only on change, at most 10 Hz, with a 2 s keep-alive", () => {
    const a = { x: 0, z: 0, ry: 0, anim: "idle" as const };
    expect(shouldSendPose(null, a, 0)).toBe(true);
    expect(shouldSendPose(a, { ...a, x: 1 }, 50)).toBe(false);
    expect(shouldSendPose(a, { ...a, x: 1 }, 120)).toBe(true);
    expect(shouldSendPose(a, a, 500)).toBe(false);
    expect(shouldSendPose(a, a, 2100)).toBe(true);
    expect(shouldSendPose(a, { ...a, anim: "walk" }, 120)).toBe(true);
  });
});
