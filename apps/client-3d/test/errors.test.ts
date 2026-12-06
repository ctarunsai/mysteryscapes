import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ClientErrorPayload } from "@mysteryscapes/game-core";

let ErrorReporter: typeof import("../src/errors").ErrorReporter;
let MAX_PER_LOAD: number;
beforeAll(async () => {
  vi.stubGlobal("location", { search: "", protocol: "https:", host: "example.test" });
  ({ ErrorReporter, MAX_PER_LOAD } = await import("../src/errors"));
});

function make() {
  const sent: ClientErrorPayload[] = [];
  let now = 1_000_000;
  const r = new ErrorReporter((b) => sent.push(b), () => ({ userAgent: "UA", viewport: "390x844" }), () => now);
  return { r, sent, advance: (ms: number) => (now += ms) };
}

describe("client error reporter (reliability)", () => {
  it("sends a scrubbed report with context, never names or room codes", () => {
    const { r, sent } = make();
    r.context = () => ({ phase: "playing", roomId: "study" });
    const err = new Error("boom for tarun@example.com in room K7QP2");
    expect(r.report("error", err)).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ client: "3d", source: "error", phase: "playing", roomId: "study", viewport: "390x844" });
    expect(JSON.stringify(sent[0])).not.toMatch(/tarun@|K7QP2/);
  });
  it("dedupes the same error (resends once a minute with a count) and caps reports per page load", () => {
    const { r, sent, advance } = make();
    for (let i = 0; i < 20; i++) r.report("render", new Error("same"));
    expect(sent).toHaveLength(1);
    advance(61_000);
    r.report("render", new Error("same"));
    expect(sent).toHaveLength(2);
    expect(sent[1].count).toBe(21);
    for (let i = 0; i < 30; i++) r.report("rejection", `different ${String.fromCharCode(97 + (i % 26))}${i}`);
    expect(sent.length).toBe(MAX_PER_LOAD);
  });
  it("ignores browser noise and never throws when sending fails", () => {
    const r = new ErrorReporter(() => {
      throw new Error("offline");
    }, () => ({ userAgent: "UA", viewport: "1x1" }));
    expect(r.report("error", "ResizeObserver loop completed with undelivered notifications.")).toBe(false);
    expect(r.report("error", "Script error.")).toBe(false);
    expect(() => r.report("ws", "reconnect failing")).not.toThrow();
  });
});
