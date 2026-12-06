import Phaser from "phaser";
import { gameState } from "../state";
import { COSMETICS_CATALOG } from "@mysteryscapes/game-core";

export class ShopScene extends Phaser.Scene {
  private container!: HTMLDivElement;

  constructor() {
    super({ key: "ShopScene" });
  }

  create(): void {
    const { width } = this.cameras.main;

    this.add.text(width / 2, 30, "COSMETICS SHOP", {
      fontSize: "28px",
      color: "#e8d44d",
      fontFamily: "Georgia, serif",
    }).setOrigin(0.5);

    this.container = document.createElement("div");
    this.container.id = "shop-ui";
    Object.assign(this.container.style, {
      position: "absolute",
      top: "80px",
      left: "50%",
      transform: "translateX(-50%)",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      gap: "8px",
      zIndex: "10",
      fontFamily: "sans-serif",
      maxWidth: "400px",
      width: "90%",
    });
    document.body.appendChild(this.container);

    this.renderShop();
  }

  private renderShop(): void {
    const owned = new Set(gameState.unlockedCosmetics);

    this.container.innerHTML = `
      <div style="color:#ffd700; font-size:18px; font-weight:bold; margin-bottom:8px;">Coins: ${gameState.coins}</div>
      ${COSMETICS_CATALOG.map((item) => {
        const isOwned = owned.has(item.id);
        return `
        <div style="width:100%; display:flex; align-items:center; gap:12px; padding:10px 14px; background:#1a1a2e; border-radius:8px; border:1px solid ${isOwned ? "#2ecc71" : "#333"};">
          <div style="flex:1;">
            <div style="color:#fff; font-size:14px; font-weight:bold;">${item.name}</div>
            <div style="color:#888; font-size:12px;">${item.type}</div>
          </div>
          ${isOwned
            ? `<span style="color:#2ecc71; font-size:12px; font-weight:bold;">OWNED</span>`
            : `<button class="buy-btn" data-id="${item.id}" data-cost="${item.cost}" style="padding:6px 14px; border-radius:6px; border:none; background:${gameState.coins >= item.cost ? "#e8d44d" : "#555"}; color:#1a1a2e; font-weight:bold; cursor:${gameState.coins >= item.cost ? "pointer" : "default"}; font-size:13px;">${item.cost} coins</button>`
          }
        </div>`;
      }).join("")}
      <button id="back-btn" style="margin-top:16px; padding:10px 32px; border-radius:8px; border:1px solid #555; background:transparent; color:#888; cursor:pointer; font-size:14px; pointer-events:auto;">Back to Menu</button>
    `;

    this.container.querySelectorAll(".buy-btn").forEach((el) => {
      el.addEventListener("click", () => {
        const id = (el as HTMLElement).dataset.id!;
        const cost = parseInt((el as HTMLElement).dataset.cost!, 10);
        if (gameState.unlockCosmetic(id, cost)) {
          this.renderShop();
        }
      });
    });

    document.getElementById("back-btn")?.addEventListener("click", () => {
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
