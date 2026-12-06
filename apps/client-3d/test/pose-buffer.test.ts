import { describe, expect, it } from "vitest";
import { PoseBuffer } from "../src/three/pose-buffer";

describe("PoseBuffer (remote player interpolation)", () => {
  it("renders ~120 ms in the past, interpolating between snapshots", () => {
    const b = new PoseBuffer();
    b.push({ x: 0, z: 0, ry: 0, anim: "walk" }, 1000);
    b.push({ x: 1, z: 2, ry: 1, anim: "walk" }, 1100);
    const mid = b.sample(1170)!; // render time 1050 → halfway
    expect(mid.x).toBeCloseTo(0.5);
    expect(mid.z).toBeCloseTo(1);
    expect(mid.ry).toBeCloseTo(0.5);
    expect(b.sample(5000)).toEqual({ x: 1, z: 2, ry: 1, anim: "walk" });
    expect(b.sample(900)).toEqual({ x: 0, z: 0, ry: 0, anim: "walk" });
  });
  it("interpolates yaw across the ±π seam", () => {
    const b = new PoseBuffer();
    b.push({ x: 0, z: 0, ry: 3.0, anim: "idle" }, 0);
    b.push({ x: 0, z: 0, ry: -3.0, anim: "idle" }, 100);
    const s = b.sample(170)!;
    expect(Math.abs(Math.abs(s.ry) - Math.PI)).toBeLessThan(0.2);
  });
  it("is empty-safe and bounded", () => {
    const b = new PoseBuffer();
    expect(b.sample(0)).toBeNull();
    for (let i = 0; i < 100; i++) b.push({ x: i, z: 0, ry: 0, anim: "idle" }, i * 100);
    expect(b.last?.x).toBe(99);
  });
});
