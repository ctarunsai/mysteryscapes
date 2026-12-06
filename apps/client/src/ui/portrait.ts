/** Role portraits for the menu/lobby, cut from the character sprite sheets (front-facing idle frame) and dyed. */
import type { RoleId } from "@mysteryscapes/game-core";
import { CHAR_BASE, fabricTint, loadCharacterMeta, cssColor } from "../game/characters";

const imgCache = new Map<string, Promise<HTMLImageElement>>();
function img(src: string): Promise<HTMLImageElement> {
  let p = imgCache.get(src);
  if (!p) {
    p = new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = src;
    });
    imgCache.set(src, p);
  }
  return p;
}

/** Returns a canvas immediately and paints it when the sheet has loaded. crop="bust" shows head and shoulders. */
export function portrait(role: RoleId, colorId: string, height: number, crop: "full" | "bust" = "full"): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.className = `portrait ${crop}`;
  void (async () => {
    const meta = (await loadCharacterMeta())[role];
    if (!meta) return;
    const [base, tint] = await Promise.all([img(CHAR_BASE + meta.anims.idle.sheet), img(CHAR_BASE + meta.anims.idle.tint)]);
    const fw = meta.frameWidth;
    const fh = meta.frameHeight;
    const footY = fh * meta.originY;
    const top = footY - meta.heightPx * 1.04;
    const sy = crop === "bust" ? top : Math.max(0, top - 6);
    const sh = crop === "bust" ? meta.heightPx * 0.42 : footY - sy + 6;
    const sw = crop === "bust" ? sh * 0.9 : fw;
    const sx = (fw - sw) / 2;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round((height * sw) / sh * dpr);
    c.height = Math.round(height * dpr);
    c.style.width = `${(height * sw) / sh}px`;
    c.style.height = `${height}px`;
    const ctx = c.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(base, sx, sy, sw, sh, 0, 0, c.width, c.height);
    // dye the garment: tint layer * colour, keeping the tint layer's alpha
    const off = document.createElement("canvas");
    off.width = c.width;
    off.height = c.height;
    const o = off.getContext("2d")!;
    o.drawImage(tint, sx, sy, sw, sh, 0, 0, c.width, c.height);
    o.globalCompositeOperation = "multiply";
    o.fillStyle = cssColor(fabricTint(colorId));
    o.fillRect(0, 0, off.width, off.height);
    o.globalCompositeOperation = "destination-in";
    o.drawImage(tint, sx, sy, sw, sh, 0, 0, c.width, c.height);
    ctx.drawImage(off, 0, 0);
  })();
  return c;
}
