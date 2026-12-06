/**
 * Cloudflare Durable Object implementation.
 * Each room is a single Durable Object instance.
 * Deploy with `wrangler deploy`.
 */

import { RoomManager } from "./room-manager.js";
import type { ClientMessage, ServerMessage } from "@mysteryscapes/game-core";

export class GameRoom {
  private state: DurableObjectState;
  private manager: RoomManager | null = null;
  private sessions = new Map<WebSocket, string>(); // ws -> playerId
  private playerSockets = new Map<string, WebSocket>(); // playerId -> ws

  constructor(state: DurableObjectState, _env: unknown) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/ws") {
      const upgradeHeader = request.headers.get("Upgrade");
      if (upgradeHeader !== "websocket") {
        return new Response("Expected WebSocket", { status: 426 });
      }

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.handleSession(server, url.searchParams.get("room") ?? "UNKNOWN");
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response("Not found", { status: 404 });
  }

  private handleSession(ws: WebSocket, roomCode: string): void {
    (ws as any).accept();

    if (!this.manager) {
      this.manager = new RoomManager(
        roomCode,
        (playerId, msg) => {
          const socket = this.playerSockets.get(playerId);
          if (socket) {
            try {
              socket.send(JSON.stringify(msg));
            } catch {}
          }
        },
        (msg) => {
          const data = JSON.stringify(msg);
          for (const [socket] of this.sessions) {
            try {
              socket.send(data);
            } catch {}
          }
        }
      );
    }

    ws.addEventListener("message", (event) => {
      try {
        const msg: ClientMessage = JSON.parse(event.data as string);
        if (msg.type === "join") {
          const playerId = `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          this.sessions.set(ws, playerId);
          this.playerSockets.set(playerId, ws);
          this.manager!.handleMessage(playerId, msg);
        } else if (msg.type === "reconnect") {
          const playerId = msg.playerId;
          this.sessions.set(ws, playerId);
          this.playerSockets.set(playerId, ws);
          this.manager!.handleReconnect(playerId);
        } else {
          const playerId = this.sessions.get(ws);
          if (playerId) {
            this.manager!.handleMessage(playerId, msg);
          }
        }
      } catch (e) {
        console.error("DO message error:", e);
      }
    });

    ws.addEventListener("close", () => {
      const playerId = this.sessions.get(ws);
      if (playerId) {
        this.manager?.handleDisconnect(playerId);
        this.playerSockets.delete(playerId);
      }
      this.sessions.delete(ws);
    });
  }
}

export default {
  async fetch(request: Request, env: any): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/create-room") {
      const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      let code = "";
      for (let i = 0; i < 5; i++) {
        code += chars[Math.floor(Math.random() * chars.length)];
      }
      const id = env.GAME_ROOM.idFromName(code);
      return Response.json({ roomCode: code });
    }

    if (url.pathname === "/ws") {
      const roomCode = url.searchParams.get("room");
      if (!roomCode) {
        return new Response("Missing room code", { status: 400 });
      }
      const id = env.GAME_ROOM.idFromName(roomCode);
      const obj = env.GAME_ROOM.get(id);
      return obj.fetch(request);
    }

    return new Response("Mysteryscapes API", { status: 200 });
  },
};
