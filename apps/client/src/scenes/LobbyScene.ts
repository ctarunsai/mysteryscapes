import Phaser from "phaser";
import { network } from "../network";
import { gameState } from "../state";
import type { ClientRoomState, PlayerRole, PlayerCustomization, ServerMessage } from "@mysteryscapes/game-core";

const COLORS = ["#e74c3c", "#3498db", "#2ecc71", "#f39c12", "#9b59b6", "#1abc9c", "#e67e22", "#ecf0f1"];
const BODIES: PlayerCustomization["body"][] = ["default", "round", "tall", "small"];
const HATS: PlayerCustomization["hat"][] = ["none", "tophat", "beanie", "crown", "detective", "wizard"];
const ROLES: PlayerRole[] = ["investigator", "decoder", "scout", "analyst"];

export class LobbyScene extends Phaser.Scene {
  private container!: HTMLDivElement;
  private unsub!: () => void;
  private unsubNet!: () => void;
  private roomCode = "";
  private playerName = "";
  private selectedColor = COLORS[0];
  private selectedBody: PlayerCustomization["body"] = "default";
  private selectedHat: PlayerCustomization["hat"] = "none";
  private joined = false;

  constructor() {
    super({ key: "LobbyScene" });
  }

  init(data: { roomCode: string; playerName: string }): void {
    this.roomCode = data.roomCode;
    this.playerName = data.playerName;
  }

  create(): void {
    const { width } = this.cameras.main;

    this.add
      .text(width / 2, 30, `Room: ${this.roomCode}`, {
        fontSize: "28px",
        color: "#e8d44d",
        fontFamily: "monospace",
      })
      .setOrigin(0.5);

    this.container = document.createElement("div");
    this.container.id = "lobby-ui";
    Object.assign(this.container.style, {
      position: "absolute",
      top: "80px",
      left: "50%",
      transform: "translateX(-50%)",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      gap: "10px",
      zIndex: "10",
      color: "#ccc",
      fontFamily: "sans-serif",
      maxWidth: "500px",
      width: "90%",
    });
    document.body.appendChild(this.container);

    network.connect(this.roomCode);

    this.unsubNet = network.onMessage((msg) => {
      gameState.handleServerMessage(msg);
      if (msg.type === "assigned_id" && !this.joined) {
        this.joined = true;
      }
      if (msg.type === "room_state" && msg.state.phase === "playing") {
        this.cleanup();
        this.scene.start("GameScene");
      }
    });

    this.unsub = gameState.onChange(() => this.renderLobby());

    this.time.delayedCall(300, () => {
      network.send({
        type: "join",
        roomCode: this.roomCode,
        customization: {
          name: this.playerName,
          color: this.selectedColor,
          body: this.selectedBody,
          hat: this.selectedHat,
        },
      });
    });

    this.renderLobby();
  }

  private renderLobby(): void {
    const state = gameState.roomState;
    const players = state?.players ?? [];
    const myPlayer = players.find((p) => p.id === gameState.playerId);

    this.container.innerHTML = `
      <div style="font-size:13px; color:#888; margin-bottom:4px;">Share this code with your friends</div>
      <div style="font-size:32px; letter-spacing:8px; color:#e8d44d; font-weight:bold; background:#1a1a2e; padding:8px 24px; border-radius:8px; border:2px solid #333;">${this.roomCode}</div>

      <div style="margin-top:16px; font-size:16px; font-weight:bold;">Customize</div>
      <div style="display:flex; gap:6px; flex-wrap:wrap; justify-content:center;">
        ${COLORS.map((c) => `<div class="color-pick" data-color="${c}" style="width:28px; height:28px; border-radius:50%; background:${c}; cursor:pointer; border:${c === this.selectedColor ? "3px solid #fff" : "2px solid #555"};"></div>`).join("")}
      </div>
      <div style="display:flex; gap:8px;">
        ${BODIES.map((b) => `<button class="body-pick" data-body="${b}" style="padding:4px 10px; border-radius:6px; border:${b === this.selectedBody ? "2px solid #e8d44d" : "1px solid #555"}; background:#1a1a2e; color:#ccc; cursor:pointer; font-size:12px;">${b}</button>`).join("")}
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:center;">
        ${HATS.map((h) => `<button class="hat-pick" data-hat="${h}" style="padding:4px 10px; border-radius:6px; border:${h === this.selectedHat ? "2px solid #e8d44d" : "1px solid #555"}; background:#1a1a2e; color:#ccc; cursor:pointer; font-size:12px;">${h}</button>`).join("")}
      </div>

      <div style="margin-top:12px; font-size:16px; font-weight:bold;">Role</div>
      <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:center;">
        ${ROLES.map((r) => `<button class="role-pick" data-role="${r}" style="padding:6px 14px; border-radius:6px; border:${myPlayer?.role === r ? "2px solid #4a9eff" : "1px solid #555"}; background:#1a1a2e; color:#ccc; cursor:pointer; font-size:13px;">${r}</button>`).join("")}
      </div>

      <div style="margin-top:16px; font-size:16px; font-weight:bold;">Players (${players.length}/4)</div>
      <div style="width:100%; display:flex; flex-direction:column; gap:6px;">
        ${players
          .map(
            (p) => `
          <div style="display:flex; align-items:center; gap:10px; padding:8px 12px; background:#1a1a2e; border-radius:8px; border:1px solid ${p.id === gameState.playerId ? "#e8d44d" : "#333"};">
            <div style="width:24px; height:24px; border-radius:50%; background:${p.customization.color};"></div>
            <span style="flex:1; color:#fff;">${p.customization.name}${p.customization.hat !== "none" ? " 🎩" : ""}</span>
            <span style="color:#888; font-size:12px;">${p.role}</span>
            <span style="color:${p.ready ? "#2ecc71" : "#e74c3c"}; font-size:12px; font-weight:bold;">${p.ready ? "READY" : "NOT READY"}</span>
          </div>`
          )
          .join("")}
      </div>

      <div style="display:flex; gap:12px; margin-top:12px;">
        <button id="ready-btn" style="padding:12px 32px; font-size:16px; border-radius:8px; border:none; cursor:pointer; font-weight:bold; background:${myPlayer?.ready ? "#e74c3c" : "#2ecc71"}; color:#fff;">
          ${myPlayer?.ready ? "Unready" : "Ready Up"}
        </button>
        ${players.length >= 2 && players.every((p) => p.ready) ? `<button id="start-btn" style="padding:12px 32px; font-size:16px; border-radius:8px; border:none; cursor:pointer; font-weight:bold; background:#e8d44d; color:#1a1a2e;">Start Game</button>` : ""}
      </div>
      <button id="leave-btn" style="padding:8px 20px; font-size:13px; border-radius:6px; border:1px solid #555; cursor:pointer; background:transparent; color:#888; margin-top:8px;">Leave Room</button>
    `;

    this.container.querySelectorAll(".color-pick").forEach((el) => {
      el.addEventListener("click", () => {
        this.selectedColor = (el as HTMLElement).dataset.color!;
        this.sendCustomization();
        this.renderLobby();
      });
    });

    this.container.querySelectorAll(".body-pick").forEach((el) => {
      el.addEventListener("click", () => {
        this.selectedBody = (el as HTMLElement).dataset.body as any;
        this.sendCustomization();
        this.renderLobby();
      });
    });

    this.container.querySelectorAll(".hat-pick").forEach((el) => {
      el.addEventListener("click", () => {
        this.selectedHat = (el as HTMLElement).dataset.hat as any;
        this.sendCustomization();
        this.renderLobby();
      });
    });

    this.container.querySelectorAll(".role-pick").forEach((el) => {
      el.addEventListener("click", () => {
        network.send({ type: "select_role", role: (el as HTMLElement).dataset.role as PlayerRole });
      });
    });

    document.getElementById("ready-btn")?.addEventListener("click", () => {
      network.send({ type: "ready", ready: !myPlayer?.ready });
    });

    document.getElementById("start-btn")?.addEventListener("click", () => {
      network.send({ type: "start_game" });
    });

    document.getElementById("leave-btn")?.addEventListener("click", () => {
      network.disconnect();
      this.cleanup();
      this.scene.start("MenuScene");
    });
  }

  private sendCustomization(): void {
    network.send({
      type: "join",
      roomCode: this.roomCode,
      customization: {
        name: this.playerName,
        color: this.selectedColor,
        body: this.selectedBody,
        hat: this.selectedHat,
      },
    });
  }

  private cleanup(): void {
    this.unsub?.();
    this.unsubNet?.();
    this.container?.remove();
  }

  shutdown(): void {
    this.cleanup();
  }
}
