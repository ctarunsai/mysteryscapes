/**
 * Shared movement rules for every client (2D sprites or 3D) and the authoritative server.
 * Coordinates are "stage" units on the 960x540 WORLD plane: x = left→right, y = back wall→front of the room
 * (in the 2D app y is also screen-y; a 3D app maps y to floor depth). Pure functions, no platform deps.
 */
import type { Vec2 } from "./types";

export const FACINGS = ["S", "SW", "W", "NW", "N", "NE", "E", "SE"] as const;
export type Facing = (typeof FACINGS)[number];
export const ANIMS = ["idle", "walk", "inspect"] as const;
export type Anim = (typeof ANIMS)[number];

/** Movement limits (server-enforced). Speed is in stage units per second at the FRONT of the room. */
export const MOVE_LIMITS = {
  maxSpeed: 240,
  /** Allowance for jitter / bursty networks before we clamp a step. */
  speedSlack: 1.6,
  /** Poses closer together than this are dropped (client sends at ~10 Hz). */
  minPoseIntervalMs: 45,
  /** How far (stage units) from an object's approach point a player may still interact with it. */
  interactRadius: 70,
} as const;

export interface Approach {
  x: number;
  y: number;
  facing: Facing;
}

/** Walkable floor of one room: outer polygon minus obstacle footprints, plus depth/perspective info. */
export interface FloorPlan {
  walkable: Vec2[];
  obstacles: Vec2[][];
  /** Spawn spots, one per player slot. Must be walkable. */
  spawn: Vec2[];
  /** Where a character stands (and which way it faces) to inspect each room object. */
  approach: Record<string, Approach>;
  /** Perspective: character height (stage units) at the back (yBack) and front (yFront) of the floor. */
  depth: { yBack: number; yFront: number; hBack: number; hFront: number };
}

export interface PoseInput {
  x: number;
  y: number;
  facing?: unknown;
  anim?: unknown;
}

/* ------------------------------------------------------------------ geometry */

export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function isWalkable(plan: FloorPlan, p: Vec2): boolean {
  return pointInPolygon(p, plan.walkable) && !plan.obstacles.some((o) => pointInPolygon(p, o));
}

function closestOnSegment(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return { x: a.x + dx * t, y: a.y + dy * t };
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Nearest walkable point (the point itself if already walkable). */
export function nearestWalkable(plan: FloorPlan, p: Vec2): Vec2 {
  if (isWalkable(plan, p)) return { x: p.x, y: p.y };
  let best: Vec2 | null = null;
  let bestD = Infinity;
  for (const poly of [plan.walkable, ...plan.obstacles]) {
    for (let i = 0; i < poly.length; i++) {
      const c = closestOnSegment(p, poly[i], poly[(i + 1) % poly.length]);
      // nudge a little toward the inside so the result is strictly walkable
      for (const nudge of [1.5, 3, 6, 10]) {
        for (const [ox, oy] of [[0, 0], [nudge, 0], [-nudge, 0], [0, nudge], [0, -nudge], [nudge, nudge], [-nudge, nudge], [nudge, -nudge], [-nudge, -nudge]]) {
          const q = { x: c.x + ox, y: c.y + oy };
          const d = dist(p, q);
          if (d < bestD && isWalkable(plan, q)) {
            best = q;
            bestD = d;
          }
        }
        if (best) break;
      }
    }
  }
  return best ?? { ...plan.spawn[0] };
}

function segmentsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o = (p: Vec2, q: Vec2, r: Vec2) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  const o1 = o(a, b, c), o2 = o(a, b, d), o3 = o(c, d, a), o4 = o(c, d, b);
  return o1 !== o2 && o3 !== o4 && o1 !== 0 && o2 !== 0 && o3 !== 0 && o4 !== 0;
}

/** True when the straight segment a→b stays on the walkable floor. */
export function lineWalkable(plan: FloorPlan, a: Vec2, b: Vec2): boolean {
  for (const poly of [plan.walkable, ...plan.obstacles]) {
    for (let i = 0; i < poly.length; i++) if (segmentsCross(a, b, poly[i], poly[(i + 1) % poly.length])) return false;
  }
  // sample a few points too (catches segments running exactly along/through vertices)
  const n = Math.max(2, Math.ceil(dist(a, b) / 12));
  for (let i = 1; i < n; i++) {
    const t = i / n;
    if (!isWalkable(plan, { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })) return false;
  }
  return true;
}

/** Candidate waypoints: obstacle corners pushed outward and walkable-outline corners pushed inward. */
export function navNodes(plan: FloorPlan, pad = 8): Vec2[] {
  const out: Vec2[] = [];
  const add = (poly: Vec2[], sign: number) => {
    const cx = poly.reduce((s, p) => s + p.x, 0) / poly.length;
    const cy = poly.reduce((s, p) => s + p.y, 0) / poly.length;
    for (const p of poly) {
      const dx = p.x - cx, dy = p.y - cy;
      const l = Math.hypot(dx, dy) || 1;
      const q = { x: p.x + (sign * dx * pad) / l, y: p.y + (sign * dy * pad) / l };
      if (isWalkable(plan, q)) out.push(q);
    }
  };
  for (const o of plan.obstacles) add(o, 1);
  add(plan.walkable, -1);
  return out;
}

/**
 * Shortest path on the visibility graph (A*). Returns waypoints AFTER `from`, ending at the (snapped) target.
 * Always returns at least [target] when the target is reachable; [] when no path exists.
 */
export function findPath(plan: FloorPlan, from: Vec2, to: Vec2): Vec2[] {
  const start = nearestWalkable(plan, from);
  const goal = nearestWalkable(plan, to);
  if (lineWalkable(plan, start, goal)) return [goal];
  const nodes = [start, goal, ...navNodes(plan)];
  const n = nodes.length;
  const g = new Array<number>(n).fill(Infinity);
  const prev = new Array<number>(n).fill(-1);
  const open = new Set<number>([0]);
  const closed = new Set<number>();
  g[0] = 0;
  while (open.size) {
    let cur = -1;
    let best = Infinity;
    for (const i of open) {
      const f = g[i] + dist(nodes[i], goal);
      if (f < best) {
        best = f;
        cur = i;
      }
    }
    if (cur === 1) break;
    open.delete(cur);
    closed.add(cur);
    for (let j = 0; j < n; j++) {
      if (j === cur || closed.has(j)) continue;
      const cost = g[cur] + dist(nodes[cur], nodes[j]);
      if (cost >= g[j]) continue;
      if (!lineWalkable(plan, nodes[cur], nodes[j])) continue;
      g[j] = cost;
      prev[j] = cur;
      open.add(j);
    }
  }
  if (prev[1] === -1) return [];
  const path: Vec2[] = [];
  for (let i = 1; i !== 0 && i !== -1; i = prev[i]) path.unshift({ x: Math.round(nodes[i].x * 10) / 10, y: Math.round(nodes[i].y * 10) / 10 });
  return path;
}

/* ------------------------------------------------------------------ perspective & facing */

/** Character height (stage units) at depth y: linear between the back and the front of the floor. */
export function characterHeightAt(plan: FloorPlan, y: number): number {
  const { yBack, yFront, hBack, hFront } = plan.depth;
  const t = Math.max(0, Math.min(1.15, (y - yBack) / (yFront - yBack)));
  return hBack + (hFront - hBack) * t;
}

/** Speed shrinks with distance so walking "into" the room looks right. */
export function speedAt(plan: FloorPlan, y: number): number {
  return (MOVE_LIMITS.maxSpeed * characterHeightAt(plan, y)) / plan.depth.hFront;
}

/** 8-way facing from a movement vector (screen space, y down). S = toward the viewer. */
export function facingFromVector(dx: number, dy: number, fallback: Facing = "S"): Facing {
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return fallback;
  const a = Math.atan2(dy, dx); // 0 = E, +90° = S
  const idx = Math.round(a / (Math.PI / 4));
  const map: Record<string, Facing> = { "0": "E", "1": "SE", "2": "S", "3": "SW", "4": "W", "-4": "W", "-3": "NW", "-2": "N", "-1": "NE" };
  return map[String(idx)] ?? fallback;
}

export function isFacing(v: unknown): v is Facing {
  return typeof v === "string" && (FACINGS as readonly string[]).includes(v);
}
export function isAnim(v: unknown): v is Anim {
  return typeof v === "string" && (ANIMS as readonly string[]).includes(v);
}

/* ------------------------------------------------------------------ interaction */

/** Objects whose approach point is within reach of p, nearest first. */
export function objectsInReach(plan: FloorPlan, p: Vec2, radius: number = MOVE_LIMITS.interactRadius): string[] {
  return Object.entries(plan.approach)
    .map(([id, a]) => ({ id, d: dist(p, a) }))
    .filter((e) => e.d <= radius)
    .sort((a, b) => a.d - b.d)
    .map((e) => e.id);
}

/**
 * Server-side validation of a client pose: snaps into the walkable area and caps the step length by elapsed time
 * so a modified client cannot teleport. Returns the accepted position.
 */
export function constrainStep(plan: FloorPlan, prev: Vec2, next: Vec2, elapsedMs: number): Vec2 {
  const target = nearestWalkable(plan, next);
  const maxStep = (MOVE_LIMITS.maxSpeed * MOVE_LIMITS.speedSlack * Math.max(elapsedMs, MOVE_LIMITS.minPoseIntervalMs)) / 1000;
  const d = dist(prev, target);
  if (d <= maxStep) return round(target);
  const t = maxStep / d;
  const mid = { x: prev.x + (target.x - prev.x) * t, y: prev.y + (target.y - prev.y) * t };
  return round(isWalkable(plan, mid) ? mid : nearestWalkable(plan, mid));
}

function round(p: Vec2): Vec2 {
  return { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };
}
