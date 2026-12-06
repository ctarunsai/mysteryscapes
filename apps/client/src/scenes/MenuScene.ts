import Phaser from "phaser";
import { network } from "../network";
import { gameState } from "../state";

export class MenuScene extends Phaser.Scene {
  private nameInput!: HTMLInputElement;
  private codeInput!: HTMLInputElement;
  private container!: HTMLDivElement;

  constructor() {
    super({ key: "MenuScene" });
  }

  create(): void {
    const { width, height } = this.cameras.main;
    gameState.loadLocal();

    this.add
      .text(width / 2, 40, "MYSTERYSCAPES", {
        fontSize: "36px",
        fontFamily: "Georgia, serif",
        color: "#e8d44d",
        stroke: "#000",
        strokeThickness: 3,
      })
      .setOrigin(0.5);

    this.add
      .text(width / 2, 80, `Coins: ${gameState.coins}`, {
        fontSize: "16px",
        color: "#ffd700",
      })
      .setOrigin(0.5);

    this.container = document.createElement("div");
    this.container.id = "menu-ui";
    Object.assign(this.container.style, {
      position: "absolute",
      top: "50%",
      left: "50%",
      transform: "translate(-50%, -50%)",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      gap: "12px",
      zIndex: "10",
    });

    const labelStyle = "color: #ccc; font-family: sans-serif; font-size: 14px; margin-bottom: 2px;";
    const inputStyle =
      "padding: 10px 16px; font-size: 16px; border-radius: 8px; border: 2px solid #444; background: #1a1a2e; color: #fff; width: 240px; text-align: center; outline: none;";
    const btnStyle =
      "padding: 12px 32px; font-size: 16px; border-radius: 8px; border: none; cursor: pointer; font-weight: bold; width: 240px;";

    this.container.innerHTML = `
      <label style="${labelStyle}">Your Name</label>
      <input id="name-input" type="text" placeholder="Enter name..." value="Player" style="${inputStyle}" maxlength="16" />
      <div style="height: 16px"></div>
      <button id="create-btn" style="${btnStyle} background: #e8d44d; color: #1a1a2e;">Create Room</button>
      <div style="color: #666; font-size: 14px;">— or —</div>
      <label style="${labelStyle}">Room Code</label>
      <input id="code-input" type="text" placeholder="Enter code..." style="${inputStyle} text-transform: uppercase;" maxlength="5" />
      <button id="join-btn" style="${btnStyle} background: #4a9eff; color: #fff;">Join Room</button>
      <div style="height: 8px"></div>
      <button id="shop-btn" style="${btnStyle} background: #333; color: #aaa;">Cosmetics Shop</button>
    `;

    document.body.appendChild(this.container);

    this.nameInput = document.getElementById("name-input") as HTMLInputElement;
    this.codeInput = document.getElementById("code-input") as HTMLInputElement;

    document.getElementById("create-btn")!.addEventListener("click", () => this.createRoom());
    document.getElementById("join-btn")!.addEventListener("click", () => this.joinRoom());
    document.getElementById("shop-btn")!.addEventListener("click", () => {
      this.cleanup();
      this.scene.start("ShopScene");
    });
  }

  private async createRoom(): Promise<void> {
    try {
      const code = await network.createRoom();
      this.goToLobby(code);
    } catch (e) {
      console.error("Failed to create room:", e);
    }
  }

  private joinRoom(): void {
    const code = this.codeInput.value.trim().toUpperCase();
    if (code.length < 3) return;
    this.goToLobby(code);
  }

  private goToLobby(roomCode: string): void {
    const name = this.nameInput.value.trim() || "Player";
    this.cleanup();
    this.scene.start("LobbyScene", { roomCode, playerName: name });
  }

  private cleanup(): void {
    this.container?.remove();
  }

  shutdown(): void {
    this.cleanup();
  }
}
