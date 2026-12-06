/** Pure 2D (floor-plane) movement + collision helpers. No THREE dependency so they are unit-testable. */
export type Collider2 = { kind: "box"; minX: number; maxX: number; minZ: number; maxZ: number } | { kind: "circle"; x: number; z: number; r: number };
export type Bounds2 = { kind: "rect"; minX: number; maxX: number; minZ: number; maxZ: number } | { kind: "circle"; x: number; z: number; r: number };

export interface P2 {
  x: number;
  z: number;
}

/** Push a circle (player) out of colliders and keep it inside the room. Mutates and returns p. */
export function resolve(p: P2, radius: number, colliders: Collider2[], bounds: Bounds2, iterations = 3): P2 {
  for (let it = 0; it < iterations; it++) {
    for (const c of colliders) {
      if (c.kind === "circle") {
        const dx = p.x - c.x, dz = p.z - c.z;
        const d = Math.hypot(dx, dz);
        const min = c.r + radius;
        if (d < min) {
          const nx = d > 1e-6 ? dx / d : 1, nz = d > 1e-6 ? dz / d : 0;
          p.x = c.x + nx * min;
          p.z = c.z + nz * min;
        }
      } else {
        const cx = Math.max(c.minX, Math.min(p.x, c.maxX));
        const cz = Math.max(c.minZ, Math.min(p.z, c.maxZ));
        const dx = p.x - cx, dz = p.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 < radius * radius) {
          if (d2 > 1e-10) {
            const d = Math.sqrt(d2);
            p.x = cx + (dx / d) * radius;
            p.z = cz + (dz / d) * radius;
          } else {
            // centre inside the box: push out along the shallowest axis
            const left = p.x - c.minX, right = c.maxX - p.x, top = p.z - c.minZ, bottom = c.maxZ - p.z;
            const m = Math.min(left, right, top, bottom);
            if (m === left) p.x = c.minX - radius;
            else if (m === right) p.x = c.maxX + radius;
            else if (m === top) p.z = c.minZ - radius;
            else p.z = c.maxZ + radius;
          }
        }
      }
    }
    clampToBounds(p, radius, bounds);
  }
  return p;
}

export function clampToBounds(p: P2, inset: number, b: Bounds2): P2 {
  if (b.kind === "rect") {
    p.x = Math.max(b.minX + inset, Math.min(b.maxX - inset, p.x));
    p.z = Math.max(b.minZ + inset, Math.min(b.maxZ - inset, p.z));
  } else {
    const dx = p.x - b.x, dz = p.z - b.z;
    const d = Math.hypot(dx, dz);
    const max = b.r - inset;
    if (d > max) {
      p.x = b.x + (dx / d) * max;
      p.z = b.z + (dz / d) * max;
    }
  }
  return p;
}

/** Camera-relative move vector from input axes (forward = away from camera). */
export function moveVector(forward: number, right: number, cameraYaw: number): P2 {
  const len = Math.hypot(forward, right);
  if (len < 1e-3) return { x: 0, z: 0 };
  const f = forward / Math.max(1, len), r = right / Math.max(1, len);
  // camera looks along -Z rotated by yaw
  const sx = Math.sin(cameraYaw), cz = Math.cos(cameraYaw);
  return { x: -sx * f + cz * r, z: -cz * f - sx * r };
}

/** Shortest signed angle from a to b. */
export function angleDelta(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** Throttle decision for pose sends: send when moved/turned/anim changed and the interval passed. */
export function shouldSendPose(prev: { x: number; z: number; ry: number; anim: string } | null, next: { x: number; z: number; ry: number; anim: string }, sinceMs: number, intervalMs = 100, keepaliveMs = 2000): boolean {
  if (!prev) return true;
  if (sinceMs < intervalMs) return false;
  if (prev.anim !== next.anim) return true;
  if (Math.hypot(prev.x - next.x, prev.z - next.z) > 0.01) return true;
  if (Math.abs(angleDelta(prev.ry, next.ry)) > 0.02) return true;
  return sinceMs >= keepaliveMs;
}
