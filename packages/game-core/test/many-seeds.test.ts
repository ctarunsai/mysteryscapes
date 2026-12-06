import { describe, it, expect } from "vitest";
import { generateValidRun, checkRun, buildFallbackRun, deduceAnswer, ROOM_IDS } from "../src/index";

const SEEDS = Number(process.env.SEEDS ?? 1000);

describe(`every generated run over ${SEEDS} seeds is solvable and needs 2+ players`, () => {
  for (const roomId of ROOM_IDS)
    for (const pc of [2, 3, 4]) {
      it(`${roomId} with ${pc} players`, () => {
        let fallbacks = 0;
        for (let i = 0; i < SEEDS; i++) {
          const seed = (i * 2654435761) >>> 0;
          const { run } = generateValidRun(seed, pc, roomId);
          if (run.fallback) fallbacks++;
          const c = checkRun(run);
          expect(c.errors, `seed ${seed}`).toEqual([]);
          for (const p of run.puzzles) {
            // team pooling every clue derives exactly the stored answer
            expect(deduceAnswer(p.pub, p.fragments.map((f) => f.fact))).toBe(p.answer);
            // no single player can derive it alone
            for (let slot = 0; slot < pc; slot++) {
              expect(deduceAnswer(p.pub, p.fragments.filter((f) => f.holder === slot).map((f) => f.fact))).toBeNull();
            }
            expect(new Set(p.fragments.map((f) => f.holder)).size).toBeGreaterThanOrEqual(2);
          }
        }
        expect(fallbacks / SEEDS).toBeLessThan(0.01);
      });
    }
});

describe("hand-checked fallback layouts", () => {
  for (const roomId of ROOM_IDS)
    for (const pc of [2, 3, 4])
      it(`${roomId} fallback valid for ${pc} players`, () => {
        const run = buildFallbackRun(roomId, pc, 1);
        expect(run.fallback).toBe(true);
        expect(checkRun(run).errors).toEqual([]);
      });
});
