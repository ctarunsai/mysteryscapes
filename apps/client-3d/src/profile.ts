/* Copied from apps/client/src (shared semantics with the classic client). Keep in sync. */
import { DEFAULT_CUSTOMIZATION, type Customization } from "@mysteryscapes/game-core";

const KEY = "mysteryscapes.profile.v1";

export interface LocalProfile {
  profileId: string;
  customization: Customization;
  unlockedCache: string[]; // last wallet seen, only to show options in the menu; server is the authority
}

function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(12));
  return "g_" + [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export function loadProfile(): LocalProfile {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw) as LocalProfile;
      if (p.profileId) return { ...p, customization: { ...DEFAULT_CUSTOMIZATION, ...p.customization }, unlockedCache: p.unlockedCache ?? [] };
    }
  } catch {
    /* ignore */
  }
  const names = ["Sleuth", "Ace", "Nova", "Pixel", "Echo", "Juno", "Raven", "Sky"];
  const p: LocalProfile = {
    profileId: newId(),
    customization: { ...DEFAULT_CUSTOMIZATION, name: names[Math.floor(Math.random() * names.length)] + Math.floor(Math.random() * 90 + 10) },
    unlockedCache: [],
  };
  saveProfile(p);
  return p;
}

export function saveProfile(p: LocalProfile): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* private mode */
  }
}
