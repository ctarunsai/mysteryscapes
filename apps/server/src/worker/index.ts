/**
 * Cloudflare deployment (free plan): Worker routes requests, one RoomDO (Durable Object) per room code,
 * one ProfileDO per player profile for coins/cosmetics. Both are SQLite-backed (required on the free plan).
 */
import { DurableObject } from "cloudflare:workers";
import { applyEscape, applyPurchase, reportToFeedback, type EscapeInfo, type EscapeResult, type FeedbackEntry, type Profile, type ProfileStore, type PurchaseResult, type RoomState, type RunRecord } from "@mysteryscapes/game-core";
import { HEARTBEAT, HEARTBEAT_ACK, RoomSession, isRoomCode, makeRoomCode, type Conn } from "../session";
import { corsHeaders, isOriginAllowed, parseAllowList } from "../origin";
import { roomCreationLimiters, takeAll } from "../security";
import { FEEDBACK_MAX_BODY, acceptFeedback, adminAuthorized, feedbackLimiters, type FeedbackStore } from "../feedback";
import { ERRORS_MAX_BODY, acceptClientError, errorLimiters } from "../errors";

export interface Env {
  ROOMS: DurableObjectNamespace<RoomDO>;
  PROFILES: DurableObjectNamespace<ProfileDO>;
  /** One SQLite-backed Durable Object ("global") holding player feedback. */
  FEEDBACK: DurableObjectNamespace<FeedbackDO>;
  /** Secret for GET /api/feedback: `npx wrangler secret put ADMIN_TOKEN`. Unset = admin endpoint disabled. */
  ADMIN_TOKEN?: string;
  ALLOWED_ORIGIN?: string; // comma-separated, e.g. "https://mysteryscapes.pages.dev,https://*.mysteryscapes.pages.dev"; "*" if unset
  /** Optional Cloudflare Rate Limiting binding ([[ratelimits]] in wrangler.toml). Falls back to in-memory limits. */
  ROOM_CREATE_LIMITER?: { limit(o: { key: string }): Promise<{ success: boolean }> };
}

// Per-isolate fallback limiter (best effort; the RL binding is global).
const createLimit = roomCreationLimiters();
const fbLimits = feedbackLimiters();
const errLimits = errorLimiters();

/** Feedback storage: a single SQLite Durable Object (free plan), keeping the newest 20k entries. */
export class FeedbackDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS feedback (id TEXT PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL)");
    ctx.storage.sql.exec("CREATE INDEX IF NOT EXISTS feedback_at ON feedback(at)");
  }
  async add(e: FeedbackEntry): Promise<void> {
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO feedback (id, at, kind, body) VALUES (?, ?, ?, ?)", e.id, e.at, e.kind, JSON.stringify(e));
    this.ctx.storage.sql.exec("DELETE FROM feedback WHERE id IN (SELECT id FROM feedback ORDER BY at DESC LIMIT -1 OFFSET 20000)");
  }
  async list(limit: number, since: number, kind: string | null): Promise<FeedbackEntry[]> {
    const rows = kind
      ? this.ctx.storage.sql.exec("SELECT body FROM feedback WHERE at > ? AND kind = ? ORDER BY at DESC LIMIT ?", since, kind, limit)
      : this.ctx.storage.sql.exec("SELECT body FROM feedback WHERE at > ? ORDER BY at DESC LIMIT ?", since, limit);
    return [...rows].map((r) => JSON.parse(String(r.body)) as FeedbackEntry);
  }
  async remove(id: string): Promise<boolean> {
    const c = this.ctx.storage.sql.exec("DELETE FROM feedback WHERE id = ?", id);
    return c.rowsWritten > 0;
  }
}

function feedbackStore(env: Env): FeedbackStore {
  const stub = env.FEEDBACK.get(env.FEEDBACK.idFromName("global"));
  return {
    add: (e) => stub.add(e),
    list: (o) => stub.list(o.limit, o.since ?? 0, o.kind ?? null) as Promise<FeedbackEntry[]>,
    remove: (id) => stub.remove(id),
  };
}

const randomHex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
const randomFloat = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;

/** ProfileStore backed by ProfileDO RPC. */
class DurableProfileStore implements ProfileStore {
  constructor(private env: Env) {}
  private stub(id: string) {
    return this.env.PROFILES.get(this.env.PROFILES.idFromName(id));
  }
  get(profileId: string): Promise<Profile> {
    return this.stub(profileId).getProfile(profileId);
  }
  addCoins(profileId: string, amount: number, reason: string): Promise<Profile> {
    return this.stub(profileId).addCoins(profileId, amount, reason);
  }
  purchase(profileId: string, itemId: string): Promise<PurchaseResult> {
    return this.stub(profileId).purchase(profileId, itemId);
  }
  async recordRun(record: RunRecord): Promise<void> {
    console.log("run", JSON.stringify(record)); // visible in `wrangler tail`; move to D1/Supabase later
  }
  recordEscape(profileId: string, info: EscapeInfo, now: number): Promise<EscapeResult> {
    return this.stub(profileId).recordEscape(profileId, info, now) as Promise<EscapeResult>;
  }
  setTutorialDone(profileId: string): Promise<Profile> {
    return this.stub(profileId).setTutorialDone(profileId) as Promise<Profile>;
  }
}

export class ProfileDO extends DurableObject<Env> {
  private async load(profileId: string): Promise<Profile> {
    return (await this.ctx.storage.get<Profile>("profile")) ?? { profileId, coins: 0, unlocked: [] };
  }
  async getProfile(profileId: string): Promise<Profile> {
    return this.load(profileId);
  }
  async addCoins(profileId: string, amount: number, _reason: string): Promise<Profile> {
    const p = await this.load(profileId);
    p.coins = Math.max(0, p.coins + Math.floor(amount));
    await this.ctx.storage.put("profile", p);
    return p;
  }
  async purchase(profileId: string, itemId: string): Promise<PurchaseResult> {
    const p = await this.load(profileId);
    const r = applyPurchase(p, itemId);
    if (r.ok) await this.ctx.storage.put("profile", r.profile);
    return r;
  }
  async recordEscape(profileId: string, info: EscapeInfo, now: number): Promise<EscapeResult> {
    const r = applyEscape(await this.load(profileId), info, now);
    await this.ctx.storage.put("profile", r.profile);
    return r;
  }
  async setTutorialDone(profileId: string): Promise<Profile> {
    const p = await this.load(profileId);
    if (!p.tutorialDone) {
      p.tutorialDone = true;
      await this.ctx.storage.put("profile", p);
    }
    return p;
  }
}

const IDLE_DELETE_MS = 30 * 60_000; // empty room storage is wiped after 30 min with no sockets
const EXPIRY_CHECK_MS = 5_000;
const SNAPSHOT_DEBOUNCE_MS = 1_500;

interface Attachment {
  playerId: string | null;
}

/**
 * One Durable Object per room. Uses the WebSocket Hibernation API (ctx.acceptWebSocket) so idle rooms
 * don't accrue duration charges, alarms instead of intervals for reconnect expiry, debounced snapshots,
 * and deleteAll() once a room has been empty for a while.
 */
export class RoomDO extends DurableObject<Env> {
  private session: RoomSession | null = null;
  private conns = new Map<WebSocket, Conn>();
  private snapshotTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Playtest 1: answer client heartbeats at the edge so hibernated rooms stay asleep (and sockets stay warm).
    try {
      ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HEARTBEAT, HEARTBEAT_ACK));
    } catch {
      /* older runtimes / tests without auto-response */
    }
    ctx.blockConcurrencyWhile(async () => {
      const code = await ctx.storage.get<string>("code");
      if (!code) return;
      const snap = await ctx.storage.get<RoomState>("state");
      this.session = this.makeSession(code, snap);
      // Re-attach sockets that survived hibernation.
      for (const ws of ctx.getWebSockets()) {
        const att = (ws.deserializeAttachment() as Attachment | null) ?? { playerId: null };
        this.session.connect(this.connFor(ws), att.playerId);
      }
      if (snap) this.session.reconcileConnections();
    });
  }

  private connFor(ws: WebSocket): Conn {
    let c = this.conns.get(ws);
    if (!c) {
      c = {
        send: (d) => ws.send(d),
        close: (code, reason) => ws.close(code ?? 1000, reason),
        bind: (playerId) => ws.serializeAttachment({ playerId } satisfies Attachment),
      };
      this.conns.set(ws, c);
    }
    return c;
  }

  private makeSession(code: string, snap?: RoomState) {
    return new RoomSession(
      code,
      {
        store: new DurableProfileStore(this.env),
        now: () => Date.now(),
        randomHex,
        random: randomFloat,
        log: (m, d) => console.log(m, d ?? ""),
        onChange: () => this.scheduleSnapshot(),
        report: (r) => feedbackStore(this.env).add(reportToFeedback(r, randomHex(8))),
      },
      snap,
      false,
    );
  }

  /** Debounced: many rapid changes (moves, searches) become one storage write. */
  private scheduleSnapshot(): void {
    if (this.snapshotTimer) return;
    this.snapshotTimer = setTimeout(() => {
      this.snapshotTimer = null;
      if (this.session) void this.ctx.storage.put("state", this.session.state);
    }, SNAPSHOT_DEBOUNCE_MS);
  }

  private async scheduleAlarm(): Promise<void> {
    if (!this.session) return;
    const sockets = this.ctx.getWebSockets().length;
    const when = this.session.hasPendingDisconnects ? Date.now() + EXPIRY_CHECK_MS : sockets === 0 ? Date.now() + IDLE_DELETE_MS : null;
    if (when) await this.ctx.storage.setAlarm(when);
  }

  async alarm(): Promise<void> {
    if (!this.session) return;
    this.session.tick();
    if (this.ctx.getWebSockets().length === 0 && Date.now() - this.session.lastActivity >= IDLE_DELETE_MS - 1000) {
      // Room finished / abandoned: free all storage.
      if (this.snapshotTimer) clearTimeout(this.snapshotTimer);
      this.snapshotTimer = null;
      this.session = null;
      await this.ctx.storage.deleteAll();
      return;
    }
    await this.scheduleAlarm();
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/init") {
      const code = url.searchParams.get("code")!;
      if (this.session) return new Response("exists", { status: 409 });
      await this.ctx.storage.put("code", code);
      this.session = this.makeSession(code);
      await this.ctx.storage.setAlarm(Date.now() + IDLE_DELETE_MS); // never joined -> cleaned up
      return new Response("ok");
    }
    if (url.pathname === "/admin-close") {
      // admin clean-up (live tests): close every socket and wipe the room
      for (const ws of this.ctx.getWebSockets())
        try {
          ws.close(4006, "room closed by admin");
        } catch {
          /* already closed */
        }
      if (this.snapshotTimer) clearTimeout(this.snapshotTimer);
      this.snapshotTimer = null;
      this.session = null;
      await this.ctx.storage.deleteAll();
      return new Response("closed");
    }
    if (url.pathname === "/info") {
      if (!this.session) return Response.json({ exists: false }, { status: 404 });
      const s = this.session.state;
      return Response.json({ exists: true, phase: s.phase, players: s.players.filter((p) => !p.left).length });
    }
    if (req.headers.get("Upgrade") !== "websocket") return new Response("Expected websocket", { status: 426 });
    if (!this.session) return new Response("No such room", { status: 404 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ playerId: null } satisfies Attachment);
    this.session.connect(this.connFor(server));
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (!this.session) return ws.close(4004, "room closed");
    await this.session.receive(this.connFor(ws), typeof message === "string" ? message : "");
    await this.scheduleAlarm();
  }

  async webSocketClose(ws: WebSocket, code: number, _reason: string, _wasClean: boolean): Promise<void> {
    await this.dropSocket(ws);
    try {
      ws.close(code === 1005 ? 1000 : code, "closing");
    } catch {
      /* already closed */
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.dropSocket(ws);
  }

  private async dropSocket(ws: WebSocket): Promise<void> {
    const c = this.conns.get(ws);
    this.conns.delete(ws);
    if (c && this.session) await this.session.disconnect(c);
    await this.scheduleAlarm();
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const allow = parseAllowList(env.ALLOWED_ORIGIN);
    const origin = req.headers.get("Origin");
    const cors = corsHeaders(origin, allow);
    if (origin && !isOriginAllowed(origin, allow)) return new Response("Origin not allowed", { status: 403, headers: cors });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (url.pathname === "/api/health") return Response.json({ ok: true }, { headers: cors });
    if (url.pathname === "/api/rooms" && req.method === "POST") {
      const ip = req.headers.get("CF-Connecting-IP") ?? "unknown";
      const local = takeAll(createLimit, ip, Date.now());
      const global = env.ROOM_CREATE_LIMITER ? await env.ROOM_CREATE_LIMITER.limit({ key: ip }) : { success: true };
      if (!local.ok || !global.success)
        return Response.json({ error: "Too many rooms created. Please wait a moment." }, { status: 429, headers: { ...cors, "Retry-After": String(local.retryAfter || 60) } });
      for (let i = 0; i < 5; i++) {
        const code = makeRoomCode(() => crypto.getRandomValues(new Uint8Array(1))[0]);
        const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
        const r = await stub.fetch(`https://room/init?code=${code}`);
        if (r.ok) return Response.json({ roomCode: code }, { status: 201, headers: cors });
      }
      return Response.json({ error: "try again" }, { status: 503, headers: cors });
    }
    if (url.pathname === "/api/feedback" && req.method === "POST") {
      const raw = await req.text();
      if (raw.length > FEEDBACK_MAX_BODY) return Response.json({ error: "too large" }, { status: 413, headers: cors });
      let body: unknown;
      try {
        body = JSON.parse(raw);
      } catch {
        return Response.json({ error: "invalid JSON" }, { status: 400, headers: cors });
      }
      const ip = req.headers.get("CF-Connecting-IP") ?? "unknown";
      const r = await acceptFeedback(body, { ip, now: Date.now(), store: feedbackStore(env), limiters: fbLimits, id: randomHex(8) });
      return Response.json(r.body, { status: r.status, headers: { ...cors, ...(r.retryAfter ? { "Retry-After": String(r.retryAfter) } : {}) } });
    }
    if (url.pathname === "/api/errors" && req.method === "POST") {
      const raw = await req.text();
      if (raw.length > ERRORS_MAX_BODY) return Response.json({ error: "too large" }, { status: 413, headers: cors });
      let body: unknown;
      try {
        body = JSON.parse(raw);
      } catch {
        return Response.json({ error: "invalid JSON" }, { status: 400, headers: cors });
      }
      const ip = req.headers.get("CF-Connecting-IP") ?? "unknown";
      const r = await acceptClientError(body, { ip, now: Date.now(), store: feedbackStore(env), limiters: errLimits, id: randomHex(8) });
      return Response.json(r.body, { status: r.status, headers: { ...cors, ...(r.retryAfter ? { "Retry-After": String(r.retryAfter) } : {}) } });
    }
    if (url.pathname === "/api/errors" && req.method === "GET") {
      if (!adminAuthorized(req.headers.get("Authorization"), env.ADMIN_TOKEN)) return Response.json({ error: "unauthorized" }, { status: 401, headers: cors });
      const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") ?? 100) || 100));
      const since = Number(url.searchParams.get("since") ?? 0) || 0;
      const items = await feedbackStore(env).list({ limit, since, kind: "error" });
      return Response.json({ items }, { headers: { ...cors, "Cache-Control": "no-store" } });
    }
    if (url.pathname === "/api/feedback" && req.method === "GET") {
      if (!adminAuthorized(req.headers.get("Authorization"), env.ADMIN_TOKEN)) return Response.json({ error: "unauthorized" }, { status: 401, headers: cors });
      const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") ?? 100) || 100));
      const since = Number(url.searchParams.get("since") ?? 0) || 0;
      const items = await feedbackStore(env).list({ limit, since, kind: url.searchParams.get("kind") ?? undefined });
      return Response.json({ items }, { headers: { ...cors, "Cache-Control": "no-store" } });
    }
    const fbDel = url.pathname.match(/^\/api\/feedback\/([a-f0-9]{4,32})$/);
    if (fbDel && req.method === "DELETE") {
      if (!adminAuthorized(req.headers.get("Authorization"), env.ADMIN_TOKEN)) return Response.json({ error: "unauthorized" }, { status: 401, headers: cors });
      const removed = await feedbackStore(env).remove(fbDel[1]);
      return Response.json({ removed }, { status: removed ? 200 : 404, headers: cors });
    }
    const info = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})$/);
    if (info && isRoomCode(info[1]) && req.method === "DELETE") {
      if (!adminAuthorized(req.headers.get("Authorization"), env.ADMIN_TOKEN)) return Response.json({ error: "unauthorized" }, { status: 401, headers: cors });
      await env.ROOMS.get(env.ROOMS.idFromName(info[1])).fetch("https://room/admin-close");
      return Response.json({ closed: info[1] }, { headers: cors });
    }
    if (info && isRoomCode(info[1])) {
      const r = await env.ROOMS.get(env.ROOMS.idFromName(info[1])).fetch("https://room/info");
      return new Response(r.body, { status: r.status, headers: { ...cors, "Content-Type": "application/json" } });
    }
    const ws = url.pathname.match(/^\/ws\/([A-Z0-9]{5})$/);
    if (ws && isRoomCode(ws[1])) return env.ROOMS.get(env.ROOMS.idFromName(ws[1])).fetch(req);
    return new Response("Mysteryscapes API", { headers: cors });
  },
};
