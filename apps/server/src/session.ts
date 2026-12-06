/**
 * RoomSession: one authoritative game room, independent of the transport.
 * The SAME class runs inside Node (ws) for local dev/tests and inside a Cloudflare Durable Object in production,
 * so the rules live in @mysteryscapes/game-core and this file only does I/O plumbing.
 */
import {
  HINT_COIN_COST, addPlayer, createRoom, expireDisconnected, findByToken, handleMessage, isValidProfileId, MAX_MESSAGE_BYTES,
  PROTOCOL_VERSION, removePlayer, sanitizeCustomization, setConnected, toClientView,
  currentStreak, type ClientMessage, type Effect, type Outgoing, type PlayerReport, type Profile, type ProfileStore, type Reply, type RoomState,
  type ServerMessage, type Wallet,
} from "@mysteryscapes/game-core";

/** Wallet view of a stored profile (coins, cosmetics, achievements, streak, tutorial flag). */
export function walletOf(p: Profile): Wallet {
  return {
    coins: p.coins,
    unlocked: p.unlocked,
    ...(p.achievements ? { achievements: p.achievements } : {}),
    ...(p.streak ? { streak: p.streak } : {}),
    ...(p.tutorialDone ? { tutorialDone: true } : {}),
  };
}

/** Playtest 1: plain-text keep-alive frames (not JSON). */
export const HEARTBEAT = "hb";
export const HEARTBEAT_ACK = "hb-ack";

export interface Conn {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  /** Called when the socket is bound to a player (e.g. Durable Objects store it as a hibernation attachment). */
  bind?(playerId: string): void;
}

export interface SessionDeps {
  store: ProfileStore;
  now: () => number;
  randomHex: (bytes: number) => string; // crypto-backed
  random: () => number; // crypto-backed float in [0,1)
  log?: (msg: string, data?: unknown) => void;
  onChange?: (state: RoomState) => void; // e.g. persist snapshot to Durable Object storage
  /** Where player reports go (Worker: FeedbackDO, kind "report"). Unset = reports are only logged. */
  report?: (r: PlayerReport) => Promise<void>;
}

export class RoomSession {
  state: RoomState;
  private conns = new Map<Conn, string | null>(); // conn -> playerId
  private wallets = new Map<string, Wallet>(); // profileId -> wallet
  private queue: Promise<void> = Promise.resolve();
  lastActivity: number;

  constructor(readonly code: string, private deps: SessionDeps, restored?: RoomState, markAllDisconnected = true) {
    this.state = restored ?? createRoom(code, deps.now());
    this.lastActivity = deps.now();
    if (restored && markAllDisconnected) {
      // After a restart nobody is connected yet; start their grace periods now.
      for (const p of this.state.players) if (p.connected) setConnected(this.state, p.id, false, deps.now());
    }
  }

  /** Admin clean-up: close every socket (the host then drops the room). */
  closeAll(code = 4006, reason = "room closed"): void {
    for (const c of [...this.conns.keys()])
      try {
        c.close(code, reason);
      } catch {
        /* already closed */
      }
    this.conns.clear();
  }

  get connectionCount(): number {
    return this.conns.size;
  }

  connect(conn: Conn, playerId: string | null = null): void {
    this.conns.set(conn, playerId);
    this.lastActivity = this.deps.now();
  }

  /** Players currently in their reconnect grace period (hosts use this to schedule expiry alarms). */
  get hasPendingDisconnects(): boolean {
    return this.state.players.some((p) => !p.left && !p.connected && p.disconnectedAt !== null);
  }

  /** After a host restart/hibernation: mark players without a live socket as disconnected. */
  reconcileConnections(): void {
    const live = new Set(this.conns.values());
    for (const p of this.state.players) if (p.connected && !live.has(p.id)) setConnected(this.state, p.id, false, this.deps.now());
  }

  /** Raw frame from a socket. Processed strictly in order. */
  receive(conn: Conn, raw: string): Promise<void> {
    this.queue = this.queue.then(() => this.process(conn, raw)).catch((e) => this.deps.log?.("session error", String(e)));
    return this.queue;
  }

  disconnect(conn: Conn): Promise<void> {
    this.queue = this.queue.then(() => {
      const pid = this.conns.get(conn);
      this.conns.delete(conn);
      if (pid && !this.connOf(pid)) {
        setConnected(this.state, pid, false, this.deps.now());
        this.broadcastState();
      }
    });
    return this.queue;
  }

  /** Call ~every second: expires players whose reconnect grace ran out. */
  tick(): void {
    const r = expireDisconnected(this.state, this.deps.now());
    if (r.changed) {
      this.dispatch(r.events);
      this.broadcastState();
    }
  }

  private connOf(playerId: string): Conn | undefined {
    for (const [c, pid] of this.conns) if (pid === playerId) return c;
    return undefined;
  }

  private sendRaw(conn: Conn, data: string): void {
    try {
      conn.send(data);
    } catch {
      /* socket already gone */
    }
  }

  private sendTo(conn: Conn | undefined, msg: ServerMessage): void {
    if (!conn) return;
    try {
      conn.send(JSON.stringify(msg));
    } catch {
      /* socket already gone */
    }
  }

  private error(conn: Conn, code: string, message: string): void {
    this.sendTo(conn, { type: "error", code, message });
  }

  private walletFor(playerId: string): Wallet | null {
    const p = this.state.players.find((x) => x.id === playerId);
    return p ? (this.wallets.get(p.profileId) ?? null) : null;
  }

  private async ensureWallets(): Promise<void> {
    for (const p of this.state.players) {
      if (this.wallets.has(p.profileId)) continue;
      try {
        await this.loadWallet(p.profileId);
      } catch (e) {
        this.deps.log?.("wallet load failed", String(e));
      }
    }
  }

  private async loadWallet(profileId: string): Promise<Wallet> {
    const prof = await this.deps.store.get(profileId);
    const w = walletOf(prof);
    this.wallets.set(profileId, w);
    return w;
  }

  broadcastState(): void {
    const now = this.deps.now();
    for (const [conn, pid] of this.conns) {
      if (!pid) continue;
      this.sendTo(conn, { type: "state", view: toClientView(this.state, pid, this.walletFor(pid), now) });
    }
    this.deps.onChange?.(this.state);
  }

  private dispatch(events: Outgoing[]): void {
    for (const o of events) {
      const msg: ServerMessage = { type: "event", event: o.event };
      if (o.to === "all") {
        for (const [conn, pid] of this.conns) if (pid) this.sendTo(conn, msg);
      } else this.sendTo(this.connOf(o.to), msg);
    }
  }

  private async runEffects(effects: Effect[]): Promise<void> {
    for (const fx of effects) {
      try {
        if (fx.fx === "award") {
          const prof = await this.deps.store.addCoins(fx.profileId, fx.amount, fx.reason);
          this.wallets.set(fx.profileId, walletOf(prof));
        } else if (fx.fx === "record_run") {
          await this.deps.store.recordRun(fx.record);
          this.deps.log?.("run finished", { runId: fx.record.runId, seed: fx.record.seed, generatorVersion: fx.record.generatorVersion, stars: fx.record.stars });
        } else if (fx.fx === "progress") {
          const now = this.deps.now();
          const r = await this.deps.store.recordEscape(fx.profileId, fx.info, now);
          this.wallets.set(fx.profileId, walletOf(r.profile));
          this.sendTo(this.connOf(fx.playerId), { type: "event", event: { e: "achievements", ids: r.unlocked, streak: currentStreak(r.profile.streak, now) } });
        } else if (fx.fx === "report") {
          if (this.deps.report) await this.deps.report(fx.report);
          else this.deps.log?.("player report", fx.report);
        } else if (fx.fx === "disconnect") {
          const c = this.connOf(fx.playerId);
          if (c) {
            this.conns.delete(c);
            try {
              c.close(4005, "removed by host");
            } catch {
              /* already closed */
            }
          }
        }
      } catch (e) {
        this.deps.log?.("effect failed", String(e));
      }
    }
  }

  private async apply(conn: Conn, r: Reply): Promise<void> {
    if (!r.ok) {
      this.error(conn, "rejected", r.error ?? "Not allowed");
      return;
    }
    this.dispatch(r.events);
    await this.runEffects(r.effects);
    if (r.changed || r.effects.length) this.broadcastState();
  }

  private async process(conn: Conn, raw: string): Promise<void> {
    if (!this.conns.has(conn)) return;
    this.lastActivity = this.deps.now();
    if (raw.length > MAX_MESSAGE_BYTES) return this.error(conn, "too_big", "Message too large");
    // Playtest 1: app-level heartbeat (Cloudflare answers it via setWebSocketAutoResponse without waking the DO).
    if (raw === HEARTBEAT) return this.sendRaw(conn, HEARTBEAT_ACK);
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw);
      if (!msg || typeof msg !== "object" || typeof msg.type !== "string") throw new Error("bad");
    } catch {
      return this.error(conn, "bad_json", "Malformed message");
    }
    const now = this.deps.now();
    const pid = this.conns.get(conn) ?? null;

    if (msg.type === "hello") {
      if (pid) return this.error(conn, "already_joined", "Already joined");
      if (!isValidProfileId(msg.profileId)) return this.error(conn, "bad_profile", "Invalid profile id");
      const wallet = await this.loadWallet(msg.profileId);
      const playerId = "pl_" + this.deps.randomHex(6);
      const token = this.deps.randomHex(16);
      const customization = sanitizeCustomization(msg.customization, wallet.unlocked);
      const r = addPlayer(this.state, { id: playerId, token, profileId: msg.profileId, customization }, now);
      if (!r.ok) {
        this.error(conn, "join_failed", r.error ?? "Cannot join");
        conn.close(4003, "join failed");
        return;
      }
      this.conns.set(conn, playerId);
      conn.bind?.(playerId);
      this.sendTo(conn, { type: "welcome", playerId, token, roomCode: this.code, protocol: PROTOCOL_VERSION });
      return this.apply(conn, r);
    }

    if (msg.type === "resume") {
      const p = findByToken(this.state, String(msg.playerId), String(msg.token));
      if (!p) {
        this.error(conn, "resume_failed", "Your seat in this room has expired");
        return;
      }
      const old = this.connOf(p.id);
      if (old && old !== conn) {
        this.conns.delete(old);
        try {
          old.close(4001, "replaced by a newer connection");
        } catch {
          /* already closed (workerd throws on double close) */
        }
      }
      this.conns.set(conn, p.id);
      conn.bind?.(p.id);
      await this.loadWallet(p.profileId);
      await this.ensureWallets();
      this.sendTo(conn, { type: "welcome", playerId: p.id, token: p.token, roomCode: this.code, protocol: PROTOCOL_VERSION });
      return this.apply(conn, setConnected(this.state, p.id, true, now));
    }

    if (!pid) return this.error(conn, "not_joined", "Join the room first");
    const me = this.state.players.find((p) => p.id === pid)!;
    // After a Durable Object wakes from hibernation the in-memory wallet cache is empty: refill it
    // for everyone seated so state views never go out with wallet: null (UI would show 0 coins).
    await this.ensureWallets();

    if (msg.type === "set_customization") {
      const w = this.wallets.get(me.profileId) ?? (await this.loadWallet(me.profileId));
      const clean = sanitizeCustomization(msg.customization, w.unlocked);
      return this.apply(conn, handleMessage(this.state, pid, { type: "set_customization", customization: clean }, { now, random: this.deps.random }));
    }
    if (msg.type === "buy") {
      const res = await this.deps.store.purchase(me.profileId, String(msg.itemId));
      this.wallets.set(me.profileId, walletOf(res.profile));
      this.sendTo(conn, { type: "event", event: { e: "purchase", ok: res.ok, itemId: String(msg.itemId), error: res.ok ? undefined : res.error } });
      this.broadcastState();
      return;
    }
    if (msg.type === "hint" && msg.viaCoins) {
      const w = await this.loadWallet(me.profileId);
      if (w.coins < HINT_COIN_COST) return this.error(conn, "rejected", `A hint costs ${HINT_COIN_COST} coins`);
    }
    if (msg.type === "tutorial_done") {
      const prof = await this.deps.store.setTutorialDone(me.profileId);
      this.wallets.set(me.profileId, walletOf(prof));
      this.sendTo(conn, { type: "state", view: toClientView(this.state, pid, this.walletFor(pid), now) });
      return;
    }
    if (msg.type === "sync") {
      // Playtest 1: returning to the tab, or the clue glint is due: resend this player's own view.
      this.sendTo(conn, { type: "state", view: toClientView(this.state, pid, this.walletFor(pid), now) });
      return;
    }
    if (msg.type === "leave") {
      const r = removePlayer(this.state, pid);
      this.conns.delete(conn);
      this.dispatch(r.events);
      this.broadcastState();
      conn.close(1000, "left");
      return;
    }
    return this.apply(conn, handleMessage(this.state, pid, msg, { now, random: this.deps.random }));
  }
}

export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function isRoomCode(s: string): boolean {
  return /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/.test(s);
}
export function makeRoomCode(randomByte: () => number): string {
  let c = "";
  for (let i = 0; i < 5; i++) c += ROOM_CODE_ALPHABET[randomByte() % ROOM_CODE_ALPHABET.length];
  return c;
}
