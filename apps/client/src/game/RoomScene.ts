import Phaser from "phaser";
import {
  FLOOR_PLANS, MOVE_LIMITS, WORLD, colorHex, facingFromVector, findPath, getRoom, isWalkable, nearestWalkable, objectsInReach, speedAt,
  type Anim, type ClientView, type Facing, type FloorPlan, type RoleId, type RoomId, type Vec2,
} from "@mysteryscapes/game-core";
import { Character } from "./Character";
import { CHAR_BASE, ROLE_IDS, fabricTint, type SpriteMeta } from "./characters";
import { LAYOUTS, moodFor, type LightMood, type Pt, type RoomLayout } from "./layouts";

export interface RoomSceneCallbacks {
  /** Local player wants to open the close-up of an object (pressed E, tapped the prompt, or arrived after clicking it). */
  onInspect(objectId: string): void;
  onPing(objectId: string): void;
  /** Throttled local pose for the server relay. */
  onPose(x: number, y: number, facing: Facing, anim: Anim): void;
  /** The object currently in reach changed (drives the "Press E" prompt). */
  onNear(objectId: string | null): void;
  onLightning?(): void;
}

/** Render scale: world is 960x540, canvas is 1920x1080. `?res=1` halves it (slow GPUs, CI). */
const RES = new URLSearchParams(location.search).get("res") === "1" ? 1 : 2;
const WALK_FACTOR = 0.55; // fraction of the server's max speed used for a natural walking pace
const POSE_INTERVAL = 100;

function polyToVec(p: Pt[]): Phaser.Geom.Polygon {
  return new Phaser.Geom.Polygon(p.map(([x, y]) => new Phaser.Geom.Point(x, y)));
}

function polyArea(p: Pt[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, y1] = p[i];
    const [x2, y2] = p[(i + 1) % p.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a / 2);
}

function centroid(p: Pt[]): Vec2 {
  const xs = p.map((q) => q[0]);
  const ys = p.map((q) => q[1]);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

/** Renders the shared photographic room with walking characters, depth sorting, hotspots and atmosphere. */
export class RoomScene extends Phaser.Scene {
  cb: RoomSceneCallbacks = { onInspect: () => {}, onPing: () => {}, onPose: () => {}, onNear: () => {} };
  pingMode = false;
  inputEnabled = true;
  private meta: Record<string, SpriteMeta>;
  private roomId: RoomId | null = null;
  private runId = "";
  private layout!: RoomLayout;
  private plan!: FloorPlan;
  private view: ClientView | null = null;
  private chars = new Map<string, Character>();
  private me: Character | null = null;
  private path: Vec2[] = [];
  private pendingInspect: string | null = null;
  private lastPoseSent = 0;
  private lastPoseSig = "";
  private near: string | null = null;
  private hover: string | null = null;
  private hotspotIds: string[] = [];
  private hoverGfx!: Phaser.GameObjects.Graphics;
  private nearGfx!: Phaser.GameObjects.Graphics;
  private tooltip!: Phaser.GameObjects.Text;
  private built: Phaser.GameObjects.GameObject[] = [];
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private flash!: Phaser.GameObjects.Rectangle;
  private mood: LightMood | null = null;
  private moodTimers: Phaser.Time.TimerEvent[] = [];
  private lastRemoteSeen = new Map<string, number>();

  constructor(meta: Record<string, SpriteMeta>) {
    super("room");
    this.meta = meta;
  }

  preload(): void {
    for (const [id, l] of Object.entries(LAYOUTS)) this.load.image(`bg_${id}`, l.background);
    for (const role of ROLE_IDS) {
      const m = this.meta[role];
      if (!m) continue;
      for (const [anim, a] of Object.entries(m.anims)) {
        this.load.spritesheet(`${role}_${anim}`, CHAR_BASE + a.sheet, { frameWidth: m.frameWidth, frameHeight: m.frameHeight });
        this.load.spritesheet(`${role}_${anim}_tint`, CHAR_BASE + a.tint, { frameWidth: m.frameWidth, frameHeight: m.frameHeight });
      }
    }
    // tiny loading bar in the room's own palette
    const bar = this.add.rectangle(WORLD.width * RES / 2, WORLD.height * RES / 2, 2, 6, 0xe8c66a);
    this.load.on("progress", (p: number) => bar.setSize(Math.max(2, 600 * p), 6));
    this.load.once("complete", () => bar.destroy());
  }

  create(): void {
    for (const role of ROLE_IDS) if (this.meta[role]) Character.registerAnimations(this, role, this.meta[role]);
    this.makeTextures();
    const cam = this.cameras.main;
    cam.setZoom(RES).centerOn(WORLD.width / 2, WORLD.height / 2);
    cam.setBackgroundColor("#0d0a08");
    this.input.mouse?.disableContextMenu();
    this.hoverGfx = this.add.graphics().setDepth(20_000);
    this.nearGfx = this.add.graphics().setDepth(20_001);
    this.tooltip = this.add
      .text(0, 0, "", { fontFamily: "'Cormorant Garamond', Georgia, serif", fontSize: "13px", color: "#f6ead0", backgroundColor: "rgba(20,15,10,0.78)", padding: { x: 6, y: 2 } })
      .setResolution(3)
      .setDepth(20_010)
      .setVisible(false);
    this.flash = this.add.rectangle(WORLD.width / 2, WORLD.height / 2, WORLD.width, WORLD.height, 0xdde8ff, 0).setDepth(30_000).setBlendMode(Phaser.BlendModes.ADD);
    const kb = this.input.keyboard!;
    this.keys = kb.addKeys("W,A,S,D,UP,DOWN,LEFT,RIGHT,E,ENTER,SPACE", false) as Record<string, Phaser.Input.Keyboard.Key>;
    kb.on("keydown-E", () => this.typingElsewhere() || this.tryInspect());
    this.input.on("pointermove", (p: Phaser.Input.Pointer) => this.onPointerMove(p));
    this.input.on("pointerdown", (p: Phaser.Input.Pointer) => this.onPointerDown(p));
    this.game.events.emit("room-ready");
  }

  private makeTextures(): void {
    if (!this.textures.exists("glow")) {
      const c = this.textures.createCanvas("glow", 128, 128)!;
      const ctx = c.getContext();
      const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(0.35, "rgba(255,255,255,0.45)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 128, 128);
      c.refresh();
    }
    if (!this.textures.exists("mote")) {
      const c = this.textures.createCanvas("mote", 8, 8)!;
      const ctx = c.getContext();
      const g = ctx.createRadialGradient(4, 4, 0, 4, 4, 4);
      g.addColorStop(0, "rgba(255,240,210,0.9)");
      g.addColorStop(1, "rgba(255,240,210,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 8, 8);
      c.refresh();
    }
    if (!this.textures.exists("drop")) {
      const c = this.textures.createCanvas("drop", 2, 18)!;
      const ctx = c.getContext();
      const g = ctx.createLinearGradient(0, 0, 0, 18);
      g.addColorStop(0, "rgba(200,220,255,0)");
      g.addColorStop(1, "rgba(200,220,255,0.7)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 2, 18);
      c.refresh();
    }
  }

  private typingElsewhere(): boolean {
    const a = document.activeElement as HTMLElement | null;
    return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable);
  }

  /* ---------------- room build ---------------- */

  private build(roomId: RoomId, runId: string): void {
    this.built.forEach((o) => o.destroy());
    this.built = [];
    this.moodTimers.forEach((t) => t.remove());
    this.moodTimers = [];
    this.chars.forEach((c) => c.destroy());
    this.marks.forEach((m) => m.destroy());
    this.marks = [];
    this.marksSig = "";
    this.chars.clear();
    this.me = null;
    this.path = [];
    this.roomId = roomId;
    this.runId = runId;
    this.layout = LAYOUTS[roomId];
    this.plan = FLOOR_PLANS[roomId];
    const bgKey = `bg_${roomId}`;
    const bg = this.add.image(0, 0, bgKey).setOrigin(0).setDisplaySize(WORLD.width, WORLD.height).setDepth(-10_000);
    this.built.push(bg);
    // foreground occluders: the same photo, masked to the furniture outline, drawn at the furniture's floor line
    for (const oc of this.layout.occluders) {
      const shape = this.make.graphics({}, false);
      shape.fillStyle(0xffffff);
      shape.fillPoints(oc.poly.map(([x, y]) => new Phaser.Geom.Point(x, y)), true);
      const img = this.add.image(0, 0, bgKey).setOrigin(0).setDisplaySize(WORLD.width, WORLD.height).setDepth(oc.baseline);
      img.setMask(shape.createGeometryMask());
      this.built.push(img, shape);
    }
    // hotspots (smallest area wins when outlines overlap, e.g. typewriter on the desk)
    this.hotspotIds = Object.keys(this.layout.hotspots).sort((a, b) => polyArea(this.layout.hotspots[a]) - polyArea(this.layout.hotspots[b]));
    this.applyMood(moodFor(this.layout, runId));
  }

  /** Per-run lighting & atmosphere (deterministic from the public run id, so all players share it). */
  private applyMood(mood: LightMood): void {
    this.mood = mood;
    const cam = this.cameras.main;
    cam.postFX?.clear();
    const cm = cam.postFX?.addColorMatrix();
    if (cm) {
      cm.brightness(mood.brightness);
      cm.saturate(mood.saturation - 1, true);
      if (mood.hue) cm.hue(mood.hue, true);
    }
    cam.postFX?.addVignette(0.5, 0.5, 0.92 - mood.vignette * 0.4, mood.vignette);
    // reduced motion (settings): keep the lighting look, drop flicker, particles, drifting mist and lightning flashes
    const calm = document.documentElement.classList.contains("reduced-motion");
    // warm light pools that breathe/flicker (fire, lamps)
    for (const l of this.layout.lights) {
      const glow = this.add.image(l.x, l.y, "glow").setTint(l.color).setBlendMode(Phaser.BlendModes.ADD).setDisplaySize(l.r * 2, l.r * 2).setAlpha(0.22).setDepth(15_000);
      this.built.push(glow);
      const flick = () => {
        this.tweens.add({ targets: glow, alpha: 0.16 + Math.random() * (0.1 + mood.flicker), duration: 90 + Math.random() * 260, ease: "Sine.easeInOut", onComplete: flick });
      };
      if (!calm) flick();
    }
    if (mood.dust && !calm) {
      const p = this.add.particles(0, 0, "mote", {
        x: { min: 0, max: WORLD.width }, y: { min: 40, max: WORLD.height - 40 }, lifespan: 9000, speedX: { min: -4, max: 4 }, speedY: { min: -3, max: 2 },
        scale: { min: 0.4, max: 1.1 }, alpha: { start: 0, end: 0, ease: (t: number) => Math.sin(t * Math.PI) }, frequency: 260, quantity: 1, blendMode: "ADD",
      });
      p.setDepth(15_001);
      // fade in/out per particle via onUpdate is costly; use a static moderate alpha instead
      p.setParticleAlpha({ start: 0.55, end: 0 });
      this.built.push(p);
    }
    if (mood.rain && !calm) {
      // rain beyond the porthole / windows only: thin streaks masked to the window area
      const win = this.layout.hotspots.porthole;
      if (win) {
        const shape = this.make.graphics({}, false);
        shape.fillStyle(0xffffff).fillPoints(win.map(([x, y]) => new Phaser.Geom.Point(x, y)), true);
        const c = centroid(win);
        const r = this.add.particles(0, 0, "drop", { x: { min: c.x - 60, max: c.x + 60 }, y: c.y - 70, speedY: { min: 380, max: 520 }, speedX: -60, lifespan: 400, frequency: 18, alpha: 0.55, scaleY: { min: 0.6, max: 1.2 } });
        r.setDepth(-9_000).setMask(shape.createGeometryMask());
        this.built.push(r, shape);
      }
    }
    if (mood.mist) {
      for (let i = 0; i < 5; i++) {
        const m = this.add.image(Math.random() * WORLD.width, 470 + Math.random() * 60, "glow").setTint(0xb8c8d8).setAlpha(0.13).setDisplaySize(420, 120).setDepth(14_000);
        if (!calm) this.tweens.add({ targets: m, x: m.x + (Math.random() < 0.5 ? -1 : 1) * 160, duration: 14000 + Math.random() * 8000, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
        this.built.push(m);
      }
    }
    if (mood.lightning && !calm) {
      const strike = () => {
        const t = this.time.delayedCall(9000 + Math.random() * 16000, () => {
          this.tweens.chain({
            targets: this.flash,
            tweens: [
              { alpha: 0.32, duration: 60 },
              { alpha: 0.05, duration: 90 },
              { alpha: 0.22, duration: 50 },
              { alpha: 0, duration: 600 },
            ],
          });
          this.cb.onLightning?.();
          strike();
        });
        this.moodTimers.push(t);
      };
      strike();
    }
  }

  get moodName(): string {
    return this.mood?.name ?? "";
  }

  /* ---------------- state from the server ---------------- */

  applyView(v: ClientView): void {
    this.view = v;
    if (!this.sys.isActive() || !v.run) return;
    if (this.roomId !== v.run.roomId || this.runId !== v.run.runId) this.build(v.run.roomId, v.run.runId);
    const seen = new Set<string>();
    const now = performance.now();
    for (const p of v.players) {
      if (p.left) continue;
      seen.add(p.id);
      const role = (this.meta[p.role] ? p.role : "detective") as RoleId;
      const color = fabricTint(p.customization.color);
      let c = this.chars.get(p.id);
      if (c && c.role !== role) {
        c.destroy();
        this.chars.delete(p.id);
        c = undefined;
      }
      const isMe = p.id === v.you;
      if (!c) {
        const start = nearestWalkable(this.plan, p.pos);
        c = new Character(this, p.id, role, this.meta[role], this.plan, color, p.customization.name, isMe, start.x, start.y);
        c.setPose(start.x, start.y, (p.facing as Facing) ?? "N", (p.anim as Anim) ?? "idle");
        this.chars.set(p.id, c);
        if (isMe) this.me = c;
      }
      // Playtest 1: a hidden tab / dropped socket keeps the seat; show the teammate dimmed with a zzz, never remove them.
      const away = p.away ?? !p.connected;
      c.away = away;
      c.setName(p.customization.name + (away ? " 💤 away" : ""), color);
      c.base.setAlpha(away ? 0.45 : 1);
      c.tint.setAlpha(away ? 0.45 : 1);
      if (!isMe) {
        // authoritative state only when we have no fresh relay samples (e.g. right after joining or reconnect)
        const fresh = now - (this.lastRemoteSeen.get(p.id) ?? 0) < 1500;
        if (!fresh && (Math.abs(c.x - p.pos.x) > 2 || Math.abs(c.y - p.pos.y) > 2)) c.pushSample(p.pos.x, p.pos.y, (p.facing as Facing) ?? c.facing, "idle");
        if ((p.inspecting ?? null) !== c.inspecting) c.setInspecting(p.inspecting ?? null);
      }
    }
    for (const [id, c] of this.chars) {
      if (seen.has(id)) continue;
      c.destroy();
      this.chars.delete(id);
      if (this.me === c) this.me = null;
    }
  }

  onRemotePose(playerId: string, x: number, y: number, facing: Facing, anim: Anim): void {
    const c = this.chars.get(playerId);
    if (!c || c === this.me) return;
    this.lastRemoteSeen.set(playerId, performance.now());
    c.pushSample(x, y, facing, c.inspecting && anim === "idle" ? "inspect" : anim);
  }

  onRemoteInspecting(playerId: string, objectId: string | null): void {
    const c = this.chars.get(playerId);
    if (c && c !== this.me) c.setInspecting(objectId);
  }

  /** Local player opened/closed a close-up: lean in / straighten up. */
  setLocalInspecting(objectId: string | null): void {
    if (!this.me) return;
    this.path = [];
    this.pendingInspect = null;
    if (objectId) {
      const a = this.plan.approach[objectId];
      this.me.setPose(this.me.x, this.me.y, a?.facing ?? this.me.facing, "inspect");
    } else this.me.setPose(this.me.x, this.me.y, this.me.facing, "idle");
    this.me.inspecting = objectId;
    this.sendPose(true);
  }

  /* ---------------- input ---------------- */

  private hotspotAt(x: number, y: number): string | null {
    for (const id of this.hotspotIds) if (Phaser.Geom.Polygon.Contains(polyToVec(this.layout.hotspots[id]), x, y)) return id;
    return null;
  }

  private onPointerMove(p: Phaser.Input.Pointer): void {
    if (!this.layout) return;
    const id = this.inputEnabled ? this.hotspotAt(p.worldX, p.worldY) : null;
    if (id !== this.hover) {
      this.hover = id;
      this.hoverGfx.clear();
      if (id) {
        const poly = this.layout.hotspots[id];
        this.hoverGfx.lineStyle(3, 0xf3d488, 0.22).strokePoints(poly.map(([x, y]) => new Phaser.Geom.Point(x, y)), true);
        this.hoverGfx.lineStyle(1, 0xffe9b0, 0.8).strokePoints(poly.map(([x, y]) => new Phaser.Geom.Point(x, y)), true);
        this.hoverGfx.fillStyle(0xffe9b0, 0.05).fillPoints(poly.map(([x, y]) => new Phaser.Geom.Point(x, y)), true);
        this.input.setDefaultCursor("pointer");
      } else this.input.setDefaultCursor("default");
    }
    if (id && this.roomId) {
      const label = getRoom(this.roomId).objects.find((o) => o.id === id)?.label ?? id;
      this.tooltip.setText(label).setPosition(Math.min(p.worldX + 10, WORLD.width - this.tooltip.width - 4), Math.max(4, p.worldY - 22)).setVisible(true);
    } else this.tooltip.setVisible(false);
  }

  private onPointerDown(p: Phaser.Input.Pointer): void {
    if (!this.inputEnabled || !this.me || !this.layout) return;
    const x = p.worldX;
    const y = p.worldY;
    const id = this.hotspotAt(x, y);
    const ping = this.pingMode || p.rightButtonDown() || !!(p.event as MouseEvent | undefined)?.shiftKey;
    if (id && ping) return this.cb.onPing(id);
    if (id) {
      // walk to the object's approach point; open the close-up on arrival
      if (objectsInReach(this.plan, this.me.pos).includes(id)) return this.cb.onInspect(id);
      const a = this.plan.approach[id];
      if (a) {
        this.walkTo(a);
        this.pendingInspect = id;
        return;
      }
    }
    if (isWalkable(this.plan, { x, y }) || y > this.plan.depth.yBack - 30) {
      this.walkTo({ x, y });
      this.pendingInspect = null;
      this.showClickMarker(nearestWalkable(this.plan, { x, y }));
    }
  }

  private showClickMarker(p: Vec2): void {
    const ring = this.add.ellipse(p.x, p.y, 20, 6).setStrokeStyle(1.5, 0xf3d488, 0.9).setDepth(p.y - 1);
    this.tweens.add({ targets: ring, scaleX: 1.8, scaleY: 1.8, alpha: 0, duration: 550, onComplete: () => ring.destroy() });
  }

  /** e2e diagnostics: the local walk state. */
  walkDebug(): { path: number; pendingInspect: string | null; inputEnabled: boolean; me: { x: number; y: number; anim: string } | null; active: boolean } {
    return { path: this.path.length, pendingInspect: this.pendingInspect, inputEnabled: this.inputEnabled, me: this.me ? { x: Math.round(this.me.x), y: Math.round(this.me.y), anim: this.me.anim } : null, active: this.sys.isActive() };
  }

  walkTo(target: Vec2): void {
    if (!this.me) return;
    this.path = findPath(this.plan, this.me.pos, target);
  }

  /** Walk to an object and open it on arrival (search list, "go to the lock" buttons). */
  goInspect(id: string): void {
    if (!this.me || !this.plan) return;
    if (objectsInReach(this.plan, this.me.pos).includes(id)) return this.cb.onInspect(id);
    const a = this.plan.approach[id];
    if (!a) return;
    this.walkTo(a);
    this.pendingInspect = id;
  }

  /** E / Enter / tap on the prompt. */
  tryInspect(): void {
    if (!this.inputEnabled || !this.near) return;
    this.cb.onInspect(this.near);
  }

  /* ---------------- per-frame ---------------- */

  private lastFrame = 0;

  update(): void {
    // wall-clock dt (Phaser's smoothed delta under-reports on slow frames, which made walking crawl)
    const nowMs = performance.now();
    const rawDt = this.lastFrame ? (nowMs - this.lastFrame) / 1000 : 0;
    // keyboard steering steps are capped (no tunnelling through walls on a long frame); click paths follow
    // pre-computed walkable waypoints, so they may use most of a slow frame: a 2-5 fps device still walks at full pace
    const dt = Math.min(0.25, rawDt);
    const pathDt = Math.min(1, rawDt);
    this.lastFrame = nowMs;
    if (!this.me || !this.plan) return;
    const me = this.me;
    let moving = false;
    // keyboard steering overrides click paths
    let kx = 0;
    let ky = 0;
    if (this.inputEnabled && !this.typingElsewhere()) {
      const k = this.keys;
      if (k.A.isDown || k.LEFT.isDown) kx -= 1;
      if (k.D.isDown || k.RIGHT.isDown) kx += 1;
      if (k.W.isDown || k.UP.isDown) ky -= 1;
      if (k.S.isDown || k.DOWN.isDown) ky += 1;
    }
    const speed = speedAt(this.plan, me.y) * WALK_FACTOR;
    if (kx || ky) {
      this.path = [];
      this.pendingInspect = null;
      const len = Math.hypot(kx, ky);
      const step = speed * dt;
      // depth moves look slower in perspective; scale vertical by 0.7 so it feels even
      const nx = me.x + (kx / len) * step;
      const ny = me.y + (ky / len) * step * 0.7;
      let tx = me.x;
      let ty = me.y;
      if (isWalkable(this.plan, { x: nx, y: ny })) [tx, ty] = [nx, ny];
      else if (isWalkable(this.plan, { x: nx, y: me.y })) tx = nx;
      else if (isWalkable(this.plan, { x: me.x, y: ny })) ty = ny;
      const f = facingFromVector(kx, ky, me.facing);
      moving = tx !== me.x || ty !== me.y;
      me.setPose(tx, ty, f, moving ? "walk" : "idle");
    } else if (this.path.length) {
      let budget = speed * pathDt;
      let x = me.x;
      let y = me.y;
      let facing = me.facing;
      while (budget > 0 && this.path.length) {
        const wp = this.path[0];
        const dx = wp.x - x;
        const dy = wp.y - y;
        const d = Math.hypot(dx, dy);
        if (d > 0.01) facing = facingFromVector(dx, dy, facing);
        if (d <= budget) {
          x = wp.x;
          y = wp.y;
          budget -= d;
          this.path.shift();
        } else {
          x += (dx / d) * budget;
          y += (dy / d) * budget;
          budget = 0;
        }
      }
      moving = true;
      if (!this.path.length) {
        const target = this.pendingInspect;
        const a = target ? this.plan.approach[target] : null;
        me.setPose(x, y, a?.facing ?? facing, "idle");
        moving = false;
        if (target) {
          this.pendingInspect = null;
          this.sendPose(true);
          this.cb.onInspect(target);
        }
      } else me.setPose(x, y, facing, "walk");
    } else if (me.anim === "walk") {
      me.setPose(me.x, me.y, me.facing, "idle");
    }
    if (moving && me.inspecting) me.inspecting = null;
    this.sendPose(false);
    for (const c of this.chars.values()) if (c !== me) c.updateRemote();
    this.updateNear();
  }

  private sendPose(force: boolean): void {
    if (!this.me) return;
    const now = performance.now();
    const sig = `${Math.round(this.me.x)},${Math.round(this.me.y)},${this.me.facing},${this.me.anim}`;
    if (sig === this.lastPoseSig) return;
    const animChanged = this.lastPoseSig.split(",")[3] !== this.me.anim;
    if (!force && now - this.lastPoseSent < (animChanged ? MOVE_LIMITS.minPoseIntervalMs + 5 : POSE_INTERVAL)) return;
    this.lastPoseSent = now;
    this.lastPoseSig = sig;
    this.cb.onPose(Math.round(this.me.x * 10) / 10, Math.round(this.me.y * 10) / 10, this.me.facing, this.me.anim);
  }

  private updateNear(): void {
    if (!this.me) return;
    const ids = this.me.anim === "walk" && this.path.length ? [] : objectsInReach(this.plan, this.me.pos);
    const n = ids[0] ?? null;
    if (n === this.near) return;
    this.near = n;
    this.nearGfx.clear();
    if (n) {
      const poly = this.layout.hotspots[n];
      if (poly) {
        this.nearGfx.lineStyle(2, 0xf3d488, 0.55).strokePoints(poly.map(([x, y]) => new Phaser.Geom.Point(x, y)), true);
      }
    }
    this.cb.onNear(n);
  }

  /* ---------------- social feedback ---------------- */

  showPing(playerId: string, objectId: string): void {
    if (!this.layout) return;
    const poly = this.layout.hotspots[objectId];
    const p = this.view?.players.find((x) => x.id === playerId);
    if (!poly || !p) return;
    const c = centroid(poly);
    const col = Phaser.Display.Color.HexStringToColor(colorHex(p.customization.color)).color;
    const ring = this.add.circle(c.x, c.y, 10).setStrokeStyle(2.5, col).setDepth(25_000);
    const g = this.add.graphics().setDepth(25_000);
    g.lineStyle(2, col, 0.9).strokePoints(poly.map(([x, y]) => new Phaser.Geom.Point(x, y)), true);
    this.tweens.add({ targets: ring, radius: 46, alpha: 0, duration: 900, repeat: 2, onComplete: () => ring.destroy() });
    this.tweens.add({ targets: g, alpha: 0, delay: 1800, duration: 700, onComplete: () => g.destroy() });
  }

  showEmote(playerId: string, emote: string): void {
    const c = this.chars.get(playerId);
    if (!c) return;
    const t = this.add.text(c.x, c.tag.y - 6, emote, { fontSize: "22px" }).setOrigin(0.5, 1).setDepth(26_000).setResolution(3);
    this.tweens.add({ targets: t, y: t.y - 26, alpha: 0, delay: 900, duration: 900, onComplete: () => t.destroy() });
  }

  flashObject(objectId: string, found: boolean): void {
    if (!this.layout) return;
    const poly = this.layout.hotspots[objectId];
    if (!poly) return;
    const g = this.add.graphics().setDepth(25_000);
    g.fillStyle(found ? 0xffe39a : 0xffffff, found ? 0.22 : 0.1).fillPoints(poly.map(([x, y]) => new Phaser.Geom.Point(x, y)), true);
    this.tweens.add({ targets: g, alpha: 0, duration: 700, onComplete: () => g.destroy() });
  }

  /* ---------------- playtest 1: clue discovery marks ---------------- */
  private marks: Phaser.GameObjects.GameObject[] = [];
  private marksSig = "";
  private glintIds: string[] = [];

  /**
   * Gentle glint on spots that hold one of MY unfound clues (the server only sends these after a delay or a hint),
   * and a small tick on spots I already searched for the current lock.
   */
  setSpotMarks(glint: string[], searchedByMe: string[]): void {
    if (!this.layout) return;
    const sig = `${this.roomId}|${glint.join()}|${searchedByMe.join()}`;
    if (sig === this.marksSig) return;
    this.marksSig = sig;
    this.glintIds = [...glint];
    this.marks.forEach((m) => m.destroy());
    this.marks = [];
    const calm = document.documentElement.classList.contains("reduced-motion");
    for (const id of searchedByMe) {
      const poly = this.layout.hotspots[id];
      if (!poly || glint.includes(id)) continue;
      const top = poly.reduce((a, p) => (p[1] < a[1] ? p : a), poly[0]);
      const c = centroid(poly);
      const t = this.add.text(c.x, Math.max(14, top[1] - 4), "✓", { fontSize: "15px", fontStyle: "bold", color: "#f4e7c8", stroke: "#2a1d10", strokeThickness: 4 }).setOrigin(0.5, 1).setDepth(24_000).setAlpha(0.85).setResolution(3);
      this.marks.push(t);
    }
    for (const id of glint) {
      const poly = this.layout.hotspots[id];
      if (!poly) continue;
      const c = centroid(poly);
      const pts = poly.map(([x, y]) => new Phaser.Geom.Point(x, y));
      const shape = this.add.graphics().setDepth(23_999).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0);
      shape.fillStyle(0xffd77a, 0.16).fillPoints(pts, true);
      shape.lineStyle(2, 0xffe7a8, 0.75).strokePoints(pts, true);
      const halo = this.add.image(c.x, c.y, "glow").setTint(0xffe7a8).setBlendMode(Phaser.BlendModes.ADD).setDisplaySize(150, 150).setAlpha(0).setDepth(24_000);
      const star = this.add.text(c.x, c.y, "✦", { fontSize: "30px", color: "#fff6d6", stroke: "#7a5414", strokeThickness: 3 }).setOrigin(0.5).setDepth(24_001).setAlpha(0).setResolution(3);
      this.marks.push(shape, halo, star);
      // fade in slowly so it reads as a discovery nudge, not a flashing arrow
      this.tweens.add({ targets: [halo, star], alpha: { from: 0, to: 0.95 }, duration: 1800 });
      this.tweens.add({ targets: shape, alpha: { from: 0, to: 1 }, duration: 1800 });
      if (!calm) this.tweens.add({ targets: shape, alpha: { from: 1, to: 0.35 }, duration: 1400, yoyo: true, repeat: -1, delay: 1800, ease: "Sine.easeInOut" });
      if (!calm) {
        this.tweens.add({ targets: halo, scale: { from: halo.scale * 0.8, to: halo.scale * 1.15 }, alpha: { from: 0.35, to: 0.75 }, duration: 1400, yoyo: true, repeat: -1, delay: 1800, ease: "Sine.easeInOut" });
        this.tweens.add({ targets: star, angle: 360, duration: 6000, repeat: -1 });
      }
    }
  }

  /** Test hook: spot marks currently drawn. */
  get glinting(): string[] {
    return [...this.glintIds];
  }

  /** Test hook: screen positions of characters (for e2e). */
  debugState(): { id: string; x: number; y: number; anim: string; facing: string; away: boolean; alpha: number }[] {
    return [...this.chars.values()].map((c) => ({ id: c.id, x: c.x, y: c.y, anim: c.anim, facing: c.facing, away: c.away, alpha: c.base.alpha }));
  }

  get nearObject(): string | null {
    return this.near;
  }
}

export function createGame(parent: HTMLElement, meta: Record<string, SpriteMeta>): { game: Phaser.Game; scene: Promise<RoomScene> } {
  const scene = new RoomScene(meta);
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    width: WORLD.width * RES,
    height: WORLD.height * RES,
    backgroundColor: "#0d0a08",
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    scene: [scene],
    render: { preserveDrawingBuffer: true, antialias: true },
    banner: false,
    input: { keyboard: { target: window } },
  });
  const ready = new Promise<RoomScene>((resolve) => game.events.once("room-ready", () => resolve(scene)));
  return { game, scene: ready };
}
