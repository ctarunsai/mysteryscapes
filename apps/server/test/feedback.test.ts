import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryProfileStore, PROTOCOL_VERSION, shortHash } from "@mysteryscapes/game-core";
import { startServer } from "../src/node/server";
import { MemoryFeedbackStore, adminAuthorized, stripText, validateFeedback } from "../src/feedback";
import { JsonlFeedbackStore } from "../src/node/file-store";

const TOKEN = "test-admin-token-0123456789";
const good = { kind: "bug", client: "2d", text: "The safe dial <b>sticks</b> <script>alert(1)</script>", roomId: "study", runSeedHash: shortHash("run123"), protocolVersion: PROTOCOL_VERSION, viewport: "1600x960", userAgent: "UA <i>x</i>", guestId: "g_abcdef123456" };

describe("validateFeedback", () => {
  it("accepts a bug report and strips HTML", () => {
    const v = validateFeedback(good);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.value.text).toBe("The safe dial sticks alert(1)");
    expect(v.value.userAgent).toBe("UA x");
    expect(JSON.stringify(v.value)).not.toMatch(/[<>]/);
    expect("guestId" in v.value).toBe(false);
  });
  it("rejects bad kinds, stars, long text, bad email, missing client", () => {
    expect(validateFeedback({ ...good, kind: "spam" }).ok).toBe(false);
    expect(validateFeedback({ kind: "rating", client: "2d", stars: 6 }).ok).toBe(false);
    expect(validateFeedback({ kind: "rating", client: "2d" }).ok).toBe(false);
    expect(validateFeedback({ ...good, text: "x".repeat(1001) }).ok).toBe(false);
    expect(validateFeedback({ ...good, contact: "not an email" }).ok).toBe(false);
    expect(validateFeedback({ ...good, client: "web" }).ok).toBe(false);
    expect(validateFeedback({ kind: "idea", client: "3d", text: "   " }).ok).toBe(false);
    expect(validateFeedback([]).ok).toBe(false);
  });
  it("accepts a star-only rating with an email, drops unknown fields and a raw seed", () => {
    const v = validateFeedback({ kind: "rating", client: "3d", stars: 5, contact: "a@b.co", seed: 123456, runSeedHash: "not-hex!" });
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.value).toEqual({ kind: "rating", client: "3d", stars: 5, contact: "a@b.co" });
  });
  it("stripText caps length and removes control chars", () => {
    expect(stripText("a\u0000b<x", 10)).toBe("ab");
    expect(stripText("y".repeat(50), 10)).toHaveLength(10);
  });
  it("admin auth needs a configured token of 16+ chars and an exact match", () => {
    expect(adminAuthorized(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(adminAuthorized(`Bearer ${TOKEN}x`, TOKEN)).toBe(false);
    expect(adminAuthorized(null, TOKEN)).toBe(false);
    expect(adminAuthorized("Bearer short", "short")).toBe(false);
    expect(adminAuthorized("Bearer ", undefined)).toBe(false);
  });
});

describe("POST/GET /api/feedback (Node server)", () => {
  let srv: Awaited<ReturnType<typeof startServer>>;
  const store = new MemoryFeedbackStore();
  const base = () => `http://127.0.0.1:${srv.port}`;
  const post = (body: unknown, headers: Record<string, string> = {}) => fetch(`${base()}/api/feedback`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://play.example", ...headers }, body: JSON.stringify(body) });
  beforeAll(async () => {
    srv = await startServer({ port: 0, host: "127.0.0.1", store: new MemoryProfileStore(), allowedOrigin: "https://play.example", feedbackStore: store, adminToken: TOKEN });
  });
  afterAll(async () => srv.close());

  it("stores valid feedback (sanitised, guest id hashed) and lists it for the admin only", async () => {
    const r = await post(good);
    expect(r.status).toBe(201);
    expect(store.items).toHaveLength(1);
    const e = store.items[0];
    expect(e.text).toBe("The safe dial sticks alert(1)");
    expect(e.guestHash).toMatch(/^[0-9a-f]{16}$/);
    expect(JSON.stringify(e)).not.toContain(good.guestId);
    expect((await fetch(`${base()}/api/feedback`)).status).toBe(401);
    expect((await fetch(`${base()}/api/feedback`, { headers: { Authorization: "Bearer wrong-token-0123456789x" } })).status).toBe(401);
    const list = await fetch(`${base()}/api/feedback?limit=10`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(list.status).toBe(200);
    const j = (await list.json()) as { items: { id: string }[] };
    expect(j.items[0].id).toBe(e.id);
  });
  it("refuses other origins, bad JSON, oversize bodies", async () => {
    expect((await post(good, { Origin: "https://evil.example" })).status).toBe(403);
    expect((await fetch(`${base()}/api/feedback`, { method: "POST", headers: { Origin: "https://play.example" }, body: "{nope" })).status).toBe(400);
    expect((await fetch(`${base()}/api/feedback`, { method: "POST", headers: { Origin: "https://play.example" }, body: "x".repeat(10_000) })).status).toBe(413);
  });
  it("rate limits per guest and per IP", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await post({ ...good, guestId: "g_rate_limit_me" })).status);
    expect(statuses.slice(0, 3)).toEqual([201, 201, 201]);
    expect(statuses).toContain(429);
    // the IP bucket (5/min) is now exhausted too, even for a fresh guest id
    expect((await post({ ...good, guestId: "g_another_guest" })).status).toBe(429);
  });
});

describe("JsonlFeedbackStore (dev mirror)", () => {
  it("appends JSON lines and reloads them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fb-"));
    const s = new JsonlFeedbackStore(dir);
    await s.add({ id: "a1", at: 1, kind: "idea", client: "2d", text: "more rooms" });
    expect(readFileSync(join(dir, "feedback.jsonl"), "utf8").trim().split("\n")).toHaveLength(1);
    const again = new JsonlFeedbackStore(dir);
    expect((await again.list({ limit: 5 }))[0].text).toBe("more rooms");
  });
});
