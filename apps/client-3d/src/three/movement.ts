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

/**
 * Camera follow near walls. The orbit camera wants to sit `dist` behind the look target at `pitch`. When the room's
 * wall (camera bounds) is closer than that behind the player, we used to clamp the camera onto the wall: walking
 * backwards (towards the lens) then left the camera pinned there and the view stopped moving. Instead keep the camera
 * a fixed offset from the player: pull it in horizontally to the room that is left (never under `minH`) and let it
 * rise (up to `maxUp` above the target, i.e. under the ceiling) so it looks down over the shoulder.
 * Returns the horizontal and vertical offset from the look target.
 */
export function cameraFit(t: P2, yaw: number, pitch: number, dist: number, b: Bounds2, maxUp: number, inset = 0.25, minH = 0.6): { h: number; v: number } {
  const h0 = Math.cos(pitch) * dist, v0 = Math.min(maxUp, Math.sin(pitch) * dist);
  const sx = Math.sin(yaw), cz = Math.cos(yaw);
  let avail = 0;
  for (let d = 0.05; d <= h0 + 1e-6; d += 0.05) {
    if (!insideBounds(t.x + sx * d, t.z + cz * d, b, inset)) break;
    avail = d;
  }
  if (avail >= h0 - 0.05) return { h: h0, v: v0 };
  const h = Math.max(minH, avail);
  const v = Math.max(v0, Math.min(maxUp, Math.sqrt(Math.max(0, dist * dist - h * h))));
  return { h, v };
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

/* ---------------- 3D polish: camera collision + click/tap-to-walk pathing ---------------- */

/** A floor collider that also knows how tall the furniture is (metres), so the camera can pass over low tables. */
export type TallCollider = Collider2 & { h?: number };

function insideCollider(x: number, z: number, c: Collider2, pad: number): boolean {
  if (c.kind === "circle") return Math.hypot(x - c.x, z - c.z) < c.r + pad;
  return x > c.minX - pad && x < c.maxX + pad && z > c.minZ - pad && z < c.maxZ + pad;
}

function insideBounds(x: number, z: number, b: Bounds2, inset: number): boolean {
  if (b.kind === "rect") return x >= b.minX + inset && x <= b.maxX - inset && z >= b.minZ + inset && z <= b.maxZ - inset;
  return Math.hypot(x - b.x, z - b.z) <= b.r - inset;
}

/**
 * Third-person camera collision: how far (0..1) along the segment from the look target to the wanted camera
 * position the camera can go before it would enter tall furniture (or leave the camera bounds).
 * The camera is pulled in to just before the first blocked point, so it never clips into a bookcase or cabinet.
 */
/**
 * Which inspectable the "E / Tap" prompt names. Distance to the reach point counts most; facing matters less the
 * closer you stand, so standing on a spot's own reach point always names that spot rather than a neighbour.
 */
export function promptScore(dist: number, facingRad: number): number {
  const near = Math.min(1, Math.max(0.15, dist / 0.7));
  return dist + Math.abs(facingRad) * 0.35 * near;
}

export function cameraClearance(
  target: { x: number; y: number; z: number },
  cam: { x: number; y: number; z: number },
  colliders: TallCollider[],
  bounds: Bounds2 | null,
  pad = 0.18,
  step = 0.05,
): number {
  const dx = cam.x - target.x, dy = cam.y - target.y, dz = cam.z - target.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) return 1;
  const n = Math.max(1, Math.ceil(len / step));
  let ok = 0;
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const x = target.x + dx * t, y = target.y + dy * t, z = target.z + dz * t;
    const blocked = (bounds && !insideBounds(x, z, bounds, pad * 0.5)) || colliders.some((c) => (c.h ?? 0) > y - 0.1 && insideCollider(x, z, c, pad));
    if (blocked) return Math.max(0, ok - pad / len);
    ok = t;
  }
  return 1;
}

export interface Grid {
  cell: number;
  x0: number;
  z0: number;
  nx: number;
  nz: number;
  free: Uint8Array;
}

/** Walkability grid for the room floor (cells whose centre a player of `radius` can stand on). */
export function walkGrid(colliders: Collider2[], bounds: Bounds2, radius: number, cell = 0.2): Grid {
  const [minX, maxX, minZ, maxZ] = bounds.kind === "rect" ? [bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ] : [bounds.x - bounds.r, bounds.x + bounds.r, bounds.z - bounds.r, bounds.z + bounds.r];
  const nx = Math.max(1, Math.ceil((maxX - minX) / cell)), nz = Math.max(1, Math.ceil((maxZ - minZ) / cell));
  const free = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const x = minX + (i + 0.5) * cell, z = minZ + (j + 0.5) * cell;
      free[j * nx + i] = insideBounds(x, z, bounds, radius) && !colliders.some((c) => insideCollider(x, z, c, radius)) ? 1 : 0;
    }
  return { cell, x0: minX, z0: minZ, nx, nz, free };
}

function lineFree(g: Grid, a: P2, b: P2): boolean {
  const d = Math.hypot(b.x - a.x, b.z - a.z);
  const n = Math.max(1, Math.ceil(d / (g.cell * 0.5)));
  for (let k = 0; k <= n; k++) {
    const x = a.x + ((b.x - a.x) * k) / n, z = a.z + ((b.z - a.z) * k) / n;
    const i = Math.floor((x - g.x0) / g.cell), j = Math.floor((z - g.z0) / g.cell);
    if (i < 0 || j < 0 || i >= g.nx || j >= g.nz || !g.free[j * g.nx + i]) return false;
  }
  return true;
}

/**
 * A* over the walk grid (8 directions, no corner cutting), then string-pulled into a few straight legs.
 * Returns waypoints after `start` ending at `goal` (or the nearest reachable free spot to it). [] = no path.
 */
export function findPath(start: P2, goal: P2, g: Grid): P2[] {
  const idx = (p: P2) => {
    const i = Math.min(g.nx - 1, Math.max(0, Math.floor((p.x - g.x0) / g.cell)));
    const j = Math.min(g.nz - 1, Math.max(0, Math.floor((p.z - g.z0) / g.cell)));
    return j * g.nx + i;
  };
  const centre = (k: number): P2 => ({ x: g.x0 + ((k % g.nx) + 0.5) * g.cell, z: g.z0 + (Math.floor(k / g.nx) + 0.5) * g.cell });
  const nearestFree = (k: number): number => {
    if (g.free[k]) return k;
    let best = -1, bd = Infinity;
    const c = centre(k);
    for (let q = 0; q < g.free.length; q++) {
      if (!g.free[q]) continue;
      const p = centre(q), d = (p.x - c.x) ** 2 + (p.z - c.z) ** 2;
      if (d < bd) {
        bd = d;
        best = q;
      }
    }
    return best;
  };
  const s = nearestFree(idx(start)), t = nearestFree(idx(goal));
  if (s < 0 || t < 0) return [];
  const goalPt = g.free[idx(goal)] ? goal : centre(t);
  if (s === t || lineFree(g, start, goalPt)) return [goalPt];
  const N = g.free.length;
  const gs = new Float32Array(N).fill(Infinity);
  const from = new Int32Array(N).fill(-1);
  const open: number[] = [s];
  const inOpen = new Uint8Array(N);
  inOpen[s] = 1;
  gs[s] = 0;
  const tc = centre(t);
  const hf = (k: number) => {
    const c = centre(k);
    return Math.hypot(c.x - tc.x, c.z - tc.z);
  };
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  let found = false;
  for (let guard = 0; open.length && guard < N * 4; guard++) {
    let bi = 0;
    for (let q = 1; q < open.length; q++) if (gs[open[q]] + hf(open[q]) < gs[open[bi]] + hf(open[bi])) bi = q;
    const cur = open[bi];
    open.splice(bi, 1);
    inOpen[cur] = 0;
    if (cur === t) {
      found = true;
      break;
    }
    const ci = cur % g.nx, cj = Math.floor(cur / g.nx);
    for (const [di, dj] of dirs) {
      const ni = ci + di, nj = cj + dj;
      if (ni < 0 || nj < 0 || ni >= g.nx || nj >= g.nz) continue;
      const nk = nj * g.nx + ni;
      if (!g.free[nk]) continue;
      if (di && dj && (!g.free[cj * g.nx + ni] || !g.free[nj * g.nx + ci])) continue; // no corner cutting
      const ng = gs[cur] + (di && dj ? Math.SQRT2 : 1) * g.cell;
      if (ng < gs[nk]) {
        gs[nk] = ng;
        from[nk] = cur;
        if (!inOpen[nk]) {
          open.push(nk);
          inOpen[nk] = 1;
        }
      }
    }
  }
  if (!found) return [];
  const cells: P2[] = [];
  for (let k = t; k !== -1 && k !== s; k = from[k]) cells.unshift(centre(k));
  cells[cells.length - 1] = goalPt;
  // string-pull: keep only the corners we cannot see past
  const out: P2[] = [];
  let anchor = start;
  for (let k = 0; k < cells.length; k++) {
    const next = cells[k + 1];
    if (!next || !lineFree(g, anchor, next)) {
      out.push(cells[k]);
      anchor = cells[k];
    }
  }
  return out;
}
