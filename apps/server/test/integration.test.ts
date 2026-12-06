import { describe, it, expect, beforeAll, afterAll } from "vitest";
import WebSocket from "ws";
import { deduceAnswer, getRoom, MemoryProfileStore, type ClientMessage, type ClientView, type ServerMessage } from "@mysteryscapes/game-core";
import { startServer } from "../src/node/server";

type Srv = Awaited<ReturnType<typeof startServer>>;
let srv: Srv;
let store: MemoryProfileStore;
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

async function playFullRun(bots: Bot[], roomId: "study" | "lighthouse") {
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
  srv = await startServer({ port: 0, host: "127.0.0.1", store });
});
afterAll(async () => srv?.close());

describe("HTTP API", () => {
  it("health, create room, room info, unknown room", async () => {
    expect(((await (await fetch(`${base()}/api/health`)).json()) as { ok: boolean }).ok).toBe(true);
    const code = await createRoom();
    expect(code).toMatch(/^[A-Z2-9]{5}$/);
    expect((await fetch(`${base()}/api/rooms/${code}`)).status).toBe(200);
    expect((await fetch(`${base()}/api/rooms/ZZZZZ`)).status).toBe(404);
    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/ZZZZZ`);
    await new Promise((res) => ws.once("error", res));
  });
});

describe.each([2, 3, 4])("full run over WebSockets with %i players", (n) => {
  it("lobby -> study -> results -> next room -> lighthouse -> results", async () => {
    const code = await createRoom();
    const bots = Array.from({ length: n }, (_, i) => new Bot(`Bot${i}`));
    for (const b of bots) await b.join(code);
    await bots[0].waitView((v) => v.players.length === n);
    expect(bots[0].view!.hostId).toBe(bots[0].playerId);

    const r1 = await playFullRun(bots, "study");
    expect(r1.escaped).toBe(true);
    expect(r1.coins).toBeGreaterThan(0);
    // coins persisted server-side for every player and visible in their wallet
    for (const b of bots) {
      expect((await store.get(b.profileId)).coins).toBe(r1.coins);
      expect(b.view!.wallet!.coins).toBe(r1.coins);
    }
    // rewarded-ad bonus once
    bots[1].send({ type: "claim_bonus" });
    await bots[1].wait((m) => m.type === "event" && m.event.e === "bonus");
    bots[0].send({ type: "next_room" });
    await Promise.all(bots.map((b) => b.waitView((v) => v.phase === "lobby")));
    expect(bots[0].view!.selectedRoom).toBe("lighthouse");
    const r2 = await playFullRun(bots, "lighthouse");
    expect(r2.escaped).toBe(true);
    expect(store.runs.filter((r) => r.roomCode === code).length).toBe(2);
    expect(store.runs.every((r) => typeof r.seed === "number" && r.generatorVersion)).toBe(true);

    // no frame ever sent to any client contained a seed, an answer key or a token of someone else
    for (const b of bots) {
      const all = b.frames.join("\n");
      expect(all).not.toMatch(/"seed"|"answer"|"holder"|"profileId"/);
      for (const r of store.runs) expect(all).not.toContain(`${r.seed}`);
      for (const o of bots) if (o !== b) expect(all).not.toContain(o.token);
    }
    bots.forEach((b) => b.close());
  }, 30_000);
});

describe("realtime extras", () => {
  it("chat, emotes and pings reach everyone; private clues reach only the owner", async () => {
    const code = await createRoom();
    const [a, b, c] = [new Bot("A"), new Bot("B"), new Bot("C")];
    for (const x of [a, b, c]) await x.join(code);
    for (const x of [a, b, c]) x.send({ type: "set_ready", ready: true });
    await a.waitView((v) => v.players.every((p) => p.ready));
    a.send({ type: "start" });
    await Promise.all([a, b, c].map((x) => x.waitView((v) => v.phase === "playing")));
    b.send({ type: "chat", text: "<img src=x onerror=alert(1)> hello" });
    const got = await c.wait((m) => m.type === "event" && m.event.e === "chat");
    expect(got.type === "event" && got.event.e === "chat" && got.event.entry.text).toContain("hello");
    a.send({ type: "emote", emote: "🎉" });
    await b.wait((m) => m.type === "event" && m.event.e === "emote");
    const objectId = getRoom(a.view!.run!.roomId).objects[0].id;
    c.send({ type: "ping", objectId });
    await a.wait((m) => m.type === "event" && m.event.e === "ping" && m.event.objectId === objectId);
    // everyone searches everything; nobody may ever receive another player's clue texts
    const objs = getRoom(a.view!.run!.roomId).objects.filter((o) => o.kind === "hiding");
    for (const x of [a, b, c]) {
      for (const o of objs) {
        x.send({ type: "inspect", objectId: o.id });
        await x.wait((m) => m.type === "event" && m.event.e === "inspect" && m.event.objectId === o.id);
      }
    }
    await Promise.all([a, b, c].map((x) => x.waitView((v) => v.run!.searched.every((s) => s.by.length === 3) && v.run!.searched.length === objs.length)));
    const holders = [a, b, c].filter((x) => x.view!.myClues.length > 0);
    expect(holders.length).toBeGreaterThanOrEqual(2);
    for (const x of [a, b, c]) {
      for (const clue of x.view!.myClues) {
        for (const y of [a, b, c]) if (y !== x) expect(y.frames.join()).not.toContain(clue.text);
      }
    }
    [a, b, c].forEach((x) => x.close());
  });

  it("a player who drops briefly reconnects with their token and keeps their seat + clues", async () => {
    const code = await createRoom();
    const [a, b] = [new Bot("A"), new Bot("B")];
    await a.join(code);
    await b.join(code);
    a.send({ type: "set_ready", ready: true });
    b.send({ type: "set_ready", ready: true });
    await a.waitView((v) => v.players.every((p) => p.ready));
    a.send({ type: "start" });
    await b.waitView((v) => v.phase === "playing");
    for (const o of getRoom(b.view!.run!.roomId).objects) {
      b.send({ type: "inspect", objectId: o.id });
      await b.wait((m) => m.type === "event" && m.event.e === "inspect" && m.event.objectId === o.id);
    }
    const before = b.view!.myClues.map((c) => c.id);
    const { playerId, token } = b;
    b.close();
    await a.waitView((v) => v.players.some((p) => p.id === playerId && !p.connected));
    const b2 = new Bot("B-again", b.profileId);
    await b2.open(code);
    b2.send({ type: "resume", playerId, token: "wrong-token" });
    await b2.wait((m) => m.type === "error" && m.code === "resume_failed");
    b2.send({ type: "resume", playerId, token });
    await b2.wait((m) => m.type === "welcome");
    const v = await b2.waitView((x) => x.phase === "playing");
    expect(v.you).toBe(playerId);
    expect(v.myClues.map((c) => c.id)).toEqual(before);
    await a.waitView((x) => x.players.every((p) => p.connected));
    a.close();
    b2.close();
  });

  it("room full at 4, joining mid-run rejected, cosmetics purchase validated by server", async () => {
    const code = await createRoom();
    const bots = [0, 1, 2, 3].map((i) => new Bot(`F${i}`));
    for (const x of bots) await x.join(code);
    const fifth = new Bot("Fifth");
    await fifth.open(code);
    fifth.send({ type: "hello", profileId: fifth.profileId, customization: { name: "5", color: "sky", body: "classic", hat: "none" } });
    const err = await fifth.wait((m) => m.type === "error");
    expect(err.type === "error" && err.message).toMatch(/full/);
    // not enough coins
    bots[0].send({ type: "buy", itemId: "hat:crown" });
    const p1 = await bots[0].wait((m) => m.type === "event" && m.event.e === "purchase");
    expect(p1.type === "event" && p1.event.e === "purchase" && p1.event.ok).toBe(false);
    await store.addCoins(bots[0].profileId, 100, "test");
    bots[0].send({ type: "buy", itemId: "hat:crown" });
    await bots[0].wait((m) => m.type === "event" && m.event.e === "purchase" && m.event.ok);
    // locked items are refused, unlocked ones accepted
    bots[1].send({ type: "set_customization", customization: { name: "Cheat", color: "gold", body: "classic", hat: "crown" } });
    const v1 = await bots[0].waitView((v) => v.players[1].customization.name === "Cheat");
    expect(v1.players[1].customization.hat).toBe("none");
    expect(v1.players[1].customization.color).toBe("sky");
    bots[0].send({ type: "set_customization", customization: { name: "King", color: "sky", body: "classic", hat: "crown" } });
    const v0 = await bots[0].waitView((v) => v.players[0].customization.name === "King");
    expect(v0.players[0].customization.hat).toBe("crown");
    expect(v0.wallet!.coins).toBe(20);
    bots.forEach((b) => b.close());
    fifth.close();
  });

  it("walking: pose streams are relayed to teammates as events (no full state), inspecting is shared", async () => {
    const code = await createRoom();
    const a = new Bot("Walker");
    const b = new Bot("Watcher");
    await a.join(code);
    await b.join(code);
    a.send({ type: "set_ready", ready: true });
    b.send({ type: "set_ready", ready: true });
    await a.waitView((v) => v.players.length === 2 && v.players.every((p) => p.ready));
    a.send({ type: "start" });
    await Promise.all([a, b].map((x) => x.waitView((v) => v.phase === "playing")));
    const me = a.view!.players.find((p) => p.id === a.playerId)!;
    const statesBefore = b.msgs.filter((m) => m.type === "state").length;
    await new Promise((r) => setTimeout(r, 120));
    a.send({ type: "pose", x: me.pos.x + 12, y: me.pos.y - 6, facing: "NE", anim: "walk" });
    const ev = await b.wait((m) => m.type === "event" && m.event.e === "pose" && m.event.playerId === a.playerId);
    if (ev.type === "event" && ev.event.e === "pose") {
      expect(ev.event.facing).toBe("NE");
      expect(ev.event.anim).toBe("walk");
      expect(Math.abs(ev.event.x - (me.pos.x + 12))).toBeLessThan(1);
    }
    await new Promise((r) => setTimeout(r, 80));
    expect(b.msgs.filter((m) => m.type === "state").length).toBe(statesBefore);
    a.send({ type: "inspecting", objectId: "desk" });
    const ins = await b.wait((m) => m.type === "event" && m.event.e === "inspecting");
    expect(ins.type === "event" && ins.event.e === "inspecting" && ins.event.objectId).toBe("desk");
    await b.waitView((v) => v.players.find((p) => p.id === a.playerId)?.inspecting === "desk");
    a.close();
    b.close();
  });

  it("malformed and oversized frames are rejected without crashing the room", async () => {
    const code = await createRoom();
    const a = new Bot("A");
    await a.join(code);
    a.ws.send("{not json");
    await a.wait((m) => m.type === "error" && m.code === "bad_json");
    a.ws.send(JSON.stringify({ type: "chat", text: "x".repeat(5000) }));
    await a.wait((m) => m.type === "error" && m.code === "too_big");
    a.send({ type: "chat", text: "still alive" });
    await a.wait((m) => m.type === "event" && m.event.e === "chat");
    a.close();
  });
  it("3D presence: pose3d streams are relayed as events without full state broadcasts", async () => {
    const code = await createRoom();
    const a = new Bot("A"), b = new Bot("B");
    await a.join(code);
    await b.join(code);
    for (const x of [a, b]) x.send({ type: "set_ready", ready: true });
    await a.waitView((v) => v.players.length === 2 && v.players.every((p) => p.ready));
    a.send({ type: "start" });
    await Promise.all([a, b].map((x) => x.waitView((v) => v.phase === "playing")));
    const statesBefore = b.msgs.filter((m) => m.type === "state").length;
    for (let i = 0; i < 5; i++) {
      a.send({ type: "pose3d", x: i * 0.1, z: 1, ry: 0.3, anim: "walk" });
      await new Promise((r) => setTimeout(r, 60));
    }
    await new Promise((r) => setTimeout(r, 150));
    const poses = b.msgs.flatMap((m) => (m.type === "event" && m.event.e === "pose3d" ? [m.event] : []));
    expect(poses.length).toBe(5);
    expect(poses.every((p) => p.playerId === a.playerId)).toBe(true);
    expect(poses[4].pose).toMatchObject({ x: 0.4, z: 1, ry: 0.3, anim: "walk" });
    expect(b.msgs.filter((m) => m.type === "state").length).toBe(statesBefore); // no state spam
    a.send({ type: "inspecting", objectId: "safe" });
    await b.wait((m) => m.type === "event" && m.event.e === "inspecting" && m.event.objectId === "safe");
    // the stored pose rides along on the next real state change (e.g. a chat-free change: a hint)
    a.send({ type: "hint" });
    const v = await b.waitView((v) => (v.run?.hints.length ?? 0) > 0);
    expect(v.players.find((p) => p.id === a.playerId)!.pose3d).toMatchObject({ x: 0.4, z: 1, anim: "walk" });
    expect(v.players.find((p) => p.id === a.playerId)!.inspecting).toBe("safe");
    a.close();
    b.close();
  });
});
