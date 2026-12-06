import {
  type RoomState,
  type ClientMessage,
  type ServerMessage,
  type PlayerCustomization,
  createRoomState,
  addPlayer,
  removePlayer,
  setPlayerReady,
  setPlayerRole,
  setPlayerConnected,
  startGame,
  attemptPuzzle,
  useHint,
  checkTimer,
  addChatMessage,
  toClientState,
  getPrivateCluesForPlayer,
} from "@mysteryscapes/game-core";

type SendFn = (playerId: string, msg: ServerMessage) => void;
type BroadcastFn = (msg: ServerMessage) => void;

export class RoomManager {
  state: RoomState;
  private send: SendFn;
  private broadcast: BroadcastFn;
  private timerInterval: ReturnType<typeof setInterval> | null = null;
  private disconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(roomCode: string, send: SendFn, broadcast: BroadcastFn) {
    this.state = createRoomState(roomCode);
    this.send = send;
    this.broadcast = broadcast;
  }

  handleMessage(playerId: string, msg: ClientMessage): void {
    switch (msg.type) {
      case "join":
        this.handleJoin(playerId, msg.customization);
        break;
      case "ready":
        this.handleReady(playerId, msg.ready);
        break;
      case "select_role":
        this.handleSelectRole(playerId, msg.role);
        break;
      case "start_game":
        this.handleStartGame();
        break;
      case "attempt_puzzle":
        this.handleAttemptPuzzle(playerId, msg.puzzleId, msg.answer);
        break;
      case "request_hint":
        this.handleRequestHint(playerId, msg.puzzleId, msg.watchedAd);
        break;
      case "chat":
        this.handleChat(playerId, msg.text);
        break;
      case "emote":
        this.handleEmote(playerId, msg.emote);
        break;
      case "ping":
        this.handlePing(playerId, msg.objectId, msg.x, msg.y);
        break;
      case "reconnect":
        this.handleReconnect(msg.playerId);
        break;
    }
  }

  private handleJoin(playerId: string, customization: PlayerCustomization): void {
    const result = addPlayer(this.state, playerId, customization);
    if (typeof result === "string") {
      this.send(playerId, { type: "error", message: result });
      return;
    }
    this.state = result;
    this.send(playerId, { type: "assigned_id", playerId });
    this.broadcastState();
  }

  private handleReady(playerId: string, ready: boolean): void {
    this.state = setPlayerReady(this.state, playerId, ready);
    this.broadcastState();
  }

  private handleSelectRole(playerId: string, role: string): void {
    this.state = setPlayerRole(this.state, playerId, role as any);
    this.broadcastState();
  }

  private handleStartGame(): void {
    const result = startGame(this.state);
    if (typeof result === "string") {
      this.broadcast({ type: "error", message: result });
      return;
    }
    this.state = result;
    this.startTimer();
    this.broadcastState();
    this.sendPrivateClues();
  }

  private handleAttemptPuzzle(
    playerId: string,
    puzzleId: string,
    answer: string
  ): void {
    const { state, correct, message } = attemptPuzzle(
      this.state,
      puzzleId,
      answer
    );
    this.state = state;
    this.broadcast({ type: "puzzle_result", puzzleId, correct, message });

    if (correct) {
      this.broadcastState();
      if (this.state.phase === "escaped") {
        this.stopTimer();
        this.broadcast({
          type: "game_over",
          escaped: true,
          score: this.state.score,
          coins: this.state.coinsRewarded,
        });
      } else {
        this.broadcast({
          type: "puzzle_advanced",
          puzzleIndex: this.state.currentPuzzleIndex,
        });
        this.sendPrivateClues();
      }
    }
  }

  private handleRequestHint(
    playerId: string,
    puzzleId: string,
    watchedAd: boolean
  ): void {
    if (watchedAd) {
      this.state = { ...this.state, maxHints: this.state.maxHints + 1 };
    }
    const { state, hint } = useHint(this.state, puzzleId);
    this.state = state;
    if (hint) {
      this.broadcast({ type: "hint", puzzleId, hint });
      this.broadcastState();
    } else {
      this.send(playerId, {
        type: "error",
        message: "No hints remaining",
      });
    }
  }

  private handleChat(playerId: string, text: string): void {
    this.state = addChatMessage(this.state, playerId, text);
    const msg = this.state.chatMessages[this.state.chatMessages.length - 1];
    this.broadcast({ type: "chat", message: msg });
  }

  private handleEmote(playerId: string, emote: string): void {
    const event = { playerId, emote, timestamp: Date.now() };
    this.state = { ...this.state, emotes: [...this.state.emotes.slice(-49), event] };
    this.broadcast({ type: "emote", event });
  }

  private handlePing(
    playerId: string,
    objectId: string,
    x: number,
    y: number
  ): void {
    const event = { playerId, objectId, x, y, timestamp: Date.now() };
    this.state = { ...this.state, pings: [...this.state.pings.slice(-19), event] };
    this.broadcast({ type: "ping", event });
  }

  handleReconnect(playerId: string): void {
    const timer = this.disconnectTimers.get(playerId);
    if (timer) {
      clearTimeout(timer);
      this.disconnectTimers.delete(playerId);
    }
    this.state = setPlayerConnected(this.state, playerId, true);
    this.broadcast({ type: "player_reconnected", playerId });
    this.send(playerId, { type: "room_state", state: toClientState(this.state) });
    const idx = this.state.players.findIndex((p) => p.id === playerId);
    if (idx >= 0) {
      const clues = getPrivateCluesForPlayer(this.state, idx);
      this.send(playerId, { type: "private_clues", clues });
    }
  }

  handleDisconnect(playerId: string): void {
    this.state = setPlayerConnected(this.state, playerId, false);

    if (this.state.phase === "lobby") {
      this.state = removePlayer(this.state, playerId);
      this.broadcast({ type: "player_left", playerId });
      this.broadcastState();
      return;
    }

    this.broadcast({ type: "player_left", playerId });
    this.broadcastState();

    // Give 60 seconds to reconnect during active game
    const timer = setTimeout(() => {
      this.state = removePlayer(this.state, playerId);
      this.disconnectTimers.delete(playerId);
      this.broadcastState();
    }, 60_000);
    this.disconnectTimers.set(playerId, timer);
  }

  private startTimer(): void {
    this.timerInterval = setInterval(() => {
      const prev = this.state.phase;
      this.state = checkTimer(this.state);
      if (this.state.phase === "failed" && prev !== "failed") {
        this.stopTimer();
        this.broadcast({
          type: "game_over",
          escaped: false,
          score: this.state.score,
          coins: this.state.coinsRewarded,
        });
        this.broadcastState();
      }
    }, 1000);
  }

  private stopTimer(): void {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
  }

  private broadcastState(): void {
    this.broadcast({ type: "room_state", state: toClientState(this.state) });
  }

  private sendPrivateClues(): void {
    this.state.players.forEach((player, idx) => {
      const clues = getPrivateCluesForPlayer(this.state, idx);
      this.send(player.id, { type: "private_clues", clues });
    });
  }

  destroy(): void {
    this.stopTimer();
    for (const timer of this.disconnectTimers.values()) {
      clearTimeout(timer);
    }
    this.disconnectTimers.clear();
  }
}
