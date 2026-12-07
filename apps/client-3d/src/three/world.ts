import * as THREE from "three";
import { CSS2DRenderer, CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { AnimState, ClientView, Pose, RoomId, ViewPlayer } from "@mysteryscapes/game-core";
import type { Engine } from "./engine";
import type { Assets } from "./assets";
import { ROOM_BUILDERS, type BuiltRoom, type Interactable } from "./rooms";
import { Character, createCharacter } from "./characters";
import { PoseBuffer } from "./pose-buffer";
import { makeRng } from "./variation";
import { angleDelta, cameraClearance, cameraFit, clampToBounds, findPath, moveVector, resolve, shouldSendPose, walkGrid, type Grid, promptScore } from "./movement";
import { enhanceRoom } from "./realism";

const PLAYER_RADIUS = 0.3;
const WALK_SPEED = 1.7;
const RUN_SPEED = 3.0;
const INTERACT_RANGE = 1.05;

interface Remote {
  ch: Character;
  buf: PoseBuffer;
}

export interface WorldCallbacks {
  sendPose(p: Pose): void;
  onPrompt(it: Interactable | null): void;
  onInteract(it: Interactable): void; // E / tap / click arrival
}

/**
 * The live 3D room: local third-person character (WASD/arrows + mouse orbit, or joystick + drag on touch),
 * synced teammates (interpolated server-relayed poses), proximity prompts and cinematic close-ups.
 */
export class World {
  room: BuiltRoom | null = null;
  private labels: CSS2DRenderer;
  private me: Character | null = null;
  private myId = "";
  private pos = new THREE.Vector3();
  private yaw = 0;
  private remotes = new Map<string, Remote>();
  private loadingChars = new Set<string>();
  // camera rig
  private camYaw = 0;
  /** A5 accessibility: look speed multiplier and inverted vertical look. */
  lookSensitivity = 1;
  invertY = false;
  /** A3 onboarding: fired (repeatedly; caller dedupes) when the player walks or looks around. */
  onActivity: ((what: "move" | "look") => void) | null = null;
  // phones (round 2): the camera sits further back and higher so the room reads on a small screen
  private camPitch = matchMedia("(pointer: coarse)").matches ? 0.42 : 0.26;
  private camDist = matchMedia("(pointer: coarse)").matches ? 4.3 : 3.2;
  /** Camera offset from the look target (horizontal, vertical), eased; shrinks/rises near walls (see cameraFit). */
  private camH = 0;
  private camV = 0;
  private camPos = new THREE.Vector3();
  private camTarget = new THREE.Vector3();
  private closeup: Interactable | null = null;
  private closeupT = 0;
  private viewShift = 0;
  // input
  private keys = new Set<string>();
  joystick = { x: 0, y: 0 };
  private dragging: { id: number; x: number; y: number; moved: number } | null = null;
  /** Click/tap-to-walk: A* waypoints round the furniture; `it` = inspect on arrival (null = just walk there). */
  private autoWalk: { path: THREE.Vector3[]; it: Interactable | null; until: number } | null = null;
  private grid: Grid | null = null;
  private tapMarker: THREE.Mesh | null = null;
  private tapMarkerT = 0;
  private lastSent: { x: number; z: number; ry: number; anim: AnimState } | null = null;
  private lastSentAt = 0;
  private prompt: Interactable | null = null;
  /** Highlighted (prompted) object: private material copies with a warm emissive, and the originals to restore. */
  private hlMats: THREE.MeshStandardMaterial[] = [];
  private hlRestore: { mesh: THREE.Mesh; mat: THREE.Material | THREE.Material[] }[] = [];

  private setHighlight(it: Interactable | null): void {
    for (const r of this.hlRestore) r.mesh.material = r.mat;
    for (const m of this.hlMats) m.dispose();
    this.hlMats = [];
    this.hlRestore = [];
    if (!it || it.kind === "door") return;
    let n = 0;
    it.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || n > 40 || mesh.userData.noRaycast) return;
      const src = mesh.material;
      if (Array.isArray(src) || !(src as THREE.MeshStandardMaterial).isMeshStandardMaterial) return;
      if ((src as THREE.MeshStandardMaterial).emissiveMap || (src as THREE.MeshStandardMaterial).emissive.getHex() !== 0) return; // keep lamps/flames glowing as authored
      const m = (src as THREE.MeshStandardMaterial).clone();
      m.emissive = new THREE.Color(0xffc477);
      m.emissiveIntensity = 0.12;
      this.hlRestore.push({ mesh, mat: src });
      this.hlMats.push(m);
      mesh.material = m;
      n++;
    });
  }
  private sparkles = new Map<string, CSS2DObject>();
  private raycaster = new THREE.Raycaster();
  private tmpV2 = new THREE.Vector2();
  private disposed = false;
  private realism: ((t: number, pxScale: number) => void) | null = null;
  enabled = true;

  constructor(private engine: Engine, private assets: Assets, private overlay: HTMLElement, private cb: WorldCallbacks) {
    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = "labels-layer";
    overlay.append(this.labels.domElement);
    this.bindInput();
    engine.onFrame = (dt, t) => this.frame(dt, t);
    window.addEventListener("resize", this.onResize);
    this.onResize();
  }

  private onResize = () => {
    const c = this.engine.canvas;
    this.labels.setSize(c.clientWidth || innerWidth, c.clientHeight || innerHeight);
  };

  async load(roomId: RoomId, runId: string, view: ClientView): Promise<void> {
    this.myId = view.you;
    const room = await ROOM_BUILDERS[roomId]({ assets: this.assets, rng: makeRng(`${runId}:${roomId}`), shadowSize: this.engine.shadowMapSize, shadows: this.engine.quality !== "low", richShadows: this.engine.quality === "high" });
    if (this.disposed) return;
    this.room = room;
    this.realism = enhanceRoom(room, this.engine.quality, [...runId].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7));
    this.engine.renderer.toneMappingExposure = room.exposure;
    this.engine.setScene(room.scene);
    this.engine.applyQuality(this.engine.quality);
    const meIdx = Math.max(0, view.players.findIndex((p) => p.id === view.you));
    const mine = view.players[meIdx];
    const start = mine?.pose3d ? new THREE.Vector3(mine.pose3d.x, 0, mine.pose3d.z) : room.spawn[meIdx % room.spawn.length].clone();
    this.pos.copy(start);
    this.yaw = mine?.pose3d?.ry ?? Math.PI; // face into the room (north)
    this.camYaw = 0;
    this.camTarget.copy(this.lookPoint());
    ({ h: this.camH, v: this.camV } = this.wantFit());
    this.camPos.copy(this.desiredCam());
    await this.syncPlayers(view);
    for (const [id, it] of room.interactables) {
      if (it.kind !== "hiding") continue;
      const el = document.createElement("div");
      el.className = "sparkle";
      el.dataset.testid = `sparkle-${id}`;
      // Playtest 1 fix: CSS2DRenderer positions the OUTER element with an inline transform; a CSS animation on that
      // same element overrode it and pinned every sparkle to the top-left corner. Animate an inner element instead.
      el.append(document.createElement("i"));
      const o = new CSS2DObject(el);
      o.position.copy(it.anchor);
      room.scene.add(o);
      this.sparkles.set(id, o);
    }
    this.engine.start();
  }

  /** Characters for everyone in the view; remote poses seeded from the view when present. */
  async syncPlayers(view: ClientView): Promise<void> {
    if (!this.room) return;
    const scene = this.room.scene;
    const active = view.players.filter((p) => !p.left);
    for (const [id, r] of this.remotes) {
      if (!active.some((p) => p.id === id)) {
        r.ch.dispose();
        this.remotes.delete(id);
      }
    }
    for (const [i, p] of active.entries()) {
      const isMe = p.id === view.you;
      const existing = isMe ? this.me : this.remotes.get(p.id)?.ch;
      if (existing) {
        if (existing.customization.body !== p.customization.body) {
          // body swap is lobby-only; ignore mid-run
        }
        existing.setCustomization(p.customization, isMe);
        existing.setInspecting(isMe ? null : this.labelFor(p.inspecting ?? null));
        // Playtest 1: never hide a teammate because their socket dropped or their tab is hidden; ghost them instead.
        existing.root.visible = true;
        if (!isMe) existing.setAway(p.away ?? !p.connected);
        continue;
      }
      if (this.loadingChars.has(p.id)) continue;
      this.loadingChars.add(p.id);
      const ch = await createCharacter(this.assets, p.id, p.customization, isMe);
      this.loadingChars.delete(p.id);
      if (this.disposed) return;
      scene.add(ch.root);
      if (isMe) {
        this.me = ch;
        ch.root.position.copy(this.pos);
        ch.root.rotation.y = this.yaw;
      } else {
        const buf = new PoseBuffer();
        const spawn = this.room.spawn[i % this.room.spawn.length];
        buf.push(p.pose3d ?? { x: spawn.x, z: spawn.z, ry: Math.PI, anim: "idle" });
        this.remotes.set(p.id, { ch, buf });
        ch.setInspecting(this.labelFor(p.inspecting ?? null));
        ch.root.visible = true;
        ch.setAway(p.away ?? !p.connected);
      }
    }
  }

  private labelFor(id: string | null): string | null {
    return id ? (this.room?.interactables.get(id)?.label ?? id) : null;
  }

  onRemotePose(playerId: string, pose: Pose): void {
    if (playerId === this.myId) return;
    this.remotes.get(playerId)?.buf.push(pose);
  }

  onRemoteInspecting(playerId: string, objectId: string | null): void {
    this.remotes.get(playerId)?.ch.setInspecting(this.labelFor(objectId));
  }

  emote(playerId: string, text: string): void {
    (playerId === this.myId ? this.me : this.remotes.get(playerId)?.ch)?.say(text);
  }

  ping(objectId: string, color: string): void {
    const it = this.room?.interactables.get(objectId);
    if (!it || !this.room) return;
    const el = document.createElement("div");
    el.className = "ping-anchor";
    const inner = document.createElement("div");
    inner.className = "ping";
    el.append(inner);
    el.style.setProperty("--pc", color);
    inner.textContent = "❗";
    const o = new CSS2DObject(el);
    o.position.copy(it.anchor).add(new THREE.Vector3(0, 0.35, 0));
    this.room.scene.add(o);
    setTimeout(() => {
      el.remove();
      o.removeFromParent();
    }, 3000);
  }

  /** Hiding spots I already searched for the current lock swap their sparkle for a small tick. */
  setSearched(mine: Set<string>): void {
    for (const [id, o] of this.sparkles) o.element.classList.toggle("done", mine.has(id));
  }

  /** Playtest 1: spots holding one of MY unfound clues (sent by the server only after a delay or a hint) glint gold. */
  setGlint(ids: Set<string>): void {
    for (const [id, o] of this.sparkles) {
      o.element.classList.toggle("mine", ids.has(id));
      if (ids.has(id)) o.element.classList.remove("done");
    }
  }

  /** Test hook. */
  get glinting(): string[] {
    return [...this.sparkles].filter(([, o]) => o.element.classList.contains("mine")).map(([id]) => id);
  }

  /* ---------------- close-ups ---------------- */
  enterCloseup(id: string): void {
    const it = this.room?.interactables.get(id);
    if (!it) return;
    this.closeup = it;
    this.closeupT = 0;
    this.autoWalk = null;
    // face the object
    this.yaw = Math.atan2(it.anchor.x - this.pos.x, it.anchor.z - this.pos.z);
  }

  exitCloseup(): void {
    if (!this.closeup) return;
    // put the orbit camera behind the player, looking at the object we just left
    this.camYaw = Math.atan2(this.pos.x - this.closeup.anchor.x, this.pos.z - this.closeup.anchor.z);
    this.closeup = null;
  }

  get inCloseup(): boolean {
    return !!this.closeup;
  }

  /* ---------------- test / debug hooks ---------------- */
  teleportTo(objectId: string): boolean {
    const it = this.room?.interactables.get(objectId);
    if (!it || !this.room) return false;
    this.pos.set(it.reach.x, 0, it.reach.z);
    resolve(this.pos as unknown as { x: number; z: number }, PLAYER_RADIUS, this.room.colliders, this.room.bounds);
    this.yaw = Math.atan2(it.anchor.x - this.pos.x, it.anchor.z - this.pos.z);
    this.camYaw = this.yaw + Math.PI;
    return true;
  }

  walkTo(objectId: string): void {
    const it = this.room?.interactables.get(objectId);
    if (it) this.walkTo3(it.reach, it);
  }

  /**
   * Tests: hold these keys / this joystick for `seconds` of game time at 60 fps (simulation only, no rendering), so
   * movement and camera-follow checks don't depend on how fast a software-GL test browser can draw.
   */
  debugHold(keys: string[], joystick: { x: number; y: number } | null, seconds: number): void {
    const prevKeys = new Set(this.keys), prevJoy = this.joystick;
    this.keys = new Set(keys.map((k) => k.toLowerCase()));
    if (joystick) this.joystick = joystick;
    const n = Math.round(seconds * 60);
    for (let i = 0; i < n; i++) this.frame(1 / 60, performance.now() / 1000);
    this.keys = prevKeys;
    this.joystick = prevJoy;
  }

  debugState() {
    return {
      pos: { x: this.pos.x, z: this.pos.z },
      yaw: this.yaw,
      anim: this.me?.anim ?? null,
      prompt: this.prompt?.id ?? null,
      closeup: this.closeup?.id ?? null,
      closeupSettled: !!this.closeup && this.closeupT >= 1,
      glinting: this.glinting,
      remotes: [...this.remotes.entries()].map(([id, r]) => ({ id, x: r.ch.root.position.x, z: r.ch.root.position.z, visible: r.ch.root.visible, away: r.ch.away, anim: r.ch.anim })),
      stats: this.engine.stats,
      cam: { p: this.engine.camera.position.toArray().map((n) => +n.toFixed(2)), t: this.camTarget.toArray().map((n) => +n.toFixed(2)) },
      quality: this.engine.quality,
      joystick: { ...this.joystick },
      camFit: { h: +this.camH.toFixed(2), v: +this.camV.toFixed(2) },
      keys: [...this.keys],
    };
  }

  /* ---------------- input ---------------- */
  private bindInput(): void {
    const canvas = this.engine.canvas;
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
    canvas.addEventListener("pointerdown", this.onPointerDown);
    window.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("wheel", this.onWheel, { passive: false });
    canvas.addEventListener("contextmenu", this.onContext);
  }

  private onBlur = () => this.keys.clear();
  private onContext = (e: Event) => e.preventDefault();
  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.camDist = THREE.MathUtils.clamp(this.camDist + e.deltaY * 0.0025, 1.6, 5.5);
  };

  private typing(e: KeyboardEvent): boolean {
    const t = e.target as HTMLElement | null;
    return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (!this.enabled || this.typing(e)) return;
    const k = e.key.toLowerCase();
    if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", "shift", "q", "e"].includes(k) && !this.closeup) e.preventDefault();
    if (k === "e" && !e.repeat && !this.closeup && this.prompt) {
      this.cb.onInteract(this.prompt);
      return;
    }
    this.keys.add(k);
    if (this.autoWalk && ["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) this.autoWalk = null;
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.key.toLowerCase());
  };

  private onPointerDown = (e: PointerEvent) => {
    if (!this.enabled || this.closeup) return;
    this.dragging = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0 };
  };

  private onPointerMove = (e: PointerEvent) => {
    const d = this.dragging;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    d.x = e.clientX;
    d.y = e.clientY;
    d.moved += Math.abs(dx) + Math.abs(dy);
    const s = (e.pointerType === "touch" ? 0.008 : 0.005) * this.lookSensitivity;
    this.camYaw -= dx * s;
    this.camPitch = THREE.MathUtils.clamp(this.camPitch + (this.invertY ? -dy : dy) * s * 0.8, 0.05, 1.05);
    if (d.moved > 40) this.onActivity?.("look");
  };

  private onPointerUp = (e: PointerEvent) => {
    const d = this.dragging;
    if (!d || d.id !== e.pointerId) return;
    this.dragging = null;
    if (d.moved < 6) this.click(e.clientX, e.clientY);
  };

  /** Click / tap an object: walk there, then interact on arrival. */
  private click(x: number, y: number): void {
    if (!this.room) return;
    const rect = this.engine.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.engine.camera);
    const hits = this.raycaster.intersectObjects(this.room.scene.children, true);
    for (const h of hits) {
      const id = h.object.userData.objectId as string | undefined;
      if (id) {
        const it = this.room.interactables.get(id);
        if (it) {
          if (this.prompt?.id === id) this.cb.onInteract(it);
          else this.walkTo3(it.reach, it);
        }
        return;
      }
      // first opaque hit was not interactive: a tap on the floor walks there (round the furniture)
      if (h.point.y < 0.06 && h.face && h.face.normal.y > 0.5) {
        this.walkTo3(h.point, null);
        this.showTapMarker(h.point);
      }
      break;
    }
  }

  /** Start walking along a path to `goal` (and inspect `it` on arrival). */
  private walkTo3(goal: THREE.Vector3, it: Interactable | null): void {
    if (!this.room) return;
    this.grid ??= walkGrid(this.room.colliders, this.room.bounds, PLAYER_RADIUS, 0.2);
    const pts = findPath({ x: this.pos.x, z: this.pos.z }, { x: goal.x, z: goal.z }, this.grid);
    const path = (pts.length ? pts : [{ x: goal.x, z: goal.z }]).map((p) => new THREE.Vector3(p.x, 0, p.z));
    this.autoWalk = { path, it, until: performance.now() + 4000 + path.length * 2500 };
  }

  private showTapMarker(p: THREE.Vector3): void {
    if (!this.room) return;
    if (!this.tapMarker) {
      this.tapMarker = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.22, 32), new THREE.MeshBasicMaterial({ color: 0xf3d9a4, transparent: true, depthWrite: false, toneMapped: false }));
      this.tapMarker.rotation.x = -Math.PI / 2;
      this.tapMarker.raycast = () => {};
    }
    this.room.scene.add(this.tapMarker);
    this.tapMarker.position.set(p.x, 0.015, p.z);
    this.tapMarkerT = 1;
  }

  /* ---------------- frame ---------------- */
  /** Point the camera looks at: over the right shoulder and a little ahead, so the hero doesn't hide the room. */
  private lookPoint(): THREE.Vector3 {
    const fx = -Math.sin(this.camYaw), fz = -Math.cos(this.camYaw); // camera forward on the floor
    const rx = Math.cos(this.camYaw), rz = -Math.sin(this.camYaw); // camera right
    return new THREE.Vector3(this.pos.x + rx * 0.38 + fx * 0.5, 1.38, this.pos.z + rz * 0.38 + fz * 0.5);
  }

  private desiredCam(): THREE.Vector3 {
    const t = this.lookPoint();
    return t.add(new THREE.Vector3(Math.sin(this.camYaw) * this.camH, this.camV, Math.cos(this.camYaw) * this.camH));
  }

  /** Where the camera should sit right now (offset from the look target) so it stays inside the room. */
  private wantFit(): { h: number; v: number } {
    const room = this.room;
    const r = this.camDist, p = this.camPitch;
    if (!room) return { h: Math.cos(p) * r, v: Math.sin(p) * r };
    const t = this.lookPoint();
    return cameraFit({ x: t.x, z: t.z }, this.camYaw, p, r, room.cameraBounds ?? room.bounds, room.ceiling - 0.25 - t.y);
  }

  private frame(dt: number, t: number): void {
    const room = this.room;
    if (!room) return;
    room.update(dt, t);
    if (this.tapMarker && this.tapMarkerT > 0) {
      this.tapMarkerT = Math.max(0, this.tapMarkerT - dt * 1.4);
      (this.tapMarker.material as THREE.MeshBasicMaterial).opacity = this.tapMarkerT;
      this.tapMarker.scale.setScalar(1 + (1 - this.tapMarkerT) * 0.6);
      if (this.tapMarkerT === 0) this.tapMarker.removeFromParent();
    }
    if (this.realism) {
      const cam = this.engine.camera;
      this.realism(t, this.engine.renderer.getDrawingBufferSize(this.tmpV2).y / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2)));
    }
    let anim: AnimState = "idle";
    let speed = 0;
    if (!this.closeup && this.enabled) {
      let fwd = 0, right = 0;
      const k = this.keys;
      if (k.has("w") || k.has("arrowup")) fwd += 1;
      if (k.has("s") || k.has("arrowdown")) fwd -= 1;
      if (k.has("d") || k.has("arrowright")) right += 1;
      if (k.has("a") || k.has("arrowleft")) right -= 1;
      if (k.has("q")) this.camYaw += dt * 1.8;
      fwd += -this.joystick.y;
      right += this.joystick.x;
      let mv = moveVector(fwd, right, this.camYaw);
      if (fwd !== 0 || right !== 0) this.onActivity?.("move");
      const run = k.has("shift") || Math.hypot(this.joystick.x, this.joystick.y) > 0.92;
      if (this.autoWalk) {
        const aw = this.autoWalk;
        let tgt = aw.path[0];
        let d = new THREE.Vector3(tgt.x - this.pos.x, 0, tgt.z - this.pos.z);
        // reached a corner of the path: head for the next one
        while (aw.path.length > 1 && d.length() < 0.22) {
          aw.path.shift();
          tgt = aw.path[0];
          d = new THREE.Vector3(tgt.x - this.pos.x, 0, tgt.z - this.pos.z);
        }
        const dist = d.length();
        if ((aw.path.length === 1 && dist < 0.12) || performance.now() > aw.until) {
          this.autoWalk = null;
          if (aw.it) {
            this.yaw = Math.atan2(aw.it.anchor.x - this.pos.x, aw.it.anchor.z - this.pos.z);
            if (dist < 0.6) this.cb.onInteract(aw.it);
          }
        } else {
          d.normalize();
          // ease in on the last metre so the stop is not abrupt
          const ease = aw.path.length === 1 ? Math.min(1, 0.35 + dist) : 1;
          mv = { x: d.x * ease, z: d.z * ease };
        }
      }
      const mag = Math.hypot(mv.x, mv.z);
      if (mag > 0.01) {
        speed = (run ? RUN_SPEED : WALK_SPEED) * Math.min(1, mag);
        this.pos.x += mv.x * speed * dt;
        this.pos.z += mv.z * speed * dt;
        resolve(this.pos as unknown as { x: number; z: number }, PLAYER_RADIUS, room.colliders, room.bounds);
        const targetYaw = Math.atan2(mv.x, mv.z);
        this.yaw += angleDelta(this.yaw, targetYaw) * Math.min(1, dt * 12);
        anim = run ? "run" : "walk";
      }
    } else if (this.closeup) anim = "inspect";

    if (this.me) {
      this.me.root.position.copy(this.pos);
      this.me.root.rotation.y = this.yaw;
      if (this.me.anim !== anim || Math.abs(this.me.speed - speed) > 0.2) this.me.setAnim(anim, speed);
      this.me.update(dt);
    }
    // send pose (throttled)
    const now = performance.now();
    const pose = { x: this.pos.x, z: this.pos.z, ry: this.yaw, anim };
    if (shouldSendPose(this.lastSent, pose, now - this.lastSentAt)) {
      this.cb.sendPose(pose);
      this.lastSent = pose;
      this.lastSentAt = now;
    }
    // remote players
    for (const r of this.remotes.values()) {
      const p = r.buf.sample(now);
      if (p) {
        const prev = r.ch.root.position.clone();
        r.ch.root.position.set(p.x, 0, p.z);
        r.ch.root.rotation.y = p.ry;
        const v = prev.distanceTo(r.ch.root.position) / Math.max(dt, 1e-3);
        if (r.ch.anim !== p.anim || Math.abs(r.ch.speed - v) > 0.3) r.ch.setAnim(p.anim, p.anim === "walk" || p.anim === "run" ? Math.max(v, 1) : 0);
      }
      r.ch.update(dt);
    }
    // proximity prompt
    let best: Interactable | null = null;
    if (!this.closeup) {
      let bestScore = Infinity;
      for (const it of room.interactables.values()) {
        const d = Math.hypot(it.reach.x - this.pos.x, it.reach.z - this.pos.z);
        if (d > INTERACT_RANGE) continue;
        const facing = Math.abs(angleDelta(this.yaw, Math.atan2(it.anchor.x - this.pos.x, it.anchor.z - this.pos.z)));
        const score = promptScore(d, facing);
        if (score < bestScore) {
          bestScore = score;
          best = it;
        }
      }
    }
    if (best !== this.prompt) {
      this.setHighlight(best);
      this.prompt = best;
      this.cb.onPrompt(best);
    }
    // soft warm rim on the thing the prompt names, so you can see what E / Tap will open
    if (this.hlMats.length) {
      const k = 0.1 + 0.06 * Math.sin(performance.now() / 260);
      for (const m of this.hlMats) m.emissiveIntensity = k;
    }
    // camera
    const cam = this.engine.camera;
    if (this.closeup) {
      this.closeupT = Math.min(1, this.closeupT + dt / 0.9);
      const k = 1 - Math.pow(1 - this.closeupT, 3);
      this.camPos.lerp(this.closeup.focus.pos, Math.min(1, k * 0.25 + dt * 4));
      this.camTarget.lerp(this.closeup.focus.target, Math.min(1, k * 0.25 + dt * 4));
      // our own body would block the close-up; hide it once the camera starts its glide
      if (this.me) this.me.root.visible = this.closeupT < 0.25;
    } else {
      if (this.me) this.me.root.visible = true;
      // backing towards a wall: move in and rise over the shoulder (smoothly) instead of pinning the camera to it
      const fit = this.wantFit(), ke = 1 - Math.exp(-dt * 6);
      this.camH += (fit.h - this.camH) * ke;
      this.camV += (fit.v - this.camV) * ke;
      const want = this.desiredCam();
      clampToBounds(want as unknown as { x: number; z: number }, 0.25, room.cameraBounds ?? room.bounds);
      want.y = THREE.MathUtils.clamp(want.y, 0.4, room.ceiling - 0.25);
      // camera collision: never sit inside a bookcase/cabinet between us and the camera; pull in instead
      // cast from the player's own head: the look point sits ahead of us and can be inside a pillar or bookcase we
      // are walking up to, which used to slam the camera onto the player's back
      const head = new THREE.Vector3(this.pos.x, 1.38, this.pos.z);
      const clear = cameraClearance(head, want, room.colliders, null);
      const pulled = clear < 1;
      if (pulled) want.lerpVectors(head, want, Math.max(0.28, clear));
      // snap in quickly when something is in the way, ease back out gently
      const k = 1 - Math.exp(-dt * (pulled ? 18 : 6));
      this.camPos.lerp(want, k);
      this.camTarget.lerp(this.lookPoint(), 1 - Math.exp(-dt * 12));
    }
    cam.position.copy(this.camPos);
    cam.lookAt(this.camTarget);
    // on wide screens the close-up panel covers the right side: shift the projection so the object sits left of centre
    const vw = this.engine.canvas.clientWidth, vh = this.engine.canvas.clientHeight;
    const wantShift = this.closeup && vw > 900 ? 0.2 : 0;
    this.viewShift += (wantShift - this.viewShift) * Math.min(1, dt * 5);
    if (this.viewShift > 0.002) cam.setViewOffset(vw, vh, vw * this.viewShift, 0, vw, vh);
    else if (cam.view?.enabled) cam.clearViewOffset();
    for (const c of room.cutaways ?? []) {
      const show = c.plane.distanceToPoint(this.camPos) > 0;
      for (const o of c.objects) o.visible = show;
    }
    this.labels.render(room.scene, cam);
  }

  dispose(): void {
    this.disposed = true;
    this.engine.stop();
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("resize", this.onResize);
    window.removeEventListener("blur", this.onBlur);
    const c = this.engine.canvas;
    c.removeEventListener("pointerdown", this.onPointerDown);
    c.removeEventListener("wheel", this.onWheel);
    c.removeEventListener("contextmenu", this.onContext);
    this.engine.onFrame = () => {};
    this.room?.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry?.dispose();
    });
    this.labels.domElement.remove();
    for (const r of this.remotes.values()) r.ch.dispose();
    this.me?.dispose();
  }
}

export type { ViewPlayer };
