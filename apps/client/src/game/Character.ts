import Phaser from "phaser";
import type { Anim, Facing, FloorPlan, RoleId } from "@mysteryscapes/game-core";
import { characterHeightAt } from "@mysteryscapes/game-core";
import { ANIM_FPS, type SpriteMeta } from "./characters";

interface Sample {
  t: number;
  x: number;
  y: number;
  facing: Facing;
  anim: Anim;
}

/** One walking person: base sprite + garment tint layer + soft contact shadow + name tag. */
export class Character {
  readonly base: Phaser.GameObjects.Sprite;
  readonly tint: Phaser.GameObjects.Sprite;
  readonly shadow: Phaser.GameObjects.Ellipse;
  readonly tag: Phaser.GameObjects.Container;
  private tagText: Phaser.GameObjects.Text;
  private tagDot: Phaser.GameObjects.Arc;
  private lens: Phaser.GameObjects.Text;
  x: number;
  y: number;
  facing: Facing = "S";
  anim: Anim = "idle";
  inspecting: string | null = null;
  private samples: Sample[] = [];
  private animKey = "";

  constructor(
    private scene: Phaser.Scene,
    readonly id: string,
    readonly role: RoleId,
    private meta: SpriteMeta,
    private plan: FloorPlan,
    color: number,
    name: string,
    readonly isLocal: boolean,
    x: number,
    y: number,
  ) {
    this.x = x;
    this.y = y;
    this.shadow = scene.add.ellipse(x, y, 60, 14, 0x000000, 0.45);
    this.base = scene.add.sprite(x, y, `${role}_idle`, 0).setOrigin(meta.originX, meta.originY);
    this.tint = scene.add.sprite(x, y, `${role}_idle_tint`, 0).setOrigin(meta.originX, meta.originY).setTint(color);
    this.tint.setBlendMode(Phaser.BlendModes.NORMAL);
    this.tagDot = scene.add.circle(0, 0, 4, color).setStrokeStyle(1, 0x1b1612);
    this.tagText = scene.add
      .text(8, 0, name, { fontFamily: "'Source Sans 3', sans-serif", fontSize: "11px", color: "#f4e9cf", fontStyle: "600" })
      .setOrigin(0, 0.5)
      .setResolution(3);
    const bgW = this.tagText.width + 20;
    const bg = scene.add.rectangle(-8, 0, bgW, 17, 0x14110f, 0.72).setOrigin(0, 0.5).setStrokeStyle(1, isLocal ? 0xe8c66a : 0x6b4630, 0.9);
    this.lens = scene.add.text(bgW - 4, 0, "", { fontSize: "11px" }).setOrigin(0, 0.5).setResolution(3);
    this.tag = scene.add.container(x, y, [bg, this.tagDot, this.tagText, this.lens]);
    this.tag.setSize(bgW, 17);
    this.place();
    this.play();
  }

  /** Playtest 1: teammate's tab is hidden or their connection dropped (seat kept). */
  away = false;

  setName(name: string, color: number): void {
    this.tagText.setText(name);
    this.tagDot.setFillStyle(color);
    this.tint.setTint(color);
  }

  /** Remote players: queue a pose sample for interpolation. */
  pushSample(x: number, y: number, facing: Facing, anim: Anim): void {
    const t = performance.now();
    this.samples.push({ t, x, y, facing, anim });
    if (this.samples.length > 30) this.samples.shift();
  }

  /** Remote players: snap when we only have authoritative state (e.g. after reconnect). */
  snap(x: number, y: number, facing: Facing, anim: Anim): void {
    this.samples = [];
    this.x = x;
    this.y = y;
    this.facing = facing;
    this.anim = anim;
    this.place();
    this.play();
  }

  /** Interpolate remote motion ~120 ms in the past for smoothness despite 10 Hz updates and jitter. */
  updateRemote(): void {
    if (!this.samples.length) return;
    const renderT = performance.now() - 120;
    while (this.samples.length >= 2 && this.samples[1].t <= renderT) this.samples.shift();
    const a = this.samples[0];
    const b = this.samples[1];
    if (b && a.t <= renderT) {
      const k = Math.min(1, (renderT - a.t) / Math.max(1, b.t - a.t));
      this.x = a.x + (b.x - a.x) * k;
      this.y = a.y + (b.y - a.y) * k;
      this.facing = b.facing;
      this.anim = b.anim;
    } else {
      // only one sample (or all in the future): ease toward it
      this.x += (a.x - this.x) * 0.25;
      this.y += (a.y - this.y) * 0.25;
      this.facing = a.facing;
      this.anim = a.anim;
    }
    this.place();
    this.play();
  }

  setPose(x: number, y: number, facing: Facing, anim: Anim): void {
    this.x = x;
    this.y = y;
    this.facing = facing;
    this.anim = anim;
    this.place();
    this.play();
  }

  setInspecting(objectId: string | null, label?: string): void {
    this.inspecting = objectId;
    this.lens.setText(objectId ? "🔍" : "");
    this.tagText.setData("label", label ?? "");
    if (objectId && this.anim !== "walk") {
      this.anim = "inspect";
      this.play();
    } else if (!objectId && this.anim === "inspect") {
      this.anim = "idle";
      this.play();
    }
  }

  private place(): void {
    const h = characterHeightAt(this.plan, this.y);
    const s = h / this.meta.heightPx;
    for (const sp of [this.base, this.tint]) {
      sp.setPosition(this.x, this.y).setScale(s).setDepth(this.y);
    }
    this.shadow.setPosition(this.x, this.y - 1).setSize(h * 0.3, h * 0.065).setDepth(this.y - 0.5);
    this.tag.setPosition(this.x - this.tag.width / 2 + 8, this.y - h - 10).setDepth(10_000 + this.y);
  }

  private play(): void {
    const key = `${this.role}_${this.anim}_${this.facing}`;
    if (key === this.animKey) return;
    this.animKey = key;
    this.base.play(key, true);
    this.tint.play(key + "_t", true);
  }

  /** Feet position for proximity checks. */
  get pos(): { x: number; y: number } {
    return { x: this.x, y: this.y };
  }

  destroy(): void {
    this.base.destroy();
    this.tint.destroy();
    this.shadow.destroy();
    this.tag.destroy();
  }

  static registerAnimations(scene: Phaser.Scene, role: RoleId, meta: SpriteMeta): void {
    for (const [anim, a] of Object.entries(meta.anims) as [Anim, SpriteMeta["anims"][Anim]][]) {
      meta.dirs.forEach((dir, row) => {
        const frames = Array.from({ length: a.frames }, (_, i) => row * a.frames + i);
        const repeat = anim === "inspect" ? 0 : -1;
        const key = `${role}_${anim}_${dir}`;
        if (!scene.anims.exists(key)) {
          scene.anims.create({ key, frames: scene.anims.generateFrameNumbers(`${role}_${anim}`, { frames }), frameRate: ANIM_FPS[anim], repeat, yoyo: anim === "idle" });
          scene.anims.create({ key: key + "_t", frames: scene.anims.generateFrameNumbers(`${role}_${anim}_tint`, { frames }), frameRate: ANIM_FPS[anim], repeat, yoyo: anim === "idle" });
        }
      });
    }
  }
}
