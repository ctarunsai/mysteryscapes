import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sanitizePrefs } from "../src/ui/prefs";

describe("round 2 prefs (juice pack)", () => {
  it("defaults and clamps sound, music and haptics", () => {
    const d = sanitizePrefs({});
    expect(d.volume).toBe(0.8);
    expect(d.music).toBe(0.45);
    expect(d.haptics).toBe(true);
    const c = sanitizePrefs({ volume: 5, music: -1, haptics: false });
    expect(c.volume).toBe(1);
    expect(c.music).toBe(0);
    expect(c.haptics).toBe(false);
  });
});

describe("round 2 asset diet", () => {
  it("every room stays under its download budget (npm run assets:budget)", () => {
    const out = execFileSync(process.execPath, [join(__dirname, "..", "scripts", "assets-budget.mjs")], { encoding: "utf8" });
    expect(out).toMatch(/✔ conservatory/);
    expect(out).not.toMatch(/✘/);
  });
});
