import type { PersistenceProvider } from "./types.js";

/**
 * In-memory stub persistence. Satisfies the interface for MVP.
 * Swap with Supabase implementation later.
 */
export class StubPersistence implements PersistenceProvider {
  private coins = new Map<string, number>();
  private cosmetics = new Map<string, Set<string>>();

  async getPlayerCoins(playerId: string): Promise<number> {
    return this.coins.get(playerId) ?? 0;
  }

  async addCoins(playerId: string, amount: number): Promise<number> {
    const current = this.coins.get(playerId) ?? 0;
    const next = current + amount;
    this.coins.set(playerId, next);
    return next;
  }

  async getUnlockedCosmetics(playerId: string): Promise<string[]> {
    return Array.from(this.cosmetics.get(playerId) ?? []);
  }

  async unlockCosmetic(
    playerId: string,
    cosmeticId: string,
    cost: number
  ): Promise<boolean> {
    const coins = this.coins.get(playerId) ?? 0;
    if (coins < cost) return false;
    this.coins.set(playerId, coins - cost);
    if (!this.cosmetics.has(playerId)) {
      this.cosmetics.set(playerId, new Set());
    }
    this.cosmetics.get(playerId)!.add(cosmeticId);
    return true;
  }
}

export const COSMETICS_CATALOG = [
  { id: "hat_crown", name: "Golden Crown", type: "hat", cost: 50 },
  { id: "hat_wizard", name: "Wizard Hat", type: "hat", cost: 30 },
  { id: "hat_detective", name: "Detective Cap", type: "hat", cost: 20 },
  { id: "body_round", name: "Round Body", type: "body", cost: 15 },
  { id: "body_tall", name: "Tall Body", type: "body", cost: 15 },
  { id: "color_gold", name: "Gold Color", type: "color", cost: 40 },
  { id: "color_rainbow", name: "Rainbow Color", type: "color", cost: 60 },
] as const;
