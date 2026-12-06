/**
 * Cloudflare deployment (free plan): Worker routes requests, one RoomDO (Durable Object) per room code,
 * one ProfileDO per player profile for coins/cosmetics. Both are SQLite-backed (required on the free plan).
 */
import { DurableObject } from "cloudflare:workers";
import { applyPurchase, type Profile, type ProfileStore, type PurchaseResult, type RoomState, type RunRecord } from "@mysteryscapes/game-core";
import { RoomSession, isRoomCode, makeRoomCode, type Conn } from "../session";

export interface Env {
  ROOMS: DurableObjectNamespace<RoomDO>;
  PROFILES: DurableObjectNamespace<ProfileDO>;
  ALLOWED_ORIGIN?: string; // e.g. https://mysteryscapes.pages.dev ; "*" if unset
}

const cors = (env: Env) => ({
  "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
});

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
}

export class RoomDO extends DurableObject<Env> {
  private session: RoomSession | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      const code = await ctx.storage.get<string>("code");
      const snap = await ctx.storage.get<RoomState>("state");
      if (code) this.session = this.makeSession(code, snap);
    });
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
        // Snapshot so a room survives Durable Object eviction/restarts (reconnects keep working).
        onChange: (s) => void this.ctx.storage.put("state", s),
      },
      snap,
    );
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/init") {
      const code = url.searchParams.get("code")!;
      if (this.session) return new Response("exists", { status: 409 });
      await this.ctx.storage.put("code", code);
      this.session = this.makeSession(code);
      return new Response("ok");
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
    server.accept();
    const session = this.session;
    const conn: Conn = { send: (d) => server.send(d), close: (c, r) => server.close(c ?? 1000, r) };
    session.connect(conn);
    server.addEventListener("message", (ev) => void session.receive(conn, typeof ev.data === "string" ? ev.data : ""));
    const onClose = () => {
      void session.disconnect(conn);
    };
    server.addEventListener("close", onClose);
    server.addEventListener("error", onClose);
    if (!this.ticker) this.ticker = setInterval(() => this.session?.tick(), 1000);
    return new Response(null, { status: 101, webSocket: client });
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(env) });
    if (url.pathname === "/api/health") return Response.json({ ok: true }, { headers: cors(env) });
    if (url.pathname === "/api/rooms" && req.method === "POST") {
      for (let i = 0; i < 5; i++) {
        const code = makeRoomCode(() => crypto.getRandomValues(new Uint8Array(1))[0]);
        const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
        const r = await stub.fetch(`https://room/init?code=${code}`);
        if (r.ok) return Response.json({ roomCode: code }, { status: 201, headers: cors(env) });
      }
      return Response.json({ error: "try again" }, { status: 503, headers: cors(env) });
    }
    const info = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})$/);
    if (info && isRoomCode(info[1])) {
      const r = await env.ROOMS.get(env.ROOMS.idFromName(info[1])).fetch("https://room/info");
      return new Response(r.body, { status: r.status, headers: { ...cors(env), "Content-Type": "application/json" } });
    }
    const ws = url.pathname.match(/^\/ws\/([A-Z0-9]{5})$/);
    if (ws && isRoomCode(ws[1])) return env.ROOMS.get(env.ROOMS.idFromName(ws[1])).fetch(req);
    return new Response("Mysteryscapes API", { headers: cors(env) });
  },
};
