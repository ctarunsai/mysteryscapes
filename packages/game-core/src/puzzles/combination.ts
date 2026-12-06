import type { Fact, InputSpec } from "../types";
import { randInt, shuffle, pick } from "../rng";
import type { PuzzleTemplate } from "./template";
import { manyCandidates } from "./template";

const LEN = 4;

export const combinationLock: PuzzleTemplate = {
  kind: "combination_lock",
  build(rng, room) {
    const digits = Array.from({ length: LEN }, () => randInt(rng, 0, 9));
    const facts: Fact[] = digits.map((digit, pos) => ({ k: "digit", pos, digit }));
    // Sometimes replace one direct digit with a relation to another digit (adds a "combine" step).
    if (rng() < 0.65) {
      const pos = randInt(rng, 0, LEN - 1);
      const others = shuffle([0, 1, 2, 3].filter((p) => p !== pos && digits[p] !== digits[pos]), rng);
      if (others.length > 0) {
        const ofPos = pick(others, rng);
        facts[pos] = { k: "digit_rel", pos, ofPos, delta: digits[pos] - digits[ofPos] };
      }
    }
    const skin = room.skin.combination_lock;
    return {
      title: skin.title,
      prompt: skin.prompt,
      input: { type: "digits", length: LEN },
      answer: digits.join(""),
      facts,
      method: `Each clue gives one digit of the ${skin.noun} by position. Read yours out in order; some digits are given relative to another digit.`,
    };
  },
  candidates(input: InputSpec, facts: Fact[], cap: number) {
    const len = input.type === "digits" ? input.length : LEN;
    if (facts.length === 0) return manyCandidates(cap);
    const out: string[] = [];
    const total = 10 ** len;
    for (let n = 0; n < total && out.length < cap; n++) {
      const s = n.toString().padStart(len, "0");
      const d = s.split("").map(Number);
      let ok = true;
      for (const f of facts) {
        if (f.k === "digit" && d[f.pos] !== f.digit) ok = false;
        else if (f.k === "digit_rel" && d[f.pos] !== d[f.ofPos] + f.delta) ok = false;
        if (!ok) break;
      }
      if (ok) out.push(s);
    }
    return out;
  },
  describe(fact, room) {
    const noun = room.skin.combination_lock.noun;
    if (fact.k === "digit") return `Digit #${fact.pos + 1} of the ${noun} is ${fact.digit}.`;
    if (fact.k === "digit_rel") {
      const how = fact.delta > 0 ? `${fact.delta} more than` : `${-fact.delta} less than`;
      return `Digit #${fact.pos + 1} of the ${noun} is ${how} digit #${fact.ofPos + 1}.`;
    }
    return "";
  },
};
