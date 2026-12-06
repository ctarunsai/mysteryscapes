import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { MemoryProfileStore, scrubPII } from "@mysteryscapes/game-core";
import { startServer } from "../src/node/server";
import { MemoryFeedbackStore } from "../src/feedback";
import { validateClientError } from "../src/errors";

const TOKEN = "test-admin-token-0123456789";
const good = { client: "3d", source: "error", message: "TypeError: x is undefined", stack: "at a (https://mysteryscapes-3d.pages.dev/assets/index-abc.js?room=K7QP2&t=abc:1:20)", roomId: "study", release: "a1b2c3d", phase: "playing", viewport: "1280x720", userAgent: "UA" };

describe("scrubPII", () => {
  it("removes emails, phone numbers, long tokens, query strings and room codes", () => {
    const s = scrubPII("mail tarun@example.com call +91 98765 43210 token g_0123456789abcdef0123 url https://x.dev/?room=K7QP2#t room K7QP2 TypeError");
    expect(s).not.toMatch(/tarun@|98765|g_0123|room=|K7QP2/);
    expect(s).toContain("[email]");
    expect(s).toContain("https://x.dev/");
    expect(s).toContain("TypeError");
  });
  it("keeps ordinary stack positions readable", () => {
    expect(scrubPII("at render (index-B3x.js:12:345)")).toBe("at render (index-B3x.js:12:345)");
  });
});

describe("validateClientError", () => {
  it("accepts a report, scrubs it and drops unknown fields (no guest id, no names)", () => {
    const v = validateClientError({ ...good, guestId: "g_abcdef123456", name: "Tarun", seed: 42 });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.value.kind).toBe("error");
    expect(v.value.error?.source).toBe("error");
    expect(v.value.error?.stack).not.toMatch(/K7QP2|room=/);
    expect(JSON.stringify(v.value)).not.toMatch(/guest|Tarun|seed/);
  });
  it("rejects bad client, source and empty message", () => {
    expect(validateClientError({ ...good, client: "web" }).ok).toBe(false);
    expect(validateClientError({ ...good, source: "hack" }).ok).toBe(false);
    expect(validateClientError({ ...good, message: "   " }).ok).toBe(false);
    expect(validateClientError(null).ok).toBe(false);
  });
});

describe("POST/GET /api/errors (Node server)", () => {
  let srv: Awaited<ReturnType<typeof startServer>>;
  const store = new MemoryFeedbackStore();
  const base = () => `http://127.0.0.1:${srv.port}`;
  const post = (body: unknown, ip = "1.2.3.4") => fetch(`${base()}/api/errors`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://play.example", "X-Forwarded-For": ip }, body: JSON.stringify(body) });
  beforeAll(async () => {
    srv = await startServer({ port: 0, host: "127.0.0.1", store: new MemoryProfileStore(), allowedOrigin: "https://play.example", feedbackStore: store, adminToken: TOKEN });
  });
  afterAll(async () => srv.close());

  it("stores an error report that only the admin can read", async () => {
    const r = await post(good);
    expect(r.status).toBe(201);
    expect((await fetch(`${base()}/api/errors`)).status).toBe(401);
    const g = await fetch(`${base()}/api/errors`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    const items = ((await g.json()) as { items: unknown[] }).items as { kind: string; error: { message: string } }[];
    expect(items[0].kind).toBe("error");
    expect(items[0].error.message).toBe("TypeError: x is undefined");
    // the same store is readable through the feedback admin endpoint too
    const f = await fetch(`${base()}/api/feedback?kind=error`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(((await f.json()) as { items: unknown[] }).items.length).toBe(1);
  });
  it("rejects invalid bodies and rate-limits a flood", async () => {
    expect((await post({ client: "3d" })).status).toBe(400);
    let limited = false;
    for (let i = 0; i < 14; i++) if ((await post({ ...good, message: `boom ${i}` }, "9.9.9.9")).status === 429) limited = true;
    expect(limited).toBe(true);
  });
});
