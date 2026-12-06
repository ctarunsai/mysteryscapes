import type { ClientRoomState, PrivateClue, ServerMessage } from "@mysteryscapes/game-core";

class GameState {
  roomState: ClientRoomState | null = null;
  privateClues: PrivateClue[] = [];
  playerId: string | null = null;
  coins: number = 0;
  unlockedCosmetics: string[] = [];

  private listeners = new Set<() => void>();

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(): void {
    for (const fn of this.listeners) fn();
  }

  handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case "assigned_id":
        this.playerId = msg.playerId;
        break;
      case "room_state":
        this.roomState = msg.state;
        break;
      case "private_clues":
        this.privateClues = msg.clues;
        break;
      case "game_over":
        this.coins += msg.coins;
        this.saveLocal();
        break;
    }
    this.notify();
  }

  loadLocal(): void {
    try {
      const data = localStorage.getItem("mysteryscapes_save");
      if (data) {
        const parsed = JSON.parse(data);
        this.coins = parsed.coins ?? 0;
        this.unlockedCosmetics = parsed.unlockedCosmetics ?? [];
      }
    } catch {}
  }

  saveLocal(): void {
    try {
      localStorage.setItem(
        "mysteryscapes_save",
        JSON.stringify({
          coins: this.coins,
          unlockedCosmetics: this.unlockedCosmetics,
        })
      );
    } catch {}
  }

  unlockCosmetic(id: string, cost: number): boolean {
    if (this.coins < cost) return false;
    this.coins -= cost;
    this.unlockedCosmetics.push(id);
    this.saveLocal();
    this.notify();
    return true;
  }
}

export const gameState = new GameState();
