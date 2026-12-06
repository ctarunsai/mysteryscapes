import { describe, it, expect, beforeAll, afterAll } from "vitest";
import WebSocket from "ws";
import { deduceAnswer, getRoom, MemoryProfileStore, type ClientMessage, type ClientView, type RoomId, type ServerMessage } from "@mysteryscapes/game-core";
import { startServer } from "../src/node/server";
import { MemoryFeedbackStore } from "../src/feedback";

type Srv = Awaited<ReturnType<typeof startServer>>;
let srv: Srv;
let store: MemoryProfileStore;
const fb = new MemoryFeedbackStore();
const TOKEN = "admin-token-round2-0123456789";
const base = () => `http://127.0.0.1:${srv.port}`;

class Bot {
  ws!: WebSocket;
  frames: string[] = [];
  msgs: ServerMessage[] = [];
  view: ClientView | null = null;
  playerId = "";
  token = "";
  private waiters: { pred: (m: ServerMessage) => boolean; res: (m: ServerMessage) => void }[] = [];
  constructor(public name: string, public profileId = `prof-${name}-${Math.random().toString(36).slice(2, 10)}`) {}
  open(code: string): Promise<void> {
    this.ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/${code}`);
    this.ws.on("message", (d) => {
      const raw = d.toString();
      this.frames.push(raw);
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

async function playFullRun(bots: Bot[], roomId: RoomId) {
  const [host] = bots;
  host.send({ type: "select_room", roomId });
  await host.waitView((v) => v.selectedRoom === roomId);
  for (const b of bots) b.send({ type: "set_ready", ready: true });
  await host.waitView((v) => v.players.length === bots.length && v.players.every((p) => p.ready));
  host.send({ type: "start" });
  await Promise.all(bots.map((b) => b.waitView((v) => v.phase === "playing")));
  const room = getRoom(roomId);
  for (let i = 0; i < 3; i++) {
    await Promise.all(bots.map((b) => b.waitView((v) => v.run?.puzzleIndex === i)));
    for (const b of bots) {
      for (const o of room.objects.filter((x) => x.kind === "hiding")) {
        b.send({ type: "inspect", objectId: o.id });
        await b.wait((m) => m.type === "event" && m.event.e === "inspect" && m.event.objectId === o.id);
      }
    }
    await Promise.all(bots.map((b) => b.waitView((v) => v.run?.searched.length === room.objects.filter((x) => x.kind === "hiding").length)));
    // "talking": pool what each player privately found
    const pub = bots[0].view!.run!.current!;
    const facts = bots.flatMap((b) => b.view!.myClues.map((c) => c.fact));
    for (const b of bots) {
      // every bot has only its own clues
      expect(b.view!.myClues.every((c) => c.puzzleId === pub.id)).toBe(true);
    }
    const answer = deduceAnswer(pub, facts)!;
    expect(answer).toBeTruthy();
    const submitter = bots[i % bots.length];
    submitter.send({ type: "submit", puzzleId: pub.id, answer });
    await submitter.wait((m) => m.type === "event" && m.event.e === "guess" && m.event.correct);
  }
  await Promise.all(bots.map((b) => b.waitView((v) => v.phase === "results")));
  return bots[0].view!.result!;
}

beforeAll(async () => {
  store = new MemoryProfileStore();
  srv = await startServer({ port: 0, host: "127.0.0.1", store, feedbackStore: fb, adminToken: TOKEN });
});
afterAll(async () => srv?.close());

const closeCode = (b: Bot) => new Promise<number>((res) => b.ws.once("close", (code) => res(code)));

describe("round 2 over WebSockets", () => {
  it("escape in the Conservatory sends achievements + streak and stores them on the profile", async () => {
    const code = await createRoom();
    const bots = [new Bot("Asha"), new Bot("Ravi")];
    for (const b of bots) await b.join(code);
    const ach = bots[0].wait((m) => m.type === "event" && m.event.e === "achievements", 60000);
    const r = await playFullRun(bots, "conservatory");
    expect(r.escaped).toBe(true);
    const m = (await ach) as { event: { ids: string[]; streak: number } };
    expect(m.event.ids).toContain("first_escape");
    expect(m.event.streak).toBe(1);
    const prof = await store.get(bots[0].profileId);
    expect(prof.achievements).toContain("first_escape");
    await bots[0].waitView((v) => !!v.wallet?.achievements?.includes("first_escape"));
    for (const b of bots) b.close();
  }, 90000);

  it("tutorial flag is saved on the profile", async () => {
    const code = await createRoom();
    const a = new Bot("Tut");
    await a.join(code);
    a.send({ type: "tutorial_done" });
    await a.waitView((v) => v.wallet?.tutorialDone === true);
    expect((await store.get(a.profileId)).tutorialDone).toBe(true);
    a.close();
  });

  it("safe chat, host kick (socket closed with 4005, can't rejoin) and player report (stored as feedback)", async () => {
    const code = await createRoom();
    const [h, x, y] = [new Bot("Host"), new Bot("Rude"), new Bot("Kind")];
    for (const b of [h, x, y]) await b.join(code);
    await h.waitView((v) => v.players.length === 3);
    h.send({ type: "set_chat_mode", mode: "safe" });
    await x.waitView((v) => v.chatMode === "safe");
    x.send({ type: "chat", text: "what school do you go to" });
    const err = (await x.wait((m) => m.type === "error")) as { message: string };
    expect(err.message).toMatch(/Safe chat/);
    x.send({ type: "chat", text: "my code is 4 7 2 9" });
    await h.wait((m) => m.type === "event" && m.event.e === "chat" && m.event.entry.text === "my code is 4 7 2 9");
    y.send({ type: "report", playerId: x.playerId, reason: "spamming" });
    await y.wait((m) => m.type === "event" && m.event.e === "reported");
    const rep = fb.items.find((e) => e.kind === "report");
    expect(rep?.report?.targetName).toBe("Rude");
    expect(rep?.report?.lines).toContain("my code is 4 7 2 9");
    expect(JSON.stringify(rep)).not.toContain(x.profileId);
    const kicked = x.wait((m) => m.type === "event" && m.event.e === "kicked");
    const closed = closeCode(x);
    h.send({ type: "kick", playerId: x.playerId });
    await kicked;
    expect(await closed).toBe(4005);
    await h.waitView((v) => v.players.length === 2);
    const again = new Bot("Rude", x.profileId);
    await again.open(code);
    again.send({ type: "hello", profileId: x.profileId, customization: { name: "Rude", color: "mint", body: "round", hat: "cap" } });
    const e2 = (await again.wait((m) => m.type === "error")) as { message: string };
    expect(e2.message).toMatch(/removed/);
    for (const b of [h, y]) b.close();
  });

  it("admin clean-up: DELETE feedback by id and DELETE a room", async () => {
    const id = fb.items[0]?.id;
    expect(id).toBeTruthy();
    expect((await fetch(`${base()}/api/feedback/${id}`, { method: "DELETE" })).status).toBe(401);
    expect((await fetch(`${base()}/api/feedback/${id}`, { method: "DELETE", headers: { Authorization: `Bearer ${TOKEN}` } })).status).toBe(200);
    expect(fb.items.find((e) => e.id === id)).toBeUndefined();
    const code = await createRoom();
    const a = new Bot("Probe");
    await a.join(code);
    const closed = closeCode(a);
    expect((await fetch(`${base()}/api/rooms/${code}`, { method: "DELETE" })).status).toBe(401);
    expect((await fetch(`${base()}/api/rooms/${code}`, { method: "DELETE", headers: { Authorization: `Bearer ${TOKEN}` } })).status).toBe(200);
    expect(await closed).toBe(4006);
    expect((await fetch(`${base()}/api/rooms/${code}`)).status).toBe(404);
  });
});
