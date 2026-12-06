import {
  createRoom, addPlayer, handleMessage, toClientView, deduceAnswer, getRoom,
  type RoomState, type Ctx, type ClientMessage, type Reply, type ClientView,
} from "../src/index";

export function makeCtx(start = 1_700_000_000_000) {
  let now = start;
  let r = 12345;
  const ctx: Ctx & { advance(ms: number): void } = {
    get now() { return now; },
    random: () => {
      r = (r * 1103515245 + 12345) & 0x7fffffff;
      return r / 0x80000000;
    },
    advance(ms: number) { now += ms; },
  };
  return ctx;
}

export function lobbyWith(n: number, ctx = makeCtx()): { s: RoomState; ids: string[]; ctx: ReturnType<typeof makeCtx> } {
  const s = createRoom("ABCDE", ctx.now);
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = `pl${i}`;
    addPlayer(s, { id, token: `tok${i}`, profileId: `profile-${i}-xyz`, customization: { name: `P${i}`, color: "sky", body: "classic", hat: "none" } }, ctx.now);
    ids.push(id);
  }
  return { s, ids, ctx };
}

export function send(s: RoomState, id: string, msg: ClientMessage, ctx: Ctx): Reply {
  return handleMessage(s, id, msg, ctx);
}

export function startedRoom(n: number, roomId: "study" | "lighthouse" = "study") {
  const t = lobbyWith(n);
  send(t.s, t.ids[0], { type: "select_room", roomId }, t.ctx);
  for (const id of t.ids) send(t.s, id, { type: "set_ready", ready: true }, t.ctx);
  const r = send(t.s, t.ids[0], { type: "start" }, t.ctx);
  if (!r.ok) throw new Error(r.error);
  return t;
}

/** Every player searches every hiding spot, then the team pools what they found (like talking) and answers. */
export function solveCurrentPuzzle(s: RoomState, ids: string[], ctx: ReturnType<typeof makeCtx>): Reply {
  const room = getRoom(s.progress!.run.roomId);
  for (const id of ids) {
    for (const o of room.objects.filter((x) => x.kind === "hiding")) send(s, id, { type: "inspect", objectId: o.id }, ctx);
  }
  const views: ClientView[] = ids.map((id) => toClientView(s, id, null, ctx.now));
  const pub = views[0].run!.current!;
  const facts = views.flatMap((v) => v.myClues.filter((c) => c.puzzleId === pub.id).map((c) => c.fact));
  const answer = deduceAnswer(pub, facts);
  if (!answer) throw new Error("team could not deduce answer");
  const formatted = answer;
  ctx.advance(1000);
  return send(s, ids[ctx.now % ids.length === 0 ? 0 : 1 % ids.length], { type: "submit", puzzleId: pub.id, answer: formatted }, ctx);
}
