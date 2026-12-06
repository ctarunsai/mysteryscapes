import type { ClientMessage, ServerMessage, ClientRoomState, PrivateClue } from "@mysteryscapes/game-core";

export type ServerMessageHandler = (msg: ServerMessage) => void;

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:8788";
const WS_BASE = import.meta.env.VITE_WS_URL ?? "ws://localhost:8787";

export class NetworkClient {
  private ws: WebSocket | null = null;
  private handlers = new Set<ServerMessageHandler>();
  private _playerId: string | null = null;
  private _roomCode: string | null = null;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 5;

  get playerId() { return this._playerId; }
  get roomCode() { return this._roomCode; }

  onMessage(handler: ServerMessageHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  async createRoom(): Promise<string> {
    const res = await fetch(`${API_BASE}/api/create-room`, { method: "POST" });
    const data = await res.json();
    return data.roomCode;
  }

  connect(roomCode: string): void {
    this._roomCode = roomCode;
    this.reconnectAttempts = 0;
    this.doConnect();
  }

  private doConnect(): void {
    if (!this._roomCode) return;

    this.ws = new WebSocket(`${WS_BASE}`);

    this.ws.onopen = () => {
      console.log("WebSocket connected");
      this.reconnectAttempts = 0;
      if (this._playerId) {
        this.send({ type: "reconnect", playerId: this._playerId });
      }
    };

    this.ws.onmessage = (event) => {
      try {
        const msg: ServerMessage = JSON.parse(event.data);
        if (msg.type === "assigned_id") {
          this._playerId = msg.playerId;
        }
        for (const handler of this.handlers) {
          handler(msg);
        }
      } catch (e) {
        console.error("Failed to parse server message:", e);
      }
    };

    this.ws.onclose = () => {
      console.log("WebSocket closed");
      if (this.reconnectAttempts < this.maxReconnectAttempts) {
        this.reconnectAttempts++;
        const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 10000);
        console.log(`Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts})`);
        setTimeout(() => this.doConnect(), delay);
      }
    };

    this.ws.onerror = (err) => {
      console.error("WebSocket error:", err);
    };
  }

  send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  disconnect(): void {
    this.maxReconnectAttempts = 0;
    this.ws?.close();
    this.ws = null;
  }
}

export const network = new NetworkClient();
