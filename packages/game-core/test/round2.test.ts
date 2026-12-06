import { describe, it, expect } from "vitest";
import {
  ACHIEVEMENTS, MemoryProfileStore, ROOM_IDS, addPlayer, applyEscape, checkRun, currentStreak, filterText, generateValidRun, getTemplate,
  isCleanName, isSafeChatText, normalizeColors, normalizeGrid, normalizeAnswer, sanitizeCustomization, toClientView, getFloorPlan, isWalkable, getRoom,
  type EscapeInfo,
} from "../src/index";
import { lobbyWith, send, startedRoom, solveCurrentPuzzle } from "./helpers";

describe("Seed Tray (grid_cells)", () => {
  const t = getTemplate("grid_cells");
  const input = { type: "grid" as const, rows: 4, cols: 4 };
  it("normalises answers and rejects invalid grids", () => {
    expect(normalizeGrid("3:2, 0:1,1:3,2:0")).toBe("0:1,1:3,2:0,3:2");
    expect(normalizeGrid("0:1,1:1,2:0,3:2")).toBe(""); // column used twice
    expect(normalizeGrid("0:1,1:3,2:0")).toBe(""); // a row missing
    expect(normalizeAnswer("grid_cells", "1:3,0:1,3:2,2:0")).toBe("0:1,1:3,2:0,3:2");
  });
  it("solver: no clues leaves all 24 layouts; generated clue sets are unique and every clue matters", () => {
    expect(t.candidates(input, [], 30).length).toBe(24);
    for (let seed = 0; seed < 200; seed++) {
      const r = generateValidRun(seed * 31 + 7, 2 + (seed % 3), "conservatory").run;
      for (const p of r.puzzles.filter((x) => x.pub.kind === "grid_cells")) {
        const facts = p.fragments.map((f) => f.fact);
        expect(t.candidates(p.pub.input, facts, 2)).toEqual([p.answer]);
        expect(facts.filter((f) => f.k === "cell").length).toBeLessThanOrEqual(1);
      }
    }
  });
  it("clue text is readable", () => {
    const room = getRoom("conservatory");
    expect(t.describe({ k: "grid_left", a: 0, b: 2 }, room)).toMatch(/row 1 .* left of .* row 3/);
    expect(t.describe({ k: "no_cell", r: 1, c: 3 }, room)).toBe("Leave row 2, column D empty.");
  });
});

describe("Dye Bench (color_mix)", () => {
  const t = getTemplate("color_mix");
  it("normalises colour answers", () => {
    expect(normalizeColors(" teal, Gold ,crimson,TEAL")).toBe("TEAL,GOLD,CRIMSON,TEAL");
    expect(normalizeAnswer("color_mix", "teal,gold,crimson,teal")).toBe("TEAL,GOLD,CRIMSON,TEAL");
  });
  it("needs both a recipe and the chart line for every vial", () => {
    for (let seed = 0; seed < 200; seed++) {
      const r = generateValidRun(seed * 17 + 3, 2 + (seed % 3), "conservatory").run;
      for (const p of r.puzzles.filter((x) => x.pub.kind === "color_mix")) {
        const facts = p.fragments.map((f) => f.fact);
        expect(t.candidates(p.pub.input, facts, 2)).toEqual([p.answer]);
        expect(t.candidates(p.pub.input, facts.filter((f) => f.k === "recipe"), 3).length).toBe(3);
        expect(t.candidates(p.pub.input, facts.filter((f) => f.k === "mix"), 3).length).toBe(3);
        // pigments are invented, so real-world colour knowledge can't shortcut the chart
        for (const f of facts) if (f.k === "recipe") expect(getRoom("conservatory").skin.color_mix!.pigments).toContain(f.a);
      }
    }
  });
});

describe("The Moonlit Conservatory", () => {
  it("is a real room: 300 runs across 2-4 players pass the solvability + co-op check, rarely falling back", () => {
    let fallbacks = 0;
    for (let seed = 0; seed < 300; seed++) {
      const pc = 2 + (seed % 3);
      const { run } = generateValidRun(seed * 7919 + 1, pc, "conservatory");
      if (run.fallback) fallbacks++;
      const c = checkRun(run);
      expect(c.errors).toEqual([]);
      expect(c.solvable && c.coop).toBe(true);
    }
    expect(fallbacks).toBeLessThan(3);
  });
  it("floor plan: spawns and every approach point are walkable; every object has one", () => {
    const plan = getFloorPlan("conservatory")!;
    for (const s of plan.spawn) expect(isWalkable(plan, s), JSON.stringify(s)).toBe(true);
    for (const o of getRoom("conservatory").objects) {
      const a = plan.approach[o.id];
      expect(a, o.id).toBeTruthy();
      expect(isWalkable(plan, a), o.id).toBe(true);
    }
  });
  it("full 3-player escape through the room", () => {
    const { s, ids, ctx } = startedRoom(3, "conservatory");
    for (let i = 0; i < 3; i++) expect(solveCurrentPuzzle(s, ids, ctx).ok).toBe(true);
    expect(s.phase).toBe("results");
    expect(s.result!.epilogue!.length).toBeGreaterThan(2);
  });
  it("existing rooms are unchanged in shape (new kinds only in the new room's pool)", () => {
    for (const id of ROOM_IDS.filter((r) => r !== "conservatory")) {
      expect(getRoom(id).pool).not.toContain("grid_cells");
      expect(getRoom(id).pool).not.toContain("color_mix");
    }
  });
});

describe("family-safe text filter", () => {
  it("masks profanity, including leetspeak, repeats and spaced letters", () => {
    expect(filterText("what the fuck").text).toBe("what the ★★★★");
    expect(filterText("sh1iiit happens").flagged).toBe(true);
    expect(filterText("f u c k this").flagged).toBe(true);
    expect(filterText("you are a b!tch").flagged).toBe(true);
    expect(filterText("chutiya").flagged).toBe(true);
    expect(filterText("lanja").flagged).toBe(true);
  });
  it("leaves innocent words and game codes alone", () => {
    for (const ok of ["the class passed the grass", "Scunthorpe", "assassin's creed", "code is 4729", "key SEA, message QWERTY", "row 2 column B", "I've got a number!"])
      expect(filterText(ok), ok).toEqual({ text: ok, flagged: false, reasons: [] });
  });
  it("removes links, emails, phone numbers and handles", () => {
    expect(filterText("add me insta @cool_kid99").text).toBe("add me insta [removed]");
    expect(filterText("mail me at kid@example.com").text).toBe("mail me at [removed]");
    expect(filterText("call 98480 22338").text).toBe("call [removed]");
    expect(filterText("go to www.evil.com now").text).toBe("go to [removed] now");
    expect(filterText("join discord.gg/abc").flagged).toBe(true);
  });
  it("names: rude names become Player", () => {
    expect(isCleanName("Asha")).toBe(true);
    expect(sanitizeCustomization({ name: "fuckface" }, []).name).toBe("Player");
    expect(sanitizeCustomization({ name: "Ravi" }, []).name).toBe("Ravi");
  });
});

describe("Safe chat (host switch)", () => {
  it("allows game talk, blocks free text", () => {
    for (const ok of ["I've got a number!", "my digit is 7", "key is SEA", "row 2 column B", "B3", "the moonpetal and ashroot make teal", "look at the birdcage", "▲ ● ★", "QXZPRT"])
      expect(isSafeChatText(ok, "conservatory"), ok).toBe(true);
    for (const bad of ["whats your address", "what school do you go to", "add me on snapchat"]) expect(isSafeChatText(bad, "conservatory"), bad).toBe(false);
  });
  it("only the host switches it; the server enforces it; profanity is masked in both modes", () => {
    const { s, ids, ctx } = lobbyWith(2);
    expect(send(s, ids[1], { type: "set_chat_mode", mode: "safe" }, ctx).ok).toBe(false);
    expect(send(s, ids[0], { type: "set_chat_mode", mode: "safe" }, ctx).ok).toBe(true);
    expect(toClientView(s, ids[1], null, ctx.now).chatMode).toBe("safe");
    expect(send(s, ids[1], { type: "chat", text: "what school do you go to" }, ctx).ok).toBe(false);
    expect(send(s, ids[1], { type: "chat", text: "my code is 4 7 2 9" }, ctx).ok).toBe(true);
    send(s, ids[0], { type: "set_chat_mode", mode: "filtered" }, ctx);
    ctx.advance(6000);
    const r = send(s, ids[1], { type: "chat", text: "this is shit" }, ctx);
    expect(r.ok).toBe(true);
    expect(s.chat[s.chat.length - 1].text).toBe("this is ★★★★");
  });
});

describe("host kick + report", () => {
  it("host kicks in the lobby: the player is told, disconnected and can't rejoin", () => {
    const { s, ids, ctx } = lobbyWith(3);
    expect(send(s, ids[1], { type: "kick", playerId: ids[2] }, ctx).ok).toBe(false); // not host
    expect(send(s, ids[0], { type: "kick", playerId: ids[0] }, ctx).ok).toBe(false); // self
    const r = send(s, ids[0], { type: "kick", playerId: ids[2] }, ctx);
    expect(r.ok).toBe(true);
    expect(r.events[0]).toEqual({ to: ids[2], event: { e: "kicked" } });
    expect(r.effects).toContainEqual({ fx: "disconnect", playerId: ids[2] });
    expect(s.players.map((p) => p.id)).not.toContain(ids[2]);
    const again = addPlayer(s, { id: "plX", token: "t", profileId: "profile-2-xyz", customization: { name: "Back", color: "sky", body: "classic", hat: "none" } }, ctx.now);
    expect(again.ok).toBe(false);
  });
  it("mid-run kick hands the clues over so the run stays solvable", () => {
    const { s, ids, ctx } = startedRoom(3, "conservatory");
    expect(send(s, ids[0], { type: "kick", playerId: ids[1] }, ctx).ok).toBe(true);
    const alive = ids.filter((i) => i !== ids[1]);
    for (let i = 0; i < 3; i++) expect(solveCurrentPuzzle(s, alive, ctx).ok).toBe(true);
    expect(s.phase).toBe("results");
  });
  it("report carries the target's recent (filtered) lines, once per pair, and never secrets", () => {
    const { s, ids, ctx } = startedRoom(2);
    send(s, ids[1], { type: "chat", text: "hello there" }, ctx);
    const r = send(s, ids[0], { type: "report", playerId: ids[1], reason: "rude" }, ctx);
    expect(r.ok).toBe(true);
    const fx = r.effects.find((e) => e.fx === "report");
    expect(fx && fx.fx === "report" && fx.report.lines).toEqual(["hello there"]);
    const json = JSON.stringify(fx);
    expect(json).not.toContain(String(s.progress!.run.seed));
    expect(json).not.toContain("profile-1-xyz");
    for (const p of s.progress!.run.puzzles) expect(json).not.toContain(p.answer);
    expect(send(s, ids[0], { type: "report", playerId: ids[1], reason: "again" }, ctx).effects.length).toBe(0);
  });
});

describe("achievements + streak", () => {
  const base: EscapeInfo = { roomId: "study", stars: 2, hintsUsed: 1, wrongGuesses: 1, elapsedSeconds: 400, targetSeconds: 480, players: 2, daily: false };
  const day = (d: string) => Date.parse(`${d}T12:00:00Z`);
  it("first escape, stars, no hints, flawless, speedy, daily, full house", () => {
    const r = applyEscape({}, { ...base, stars: 3, hintsUsed: 0, wrongGuesses: 0, elapsedSeconds: 200, daily: true, players: 4 }, day("2026-12-06"));
    expect(r.unlocked.sort()).toEqual(["daily_case", "first_escape", "flawless", "full_house", "no_hints", "speedy", "three_stars"]);
    expect(applyEscape(r.profile, base, day("2026-12-06")).unlocked).toEqual([]);
  });
  it("streak counts consecutive UTC days, resets after a gap, and lapses for display", () => {
    let p = {};
    for (const d of ["2026-12-01", "2026-12-02", "2026-12-02", "2026-12-03"]) p = applyEscape(p, base, day(d)).profile;
    expect((p as { streak: { count: number } }).streak.count).toBe(3);
    expect((p as { achievements: string[] }).achievements).toContain("streak_3");
    expect(currentStreak((p as { streak: never }).streak, day("2026-12-04"))).toBe(3);
    expect(currentStreak((p as { streak: never }).streak, day("2026-12-06"))).toBe(0);
    p = applyEscape(p, base, day("2026-12-06")).profile;
    expect((p as { streak: { count: number; best: number } }).streak).toMatchObject({ count: 1, best: 3 });
  });
  it("grand tour needs every room", () => {
    let p = {};
    for (const roomId of ROOM_IDS) p = applyEscape(p, { ...base, roomId }, day("2026-12-06")).profile;
    expect((p as { achievements: string[] }).achievements).toContain("grand_tour");
    expect(ACHIEVEMENTS.length).toBeGreaterThanOrEqual(10);
  });
  it("escape emits one progress effect per player; MemoryProfileStore applies it", async () => {
    const { s, ids, ctx } = startedRoom(2);
    let last;
    for (let i = 0; i < 3; i++) last = solveCurrentPuzzle(s, ids, ctx);
    const prog = last!.effects.filter((e) => e.fx === "progress");
    expect(prog.length).toBe(2);
    const store = new MemoryProfileStore();
    const fx = prog[0];
    if (fx.fx !== "progress") throw new Error("x");
    const r = await store.recordEscape(fx.profileId, fx.info, ctx.now);
    expect(r.unlocked).toContain("first_escape");
    expect((await store.get(fx.profileId)).streak?.count).toBe(1);
    expect((await store.setTutorialDone(fx.profileId)).tutorialDone).toBe(true);
  });
});
