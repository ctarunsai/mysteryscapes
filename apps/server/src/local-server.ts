import { WebSocketServer, WebSocket } from "ws";
import { RoomManager } from "./room-manager.js";
import type { ClientMessage, ServerMessage } from "@mysteryscapes/game-core";

const PORT = parseInt(process.env.PORT ?? "8787", 10);

const rooms = new Map<string, RoomManager>();
const playerSockets = new Map<string, WebSocket>();
const socketPlayers = new Map<WebSocket, { playerId: string; roomCode: string }>();

function generateRoomCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 5; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function getOrCreateRoom(roomCode: string): RoomManager {
  if (!rooms.has(roomCode)) {
    const manager = new RoomManager(
      roomCode,
      (playerId, msg) => {
        const ws = playerSockets.get(playerId);
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(msg));
        }
      },
      (msg) => {
        const data = JSON.stringify(msg);
        for (const [pid, ws] of playerSockets) {
          const info = socketPlayers.get(ws);
          if (info?.roomCode === roomCode && ws.readyState === WebSocket.OPEN) {
            ws.send(data);
          }
        }
      }
    );
    rooms.set(roomCode, manager);
  }
  return rooms.get(roomCode)!;
}

const wss = new WebSocketServer({ port: PORT });
console.log(`Mysteryscapes server running on ws://localhost:${PORT}`);

// HTTP endpoint for creating rooms
import { createServer } from "http";

const httpServer = createServer((req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(200);
    res.end();
    return;
  }

  if (req.method === "POST" && req.url === "/api/create-room") {
    const code = generateRoomCode();
    getOrCreateRoom(code);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ roomCode: code }));
    return;
  }

  if (req.method === "GET" && req.url?.startsWith("/api/room/")) {
    const code = req.url.split("/api/room/")[1];
    const room = rooms.get(code ?? "");
    if (room) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ exists: true, playerCount: room.state.players.length }));
    } else {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ exists: false }));
    }
    return;
  }

  res.writeHead(404);
  res.end("Not found");
});

httpServer.listen(PORT + 1, () => {
  console.log(`HTTP API running on http://localhost:${PORT + 1}`);
});

wss.on("connection", (ws: WebSocket) => {
  let playerId = `player_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  let roomCode: string | null = null;

  ws.on("message", (data) => {
    try {
      const msg: ClientMessage = JSON.parse(data.toString());

      if (msg.type === "join") {
        roomCode = msg.roomCode;
        const room = getOrCreateRoom(roomCode);
        playerSockets.set(playerId, ws);
        socketPlayers.set(ws, { playerId, roomCode });
        room.handleMessage(playerId, msg);
      } else if (msg.type === "reconnect") {
        playerId = msg.playerId;
        if (roomCode) {
          playerSockets.set(playerId, ws);
          socketPlayers.set(ws, { playerId, roomCode });
          const room = rooms.get(roomCode);
          room?.handleReconnect(playerId);
        }
      } else if (roomCode) {
        const room = rooms.get(roomCode);
        room?.handleMessage(playerId, msg);
      }
    } catch (e) {
      console.error("Error handling message:", e);
    }
  });

  ws.on("close", () => {
    if (roomCode) {
      const room = rooms.get(roomCode);
      room?.handleDisconnect(playerId);
    }
    playerSockets.delete(playerId);
    socketPlayers.delete(ws);
  });
});
