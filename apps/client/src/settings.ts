/** Accessibility + comfort settings, persisted locally and applied as classes/CSS vars on <html>. */
export interface Settings {
  textScale: 1 | 1.25 | 1.5;
  reducedMotion: boolean;
  highContrast: boolean;
  volume: number; // 0..1
}

const KEY = "mysteryscapes.settings.v1";
const prefersReduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

function load(): Settings {
  const d: Settings = { textScale: 1, reducedMotion: prefersReduced(), highContrast: false, volume: 0.8 };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Settings> | null;
    if (raw) return { ...d, ...raw };
  } catch {
    /* ignore */
  }
  return d;
}

export const settings: Settings & { onChange: (() => void)[] } = Object.assign(load(), { onChange: [] as (() => void)[] });

export function applySettings(): void {
  const r = document.documentElement;
  r.style.setProperty("--text-scale", String(settings.textScale));
  r.classList.toggle("reduced-motion", settings.reducedMotion);
  r.classList.toggle("high-contrast", settings.highContrast);
}

export function updateSettings(p: Partial<Settings>): void {
  Object.assign(settings, p);
  try {
    const { textScale, reducedMotion, highContrast, volume } = settings;
    localStorage.setItem(KEY, JSON.stringify({ textScale, reducedMotion, highContrast, volume }));
  } catch {
    /* private mode */
  }
  applySettings();
  settings.onChange.forEach((f) => f());
}
