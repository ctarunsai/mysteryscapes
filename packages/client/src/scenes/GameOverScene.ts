import Phaser from "phaser";
import { network } from "../network";
import { gameState } from "../state";
import { getAdProvider } from "@mysteryscapes/game-core";

export class GameOverScene extends Phaser.Scene {
  private container!: HTMLDivElement;
  private escaped = false;
  private score = 0;
  private coins = 0;

  constructor() {
    super({ key: "GameOverScene" });
  }

  init(data: { escaped: boolean; score: number; coins: number }): void {
    this.escaped = data.escaped;
    this.score = data.score;
    this.coins = data.coins;
  }

  create(): void {
    const { width, height } = this.cameras.main;

    if (this.escaped) {
      this.cameras.main.setBackgroundColor(0x0a2a0a);
    } else {
      this.cameras.main.setBackgroundColor(0x2a0a0a);
    }

    this.add
      .text(width / 2, height / 4, this.escaped ? "YOU ESCAPED!" : "TIME'S UP!", {
        fontSize: "48px",
        fontFamily: "Georgia, serif",
        color: this.escaped ? "#2ecc71" : "#e74c3c",
        stroke: "#000",
        strokeThickness: 4,
      })
      .setOrigin(0.5);

    this.container = document.createElement("div");
    this.container.id = "gameover-ui";
    Object.assign(this.container.style, {
      position: "absolute",
      top: "45%",
      left: "50%",
      transform: "translate(-50%, -50%)",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      gap: "12px",
      zIndex: "10",
      fontFamily: "sans-serif",
    });

    const btnStyle =
      "padding: 12px 32px; font-size: 16px; border-radius: 8px; border: none; cursor: pointer; font-weight: bold; width: 240px; pointer-events: auto;";

    this.container.innerHTML = `
      <div style="font-size:28px; color:#fff; font-weight:bold;">Score: ${this.score}</div>
      <div style="font-size:20px; color:#ffd700;">+${this.coins} Coins</div>
      <div style="font-size:14px; color:#888;">Total: ${gameState.coins} coins</div>
      <div style="height:12px;"></div>
      <button id="bonus-coins-btn" style="${btnStyle} background:#9b59b6; color:#fff;">📺 Watch Ad for Bonus Coins</button>
      <button id="play-again-btn" style="${btnStyle} background:#e8d44d; color:#1a1a2e;">Play Again</button>
      <button id="menu-btn" style="${btnStyle} background:#333; color:#ccc;">Back to Menu</button>
    `;

    document.body.appendChild(this.container);

    document.getElementById("bonus-coins-btn")!.addEventListener("click", async () => {
      const adProvider = getAdProvider();
      const watched = await adProvider.showRewarded("bonus_coins");
      if (watched) {
        gameState.coins += 5;
        gameState.saveLocal();
        (document.getElementById("bonus-coins-btn") as HTMLButtonElement).disabled = true;
        (document.getElementById("bonus-coins-btn") as HTMLButtonElement).textContent = "Bonus Claimed! +5 coins";
      }
    });

    document.getElementById("play-again-btn")!.addEventListener("click", async () => {
      const adProvider = getAdProvider();
      await adProvider.showInterstitial("between_rooms");
      network.disconnect();
      this.cleanup();
      this.scene.start("MenuScene");
    });

    document.getElementById("menu-btn")!.addEventListener("click", () => {
      network.disconnect();
      this.cleanup();
      this.scene.start("MenuScene");
    });
  }

  private cleanup(): void {
    this.container?.remove();
  }

  shutdown(): void {
    this.cleanup();
  }
}
