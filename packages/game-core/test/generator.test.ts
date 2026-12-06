import { describe, it, expect } from "vitest";
import { generateRun, generateValidRun, createRng, deriveSeed, GENERATOR_VERSION, ROOM_IDS, type GeneratedRun } from "../src/index";

const sig = (r: GeneratedRun) => JSON.stringify(r);

describe("rng", () => {
  it("is deterministic per seed and differs across seeds", () => {
    const a = createRng(7), b = createRng(7), c = createRng(8);
    const sa = Array.from({ length: 10 }, a), sb = Array.from({ length: 10 }, b), sc = Array.from({ length: 10 }, c);
    expect(sa).toEqual(sb);
    expect(sa).not.toEqual(sc);
    expect(sa.every((x) => x >= 0 && x < 1)).toBe(true);
  });
  it("deriveSeed separates labels", () => {
    expect(deriveSeed(1, "a")).toBe(deriveSeed(1, "a"));
    expect(deriveSeed(1, "a")).not.toBe(deriveSeed(1, "b"));
    expect(deriveSeed(1, "a")).not.toBe(deriveSeed(2, "a"));
  });
});

describe("generator determinism", () => {
  it("same seed + player count + room + attempt => identical run", () => {
    for (const roomId of ROOM_IDS)
      for (const pc of [2, 3, 4])
        for (const seed of [0, 1, 42, 99999, 4294967295]) {
          expect(sig(generateRun({ seed, playerCount: pc, roomId }))).toBe(sig(generateRun({ seed, playerCount: pc, roomId })));
          expect(generateValidRun(seed, pc, roomId)).toEqual(generateValidRun(seed, pc, roomId));
        }
  });
  it("records seed and generator version", () => {
    const r = generateRun({ seed: 1234, playerCount: 2, roomId: "study" });
    expect(r.seed).toBe(1234);
    expect(r.generatorVersion).toBe(GENERATOR_VERSION);
    expect(r.attempt).toBe(0);
  });
  it("a different attempt number gives a different run", () => {
    const a = generateRun({ seed: 5, playerCount: 3, roomId: "study", attempt: 0 });
    const b = generateRun({ seed: 5, playerCount: 3, roomId: "study", attempt: 1 });
    expect(sig(a)).not.toBe(sig(b));
  });
});

describe("generator variety (every run differs)", () => {
  const N = 300;
  for (const roomId of ROOM_IDS) {
    it(`${roomId}: answers, order, stories, clue owners and hiding spots all vary across ${N} seeds`, () => {
      const runs = Array.from({ length: N }, (_, i) => generateRun({ seed: 1000 + i * 31337, playerCount: 3, roomId }));
      const whole = new Set(runs.map(sig));
      const orders = new Set(runs.map((r) => r.puzzles.map((p) => p.pub.kind).join(">")));
      const stories = new Set(runs.map((r) => r.storyId));
      const answers = new Set(runs.map((r) => r.puzzles.map((p) => p.answer).join("|")));
      const holders = new Set(runs.map((r) => r.puzzles.map((p) => p.fragments.map((f) => f.holder).join("")).join("|")));
      const spots = new Set(runs.map((r) => r.puzzles.map((p) => p.fragments.map((f) => f.objectId).join(",")).join("|")));
      const firstLock = runs.map((r) => r.puzzles.find((p) => p.pub.kind === "combination_lock")?.answer).filter(Boolean);
      expect(whole.size).toBe(N); // no two runs identical
      expect(orders.size).toBeGreaterThanOrEqual(20); // 4 kinds choose 3, ordered = 24 possibilities
      expect(stories.size).toBe(3);
      expect(answers.size).toBeGreaterThan(N * 0.95);
      expect(holders.size).toBeGreaterThan(N * 0.5);
      expect(spots.size).toBeGreaterThan(N * 0.95);
      expect(new Set(firstLock).size).toBeGreaterThan(firstLock.length * 0.9);
    });
  }
  it("symbol codebooks change between runs", () => {
    const books = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const r = generateRun({ seed: i, playerCount: 2, roomId: "lighthouse" });
      const p = r.puzzles.find((x) => x.pub.kind === "symbol_match");
      if (p) books.add(p.fragments.filter((f) => f.fact.k === "glyph_map").map((f) => f.text).sort().join());
    }
    expect(books.size).toBeGreaterThan(50);
  });
  it("puzzle ids never encode the seed", () => {
    const r = generateRun({ seed: 987654321, playerCount: 2, roomId: "study" });
    expect(r.puzzles.map((p) => p.pub.id)).toEqual(["p0", "p1", "p2"]);
    expect(JSON.stringify(r.puzzles.map((p) => p.pub))).not.toContain("987654321");
  });
});
