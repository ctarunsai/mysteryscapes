import * as THREE from "three";
import type { RoomId } from "@mysteryscapes/game-core";
import type { Assets } from "../assets";
import type { Rng } from "../variation";

/** Floor footprint of a prop; `h` = how tall it is (camera collision passes over low furniture). */
export type Collider = ({ kind: "box"; minX: number; maxX: number; minZ: number; maxZ: number } | { kind: "circle"; x: number; z: number; r: number }) & { h?: number };
export type Bounds = { kind: "rect"; minX: number; maxX: number; minZ: number; maxZ: number } | { kind: "circle"; x: number; z: number; r: number };

/** A searchable/operable thing in the 3D room, mapped 1:1 to a game-core room object id. */
export interface Interactable {
  id: string;
  label: string;
  kind: "hiding" | "device" | "door";
  root: THREE.Object3D;
  /** Where the player should stand to use it (world, y = 0). */
  reach: THREE.Vector3;
  /** Close-up camera (world). */
  focus: { pos: THREE.Vector3; target: THREE.Vector3 };
  /** World point for pings / sparkles. */
  anchor: THREE.Vector3;
}

export interface BuildCtx {
  assets: Assets;
  rng: Rng; // per-run visual variation (seeded by the public runId)
  shadowSize: number;
  shadows: boolean;
  /** High quality: more than one shadow-casting light. Medium casts shadows from the mood's key light only. */
  richShadows: boolean;
}

export interface BuiltRoom {
  id: RoomId;
  scene: THREE.Scene;
  interactables: Map<string, Interactable>;
  colliders: Collider[];
  bounds: Bounds;
  /** The actual walls when they differ from the walkable bounds (realism pass: wall/floor AO sits on them). */
  shell?: Bounds;
  /** Where the orbit camera may go (defaults to bounds). Lets the camera pull back through a cut-away wall. */
  cameraBounds?: Bounds;
  /** Walls hidden while the camera is behind them (plane normal points into the room). */
  cutaways?: { plane: THREE.Plane; objects: THREE.Object3D[] }[];
  ceiling: number;
  spawn: THREE.Vector3[];
  /** Hooks for device visuals (typewriter paper, safe dial, ...). */
  devices: { typewriterText?: (lines: string[]) => void; spinDial?: (turns: number) => void };
  exposure: number;
  /** Optional soft light beams (realism pass): moonlight through windows, lamp cones. */
  shafts?: { from: THREE.Vector3; to: THREE.Vector3; radiusTop: number; radiusBottom: number; color: THREE.ColorRepresentation; opacity?: number }[];
  /** Optional: decorative props loaded after the room is already playable (progressive loading). */
  lateLoad?: () => Promise<void>;
  update(dt: number, t: number): void;
}

export interface PlaceOpts {
  x: number;
  z: number;
  ry?: number;
  y?: number;
  /** Collision footprint in the object's local frame (width along local X, depth along local Z). */
  footprint?: { w: number; d: number } | { r: number } | null;
  /** Distance in front (+Z local) from the footprint edge where the player stands. */
  reach?: number;
  /** Close-up camera: distance in front of the object, camera height, look-at height. */
  focus?: { dist: number; height: number; targetY: number; side?: number };
  anchorY?: number;
}

/** Helper that positions a prop and registers its collider / interaction data. */
export class Placer {
  readonly interactables = new Map<string, Interactable>();
  readonly colliders: Collider[] = [];
  constructor(readonly scene: THREE.Scene) {}

  put(obj: THREE.Object3D, o: PlaceOpts): THREE.Object3D {
    obj.position.set(o.x, o.y ?? 0, o.z);
    obj.rotation.y = o.ry ?? 0;
    this.scene.add(obj);
    obj.updateMatrixWorld(true);
    const fp = o.footprint;
    if (fp) {
      const h = new THREE.Box3().setFromObject(obj).max.y;
      if ("r" in fp) this.colliders.push({ kind: "circle", x: o.x, z: o.z, r: fp.r, h });
      else {
        // rotate the local rectangle into world space and store its axis-aligned bounds (rooms use 90° steps)
        const c = Math.abs(Math.cos(o.ry ?? 0)), s = Math.abs(Math.sin(o.ry ?? 0));
        const hw = (fp.w / 2) * c + (fp.d / 2) * s, hd = (fp.w / 2) * s + (fp.d / 2) * c;
        this.colliders.push({ kind: "box", minX: o.x - hw, maxX: o.x + hw, minZ: o.z - hd, maxZ: o.z + hd, h });
      }
    }
    return obj;
  }

  interact(id: string, label: string, kind: Interactable["kind"], obj: THREE.Object3D, o: PlaceOpts): Interactable {
    this.put(obj, o);
    obj.traverse((c) => (c.userData.objectId = id));
    const fp = o.footprint;
    const depth = fp ? ("r" in fp ? fp.r : fp.d / 2) : 0;
    const local = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), o.ry ?? 0).add(new THREE.Vector3(o.x, 0, o.z));
    const reach = local(0, 0, depth + (o.reach ?? 0.45));
    const f = o.focus ?? { dist: 1.1, height: 1.4, targetY: 1.0 };
    const it: Interactable = {
      id,
      label,
      kind,
      root: obj,
      reach,
      focus: { pos: local(f.side ?? 0, f.height, depth + f.dist), target: local(0, f.targetY, depth * 0.3) },
      anchor: local(0, o.anchorY ?? f.targetY, depth),
    };
    this.interactables.set(id, it);
    return it;
  }
}

/** Box room shell helper: floor, ceiling, 4 walls with per-wall materials. */
/** Floor, ceiling and 4 walls. Returns the wall meshes in order north (-z), south (+z), west (-x), east (+x). */
export function boxShell(scene: THREE.Scene, w: number, d: number, h: number, mats: { floor: THREE.Material; ceiling: THREE.Material; wall: THREE.Material }): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mats.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mats.ceiling);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = h;
  scene.add(ceil);
  const walls: [number, number, number, number][] = [[0, -d / 2, 0, w], [0, d / 2, Math.PI, w], [-w / 2, 0, Math.PI / 2, d], [w / 2, 0, -Math.PI / 2, d]];
  for (const [x, z, ry, len] of walls) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(len, h), mats.wall);
    m.position.set(x, h / 2, z);
    m.rotation.y = ry;
    m.receiveShadow = true;
    scene.add(m);
    out.push(m);
  }
  return out;
}

/** Set texture repeat on all maps of a cloned material. */
export function withRepeat(mat: THREE.MeshStandardMaterial, rx: number, ry: number): THREE.MeshStandardMaterial {
  const m = mat.clone();
  for (const k of ["map", "normalMap", "aoMap", "roughnessMap", "metalnessMap"] as const) {
    const t = m[k];
    if (t) {
      const c = t.clone();
      c.repeat.set(rx, ry);
      c.needsUpdate = true;
      m[k] = c;
    }
  }
  return m;
}
