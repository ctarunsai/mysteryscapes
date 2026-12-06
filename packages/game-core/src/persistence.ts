import { cosmeticById } from "./content/catalog";
import { applyEscape, type EscapeInfo, type ProgressFields } from "./achievements";

export interface Profile extends ProgressFields {
  profileId: string;
  coins: number;
  unlocked: string[]; // cosmetic ids
}

export interface EscapeResult {
  profile: Profile;
  unlocked: string[]; // achievement ids unlocked by this escape
}

export interface RunRecord {
  runId: string;
  roomCode: string;
  roomId: string;
  seed: number; // server-side audit only, never sent to clients
  generatorVersion: string;
  attempt: number;
  fallback: boolean;
  playerCount: number;
  startedAt: number;
  finishedAt: number;
  escaped: boolean;
  stars: number;
  score: number;
}

export type PurchaseResult = { ok: true; profile: Profile } | { ok: false; profile: Profile; error: string };

/**
 * Persistence boundary. MVP: in-memory (game-core) and JSON file (Node server) / Durable Object storage (Cloudflare).
 * Later: Supabase (Postgres) implementation of the same interface.
 */
export interface ProfileStore {
  get(profileId: string): Promise<Profile>;
  addCoins(profileId: string, amount: number, reason: string): Promise<Profile>;
  purchase(profileId: string, itemId: string): Promise<PurchaseResult>;
  recordRun(record: RunRecord): Promise<void>;
  /** Achievements + streak for one server-confirmed escape. */
  recordEscape(profileId: string, info: EscapeInfo, now: number): Promise<EscapeResult>;
  /** The first-run tutorial was finished or skipped (so other devices skip it too). */
  setTutorialDone(profileId: string): Promise<Profile>;
}

/** Shared purchase rule so every store behaves identically. Mutates and returns the profile. */
export function applyPurchase(profile: Profile, itemId: string): PurchaseResult {
  const item = cosmeticById(itemId);
  if (!item) return { ok: false, profile, error: "Unknown item" };
  if (item.cost === 0 || profile.unlocked.includes(itemId)) return { ok: false, profile, error: "Already owned" };
  if (profile.coins < item.cost) return { ok: false, profile, error: "Not enough coins" };
  profile.coins -= item.cost;
  profile.unlocked = [...profile.unlocked, itemId];
  return { ok: true, profile };
}

export function isValidProfileId(id: unknown): id is string {
  return typeof id === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(id);
}

export class MemoryProfileStore implements ProfileStore {
  protected profiles = new Map<string, Profile>();
  readonly runs: RunRecord[] = [];

  async get(profileId: string): Promise<Profile> {
    let p = this.profiles.get(profileId);
    if (!p) {
      p = { profileId, coins: 0, unlocked: [] };
      this.profiles.set(profileId, p);
    }
    return { ...p, unlocked: [...p.unlocked], achievements: p.achievements ? [...p.achievements] : undefined };
  }

  async addCoins(profileId: string, amount: number, reason: string): Promise<Profile> {
    void reason;
    const p = await this.get(profileId);
    p.coins = Math.max(0, p.coins + Math.floor(amount));
    this.profiles.set(profileId, p);
    return { ...p };
  }

  async purchase(profileId: string, itemId: string): Promise<PurchaseResult> {
    const p = await this.get(profileId);
    const res = applyPurchase(p, itemId);
    if (res.ok) this.profiles.set(profileId, res.profile);
    return res;
  }

  async recordRun(record: RunRecord): Promise<void> {
    this.runs.push(record);
  }

  async recordEscape(profileId: string, info: EscapeInfo, now: number): Promise<EscapeResult> {
    const r = applyEscape(await this.get(profileId), info, now);
    this.profiles.set(profileId, r.profile);
    return { profile: { ...r.profile }, unlocked: r.unlocked };
  }

  async setTutorialDone(profileId: string): Promise<Profile> {
    const p = await this.get(profileId);
    p.tutorialDone = true;
    this.profiles.set(profileId, p);
    return { ...p };
  }
}
