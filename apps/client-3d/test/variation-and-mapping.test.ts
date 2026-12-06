import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getRoom, ROOM_IDS } from "@mysteryscapes/game-core";
import { hashString, makeRng } from "../src/three/variation";

describe("per-run variation", () => {
  it("is deterministic for a runId and differs between runs", () => {
    const a = makeRng("run_abc:study"), b = makeRng("run_abc:study"), c = makeRng("run_xyz:study");
    const sa = Array.from({ length: 5 }, () => a.next());
    expect(Array.from({ length: 5 }, () => b.next())).toEqual(sa);
    expect(Array.from({ length: 5 }, () => c.next())).not.toEqual(sa);
    expect(hashString("x")).not.toBe(hashString("y"));
  });
  it("range/pick/chance stay in range", () => {
    const r = makeRng("seed");
    for (let i = 0; i < 200; i++) {
      const v = r.range(2, 3);
      expect(v).toBeGreaterThanOrEqual(2);
      expect(v).toBeLessThan(3);
      expect(["a", "b"]).toContain(r.pick(["a", "b"]));
      expect(typeof r.chance(0.5)).toBe("boolean");
    }
  });
});

describe("3D rooms map every game-core object id", () => {
  for (const id of ROOM_IDS) {
    it(`${id}: every object is an interactable with the same kind`, () => {
      const src = readFileSync(join(__dirname, "..", "src", "three", "rooms", `${id}.ts`), "utf8");
      for (const o of getRoom(id).objects) {
        const re = new RegExp(`interact\\(\\s*"${o.id}",\\s*label\\("${o.id}"\\),\\s*"${o.kind}"`);
        expect(re.test(src), `${o.id} (${o.kind})`).toBe(true);
      }
    });
  }
});
