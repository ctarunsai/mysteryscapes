import { describe, it, expect } from "vitest";
import { toClientView, type RoomState, type ClientView } from "../src/index";
import { startedRoom, solveCurrentPuzzle, send } from "./helpers";

function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, out));
  return out;
}
function keys(v: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => keys(x, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { out.add(k); keys(x, out); }
  return out;
}
function numbers(v: unknown, out: number[] = []): number[] {
  if (typeof v === "number") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => numbers(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => numbers(x, out));
  return out;
}

function assertNoLeak(s: RoomState, view: ClientView, playerId: string) {
  const run = s.progress!.run;
  const k = keys(view);
  for (const banned of ["seed", "answer", "token", "profileId", "holder", "fragments", "discovered", "attempt"]) expect(k.has(banned), banned).toBe(false);
  expect(numbers(view)).not.toContain(run.seed);
  const strs = strings(view);
  const blob = strs.join("\n");
  for (const p of run.puzzles) {
    if (!s.progress!.solved.includes(p.pub.id)) expect(strs.some((x) => x.includes(p.answer)), `answer ${p.answer}`).toBe(false);
  }
  // Other players' clues never appear
  const me = s.players.find((p) => p.id === playerId)!;
  for (const f of run.puzzles.flatMap((p) => p.fragments)) {
    if (f.holder !== me.slot) expect(blob.includes(f.text), f.text).toBe(false);
  }
  // Raw JSON doesn't contain tokens either
  const json = JSON.stringify(view);
  for (const p of s.players) {
    expect(json).not.toContain(p.token);
    expect(json).not.toContain(p.profileId);
  }
}

describe("no answer/seed leakage in client-bound state", () => {
  for (const n of [2, 3, 4])
    for (const roomId of ["study", "lighthouse"] as const)
      it(`${roomId}, ${n} players, every view during a full run`, () => {
        const { s, ids, ctx } = startedRoom(n, roomId);
        for (let i = 0; i < 3; i++) {
          // views before searching, after searching, after hints
          for (const id of ids) assertNoLeak(s, toClientView(s, id, { coins: 5, unlocked: [] }, ctx.now), id);
          send(s, ids[0], { type: "hint", viaAd: false }, ctx);
          for (const id of ids) assertNoLeak(s, toClientView(s, id, null, ctx.now), id);
          const sp = s.progress!;
          solveCurrentPuzzle(s, ids, ctx);
          if (s.phase === "playing") for (const id of ids) assertNoLeak(s, toClientView(s, id, null, ctx.now), id);
          else expect(sp.solved.length).toBe(3);
        }
        expect(s.phase).toBe("results");
        const view = toClientView(s, ids[0], null, ctx.now);
        expect(view.run).toBeNull();
        expect(JSON.stringify(view)).not.toContain(String(s.progress!.run.seed));
      });
});
