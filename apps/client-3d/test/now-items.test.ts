import { describe, it, expect } from "vitest";
import { canShowInterstitial, AD_MIN_GAP_MS, LowFpsWatch, sanitizePrefs } from "../src/ui/prefs";
import { groupCluesByLock, lockoutSecondsFromError, shareText } from "../src/ui/extras";
import { TUTORIAL_STEPS } from "../src/ui/tutorial-steps";
import type { ViewClue, ViewResult } from "@mysteryscapes/game-core";

describe("A10 ad pacing guard", () => {
  it("never in the first two rooms, then at most one per 5 minutes", () => {
    const now = 10_000_000;
    expect(canShowInterstitial({ roomsFinished: 0, lastInterstitialAt: 0 }, now)).toBe(false);
    expect(canShowInterstitial({ roomsFinished: 1, lastInterstitialAt: 0 }, now)).toBe(false);
    expect(canShowInterstitial({ roomsFinished: 2, lastInterstitialAt: 0 }, now)).toBe(true);
    expect(canShowInterstitial({ roomsFinished: 5, lastInterstitialAt: now - AD_MIN_GAP_MS + 1 }, now)).toBe(false);
    expect(canShowInterstitial({ roomsFinished: 5, lastInterstitialAt: now - AD_MIN_GAP_MS }, now)).toBe(true);
  });
});

describe("A6 low-fps fallback", () => {
  it("fires once after 3 consecutive seconds under 30 fps", () => {
    const w = new LowFpsWatch(30, 3);
    expect([25, 25, 40, 25, 25].map((f) => w.sample(f))).toEqual([false, false, false, false, false]);
    expect(w.sample(20)).toBe(true);
    expect(w.sample(10)).toBe(false); // only once
    w.reset();
    expect(w.sample(0)).toBe(false); // 0 = no data yet, never counts
  });
});

describe("A5 prefs", () => {
  it("sanitises stored values", () => {
    const p = sanitizePrefs({ textScale: 9 as never, lookSensitivity: 99, invertY: 1 as never });
    expect(p.textScale).toBe(1);
    expect(p.lookSensitivity).toBe(2);
    expect(p.invertY).toBe(true);
    expect(p.toggleInteract).toBe(true);
  });
});

describe("A11 notebook grouping", () => {
  const clue = (id: string, puzzleId: string): ViewClue => ({ id, puzzleId, objectId: "desk", text: id, fact: { kind: "note" } as never });
  it("puts the current lock first, then solved locks newest first", () => {
    const g = groupCluesByLock([clue("a", "p1"), clue("b", "p2"), clue("c", "p3"), clue("d", "p1")], { solved: ["p1", "p2"], puzzleIndex: 2 }, { id: "p3", title: "The safe" });
    expect(g.map((x) => x.puzzleId)).toEqual(["p3", "p2", "p1"]);
    expect(g[0].current).toBe(true);
    expect(g[0].title).toContain("Lock 3 · The safe");
    expect(g[2].clues.map((c) => c.id)).toEqual(["a", "d"]);
  });
});

describe("A4 lockout message", () => {
  it("parses the server's lockout seconds", () => {
    expect(lockoutSecondsFromError("Locked for 10 s")).toBe(10);
    expect(lockoutSecondsFromError("Wrong answer")).toBe(0);
  });
});

describe("A2 share text", () => {
  it("is spoiler-free and compact", () => {
    const r: ViewResult = { escaped: true, roomId: "study", storyId: "x", elapsedSeconds: 462, stars: 3, score: 900, coins: 55, bonusClaimed: false, wrongGuesses: 1, hintsUsed: 0 };
    const t = shareText({ ...r, puzzles: [{ wrong: 0, hinted: false }, { wrong: 1, hinted: false }, { wrong: 0, hinted: true }] }, 2, "https://mysteryscapes-3d.pages.dev");
    expect(t).toMatch(/^Mysteryscapes: .+ ⭐⭐⭐ 07:42 \| 0 hints \| 2 players\n🔍🔓🔴🟡🚪 https:\/\/mysteryscapes-3d\.pages\.dev$/);
  });
});

describe("A3 tutorial steps", () => {
  it("has desktop and touch copy for every step", () => {
    for (const s of TUTORIAL_STEPS) {
      expect(s.desktop.length).toBeGreaterThan(10);
      expect(s.touch.length).toBeGreaterThan(10);
    }
  });
});

import { buildFeedback, runSeedHash } from "../src/ui/feedback";
import { CREATORS, licenseRows, assetRows } from "../src/ui/credits";

describe("feedback payload", () => {
  const env = { userAgent: "UA", viewport: "390x844@3" };
  it("matches the shared endpoint shape, caps text and validates contact", () => {
    const p = buildFeedback({ kind: "rating", stars: 9, text: " x".repeat(800), roomId: "study", runSeedHash: runSeedHash("run-1"), contact: "not-an-email" }, env);
    expect(p).toMatchObject({ kind: "rating", stars: 5, client: "3d", roomId: "study", userAgent: "UA", viewport: "390x844@3" });
    expect(p.text.length).toBeLessThanOrEqual(1000);
    expect(typeof p.protocolVersion).toBe("number");
    expect(p.contact).toBeUndefined();
    expect(buildFeedback({ kind: "bug", text: "hi", contact: "a@b.co" }, env).contact).toBe("a@b.co");
    expect(buildFeedback({ kind: "bug", text: "hi", stars: 3 }, env).stars).toBeUndefined();
    expect(runSeedHash("run-1")).not.toContain("run");
  });
});

describe("credits", () => {
  it("uses the exact creator line and reads licences from ASSETS.md", () => {
    expect(CREATORS).toBe("Created by Shivani, Karteek & Tarun");
    const rows = licenseRows();
    expect(rows.some((r) => /Poly Haven/.test(r.name) && /CC0/.test(r.license))).toBe(true);
    expect(rows.some((r) => /tevy/.test(r.name))).toBe(true);
    expect(assetRows().length).toBeGreaterThan(10);
  });
});
