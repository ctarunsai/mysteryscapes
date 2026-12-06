import type { Fact, InputSpec } from "../types";
import { pick, pickN, shuffle } from "../rng";
import type { PuzzleTemplate } from "./template";
import { manyCandidates } from "./template";

/**
 * Dye Bench (colour mixing). Each vial needs two made-up pigments (so nobody can use real-world colour knowledge);
 * one set of clues says which pigments go in which vial, another is the botanist's mixing chart
 * ("Moonpetal + Ashroot turns teal"). Answer: the dye colour of every vial, left to right, e.g. "TEAL,GOLD,TEAL,VIOLET".
 */
export const DYE_VIALS = 4;
export const DYE_COLORS: { name: string; hex: string }[] = [
  { name: "CRIMSON", hex: "#b3263a" },
  { name: "AMBER", hex: "#e39b2d" },
  { name: "GOLD", hex: "#d8c04a" },
  { name: "TEAL", hex: "#2a9d8f" },
  { name: "INDIGO", hex: "#3d4ba8" },
  { name: "VIOLET", hex: "#8e5bc4" },
];

export function normalizeColors(raw: string): string {
  return String(raw ?? "")
    .split(",")
    .map((x) => x.trim().toUpperCase().replace(/[^A-Z]/g, ""))
    .filter(Boolean)
    .join(",");
}

const pairKey = (a: string, b: string) => [a, b].sort().join("+");

export const dyeBench: PuzzleTemplate = {
  kind: "color_mix",
  build(rng, room) {
    const skin = room.skin.color_mix!;
    const pigments = pickN(skin.pigments, 5, rng);
    // all pairs of the chosen pigments, shuffled; each vial uses a different pair
    const pairs: [string, string][] = [];
    for (let i = 0; i < pigments.length; i++) for (let j = i + 1; j < pigments.length; j++) pairs.push([pigments[i], pigments[j]]);
    const used = shuffle(pairs, rng).slice(0, DYE_VIALS);
    const chart = new Map<string, string>();
    const colors = DYE_COLORS.map((c) => c.name);
    const answer = used.map(([a, b]) => {
      const out = pick(colors, rng);
      chart.set(pairKey(a, b), out);
      return out;
    });
    const facts: Fact[] = [];
    used.forEach(([a, b], pos) => facts.push({ k: "recipe", pos, a, b }));
    for (const [a, b] of used) facts.push({ k: "mix", a, b, out: chart.get(pairKey(a, b))! });
    // one true-but-unused chart line, so the chart can't be matched to the vials by counting
    const spare = pairs.find(([a, b]) => !chart.has(pairKey(a, b)));
    if (spare) facts.push({ k: "mix", a: spare[0], b: spare[1], out: pick(colors, rng) });
    return {
      title: skin.title,
      prompt: skin.prompt,
      input: { type: "colors", palette: DYE_COLORS, length: DYE_VIALS },
      answer: answer.join(","),
      facts,
      method: "Whoever has a vial's recipe says its two pigments; whoever has the mixing chart says what colour those two make. Fill the vials left to right.",
    };
  },
  candidates(input: InputSpec, facts: Fact[], cap: number) {
    const len = input.type === "colors" ? input.length : DYE_VIALS;
    const palette = input.type === "colors" ? input.palette.map((c) => c.name) : DYE_COLORS.map((c) => c.name);
    const chart = new Map<string, string>();
    for (const f of facts) if (f.k === "mix") chart.set(pairKey(f.a, f.b), f.out);
    const options: string[][] = [];
    for (let pos = 0; pos < len; pos++) {
      const r = facts.find((f): f is Extract<Fact, { k: "recipe" }> => f.k === "recipe" && f.pos === pos);
      const known = r ? chart.get(pairKey(r.a, r.b)) : undefined;
      options.push(known ? [known] : palette);
    }
    const total = options.reduce((n, o) => n * o.length, 1);
    if (total > cap * 4 && total > 64) return manyCandidates(cap);
    const out: string[] = [];
    const walk = (i: number, acc: string[]) => {
      if (out.length >= cap) return;
      if (i === len) {
        out.push(acc.join(","));
        return;
      }
      for (const o of options[i]) walk(i + 1, [...acc, o]);
    };
    walk(0, []);
    return out;
  },
  describe(f, room) {
    const noun = room.skin.color_mix?.noun ?? "vial";
    const cap = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
    if (f.k === "recipe") return `${cap(noun)} #${f.pos + 1} takes ${f.a} and ${f.b}.`;
    if (f.k === "mix") return `Mixing chart: ${f.a} + ${f.b} turns the dye ${cap(f.out)}.`;
    return "";
  },
};
