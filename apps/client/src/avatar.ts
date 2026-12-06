import { colorHex, type Customization } from "@mysteryscapes/game-core";

export const AVATAR_W = 64;
export const AVATAR_H = 88;

function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, v + amt));
  return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
}

/** Procedural avatar (no art assets needed). Used by both the DOM lobby and the Phaser room. */
export function drawAvatar(ctx: CanvasRenderingContext2D, c: Customization, w = AVATAR_W, h = AVATAR_H): void {
  ctx.save();
  ctx.clearRect(0, 0, w, h);
  ctx.scale(w / AVATAR_W, h / AVATAR_H);
  const col = colorHex(c.color);
  const dims = { classic: { bw: 30, bh: 34, head: 14 }, round: { bw: 40, bh: 34, head: 14 }, tall: { bw: 24, bh: 44, head: 13 }, tiny: { bw: 24, bh: 24, head: 12 } }[c.body];
  const baseY = 84;
  // shadow
  ctx.fillStyle = "rgba(0,0,0,0.3)";
  ctx.beginPath();
  ctx.ellipse(32, baseY, dims.bw / 2 + 4, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  // body
  ctx.fillStyle = col;
  ctx.strokeStyle = shade(col, -60);
  ctx.lineWidth = 2;
  const bx = 32 - dims.bw / 2, by = baseY - dims.bh;
  ctx.beginPath();
  if (c.body === "round") ctx.ellipse(32, by + dims.bh / 2, dims.bw / 2, dims.bh / 2, 0, 0, Math.PI * 2);
  else ctx.roundRect(bx, by, dims.bw, dims.bh, 10);
  ctx.fill();
  ctx.stroke();
  // head
  const hy = by - dims.head + 2;
  ctx.fillStyle = "#f3d2b3";
  ctx.strokeStyle = "#8a6a55";
  ctx.beginPath();
  ctx.arc(32, hy, dims.head, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // eyes
  ctx.fillStyle = "#222";
  ctx.beginPath();
  ctx.arc(27, hy, 2, 0, Math.PI * 2);
  ctx.arc(37, hy, 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#7a3b2e";
  ctx.beginPath();
  ctx.arc(32, hy + 4, 4, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();
  // hat
  const top = hy - dims.head;
  ctx.lineWidth = 2;
  switch (c.hat) {
    case "cap":
      ctx.fillStyle = shade(col, -40);
      ctx.beginPath();
      ctx.arc(32, top + 6, dims.head - 1, Math.PI, 0);
      ctx.fill();
      ctx.fillRect(32, top + 4, 18, 4);
      break;
    case "beanie":
      ctx.fillStyle = "#c0392b";
      ctx.beginPath();
      ctx.arc(32, top + 7, dims.head, Math.PI, 0);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(32, top - 6, 4, 0, Math.PI * 2);
      ctx.fill();
      break;
    case "tophat":
      ctx.fillStyle = "#1c1c1c";
      ctx.fillRect(18, top + 2, 28, 4);
      ctx.fillRect(23, top - 16, 18, 19);
      ctx.fillStyle = "#b03030";
      ctx.fillRect(23, top - 2, 18, 3);
      break;
    case "detective":
      ctx.fillStyle = "#8b6b3e";
      ctx.beginPath();
      ctx.ellipse(32, top + 4, 18, 5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(32, top + 3, 11, Math.PI, 0);
      ctx.fill();
      break;
    case "crown":
      ctx.fillStyle = "#ffd700";
      ctx.strokeStyle = "#b8860b";
      ctx.beginPath();
      ctx.moveTo(20, top + 5);
      ctx.lineTo(20, top - 8);
      ctx.lineTo(26, top - 1);
      ctx.lineTo(32, top - 11);
      ctx.lineTo(38, top - 1);
      ctx.lineTo(44, top - 8);
      ctx.lineTo(44, top + 5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    case "wizard":
      ctx.fillStyle = "#4b3b8f";
      ctx.beginPath();
      ctx.moveTo(16, top + 6);
      ctx.lineTo(48, top + 6);
      ctx.lineTo(34, top - 22);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#ffd700";
      ctx.fillText("★", 28, top);
      break;
    default:
      break;
  }
  ctx.restore();
}

export function avatarCanvas(c: Customization, scale = 1): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = AVATAR_W * scale;
  cv.height = AVATAR_H * scale;
  cv.className = "avatar";
  const ctx = cv.getContext("2d")!;
  drawAvatar(ctx, c, cv.width, cv.height);
  return cv;
}

export function avatarKey(c: Customization): string {
  return `av:${c.color}:${c.body}:${c.hat}`;
}
