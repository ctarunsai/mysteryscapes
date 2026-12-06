import type { Fact, InputSpec } from "../types";
import { pickN, shuffle, randInt } from "../rng";
import type { PuzzleTemplate } from "./template";
import { permutations } from "./template";

function satisfies(order: string[], f: Fact): boolean {
  const idx = (x: string) => order.indexOf(x);
  switch (f.k) {
    case "before":
      return idx(f.a) < idx(f.b);
    case "position":
      return idx(f.item) === f.pos;
    case "not_position":
      return idx(f.item) !== f.pos;
    case "adjacent":
      return Math.abs(idx(f.a) - idx(f.b)) === 1;
    default:
      return true;
  }
}

function consistent(items: string[], facts: Fact[], cap: number): string[] {
  const out: string[] = [];
  for (const p of permutations(items)) {
    if (facts.every((f) => satisfies(p, f))) {
      out.push(p.join(","));
      if (out.length >= cap) break;
    }
  }
  return out;
}

export const sequenceOrder: PuzzleTemplate = {
  kind: "sequence_order",
  build(rng, room) {
    const skin = room.skin.sequence_order;
    const n = rng() < 0.5 ? 4 : 5;
    const items = pickN(skin.items, n, rng);
    const order = shuffle(items, rng);
    // Pool of true statements about the order.
    const pool: Fact[] = [];
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        pool.push({ k: "before", a: order[i], b: order[j] });
        if (j === i + 1) pool.push({ k: "adjacent", a: order[i], b: order[j] });
      }
    for (let i = 0; i < n; i++) {
      pool.push({ k: "position", item: order[i], pos: i });
      const wrong = (i + randInt(rng, 1, n - 1)) % n;
      pool.push({ k: "not_position", item: order[i], pos: wrong });
    }
    // Greedily add random true statements until the order is unique...
    const facts: Fact[] = [];
    for (const f of shuffle(pool, rng)) {
      if (f.k === "position" && facts.some((g) => g.k === "position")) continue; // at most one free anchor
      facts.push(f);
      if (consistent(items, facts, 2).length === 1) break;
    }
    // ...then drop redundant statements so every remaining clue matters.
    for (let i = facts.length - 1; i >= 0; i--) {
      const without = facts.filter((_, j) => j !== i);
      if (consistent(items, without, 2).length === 1) facts.splice(i, 1);
    }
    return {
      title: skin.title,
      prompt: skin.prompt,
      input: { type: "order", items: [...items].sort() },
      answer: order.join(","),
      facts,
      method: "Write down every rule your team found. Try the item with a fixed slot first, then apply the 'before' and 'side by side' rules.",
    };
  },
  candidates(input: InputSpec, facts: Fact[], cap: number) {
    if (input.type !== "order") return [];
    return consistent(input.items, facts, cap);
  },
  describe(fact) {
    switch (fact.k) {
      case "before":
        return `${fact.a} goes somewhere before ${fact.b}.`;
      case "position":
        return `${fact.item} goes in slot ${fact.pos + 1}.`;
      case "not_position":
        return `${fact.item} is NOT in slot ${fact.pos + 1}.`;
      case "adjacent":
        return `${fact.a} and ${fact.b} sit side by side.`;
      default:
        return "";
    }
  },
};
