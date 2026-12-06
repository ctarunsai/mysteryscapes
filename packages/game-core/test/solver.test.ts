import { describe, it, expect } from "vitest";
import {
  getTemplate, deduceAnswer, checkRun, generateRun, vigenereEncrypt, vigenereDecrypt, MIN_SOLO_CANDIDATES,
  type Fact, type InputSpec, type GeneratedRun,
} from "../src/index";

const lock: InputSpec = { type: "digits", length: 4 };
const cand = (kind: Parameters<typeof getTemplate>[0], input: InputSpec, facts: Fact[], cap = 50) => getTemplate(kind).candidates(input, facts, cap);

describe("combination lock solver", () => {
  it("all four digits => unique", () => {
    const f: Fact[] = [0, 1, 2, 3].map((pos) => ({ k: "digit", pos, digit: [4, 7, 1, 9][pos] }));
    expect(deduceAnswer({ kind: "combination_lock", input: lock }, f)).toBe("4719");
  });
  it("missing one digit => 10 candidates", () => {
    const f: Fact[] = [0, 1, 2].map((pos) => ({ k: "digit", pos, digit: 5 }));
    expect(cand("combination_lock", lock, f).length).toBe(10);
  });
  it("relative digit resolves only together with its anchor", () => {
    const rel: Fact = { k: "digit_rel", pos: 1, ofPos: 3, delta: -5 };
    const rest: Fact[] = [{ k: "digit", pos: 0, digit: 5 }, { k: "digit", pos: 2, digit: 0 }];
    expect(deduceAnswer({ kind: "combination_lock", input: lock }, [...rest, rel, { k: "digit", pos: 3, digit: 7 }])).toBe("5207");
    expect(cand("combination_lock", lock, [...rest, rel]).length).toBe(5); // d3 in 5..9
  });
});

describe("symbol solver", () => {
  const input: InputSpec = { type: "symbols", palette: ["▲", "■", "●", "◆", "★", "✚", "☾", "♠"], length: 3 };
  const order: Fact = { k: "word_order", words: ["GULL", "WAVE", "SHELL"] };
  const maps: Fact[] = [
    { k: "glyph_map", word: "GULL", symbol: "▲" },
    { k: "glyph_map", word: "WAVE", symbol: "●" },
    { k: "glyph_map", word: "SHELL", symbol: "★" },
  ];
  it("order + all maps => unique", () => expect(deduceAnswer({ kind: "symbol_match", input }, [order, ...maps])).toBe("▲●★"));
  it("maps without order => many", () => expect(cand("symbol_match", input, maps).length).toBe(50));
  it("order + 2 maps => 6 candidates (remaining symbol unknown)", () => expect(cand("symbol_match", input, [order, maps[0], maps[1]]).length).toBe(6));
});

describe("sequence solver", () => {
  const input: InputSpec = { type: "order", items: ["A", "B", "C", "D"] };
  it("finds the unique ordering", () => {
    const f: Fact[] = [{ k: "position", item: "C", pos: 0 }, { k: "before", a: "A", b: "D" }, { k: "adjacent", a: "D", b: "B" }, { k: "before", a: "D", b: "B" }];
    expect(deduceAnswer({ kind: "sequence_order", input }, f)).toBe("C,A,D,B");
  });
  it("no facts => 24", () => expect(cand("sequence_order", input, []).length).toBe(24));
  it("not_position removes options", () => expect(cand("sequence_order", input, [{ k: "not_position", item: "A", pos: 0 }]).length).toBe(18));
});

describe("cipher solver", () => {
  it("vigenere round-trips and matches a known vector", () => {
    expect(vigenereEncrypt("ATTACKATDAWN", "LEMON")).toBe("LXFOPVEFRNHR");
    expect(vigenereDecrypt("LXFOPVEFRNHR", "LEMON")).toBe("ATTACKATDAWN");
  });
  it("needs both message and key", () => {
    const input: InputSpec = { type: "word", length: 5 };
    const ct: Fact = { k: "ciphertext", text: vigenereEncrypt("ATLAS", "OWL") };
    const key: Fact = { k: "cipher_key", key: "OWL" };
    expect(deduceAnswer({ kind: "cipher", input }, [ct, key])).toBe("ATLAS");
    expect(deduceAnswer({ kind: "cipher", input }, [ct])).toBeNull();
    expect(deduceAnswer({ kind: "cipher", input }, [key])).toBeNull();
  });
});

describe("checkRun rejects broken runs", () => {
  const base = (): GeneratedRun => generateRun({ seed: 77, playerCount: 3, roomId: "study" });
  it("valid run passes", () => expect(checkRun(base()).ok).toBe(true));
  it("all clues with one player => not co-op", () => {
    const r = base();
    r.puzzles[0].fragments.forEach((f) => (f.holder = 0));
    const c = checkRun(r);
    expect(c.coop).toBe(false);
    expect(c.ok).toBe(false);
  });
  it("missing clue => unsolvable", () => {
    const r = base();
    r.puzzles[1].fragments.pop();
    const c = checkRun(r);
    expect(c.solvable).toBe(false);
  });
  it("wrong stored answer => unsolvable", () => {
    const r = base();
    r.puzzles[2].answer = "NOPE";
    expect(checkRun(r).solvable).toBe(false);
  });
  it("clue hidden in a non-existent spot => rejected", () => {
    const r = base();
    r.puzzles[0].fragments[0].objectId = "nowhere";
    expect(checkRun(r).ok).toBe(false);
  });
  it("threshold constant is sane", () => expect(MIN_SOLO_CANDIDATES).toBeGreaterThanOrEqual(2));
});
