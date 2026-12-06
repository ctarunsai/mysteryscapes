import Phaser from "phaser";
import { colorHex, getRoom, WORLD, type ClientView, type RoomDef, type ViewPlayer } from "@mysteryscapes/game-core";
import { AVATAR_H, AVATAR_W, avatarKey, drawAvatar } from "../avatar";

export interface RoomSceneCallbacks {
  onFloorClick(x: number, y: number): void;
  onObjectClick(objectId: string, ping: boolean): void;
}

interface AvatarObj {
  sprite: Phaser.GameObjects.Image;
  label: Phaser.GameObjects.Text;
  key: string;
}

/** Renders the shared room: background, objects, every player's avatar, pings and emotes. */
export class RoomScene extends Phaser.Scene {
  private roomId: string | null = null;
  private layer!: Phaser.GameObjects.Container;
  private objects = new Map<string, { rect: Phaser.GameObjects.Rectangle; badge: Phaser.GameObjects.Text }>();
  private avatars = new Map<string, AvatarObj>();
  private deviceGlow: Phaser.GameObjects.Rectangle | null = null;
  private view: ClientView | null = null;
  pingMode = false;
  cb: RoomSceneCallbacks = { onFloorClick: () => {}, onObjectClick: () => {} };

  constructor() {
    super("room");
  }

  create(): void {
    this.layer = this.add.container(0, 0);
    this.input.mouse?.disableContextMenu();
    this.game.events.emit("room-ready");
  }

  private ensureTexture(p: ViewPlayer): string {
    const key = avatarKey(p.customization);
    if (!this.textures.exists(key)) {
      const tex = this.textures.createCanvas(key, AVATAR_W, AVATAR_H)!;
      drawAvatar(tex.getContext(), p.customization);
      tex.refresh();
    }
    return key;
  }

  private build(room: RoomDef): void {
    this.layer.removeAll(true);
    this.objects.clear();
    this.avatars.forEach((a) => (a.sprite.destroy(), a.label.destroy()));
    this.avatars.clear();
    const { wall, floor, trim } = room.palette;
    const bg = this.add.rectangle(WORLD.width / 2, room.floor.top / 2, WORLD.width, room.floor.top, wall).setOrigin(0.5);
    const fl = this.add.rectangle(WORLD.width / 2, (room.floor.top + WORLD.height) / 2, WORLD.width, WORLD.height - room.floor.top, floor).setInteractive();
    fl.on("pointerdown", (ptr: Phaser.Input.Pointer) => this.cb.onFloorClick(ptr.worldX, ptr.worldY));
    const tr = this.add.rectangle(WORLD.width / 2, room.floor.top, WORLD.width, 8, trim);
    this.layer.add([bg, fl, tr]);
    // floor boards / wallpaper stripes for texture
    const g = this.add.graphics();
    g.lineStyle(1, 0x000000, 0.15);
    for (let y = room.floor.top + 30; y < WORLD.height; y += 30) g.lineBetween(0, y, WORLD.width, y);
    g.lineStyle(1, 0xffffff, 0.04);
    for (let x = 0; x < WORLD.width; x += 40) g.lineBetween(x, 0, x, room.floor.top);
    this.layer.add(g);
    for (const o of room.objects) {
      const rect = this.add.rectangle(o.x, o.y, o.w, o.h, o.color).setStrokeStyle(2, 0x000000, 0.5).setInteractive({ useHandCursor: true });
      const label = this.add
        .text(o.x, o.y + o.h / 2 + 2, o.label, { fontFamily: "system-ui, sans-serif", fontSize: "12px", color: "#f5ead0", backgroundColor: "rgba(0,0,0,0.45)", padding: { x: 4, y: 1 } })
        .setOrigin(0.5, 0);
      const badge = this.add.text(o.x + o.w / 2 - 4, o.y - o.h / 2 + 2, "", { fontSize: "14px", color: "#9ef0a0", fontFamily: "system-ui" }).setOrigin(1, 0);
      if (o.kind === "door") {
        const knob = this.add.circle(o.x + o.w / 2 - 14, o.y + 10, 5, 0xd4af37);
        this.layer.add(knob);
      }
      rect.on("pointerover", () => rect.setStrokeStyle(3, 0xffe9a0, 1));
      rect.on("pointerout", () => rect.setStrokeStyle(2, 0x000000, 0.5));
      rect.on("pointerdown", (ptr: Phaser.Input.Pointer) => this.cb.onObjectClick(o.id, this.pingMode || ptr.rightButtonDown() || !!ptr.event?.shiftKey));
      this.layer.add([rect, label, badge]);
      this.objects.set(o.id, { rect, badge });
    }
    this.deviceGlow = this.add.rectangle(0, 0, 10, 10).setStrokeStyle(3, room.palette.accent, 1).setVisible(false);
    this.tweens.add({ targets: this.deviceGlow, alpha: { from: 1, to: 0.25 }, duration: 700, yoyo: true, repeat: -1 });
    this.layer.add(this.deviceGlow);
  }

  applyView(v: ClientView): void {
    this.view = v;
    if (!this.layer || !v.run) return;
    if (this.roomId !== v.run.roomId) {
      this.roomId = v.run.roomId;
      this.build(getRoom(v.run.roomId));
    }
    const room = getRoom(v.run.roomId);
    // searched badges
    for (const [id, o] of this.objects) {
      const s = v.run.searched.find((x) => x.objectId === id);
      o.badge.setText(s ? "✓".repeat(Math.min(4, s.by.length)) : "");
    }
    const dev = v.run.current ? room.objects.find((o) => o.id === v.run!.current!.objectId) : null;
    if (dev && this.deviceGlow) this.deviceGlow.setPosition(dev.x, dev.y).setSize(dev.w + 12, dev.h + 12).setVisible(true);
    // avatars
    const seen = new Set<string>();
    for (const p of v.players) {
      if (p.left) continue;
      seen.add(p.id);
      const key = this.ensureTexture(p);
      let a = this.avatars.get(p.id);
      if (!a || a.key !== key) {
        a?.sprite.destroy();
        a?.label.destroy();
        const sprite = this.add.image(p.pos.x, p.pos.y, key).setOrigin(0.5, 1).setDepth(10);
        const label = this.add
          .text(p.pos.x, p.pos.y + 2, p.customization.name, { fontFamily: "system-ui", fontSize: "12px", color: colorHex(p.customization.color), stroke: "#000", strokeThickness: 3 })
          .setOrigin(0.5, 0)
          .setDepth(11);
        a = { sprite, label, key };
        this.avatars.set(p.id, a);
      }
      a.sprite.setDepth(10 + p.pos.y / 1000).setAlpha(p.connected ? 1 : 0.35);
      a.label.setText(p.customization.name + (p.connected ? "" : " (offline)") + (p.id === v.you ? " (you)" : ""));
      if (a.sprite.x !== p.pos.x || a.sprite.y !== p.pos.y) {
        this.tweens.add({ targets: [a.sprite], x: p.pos.x, y: p.pos.y, duration: 350, ease: "Sine.easeInOut" });
        this.tweens.add({ targets: [a.label], x: p.pos.x, y: p.pos.y + 2, duration: 350, ease: "Sine.easeInOut" });
      }
    }
    for (const [id, a] of this.avatars) {
      if (seen.has(id)) continue;
      a.sprite.destroy();
      a.label.destroy();
      this.avatars.delete(id);
    }
  }

  showPing(playerId: string, objectId: string): void {
    if (!this.roomId) return;
    const o = getRoom(this.roomId as RoomDef["id"]).objects.find((x) => x.id === objectId);
    const p = this.view?.players.find((x) => x.id === playerId);
    if (!o || !p) return;
    const col = Phaser.Display.Color.HexStringToColor(colorHex(p.customization.color)).color;
    const ring = this.add.circle(o.x, o.y, 12).setStrokeStyle(4, col).setDepth(50);
    const mark = this.add.text(o.x, o.y - o.h / 2 - 18, "!", { fontSize: "28px", fontStyle: "bold", color: colorHex(p.customization.color), stroke: "#000", strokeThickness: 4 }).setOrigin(0.5).setDepth(50);
    this.tweens.add({ targets: ring, radius: Math.max(o.w, o.h) / 1.4, alpha: 0, duration: 900, repeat: 2, onComplete: () => ring.destroy() });
    this.tweens.add({ targets: mark, y: mark.y - 10, duration: 400, yoyo: true, repeat: 3, onComplete: () => mark.destroy() });
  }

  showEmote(playerId: string, emote: string): void {
    const a = this.avatars.get(playerId);
    if (!a) return;
    const t = this.add.text(a.sprite.x, a.sprite.y - AVATAR_H - 4, emote, { fontSize: "30px" }).setOrigin(0.5, 1).setDepth(60);
    this.tweens.add({ targets: t, y: t.y - 30, alpha: 0, delay: 900, duration: 900, onComplete: () => t.destroy() });
  }

  flashObject(objectId: string, found: boolean): void {
    const o = this.objects.get(objectId);
    if (!o) return;
    this.tweens.add({ targets: o.rect, alpha: 0.4, duration: 120, yoyo: true, repeat: 1 });
    if (found) {
      const t = this.add.text(o.rect.x, o.rect.y - o.rect.height / 2 - 6, "Clue found!", { fontSize: "14px", color: "#ffe9a0", stroke: "#000", strokeThickness: 3 }).setOrigin(0.5, 1).setDepth(60);
      this.tweens.add({ targets: t, y: t.y - 24, alpha: 0, duration: 1400, onComplete: () => t.destroy() });
    }
  }
}

export function createGame(parent: HTMLElement): { game: Phaser.Game; scene: Promise<RoomScene> } {
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    width: WORLD.width,
    height: WORLD.height,
    backgroundColor: "#120d1c",
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    scene: [RoomScene],
    render: { preserveDrawingBuffer: true }, // lets screenshots capture WebGL
    banner: false,
  });
  const scene = new Promise<RoomScene>((resolve) => game.events.once("room-ready", () => resolve(game.scene.getScene("room") as RoomScene)));
  return { game, scene };
}
