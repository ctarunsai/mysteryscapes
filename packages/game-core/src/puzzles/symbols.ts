import type { Fact, InputSpec } from "../types";
import { pickN, shuffle } from "../rng";
import type { PuzzleTemplate } from "./template";
import { manyCandidates } from "./template";

export const symbolMatch: PuzzleTemplate = {
  kind: "symbol_match",
  build(rng, room) {
    const skin = room.skin.symbol_match;
    const length = rng() < 0.5 ? 3 : 4;
    // Fresh codebook every run: words map to a random permutation of the palette.
    const glyphs = shuffle(skin.palette, rng);
    const codebook = new Map(skin.words.map((w, i) => [w, glyphs[i]]));
    const chosen = pickN(skin.words, length, rng);
    const decoy = pickN(skin.words.filter((w) => !chosen.includes(w)), 1, rng)[0];
    const facts: Fact[] = [
      { k: "word_order", words: chosen },
      ...chosen.map((word) => ({ k: "glyph_map" as const, word, symbol: codebook.get(word)! })),
      { k: "glyph_map", word: decoy, symbol: codebook.get(decoy)! },
    ];
    return {
      title: skin.title,
      prompt: skin.prompt,
      input: { type: "symbols", palette: [...skin.palette], length },
      answer: chosen.map((w) => codebook.get(w)!).join(""),
      facts,
      method: "Whoever has the word order reads it out; whoever has codebook pages says which symbol each word uses. Not every codebook entry is needed.",
    };
  },
  candidates(input: InputSpec, facts: Fact[], cap: number) {
    if (input.type !== "symbols") return [];
    const order = facts.find((f) => f.k === "word_order");
    if (!order || order.k !== "word_order") return manyCandidates(cap);
    const map = new Map<string, string>();
    for (const f of facts) if (f.k === "glyph_map") map.set(f.word, f.symbol);
    const claimed = new Set(map.values());
    const free = input.palette.filter((s) => !claimed.has(s));
    const out: string[] = [];
    const rec = (i: number, acc: string[], used: Set<string>) => {
      if (out.length >= cap) return;
      if (i === order.words.length) {
        out.push(acc.join(""));
        return;
      }
      const known = map.get(order.words[i]);
      if (known) {
        rec(i + 1, [...acc, known], used);
        return;
      }
      for (const s of free) {
        if (used.has(s)) continue;
        used.add(s);
        rec(i + 1, [...acc, s], used);
        used.delete(s);
        if (out.length >= cap) return;
      }
    };
    rec(0, [], new Set());
    return out;
  },
  describe(fact) {
    if (fact.k === "word_order") return `The dial must spell, in order: ${fact.words.join(" → ")}.`;
    if (fact.k === "glyph_map") return `Codebook page: ${fact.word} is drawn as ${fact.symbol}`;
    return "";
  },
};
