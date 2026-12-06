/* Copied from apps/client/src (shared semantics with the classic client). Keep in sync. */
import type { ClientMessage, ServerMessage } from "@mysteryscapes/game-core";
import { apiUrl, wsUrl } from "./config";

const SEAT_KEY = "mysteryscapes3d.seat.v1";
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
  return (await roomInfo(code)).exists;
}

export interface RoomInfo {
  exists: boolean;
  phase?: "lobby" | "playing" | "results";
  players?: number;
}
/** GET /api/rooms/:code -> whether it exists, its phase and how many seats are taken (no names). */
export async function roomInfo(code: string): Promise<RoomInfo> {
  const r = await fetch(apiUrl(`/api/rooms/${code}`));
  if (!r.ok) return { exists: false };
  try {
    const j = (await r.json()) as RoomInfo;
    return j.exists === false ? { exists: false } : { exists: true, phase: j.phase, players: j.players };
  } catch {
    return { exists: false }; // not a room endpoint answer (e.g. a code with letters rooms never use)
  }
}

/* ---- Reliability: duplicate tabs. A duplicated tab copies sessionStorage (and with it our seat token). If another
   live tab already holds that seat, the copy joins as a new player instead of kicking the original off. ---- */
const TAB_ID = Math.random().toString(36).slice(2);
let heldSeat: string | null = null;
const chan: BroadcastChannel | null = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("mysteryscapes3d.seats") : null;
chan?.addEventListener("message", (ev: MessageEvent) => {
  const d = ev.data as { q?: string; a?: string; from?: string };
  if (d?.q && d.q === heldSeat && d.from !== TAB_ID) chan.postMessage({ a: d.q, from: TAB_ID });
});
/** True if another open tab of this browser is seated as `playerId` right now. */
export function seatHeldElsewhere(playerId: string, waitMs = 300): Promise<boolean> {
  if (!chan) return Promise.resolve(false);
  return new Promise((resolve) => {
    const on = (ev: MessageEvent) => {
      const d = ev.data as { a?: string; from?: string };
      if (d?.a === playerId && d.from !== TAB_ID) done(true);
    };
    const done = (v: boolean) => {
      chan.removeEventListener("message", on);
      clearTimeout(t);
      resolve(v);
    };
    const t = setTimeout(() => done(false), waitMs);
    chan.addEventListener("message", on);
    chan.postMessage({ q: playerId, from: TAB_ID });
  });
}

/** Keep-alive: a plain-text "hb" every HEARTBEAT_MS; the socket counts as dead after DEAD_MS without any frame. */
const HEARTBEAT_MS = 20_000;
const DEAD_MS = 50_000;
/** When the tab comes back, an "hb" must be answered this fast or we reconnect (the OS may have killed the socket silently). */
const RESUME_PROBE_MS = 4_000;

/**
 * WebSocket with automatic reconnect + seat resume (token kept in sessionStorage, per tab).
 * Playtest 1: survives backgrounded/frozen tabs and phone app switches. It reports "away" while hidden,
 * keeps a heartbeat, detects silently dead sockets, never gives up while the page is visible, and on
 * return reconnects at once (or resyncs state when the socket is still alive).
 */
export class Connection {
  private ws: WebSocket | null = null;
  private attempts = 0;
  private closedByUser = false;
  private lastRx = 0;
  private hbTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private probeTimer: ReturnType<typeof setTimeout> | null = null;
  private wired = false;
  status: NetStatus = "idle";
  onMessage: (m: ServerMessage) => void = () => {};
  onStatus: (s: NetStatus) => void = () => {};
  /** Reliability: close code of the last socket close (4001 = this seat was opened in another tab). */
  lastCloseCode = 0;
  /** Reliability: called when reconnecting keeps failing (attempt 3, 6, 12...) so the app can report it. */
  onTrouble: (info: { attempts: number; code: number }) => void = () => {};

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

  private get hidden(): boolean {
    return typeof document !== "undefined" && document.visibilityState === "hidden";
  }

  /** Page lifecycle: hidden -> tell teammates we're away; visible/focus/online/resume -> reconnect or resync now. */
  private wire(): void {
    if (this.wired || typeof window === "undefined") return;
    this.wired = true;
    const back = () => this.wake();
    document.addEventListener("visibilitychange", () => (this.hidden ? this.send({ type: "presence", away: true }) : back()));
    window.addEventListener("focus", back);
    window.addEventListener("pageshow", back);
    window.addEventListener("online", back);
    document.addEventListener("resume", back); // Chrome page lifecycle: unfrozen
  }

  /** Called when the player is (probably) looking at the page again. */
  wake(): void {
    if (this.closedByUser || this.status === "closed" || this.hidden) return;
    const ws = this.ws;
    if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
      this.reconnectNow();
      return;
    }
    if (ws.readyState !== WebSocket.OPEN) return;
    // The socket looks open, but a frozen tab / sleeping phone may have lost it silently: probe it.
    this.send({ type: "presence", away: false });
    this.send({ type: "sync" });
    this.probe(ws);
  }

  /** Send a heartbeat and reconnect only if no frame at all arrives within RESUME_PROBE_MS. */
  private probe(ws: WebSocket): void {
    if (this.probeTimer) return;
    const sentAt = Date.now();
    this.rawSend("hb");
    this.probeTimer = setTimeout(() => {
      this.probeTimer = null;
      if (this.ws === ws && this.lastRx < sentAt) this.kill(ws);
    }, RESUME_PROBE_MS);
  }

  private reconnectNow(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.attempts = Math.min(this.attempts, 1);
    this.open();
  }

  /** Drop a socket we believe is dead and let onclose schedule the reconnect. */
  private kill(ws: WebSocket): void {
    try {
      ws.close(4000, "heartbeat lost");
    } catch {
      /* ignore */
    }
    // Some browsers never fire onclose for a half-open socket: don't wait for it.
    if (this.ws === ws) {
      this.ws = null;
      this.scheduleRetry();
    }
  }

  private scheduleRetry(): void {
    if (this.closedByUser || this.retryTimer) return;
    this.attempts++;
    this.setStatus("reconnecting");
    if (this.attempts === 3 || this.attempts === 6 || this.attempts % 12 === 0) this.onTrouble({ attempts: this.attempts, code: this.lastCloseCode });
    // Keep trying while visible (capped backoff); while hidden, wake() reconnects as soon as the player is back.
    const delay = Math.min(500 * 2 ** (this.attempts - 1), 8000);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.hidden && this.attempts > 3) {
        this.retryTimer = setTimeout(() => ((this.retryTimer = null), this.open()), 30_000);
        return;
      }
      this.open();
    }, delay);
  }

  private rawSend(data: string): void {
    try {
      if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(data);
    } catch {
      /* ignore */
    }
  }

  open(): void {
    this.wire();
    this.closedByUser = false;
    this.setStatus(this.attempts ? "reconnecting" : "connecting");
    const ws = new WebSocket(wsUrl(this.roomCode));
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.attempts = 0;
      this.lastRx = Date.now();
      this.setStatus("online");
      const seat = Connection.savedSeat();
      if (seat && seat.roomCode === this.roomCode) ws.send(JSON.stringify({ type: "resume", playerId: seat.playerId, token: seat.token }));
      else ws.send(JSON.stringify(this.hello()));
      if (this.hidden) ws.send(JSON.stringify({ type: "presence", away: true }));
      if (this.hbTimer) clearInterval(this.hbTimer);
      this.hbTimer = setInterval(() => {
        if (this.ws !== ws) return;
        // Quiet for too long (or this device just woke from a stall): probe first, drop only if nothing answers.
        if (Date.now() - this.lastRx > DEAD_MS && !this.hidden) return this.probe(ws);
        this.rawSend("hb");
      }, HEARTBEAT_MS);
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.lastRx = Date.now();
      const data = String(ev.data);
      if (data === "hb-ack") return;
      let m: ServerMessage;
      try {
        m = JSON.parse(data);
      } catch {
        return;
      }
      if (m.type === "welcome") {
        sessionStorage.setItem(SEAT_KEY, JSON.stringify({ roomCode: m.roomCode, playerId: m.playerId, token: m.token }));
        heldSeat = m.playerId;
      }
      if (m.type === "error" && m.code === "resume_failed") {
        Connection.clearSeat();
        ws.send(JSON.stringify(this.hello())); // seat expired: join fresh (or take our old seat back mid-run)
      }
      this.onMessage(m);
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.lastCloseCode = ev.code;
      if (ev.code === 4001) heldSeat = null; // another tab took this seat over
      if (this.hbTimer) clearInterval(this.hbTimer);
      if (this.closedByUser || ev.code === 4003 || ev.code === 4001 || ev.code === 4005 || ev.code === 4006) return this.setStatus("closed");
      this.scheduleRetry();
    };
  }

  /** When the last frame (incl. heartbeat ack) arrived (e2e/debug). */
  get lastFrameAt(): number {
    return this.lastRx;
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
    heldSeat = null;
    if (this.hbTimer) clearInterval(this.hbTimer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.ws?.close();
    this.setStatus("closed");
  }
}
