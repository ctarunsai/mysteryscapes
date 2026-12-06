import { describe, it, expect } from "vitest";
import {
  AD_RULES,
  LOCKOUT_MAX_MS,
  PROTOCOL_VERSION,
  ROOMS,
  canShowInterstitial,
  checkRun,
  computeAwards,
  dailyKey,
  dailyLabel,
  dailyRoomId,
  dailySeed,
  formatShareText,
  generateValidRun,
  lockoutMs,
  symbolName,
  toClientView,
} from "../src/index";
import { lobbyWith, send, solveCurrentPuzzle, startedRoom } from "./helpers";

const DAY = Date.UTC(2026, 11, 6, 9, 30);

describe("protocol v2", () => {
  it("is bumped once per round (v3 = round 2)", () => expect(PROTOCOL_VERSION).toBe(3));
});

describe("Daily Case", () => {
  it("keys on the UTC date", () => {
    expect(dailyKey(DAY)).toBe("2026-12-06");
    expect(dailyKey(Date.UTC(2026, 11, 6, 23, 59))).toBe("2026-12-06");
    expect(dailyLabel("2026-12-06")).toBe("6 Dec");
  });
  it("same key + team size gives the identical, valid run", () => {
    for (const n of [2, 3, 4]) {
      const key = "2026-12-06";
      const a = generateValidRun(dailySeed(key, n), n, dailyRoomId(key)).run;
      const b = generateValidRun(dailySeed(key, n), n, dailyRoomId(key)).run;
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      expect(checkRun(a).ok).toBe(true);
    }
    expect(dailySeed("2026-12-06", 2)).not.toBe(dailySeed("2026-12-06", 3));
    expect(dailySeed("2026-12-06", 2)).not.toBe(dailySeed("2026-12-07", 2));
  });
  it("two different teams starting the daily on the same day get the same case (server clock only)", () => {
    const runs = [1, 2].map((k) => {
      const t = lobbyWith(3);
      t.ctx.advance(DAY - t.ctx.now + k * 60_000);
      // a different entropy stream per team must not matter
      for (let i = 0; i < k * 7; i++) t.ctx.random();
      send(t.s, t.ids[0], { type: "select_room", roomId: "daily" }, t.ctx);
      for (const id of t.ids) send(t.s, id, { type: "set_ready", ready: true }, t.ctx);
      expect(send(t.s, t.ids[0], { type: "start" }, t.ctx).ok).toBe(true);
      const v = toClientView(t.s, t.ids[1], null, t.ctx.now);
      expect(v.run?.daily?.key).toBe("2026-12-06");
      return t.s.progress!;
    });
    expect(runs[0].run.seed).toBe(runs[1].run.seed);
    expect(runs[0].run.roomId).toBe(runs[1].run.roomId);
    expect(runs[0].runId).not.toBe(runs[1].runId);
  });
  it("lobby view announces today's case", () => {
    const t = lobbyWith(2);
    const v = toClientView(t.s, t.ids[0], null, DAY);
    expect(v.daily).toEqual({
      key: "2026-12-06",
      roomId: dailyRoomId("2026-12-06"),
    });
  });
});

describe("wrong-guess lockout", () => {
  it("escalates 0,0,0 then 5,10,20,40,60,60 s", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => lockoutMs(n) / 1000)).toEqual([0, 0, 5, 10, 20, 40, 60, 60, 60]);
    expect(lockoutMs(50)).toBe(LOCKOUT_MAX_MS);
  });
  it("locks the device for the whole team and resets on the next puzzle", () => {
    const { s, ids, ctx } = startedRoom(2);
    const pid = s.progress!.run.puzzles[0].pub.id;
    for (let i = 0; i < 3; i++) {
      ctx.advance(1000);
      expect(send(s, ids[i % 2], { type: "submit", puzzleId: pid, answer: "zzzz" }, ctx).ok).toBe(true);
    }
    const v = toClientView(s, ids[1], null, ctx.now);
    expect(v.run!.lockedUntil).toBe(ctx.now + 5000);
    expect(v.run!.strikes).toBe(3);
    ctx.advance(1000);
    const r = send(s, ids[1], { type: "submit", puzzleId: pid, answer: "zzzz" }, ctx);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Locked for 4 s/);
    ctx.advance(5000);
    expect(s.progress!.wrongGuesses).toBe(3); // the penalty still applies per wrong code, a rejected lock does not add one
    expect(solveCurrentPuzzle(s, ids, ctx).ok).toBe(true);
    expect(toClientView(s, ids[0], null, ctx.now).run!.lockedUntil).toBeUndefined();
  });
  it("emits a lockout event so every client shows the same countdown", () => {
    const { s, ids, ctx } = startedRoom(2);
    const pid = s.progress!.run.puzzles[0].pub.id;
    let last;
    for (let i = 0; i < 3; i++) {
      ctx.advance(1000);
      last = send(s, ids[0], { type: "submit", puzzleId: pid, answer: "zzzz" }, ctx);
    }
    expect(last!.events.some((e) => e.to === "all" && e.event.e === "lockout")).toBe(true);
  });
  it("a scripted brute force of a 3-digit lock can no longer finish in under 10 minutes", () => {
    // best case for the attacker: the code is the last one tried, guesses as fast as both the cooldown and lock allow
    let t = 0;
    let strikes = 0;
    for (let code = 0; code < 999; code++) {
      strikes++;
      t += Math.max(800, lockoutMs(strikes));
    }
    expect(t).toBeGreaterThan(10 * 60_000);
    expect(t / 60_000).toBeGreaterThan(500); // ~ 16 hours
  });
});

describe("results v2: awards, epilogue, share summary", () => {
  function finish(n: number) {
    const t = startedRoom(n);
    send(t.s, t.ids[0], { type: "chat", text: "hello team" }, t.ctx);
    send(t.s, t.ids[1], { type: "emote", emote: t.ctx && "👍" }, t.ctx);
    t.ctx.advance(1000);
    send(t.s, t.ids[0], { type: "hint" }, t.ctx);
    for (let i = 0; i < 3; i++) solveCurrentPuzzle(t.s, t.ids, t.ctx);
    return t;
  }
  it("epilogue is absent from every playing-phase view and present on results", () => {
    const { s, ids, ctx } = startedRoom(3);
    for (let i = 0; i < 3; i++) {
      for (const id of ids) {
        const v = toClientView(s, id, null, ctx.now);
        expect(JSON.stringify(v)).not.toContain("epilogue");
        for (const line of ROOMS.study.stories.flatMap((st) => st.epilogue)) expect(JSON.stringify(v)).not.toContain(line);
      }
      solveCurrentPuzzle(s, ids, ctx);
    }
    const v = toClientView(s, ids[0], null, ctx.now);
    expect(v.phase).toBe("results");
    expect(v.result!.epilogue!.length).toBeGreaterThanOrEqual(3);
    expect(ROOMS.study.stories.find((st) => st.id === v.result!.storyId)!.epilogue).toEqual(v.result!.epilogue);
  });
  it("every story has a 3-5 line epilogue", () => {
    for (const r of Object.values(ROOMS))
      for (const st of r.stories) expect(st.epilogue.length >= 3 && st.epilogue.length <= 5).toBe(true);
  });
  it("results carry per-lock summary, awards and team size", () => {
    for (const n of [2, 3, 4]) {
      const { s, ids, ctx } = finish(n);
      const r = toClientView(s, ids[0], null, ctx.now).result!;
      expect(r.puzzles).toHaveLength(3);
      expect(r.puzzles![0].hinted).toBe(true);
      expect(r.players).toBe(n);
      const who = r.awards!.map((a) => a.playerId);
      expect(new Set(who).size).toBe(who.length);
      expect(r.awards!.length).toBe(Math.min(4, n));
    }
  });
});

describe("computeAwards", () => {
  const base = {
    searches: 0,
    clues: 0,
    correctGuesses: 0,
    messages: 0,
    pings: 0,
    emotes: 0,
  };
  it("is deterministic, positive-only, one per player, ties by slot", () => {
    const ps = [
      { playerId: "b", slot: 1, ...base, searches: 5, correctGuesses: 2 },
      { playerId: "a", slot: 0, ...base, searches: 5, correctGuesses: 2 },
    ];
    const a1 = computeAwards(ps);
    expect(a1).toEqual(computeAwards([...ps].reverse()));
    expect(a1.map((a) => [a.playerId, a.awardId])).toEqual([
      ["a", "code_whisperer"],
      ["b", "master_searcher"],
    ]);
  });
  it("never leaves a player out (up to the cap) even with zero counters", () => {
    const a = computeAwards([
      { playerId: "x", slot: 0, ...base },
      { playerId: "y", slot: 1, ...base },
    ]);
    expect(a.map((x) => x.playerId)).toEqual(["x", "y"]);
    expect(a.every((x) => !/wrong|worst|least|slow/i.test(x.title + x.line))).toBe(true);
  });
});

describe("formatShareText", () => {
  it("is spoiler-free and shows one emoji per lock", () => {
    const t = formatShareText({
      roomId: "study",
      stars: 3,
      elapsedSeconds: 462,
      hintsUsed: 0,
      players: 4,
      dailyKey: "2026-12-06",
      puzzles: [
        { wrong: 0, hinted: false },
        { wrong: 0, hinted: true },
        { wrong: 2, hinted: false },
      ],
    });
    expect(t).toBe("Mysteryscapes: The Study (Daily 6 Dec) ⭐⭐⭐ 07:42 | 0 hints | 4 players\n🔍🔓🟡🔴🚪 https://mysteryscapes.pages.dev");
  });
});

describe("ad pacing guard", () => {
  it("no interstitial in a new profile's first 2 rooms, then at most one per 5 minutes", () => {
    expect(canShowInterstitial({ roomsFinished: 0, lastInterstitialAt: 0 }, DAY)).toBe(false);
    expect(canShowInterstitial({ roomsFinished: 1, lastInterstitialAt: 0 }, DAY)).toBe(false);
    expect(canShowInterstitial({ roomsFinished: 2, lastInterstitialAt: 0 }, DAY)).toBe(true);
    expect(canShowInterstitial({ roomsFinished: 5, lastInterstitialAt: DAY - 60_000 }, DAY)).toBe(false);
    expect(
      canShowInterstitial(
        {
          roomsFinished: 5,
          lastInterstitialAt: DAY - AD_RULES.MIN_INTERSTITIAL_GAP_MS,
        },
        DAY,
      ),
    ).toBe(true);
  });
});

describe("notebook labels", () => {
  it("own clues carry the device label and survive into later puzzles; never other players' clues", () => {
    const { s, ids, ctx } = startedRoom(2);
    solveCurrentPuzzle(s, ids, ctx);
    const v = toClientView(s, ids[0], null, ctx.now);
    expect(v.myClues.every((c) => c.puzzleIndex === 1)).toBe(true);
    const old = (v.notebook ?? []).filter((c) => c.puzzleIndex === 0);
    expect(old.length).toBeGreaterThan(0);
    const dev = s.progress!.run.puzzles[0].pub.objectId;
    expect(old[0].puzzleLabel).toBe(ROOMS.study.objects.find((o) => o.id === dev)!.label);
    const mine = s
      .progress!.run.puzzles.flatMap((p) => p.fragments)
      .filter((f) => f.holder !== s.players[0].slot)
      .map((f) => f.text);
    for (const c of [...v.myClues, ...(v.notebook ?? [])]) expect(mine).not.toContain(c.text);
  });
});

describe("symbol palettes are never colour-only", () => {
  it("every palette glyph is a distinct shape with a unique text name within its room", () => {
    for (const r of Object.values(ROOMS)) {
      const pal = r.skin.symbol_match.palette;
      expect(new Set(pal).size).toBe(pal.length);
      const names = pal.map((g) => symbolName(g));
      for (const [i, n] of names.entries()) expect(n, pal[i]).not.toBe(pal[i]);
      expect(new Set(names).size).toBe(names.length);
    }
  });
});
