import Phaser from "phaser";
import { network } from "../network";
import { gameState } from "../state";
import type { ServerMessage, PrivateClue } from "@mysteryscapes/game-core";

export class GameScene extends Phaser.Scene {
  private uiContainer!: HTMLDivElement;
  private unsub!: () => void;
  private unsubNet!: () => void;
  private chatInput!: HTMLInputElement;
  private answerInput!: HTMLInputElement;
  private puzzleResultText = "";
  private hintText = "";
  private emoteTexts: Phaser.GameObjects.Text[] = [];

  constructor() {
    super({ key: "GameScene" });
  }

  create(): void {
    const { width, height } = this.cameras.main;
    const state = gameState.roomState;

    // Background based on theme
    const bgColor = state?.roomThemeId === "space_station" ? 0x0a0a2e : 0x1a0a1e;
    this.cameras.main.setBackgroundColor(bgColor);

    // Room title
    if (state?.roomThemeId) {
      const themeName = state.roomThemeId === "haunted_mansion" ? "The Haunted Mansion" : "Space Station Omega";
      this.add.text(width / 2, 20, themeName, {
        fontSize: "24px",
        color: "#e8d44d",
        fontFamily: "Georgia, serif",
      }).setOrigin(0.5);
    }

    // Story variant
    if (state?.storyVariant) {
      this.add.text(width / 2, 50, state.storyVariant, {
        fontSize: "13px",
        color: "#888",
        wordWrap: { width: width - 100 },
        align: "center",
      }).setOrigin(0.5);
    }

    // Draw room elements (decorative)
    this.drawRoomElements();

    // Create HTML UI overlay
    this.uiContainer = document.createElement("div");
    this.uiContainer.id = "game-ui";
    Object.assign(this.uiContainer.style, {
      position: "absolute",
      top: "0",
      left: "0",
      width: "100%",
      height: "100%",
      pointerEvents: "none",
      zIndex: "10",
      fontFamily: "sans-serif",
    });
    document.body.appendChild(this.uiContainer);

    this.unsubNet = network.onMessage((msg) => {
      gameState.handleServerMessage(msg);
      if (msg.type === "puzzle_result") {
        this.puzzleResultText = msg.message;
        this.time.delayedCall(3000, () => { this.puzzleResultText = ""; this.renderUI(); });
      }
      if (msg.type === "hint") {
        this.hintText = msg.hint;
        this.time.delayedCall(5000, () => { this.hintText = ""; this.renderUI(); });
      }
      if (msg.type === "game_over") {
        this.cleanup();
        this.scene.start("GameOverScene", { escaped: msg.escaped, score: msg.score, coins: msg.coins });
      }
      if (msg.type === "emote") {
        this.showEmote(msg.event.playerId, msg.event.emote);
      }
      if (msg.type === "ping") {
        this.showPing(msg.event.x, msg.event.y, msg.event.playerId);
      }
    });

    this.unsub = gameState.onChange(() => this.renderUI());
    this.renderUI();
  }

  private drawRoomElements(): void {
    const { width, height } = this.cameras.main;
    const state = gameState.roomState;

    // Draw simple room decorations based on theme
    const g = this.add.graphics();
    if (state?.roomThemeId === "haunted_mansion") {
      g.fillStyle(0x2a1a2e, 0.3);
      g.fillRect(50, 100, width - 100, height - 200);
      // Windows
      g.fillStyle(0x1a1a4e, 0.5);
      g.fillRect(80, 120, 60, 80);
      g.fillRect(width - 140, 120, 60, 80);
      // Door
      g.fillStyle(0x4a2a1e, 0.6);
      g.fillRect(width / 2 - 30, height - 170, 60, 70);
    } else {
      g.fillStyle(0x0a1a3e, 0.3);
      g.fillRect(50, 100, width - 100, height - 200);
      // Consoles
      g.fillStyle(0x1a3a5e, 0.5);
      g.fillRect(80, 130, 80, 50);
      g.fillRect(width - 160, 130, 80, 50);
      // Airlock
      g.fillStyle(0x3a3a4e, 0.6);
      g.fillRect(width / 2 - 35, height - 170, 70, 70);
    }

    // Draw player avatars
    if (state?.players) {
      const playerPositions = [
        { x: width * 0.25, y: height * 0.5 },
        { x: width * 0.75, y: height * 0.5 },
        { x: width * 0.25, y: height * 0.7 },
        { x: width * 0.75, y: height * 0.7 },
      ];

      state.players.forEach((p, i) => {
        const pos = playerPositions[i];
        if (!pos) return;

        const color = parseInt(p.customization.color.replace("#", ""), 16);
        const bodySize = p.customization.body === "small" ? 12 : p.customization.body === "tall" ? 20 : p.customization.body === "round" ? 18 : 15;

        g.fillStyle(color, 1);
        if (p.customization.body === "round") {
          g.fillCircle(pos.x, pos.y, bodySize);
        } else {
          g.fillRect(pos.x - bodySize / 2, pos.y - bodySize, bodySize, bodySize * 2);
        }

        // Hat
        if (p.customization.hat !== "none") {
          g.fillStyle(0x333333, 1);
          g.fillRect(pos.x - 10, pos.y - bodySize - 12, 20, 8);
        }

        // Name
        this.add.text(pos.x, pos.y + bodySize + 10, p.customization.name, {
          fontSize: "11px",
          color: p.connected ? "#fff" : "#666",
        }).setOrigin(0.5);

        if (!p.connected) {
          this.add.text(pos.x, pos.y - bodySize - 20, "⚡ Disconnected", {
            fontSize: "10px",
            color: "#e74c3c",
          }).setOrigin(0.5);
        }
      });
    }
  }

  private renderUI(): void {
    const state = gameState.roomState;
    if (!state) return;

    const puzzle = state.currentPuzzle;
    const timeLeft = state.timerStartedAt
      ? Math.max(0, state.timerDurationMs - (Date.now() - state.timerStartedAt))
      : state.timerDurationMs;
    const mins = Math.floor(timeLeft / 60000);
    const secs = Math.floor((timeLeft % 60000) / 1000);

    const myClues = gameState.privateClues.filter(
      (c) => puzzle && c.puzzleId === puzzle.id
    );

    const recentChat = state.chatMessages.slice(-5);

    this.uiContainer.innerHTML = `
      <!-- Timer bar -->
      <div style="position:absolute; top:0; left:0; right:0; display:flex; justify-content:space-between; padding:8px 16px; background:rgba(0,0,0,0.7); pointer-events:auto;">
        <span style="color:#e8d44d; font-weight:bold;">Puzzle ${state.currentPuzzleIndex + 1}/${state.puzzleCount}</span>
        <span style="color:${timeLeft < 60000 ? '#e74c3c' : '#fff'}; font-weight:bold; font-size:20px;">${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}</span>
        <span style="color:#888;">Hints: ${state.hintsUsed}/${state.maxHints} | Score: ${state.score}</span>
      </div>

      <!-- Puzzle panel -->
      ${puzzle ? `
      <div style="position:absolute; top:50px; left:50%; transform:translateX(-50%); background:rgba(10,10,30,0.9); border:2px solid #333; border-radius:12px; padding:16px 24px; max-width:450px; width:90%; pointer-events:auto;">
        <div style="color:#e8d44d; font-size:18px; font-weight:bold; margin-bottom:4px;">${puzzle.name}</div>
        <div style="color:#aaa; font-size:13px; margin-bottom:12px;">${puzzle.description}</div>
        <div style="color:#888; font-size:12px; margin-bottom:8px;">Difficulty: ${"⭐".repeat(puzzle.difficulty)}</div>

        ${myClues.length > 0 ? `
        <div style="background:rgba(74,158,255,0.15); border:1px solid #4a9eff; border-radius:8px; padding:8px 12px; margin-bottom:12px;">
          <div style="color:#4a9eff; font-size:12px; font-weight:bold; margin-bottom:4px;">YOUR PRIVATE CLUES</div>
          ${myClues.map((c) => `<div style="color:#ccc; font-size:13px;">• ${c.clueText}</div>`).join("")}
        </div>` : `
        <div style="color:#666; font-size:12px; margin-bottom:12px;">You have no clues for this puzzle — listen to your teammates!</div>`}

        <div style="display:flex; gap:8px;">
          <input id="answer-input" type="text" placeholder="Enter answer..." style="flex:1; padding:8px 12px; border-radius:6px; border:1px solid #444; background:#0a0a1a; color:#fff; font-size:14px; outline:none;" />
          <button id="submit-btn" style="padding:8px 16px; border-radius:6px; border:none; background:#e8d44d; color:#1a1a2e; font-weight:bold; cursor:pointer;">Submit</button>
        </div>
        <button id="hint-btn" style="margin-top:8px; padding:6px 12px; border-radius:6px; border:1px solid #555; background:transparent; color:#888; cursor:pointer; font-size:12px;">💡 Use Hint (${state.maxHints - state.hintsUsed} left)</button>
        <button id="hint-ad-btn" style="margin-top:4px; padding:6px 12px; border-radius:6px; border:1px solid #555; background:transparent; color:#666; cursor:pointer; font-size:11px;">📺 Watch Ad for Extra Hint</button>

        ${this.puzzleResultText ? `<div style="margin-top:8px; padding:6px; border-radius:6px; background:${this.puzzleResultText.includes("Correct") || this.puzzleResultText.includes("escaped") ? "rgba(46,204,113,0.2); color:#2ecc71" : "rgba(231,76,60,0.2); color:#e74c3c"}; font-size:13px;">${this.puzzleResultText}</div>` : ""}
        ${this.hintText ? `<div style="margin-top:8px; padding:6px; border-radius:6px; background:rgba(241,196,15,0.15); color:#f1c40f; font-size:13px;">💡 ${this.hintText}</div>` : ""}
      </div>` : ""}

      <!-- Chat panel -->
      <div style="position:absolute; bottom:0; left:0; width:300px; background:rgba(0,0,0,0.8); padding:8px; pointer-events:auto; max-height:200px;">
        <div style="overflow-y:auto; max-height:140px; margin-bottom:8px;">
          ${recentChat.map((m) => {
            const player = state.players.find((p) => p.id === m.playerId);
            return `<div style="color:#ccc; font-size:12px; margin-bottom:2px;"><span style="color:${player?.customization.color ?? "#888"}; font-weight:bold;">${player?.customization.name ?? "???"}</span>: ${m.text}</div>`;
          }).join("")}
        </div>
        <div style="display:flex; gap:4px;">
          <input id="chat-input" type="text" placeholder="Chat..." style="flex:1; padding:4px 8px; border-radius:4px; border:1px solid #444; background:#0a0a1a; color:#fff; font-size:12px; outline:none;" maxlength="200" />
          <button id="chat-send" style="padding:4px 8px; border-radius:4px; border:none; background:#4a9eff; color:#fff; font-size:12px; cursor:pointer;">Send</button>
        </div>
        <div style="display:flex; gap:4px; margin-top:4px;">
          ${["👋", "🤔", "😄", "👍", "⚡"].map((e) => `<button class="emote-btn" data-emote="${e}" style="padding:2px 6px; border-radius:4px; border:1px solid #333; background:transparent; cursor:pointer; font-size:14px;">${e}</button>`).join("")}
        </div>
      </div>

      <!-- Solved progress -->
      <div style="position:absolute; bottom:0; right:0; padding:8px; pointer-events:none;">
        <div style="display:flex; gap:4px;">
          ${Array.from({ length: state.puzzleCount }, (_, i) => {
            const solved = i < state.solvedPuzzleIds.length;
            const current = i === state.currentPuzzleIndex;
            return `<div style="width:20px; height:20px; border-radius:4px; background:${solved ? "#2ecc71" : current ? "#e8d44d" : "#333"}; border:${current ? "2px solid #fff" : "1px solid #555"};"></div>`;
          }).join("")}
        </div>
      </div>
    `;

    // Event listeners
    document.getElementById("submit-btn")?.addEventListener("click", () => {
      const input = document.getElementById("answer-input") as HTMLInputElement;
      if (input?.value.trim() && puzzle) {
        network.send({ type: "attempt_puzzle", puzzleId: puzzle.id, answer: input.value.trim() });
        input.value = "";
      }
    });

    document.getElementById("answer-input")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        document.getElementById("submit-btn")?.click();
      }
    });

    document.getElementById("hint-btn")?.addEventListener("click", () => {
      if (puzzle) {
        network.send({ type: "request_hint", puzzleId: puzzle.id, watchedAd: false });
      }
    });

    document.getElementById("hint-ad-btn")?.addEventListener("click", () => {
      if (puzzle) {
        network.send({ type: "request_hint", puzzleId: puzzle.id, watchedAd: true });
      }
    });

    document.getElementById("chat-send")?.addEventListener("click", () => {
      const input = document.getElementById("chat-input") as HTMLInputElement;
      if (input?.value.trim()) {
        network.send({ type: "chat", text: input.value.trim() });
        input.value = "";
      }
    });

    document.getElementById("chat-input")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        document.getElementById("chat-send")?.click();
      }
    });

    this.uiContainer.querySelectorAll(".emote-btn").forEach((el) => {
      el.addEventListener("click", () => {
        network.send({ type: "emote", emote: (el as HTMLElement).dataset.emote! });
      });
    });

    // Clicking on game area sends a ping
    this.input.off("pointerdown");
    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
      network.send({ type: "ping", objectId: "room", x: pointer.x, y: pointer.y });
    });
  }

  private showEmote(playerId: string, emote: string): void {
    const state = gameState.roomState;
    const idx = state?.players.findIndex((p) => p.id === playerId) ?? 0;
    const { width, height } = this.cameras.main;
    const positions = [
      { x: width * 0.25, y: height * 0.45 },
      { x: width * 0.75, y: height * 0.45 },
      { x: width * 0.25, y: height * 0.65 },
      { x: width * 0.75, y: height * 0.65 },
    ];
    const pos = positions[idx] ?? positions[0];

    const text = this.add.text(pos.x, pos.y, emote, { fontSize: "32px" }).setOrigin(0.5);
    this.tweens.add({
      targets: text,
      y: pos.y - 40,
      alpha: 0,
      duration: 1500,
      onComplete: () => text.destroy(),
    });
  }

  private showPing(x: number, y: number, playerId: string): void {
    const state = gameState.roomState;
    const player = state?.players.find((p) => p.id === playerId);
    const color = player ? parseInt(player.customization.color.replace("#", ""), 16) : 0xffffff;

    const circle = this.add.circle(x, y, 20, color, 0.3).setStrokeStyle(2, color);
    this.tweens.add({
      targets: circle,
      scaleX: 2,
      scaleY: 2,
      alpha: 0,
      duration: 1000,
      onComplete: () => circle.destroy(),
    });
  }

  update(): void {
    // Refresh timer display every second
    if (gameState.roomState?.phase === "playing") {
      this.renderUI();
    }
  }

  private cleanup(): void {
    this.unsub?.();
    this.unsubNet?.();
    this.uiContainer?.remove();
  }

  shutdown(): void {
    this.cleanup();
  }
}
