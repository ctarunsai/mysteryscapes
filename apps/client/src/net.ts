import type { ClientMessage, ServerMessage } from "@mysteryscapes/game-core";
import { apiUrl, wsUrl } from "./config";

const SEAT_KEY = "mysteryscapes.seat.v1";
interface Seat {
  roomCode: string;
  playerId: string;
  token: string;
}

export type NetStatus = "idle" | "connecting" | "online" | "reconnecting" | "closed";

export async function createRoom(): Promise<string> {
  const r = await fetch(apiUrl("/api/rooms"), { method: "POST" });
  if (!r.ok) throw new Error(`Could not create a room (${r.status})`);
  return ((await r.json()) as { roomCode: string }).roomCode;
}

export async function roomExists(code: string): Promise<boolean> {
  const r = await fetch(apiUrl(`/api/rooms/${code}`));
  return r.ok;
}

/** WebSocket with automatic reconnect + seat resume (token kept in sessionStorage, per tab). */
export class Connection {
  private ws: WebSocket | null = null;
  private attempts = 0;
  private closedByUser = false;
  status: NetStatus = "idle";
  onMessage: (m: ServerMessage) => void = () => {};
  onStatus: (s: NetStatus) => void = () => {};

  constructor(
    readonly roomCode: string,
    private hello: () => ClientMessage,
  ) {}

  static savedSeat(): Seat | null {
    try {
      return JSON.parse(sessionStorage.getItem(SEAT_KEY) ?? "null");
    } catch {
      return null;
    }
  }

  static clearSeat(): void {
    sessionStorage.removeItem(SEAT_KEY);
  }

  private setStatus(s: NetStatus) {
    this.status = s;
    this.onStatus(s);
  }

  open(): void {
    this.closedByUser = false;
    this.setStatus(this.attempts ? "reconnecting" : "connecting");
    const ws = new WebSocket(wsUrl(this.roomCode));
    this.ws = ws;
    ws.onopen = () => {
      this.attempts = 0;
      this.setStatus("online");
      const seat = Connection.savedSeat();
      if (seat && seat.roomCode === this.roomCode) ws.send(JSON.stringify({ type: "resume", playerId: seat.playerId, token: seat.token }));
      else ws.send(JSON.stringify(this.hello()));
    };
    ws.onmessage = (ev) => {
      let m: ServerMessage;
      try {
        m = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (m.type === "welcome") sessionStorage.setItem(SEAT_KEY, JSON.stringify({ roomCode: m.roomCode, playerId: m.playerId, token: m.token }));
      if (m.type === "error" && m.code === "resume_failed") {
        Connection.clearSeat();
        ws.send(JSON.stringify(this.hello())); // seat expired: join fresh if the room allows it
      }
      this.onMessage(m);
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      if (this.closedByUser || ev.code === 4003 || ev.code === 4001 || ev.code === 4005 || ev.code === 4006) return this.setStatus("closed");
      this.attempts++;
      if (this.attempts > 12) return this.setStatus("closed");
      this.setStatus("reconnecting");
      setTimeout(() => this.open(), Math.min(500 * 2 ** (this.attempts - 1), 8000));
    };
  }

  send(m: ClientMessage): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(m));
    return true;
  }

  /** Used by tests and the "simulate drop" debug key: drop the socket without leaving the room. */
  dropForTest(): void {
    this.ws?.close();
  }

  close(): void {
    this.closedByUser = true;
    this.ws?.close();
    this.setStatus("closed");
  }
}

/** POST /api/feedback. Resolves to an error message, or null on success. */
export async function sendFeedback(payload: import("@mysteryscapes/game-core").FeedbackPayload): Promise<string | null> {
  try {
    const r = await fetch(apiUrl("/api/feedback"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    if (r.ok) return null;
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    return j.error ?? `Could not send (${r.status})`;
  } catch {
    return "Can't reach the server right now";
  }
}
