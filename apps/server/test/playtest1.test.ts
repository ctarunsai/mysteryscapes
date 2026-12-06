import { describe, it, expect, beforeAll, afterAll } from "vitest";
import WebSocket from "ws";
import { deduceAnswer, getRoom, MemoryProfileStore, type ClientMessage, type ClientView, type RoomId, type ServerMessage } from "@mysteryscapes/game-core";
import { startServer } from "../src/node/server";
import { MemoryFeedbackStore } from "../src/feedback";

type Srv = Awaited<ReturnType<typeof startServer>>;
let srv: Srv;
let store: MemoryProfileStore;
const fb = new MemoryFeedbackStore();
const TOKEN = "admin-token-playtest1-0123456789";
const base = () => `http://127.0.0.1:${srv.port}`;

class Bot {
  ws!: WebSocket;
  frames: string[] = [];
  msgs: ServerMessage[] = [];
  view: ClientView | null = null;
  playerId = "";
  token = "";
  acks = 0;
  private waiters: { pred: (m: ServerMessage) => boolean; res: (m: ServerMessage) => void }[] = [];
  constructor(public name: string, public profileId = `prof-${name}-${Math.random().toString(36).slice(2, 10)}`) {}
  open(code: string): Promise<void> {
    this.ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/${code}`);
    this.ws.on("message", (d) => {
      const raw = d.toString();
      this.frames.push(raw);
      if (raw === "hb-ack") {
        this.acks++;
        return;
      }
      const m = JSON.parse(raw) as ServerMessage;
      this.msgs.push(m);
      if (m.type === "state") this.view = m.view;
      if (m.type === "welcome") {
        this.playerId = m.playerId;
        this.token = m.token;
      }
      this.waiters = this.waiters.filter((w) => (w.pred(m) ? (w.res(m), false) : true));
    });
    return new Promise((res, rej) => {
      this.ws.once("open", () => res());
      this.ws.once("error", rej);
    });
  }
  send(m: ClientMessage) {
    this.ws.send(JSON.stringify(m));
  }
  wait(pred: (m: ServerMessage) => boolean, ms = 5000): Promise<ServerMessage> {
    return new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error(`${this.name}: timeout waiting for ${pred.toString().slice(0, 140)} (last view phase=${this.view?.phase} idx=${this.view?.run?.puzzleIndex} searched=${this.view?.run?.searched.length})`)), ms);
      this.waiters.push({ pred, res: (m) => (clearTimeout(t), res(m)) });
    });
  }
  waitView(pred: (v: ClientView) => boolean, ms = 5000) {
    if (this.view && pred(this.view)) return Promise.resolve(this.view);
    return this.wait((m) => m.type === "state" && pred(m.view), ms).then((m) => (m as { view: ClientView }).view);
  }
  async join(code: string) {
    await this.open(code);
    this.send({ type: "hello", profileId: this.profileId, customization: { name: this.name, color: "mint", body: "round", hat: "cap" } });
    await this.wait((m) => m.type === "welcome");
    await this.waitView(() => true);
  }
  close() {
    this.ws.close();
  }
}

async function createRoom(): Promise<string> {
  const r = await fetch(`${base()}/api/rooms`, { method: "POST" });
  expect(r.status).toBe(201);
  return ((await r.json()) as { roomCode: string }).roomCode;
}


beforeAll(async () => {
  store = new MemoryProfileStore();
  srv = await startServer({ port: 0, host: "127.0.0.1", store, feedbackStore: fb, adminToken: TOKEN });
});
afterAll(async () => srv?.close());

async function startedPair() {
  const code = await createRoom();
  const a = new Bot("Ana"), b = new Bot("Ben");
  await a.join(code);
  await b.join(code);
  for (const x of [a, b]) x.send({ type: "set_ready", ready: true });
  await a.waitView((v) => v.players.length === 2 && v.players.every((p) => p.ready));
  a.send({ type: "start" });
  await a.waitView((v) => v.phase === "playing");
  await b.waitView((v) => v.phase === "playing");
  return { code, a, b };
}

describe("playtest 1 (server): keep-alive, away, resync, seat return", () => {
  it("answers the plain-text heartbeat without a JSON error", async () => {
    const { a } = await startedPair();
    const before = a.msgs.length;
    a.ws.send("hb");
    await new Promise((r) => setTimeout(r, 200));
    expect(a.acks).toBe(1);
    expect(a.msgs.slice(before).some((m) => m.type === "error")).toBe(false);
  });
  it("away presence reaches the teammate, who keeps seeing the player", async () => {
    const { a, b } = await startedPair();
    b.send({ type: "presence", away: true });
    const v = await a.waitView((v) => v.players.some((p) => p.id === b.playerId && p.away));
    expect(v.players.find((p) => p.id === b.playerId)).toMatchObject({ left: false, connected: true, away: true });
    b.send({ type: "presence", away: false });
    await a.waitView((v) => v.players.some((p) => p.id === b.playerId && !p.away));
  });
  it("sync returns this player's own fresh view (with their clue count)", async () => {
    const { b } = await startedPair();
    const n = b.msgs.length;
    b.send({ type: "sync" });
    const m = await b.wait((m) => m.type === "state" && b.msgs.length > n);
    const v = (m as { view: ClientView }).view;
    expect(v.you).toBe(b.playerId);
    expect(v.run?.myClueCount?.total).toBeGreaterThanOrEqual(0);
  });
  it("a socket that drops shows the player as away (not gone), and resume brings them back", async () => {
    const { code, a, b } = await startedPair();
    b.ws.terminate();
    const v = await a.waitView((v) => v.players.some((p) => p.id === b.playerId && !p.connected));
    expect(v.players.find((p) => p.id === b.playerId)).toMatchObject({ left: false, away: true });
    const b2 = new Bot("Ben", b.profileId);
    await b2.open(code);
    b2.send({ type: "resume", playerId: b.playerId, token: b.token });
    await b2.wait((m) => m.type === "welcome");
    await a.waitView((v) => v.players.some((p) => p.id === b.playerId && p.connected && !p.away));
  });
});
