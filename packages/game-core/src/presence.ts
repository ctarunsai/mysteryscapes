/**
 * Presence: free-roam avatar pose + "who is inspecting what", shared by the 3D and realistic-2D clients.
 *
 * Design rules (backward compatible with protocol v1 clients):
 *  - Poses are relayed as a lightweight `pose` event and are NOT part of the persisted/broadcast state diff,
 *    so a 10 Hz stream never triggers full `state` broadcasts or Durable Object snapshot writes.
 *  - The last pose is still stored on the player so late joiners / reconnects see everyone in place
 *    (it rides along on the next normal `state` message as `ViewPlayer.pose`).
 *  - Nothing private ever goes into a pose or inspecting event: only position, facing, animation and the
 *    PUBLIC object id being looked at. Clues stay in the per-player `inspect` event / `myClues`.
 *  - The server only sanitises (finite numbers, clamped ranges, whitelisted animation, rate limit); it does not
 *    simulate movement. Collision is a client concern, the server is authoritative for everything that scores.
 */

export const ANIM_STATES = ["idle", "walk", "run", "inspect", "wave"] as const;
export type AnimState = (typeof ANIM_STATES)[number];

/** World-space pose on the floor plane. Units are metres for 3D; the 2D client uses its own world units. */
export interface Pose {
  x: number;
  /** Depth axis (3D: world Z; 2D: screen Y / depth). */
  z: number;
  /** Facing (yaw) in radians, normalised to (-PI, PI]. */
  ry: number;
  anim: AnimState;
}

/** Max accepted pose updates per player (extra ones are dropped silently, never errored). */
export const POSE_MIN_INTERVAL_MS = 45; // ~20 Hz ceiling; clients send at 10 Hz
/** Hard world bound for pose coordinates (sanity clamp, not gameplay bounds). */
export const POSE_COORD_LIMIT = 1000;
export const INSPECT_MIN_INTERVAL_MS = 150;
/** 3D walking speed cap (m/s; clients run at 3). Steps beyond speed × slack × dt are clamped server-side. */
export const POSE3D_MAX_SPEED = 3.5;

export function normalizeYaw(ry: number): number {
  const TAU = Math.PI * 2;
  let a = ry % TAU;
  if (a <= -Math.PI) a += TAU;
  if (a > Math.PI) a -= TAU;
  return a;
}

const round = (n: number, d = 1000) => Math.round(n * d) / d;

/** Returns a clean pose or null when the input is unusable. */
export function sanitizePose(raw: { x?: unknown; z?: unknown; ry?: unknown; anim?: unknown }): Pose | null {
  const x = Number(raw.x), z = Number(raw.z), ry = Number(raw.ry ?? 0);
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(ry)) return null;
  const clamp = (n: number) => Math.max(-POSE_COORD_LIMIT, Math.min(POSE_COORD_LIMIT, n));
  const anim = (ANIM_STATES as readonly string[]).includes(String(raw.anim)) ? (raw.anim as AnimState) : "idle";
  return { x: round(clamp(x)), z: round(clamp(z)), ry: round(normalizeYaw(ry)), anim };
}
