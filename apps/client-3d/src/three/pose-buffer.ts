import type { Pose } from "@mysteryscapes/game-core";

/** Snapshot interpolation for remote players: render ~120 ms in the past between received poses. */
export class PoseBuffer {
  private buf: { t: number; pose: Pose }[] = [];
  static DELAY_MS = 120;
  push(pose: Pose, t = performance.now()): void {
    this.buf.push({ t, pose });
    if (this.buf.length > 30) this.buf.shift();
  }
  get last(): Pose | null {
    return this.buf.length ? this.buf[this.buf.length - 1].pose : null;
  }
  sample(now = performance.now()): Pose | null {
    if (!this.buf.length) return null;
    const rt = now - PoseBuffer.DELAY_MS;
    let i = this.buf.length - 1;
    while (i > 0 && this.buf[i - 1].t > rt) i--;
    const b = this.buf[i];
    const a = this.buf[i - 1];
    if (!a || rt >= b.t) return b.pose;
    if (rt <= a.t) return a.pose;
    const k = (rt - a.t) / Math.max(1, b.t - a.t);
    let dy = b.pose.ry - a.pose.ry;
    if (dy > Math.PI) dy -= Math.PI * 2;
    if (dy < -Math.PI) dy += Math.PI * 2;
    return { x: a.pose.x + (b.pose.x - a.pose.x) * k, z: a.pose.z + (b.pose.z - a.pose.z) * k, ry: a.pose.ry + dy * k, anim: k < 0.5 ? a.pose.anim : b.pose.anim };
  }
}
