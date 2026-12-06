/**
 * Juice pack (round 2): haptics, confetti and unlock bursts. Every effect respects the settings:
 * reduced motion skips confetti/bursts; haptics only where navigator.vibrate exists and the setting is on.
 */
/** Set by the app from the player preferences. */
export const juiceSettings = { haptics: true, reducedMotion: false };
const settings = juiceSettings;

const PATTERNS = {
  clue: [25],
  wrong: [90, 50, 90],
  unlock: [40, 30, 120],
  escape: [60, 40, 60, 40, 220],
  tap: [10],
} as const;

export function buzz(kind: keyof typeof PATTERNS): void {
  if (!settings.haptics) return;
  const nav = navigator as Navigator & { vibrate?: (p: number[]) => boolean };
  try {
    nav.vibrate?.([...PATTERNS[kind]]);
  } catch {
    /* not allowed (e.g. no user gesture yet) */
  }
}

const COLORS = ["#e8c66a", "#f4e3b0", "#9fd8c4", "#e88a6a", "#c9a7ff", "#ffffff"];

/** Paper confetti over an element (escape screen). */
export function confetti(host: HTMLElement, count = 90): void {
  if (settings.reducedMotion) return;
  const layer = document.createElement("div");
  layer.className = "confetti";
  layer.setAttribute("aria-hidden", "true");
  for (let i = 0; i < count; i++) {
    const p = document.createElement("i");
    const x = Math.random() * 100;
    const delay = Math.random() * 0.6;
    const dur = 2.4 + Math.random() * 1.8;
    const rot = Math.floor(Math.random() * 720 - 360);
    p.style.cssText = `left:${x}%;background:${COLORS[i % COLORS.length]};animation-delay:${delay}s;animation-duration:${dur}s;--rot:${rot}deg;--drift:${(Math.random() * 2 - 1) * 80}px;width:${6 + Math.random() * 6}px;height:${8 + Math.random() * 8}px`;
    layer.appendChild(p);
  }
  host.appendChild(layer);
  window.setTimeout(() => layer.remove(), 5000);
}

/** Golden ring burst at a point inside a positioned element (unlock moment on a close-up). */
export function burst(host: HTMLElement, x: number, y: number): void {
  if (settings.reducedMotion) return;
  const b = document.createElement("div");
  b.className = "unlock-burst";
  b.setAttribute("aria-hidden", "true");
  b.style.left = `${x}px`;
  b.style.top = `${y}px`;
  for (let i = 0; i < 12; i++) {
    const ray = document.createElement("i");
    ray.style.setProperty("--a", `${i * 30}deg`);
    b.appendChild(ray);
  }
  host.appendChild(b);
  window.setTimeout(() => b.remove(), 1400);
}
