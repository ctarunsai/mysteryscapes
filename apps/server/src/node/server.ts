import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes, randomInt } from "node:crypto";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import type { AddressInfo } from "node:net";
import { MemoryProfileStore, reportToFeedback, type ProfileStore } from "@mysteryscapes/game-core";
import { RoomSession, isRoomCode, makeRoomCode, type Conn } from "../session";
import { corsOrigin, originAllowed, parseAllowedOrigins, roomCreationLimiters, takeAll } from "../security";
import { FEEDBACK_MAX_BODY, MemoryFeedbackStore, acceptFeedback, adminAuthorized, feedbackLimiters, type FeedbackStore } from "../feedback";
import { ERRORS_MAX_BODY, acceptClientError, errorLimiters } from "../errors";

export interface ServerOptions {
  port?: number;
  host?: string;
  store?: ProfileStore;
  clientDist?: string | null; // serve the built client from here (single-port "npm start")
  log?: (msg: string, data?: unknown) => void;
  roomIdleMs?: number;
  /** "*" (default) or comma-separated list of allowed browser origins (also checked on WebSocket upgrades). */
  allowedOrigin?: string;
  /** Cap on simultaneously open rooms (protects the free tier from abuse). */
  maxRooms?: number;
  /** Trust X-Forwarded-For / CF-Connecting-IP for rate limiting (only behind a proxy you control). */
  trustProxy?: boolean;
  /** [per minute, per hour] room creations per client IP. Defaults from env or 20/120. */
  roomCreateLimits?: [number, number];
  /** Where POST /api/feedback goes (default: in memory; main.ts uses data/feedback.jsonl). */
  feedbackStore?: FeedbackStore;
  /** Bearer token for GET /api/feedback (env ADMIN_TOKEN). Unset = admin endpoint disabled. */
  adminToken?: string;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png",
  ".svg": "image/svg+xml", ".json": "application/json", ".ico": "image/x-icon", ".woff2": "font/woff2",
};

export async function startServer(opts: ServerOptions = {}) {
  const store = opts.store ?? new MemoryProfileStore();
  const log = opts.log ?? (() => {});
  const rooms = new Map<string, RoomSession>();
  const idleMs = opts.roomIdleMs ?? 15 * 60_000;
  const allowed = parseAllowedOrigins(opts.allowedOrigin ?? process.env.ALLOWED_ORIGIN);
  const maxRooms = opts.maxRooms ?? Number(process.env.MAX_ROOMS ?? 500);
  const createLimit = roomCreationLimiters(...(opts.roomCreateLimits ?? [Number(process.env.ROOM_CREATE_PER_MIN ?? 20), Number(process.env.ROOM_CREATE_PER_HOUR ?? 120)]));
  const clientKey = (req: IncomingMessage) => {
    const fwd = opts.trustProxy ? String(req.headers["cf-connecting-ip"] ?? req.headers["x-forwarded-for"] ?? "").split(",")[0].trim() : "";
    return fwd || req.socket.remoteAddress || "unknown";
  };
  const feedbackStore = opts.feedbackStore ?? new MemoryFeedbackStore();
  const fbLimits = feedbackLimiters();
  const errLimits = errorLimiters();
  const adminToken = opts.adminToken ?? process.env.ADMIN_TOKEN;
  const readBody = (req: IncomingMessage, max: number) =>
    new Promise<string | null>((done) => {
      let size = 0;
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => {
        size += c.length;
        if (size <= max) chunks.push(c); // keep draining an oversize body so we can still answer 413
      });
      req.on("end", () => done(size > max ? null : Buffer.concat(chunks).toString("utf8")));
      req.on("error", () => done(null));
    });
  const selfOrigin = (req: IncomingMessage) => `http://${req.headers.host ?? ""}`;

  const newSession = (code: string) =>
    new RoomSession(code, {
      store,
      now: () => Date.now(),
      randomHex: (n) => randomBytes(n).toString("hex"),
      random: () => randomInt(0, 2 ** 48 - 1) / 2 ** 48,
      log,
      report: (r) => feedbackStore.add(reportToFeedback(r, randomBytes(8).toString("hex"))),
    });

  const json = (res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) => {
    res.writeHead(status, { "Content-Type": "application/json", "Access-Control-Allow-Origin": corsOrigin(allowed, (res.req as IncomingMessage | undefined)?.headers.origin), Vary: "Origin", "Cache-Control": "no-store", ...extra });
    res.end(JSON.stringify(body));
  };

  const serveStatic = (req: IncomingMessage, res: ServerResponse): boolean => {
    if (!opts.clientDist || !existsSync(opts.clientDist)) return false;
    const root = resolve(opts.clientDist);
    const url = decodeURIComponent((req.url ?? "/").split("?")[0]);
    let file = normalize(join(root, url));
    if (!file.startsWith(root)) return false;
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, "index.html"); // SPA fallback (invite links)
    if (!existsSync(file)) return false;
    res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
    return true;
  };

  const http = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const reqOrigin = req.headers.origin;
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "Access-Control-Allow-Origin": corsOrigin(allowed, reqOrigin), Vary: "Origin", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization" });
      return res.end();
    }
    if (url.pathname === "/api/health") return json(res, 200, { ok: true, rooms: rooms.size });
    if (url.pathname === "/api/rooms" && req.method === "POST") {
      if (!originAllowed(allowed, req.headers.origin, selfOrigin(req)) && req.headers.origin) return json(res, 403, { error: "origin not allowed" });
      const rl = takeAll(createLimit, clientKey(req), Date.now());
      if (!rl.ok) return json(res, 429, { error: "Too many rooms created. Please wait a moment." }, { "Retry-After": String(rl.retryAfter) });
      if (rooms.size >= maxRooms) return json(res, 503, { error: "The game is very busy right now. Please try again in a few minutes." });
      let code = makeRoomCode(() => randomInt(0, 256));
      while (rooms.has(code)) code = makeRoomCode(() => randomInt(0, 256));
      rooms.set(code, newSession(code));
      log("room created", code);
      return json(res, 201, { roomCode: code });
    }
    if (url.pathname === "/api/feedback" && req.method === "POST") {
      if (!originAllowed(allowed, req.headers.origin, selfOrigin(req)) && req.headers.origin) return json(res, 403, { error: "origin not allowed" });
      void readBody(req, FEEDBACK_MAX_BODY).then(async (raw) => {
        if (raw === null) return json(res, 413, { error: "too large" });
        let body: unknown;
        try {
          body = JSON.parse(raw);
        } catch {
          return json(res, 400, { error: "invalid JSON" });
        }
        const r = await acceptFeedback(body, { ip: clientKey(req), now: Date.now(), store: feedbackStore, limiters: fbLimits, id: randomBytes(8).toString("hex") });
        json(res, r.status, r.body, r.retryAfter ? { "Retry-After": String(r.retryAfter) } : {});
      });
      return;
    }
    if (url.pathname === "/api/errors" && req.method === "POST") {
      if (!originAllowed(allowed, req.headers.origin, selfOrigin(req)) && req.headers.origin) return json(res, 403, { error: "origin not allowed" });
      void readBody(req, ERRORS_MAX_BODY).then(async (raw) => {
        if (raw === null) return json(res, 413, { error: "too large" });
        let body: unknown;
        try {
          body = JSON.parse(raw);
        } catch {
          return json(res, 400, { error: "invalid JSON" });
        }
        const r = await acceptClientError(body, { ip: clientKey(req), now: Date.now(), store: feedbackStore, limiters: errLimits, id: randomBytes(8).toString("hex") });
        json(res, r.status, r.body, r.retryAfter ? { "Retry-After": String(r.retryAfter) } : {});
      });
      return;
    }
    if (url.pathname === "/api/errors" && req.method === "GET") {
      if (!adminAuthorized(req.headers.authorization, adminToken)) return json(res, 401, { error: "unauthorized" });
      const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") ?? 100) || 100));
      const since = Number(url.searchParams.get("since") ?? 0) || undefined;
      return void feedbackStore.list({ limit, since, kind: "error" }).then((items) => json(res, 200, { items }));
    }
    if (url.pathname === "/api/feedback" && req.method === "GET") {
      if (!adminAuthorized(req.headers.authorization, adminToken)) return json(res, 401, { error: "unauthorized" });
      const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") ?? 100) || 100));
      const since = Number(url.searchParams.get("since") ?? 0) || undefined;
      return void feedbackStore.list({ limit, since, kind: url.searchParams.get("kind") ?? undefined }).then((items) => json(res, 200, { items }));
    }
    const fbDel = url.pathname.match(/^\/api\/feedback\/([a-f0-9]{4,32})$/);
    if (fbDel && req.method === "DELETE") {
      if (!adminAuthorized(req.headers.authorization, adminToken)) return json(res, 401, { error: "unauthorized" });
      return void feedbackStore.remove(fbDel[1]).then((removed) => json(res, removed ? 200 : 404, { removed }));
    }
    const m = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})$/);
    if (m && req.method === "DELETE") {
      if (!adminAuthorized(req.headers.authorization, adminToken)) return json(res, 401, { error: "unauthorized" });
      const s = rooms.get(m[1]);
      if (s) {
        s.closeAll(4006, "room closed by admin");
        rooms.delete(m[1]);
      }
      return json(res, 200, { closed: m[1], existed: !!s });
    }
    if (m && req.method === "GET") {
      const s = rooms.get(m[1]);
      return s ? json(res, 200, { exists: true, phase: s.state.phase, players: s.state.players.filter((p) => !p.left).length }) : json(res, 404, { exists: false });
    }
    if (url.pathname.startsWith("/api/")) return json(res, 404, { error: "not found" });
    if (serveStatic(req, res)) return;
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Mysteryscapes server. Build the client (npm run build) to serve it from here, or use the Vite dev server.");
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 8192 });
  http.on("upgrade", (req, socket, head) => {
    if (!originAllowed(allowed, req.headers.origin, selfOrigin(req))) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      log("ws origin refused", req.headers.origin);
      return;
    }
    const m = (req.url ?? "").match(/^\/ws\/([A-Z0-9]{5})(?:\?.*)?$/);
    const session = m && isRoomCode(m[1]) ? rooms.get(m[1]) : undefined;
    if (!session) {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
      const conn: Conn = { send: (d) => ws.readyState === ws.OPEN && ws.send(d), close: (c, r) => ws.close(c, r) };
      session.connect(conn);
      let alive = true;
      ws.on("pong", () => (alive = true));
      const hb = setInterval(() => {
        if (!alive) return ws.terminate();
        alive = false;
        ws.ping();
      }, 15_000);
      ws.on("message", (data) => void session.receive(conn, data.toString()));
      ws.on("close", () => {
        clearInterval(hb);
        void session.disconnect(conn);
      });
      ws.on("error", () => ws.terminate());
    });
  });

  const ticker = setInterval(() => {
    const now = Date.now();
    for (const [code, s] of rooms) {
      s.tick();
      if (s.connectionCount === 0 && now - s.lastActivity > idleMs) {
        rooms.delete(code);
        log("room closed (idle)", code);
      }
    }
  }, 1000);

  await new Promise<void>((r) => http.listen(opts.port ?? 8787, opts.host ?? "0.0.0.0", r));
  const port = (http.address() as AddressInfo).port;
  return {
    port,
    rooms,
    store,
    async close() {
      clearInterval(ticker);
      for (const c of wss.clients) c.terminate();
      wss.close();
      await new Promise<void>((r) => http.close(() => r()));
    },
  };
}
