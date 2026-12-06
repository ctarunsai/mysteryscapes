import { describe, it, expect, afterAll, beforeAll } from "vitest";
import WebSocket from "ws";
import { MemoryProfileStore } from "@mysteryscapes/game-core";
import { startServer } from "../src/node/server";
import { RateLimiter, corsOrigin, originAllowed, parseAllowedOrigins, takeAll } from "../src/security";

describe("security helpers", () => {
  it("rate limiter allows `limit` calls per window", () => {
    const l = new RateLimiter(2, 1000);
    expect(l.take("ip", 0)).toBe(true);
    expect(l.take("ip", 10)).toBe(true);
    expect(l.take("ip", 20)).toBe(false);
    expect(l.retryAfterSeconds("ip", 20)).toBe(1);
    expect(l.take("other", 20)).toBe(true);
    expect(l.take("ip", 1001)).toBe(true);
    expect(takeAll([new RateLimiter(1, 1000)], "x", 0).ok).toBe(true);
  });
  it("origin parsing and checks", () => {
    expect(parseAllowedOrigins(undefined)).toBe("*");
    expect(parseAllowedOrigins("*")).toBe("*");
    const list = parseAllowedOrigins("https://a.pages.dev/, https://b.example.com");
    expect(list).toEqual(["https://a.pages.dev", "https://b.example.com"]);
    expect(originAllowed(list, "https://a.pages.dev")).toBe(true);
    expect(originAllowed(list, "https://evil.example")).toBe(false);
    expect(originAllowed(list, undefined)).toBe(false);
    expect(originAllowed(list, "http://localhost:8787", "http://localhost:8787")).toBe(true);
    expect(originAllowed("*", undefined)).toBe(true);
    expect(corsOrigin(list, "https://b.example.com")).toBe("https://b.example.com");
    expect(corsOrigin(list, "https://evil.example")).toBe("https://a.pages.dev");
  });
});

describe("server with ALLOWED_ORIGIN + room creation limits", () => {
  let srv: Awaited<ReturnType<typeof startServer>>;
  const base = () => `http://127.0.0.1:${srv.port}`;
  beforeAll(async () => {
    srv = await startServer({ port: 0, host: "127.0.0.1", store: new MemoryProfileStore(), allowedOrigin: "https://play.example", roomCreateLimits: [3, 100] });
  });
  afterAll(async () => srv?.close());

  const wsStatus = (code: string, origin?: string) =>
    new Promise<string>((res) => {
      const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/${code}`, origin ? { headers: { Origin: origin } } : {});
      ws.once("open", () => (ws.close(), res("open")));
      ws.once("unexpected-response", (_req, r) => res(String(r.statusCode)));
      ws.once("error", () => res("error"));
    });

  it("refuses room creation from foreign origins, rate-limits creation, and checks WS Origin", async () => {
    const bad = await fetch(`${base()}/api/rooms`, { method: "POST", headers: { Origin: "https://evil.example" } });
    expect(bad.status).toBe(403);
    const codes: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await fetch(`${base()}/api/rooms`, { method: "POST", headers: { Origin: "https://play.example" } });
      expect(r.status).toBe(201);
      expect(r.headers.get("access-control-allow-origin")).toBe("https://play.example");
      codes.push(((await r.json()) as { roomCode: string }).roomCode);
    }
    const limited = await fetch(`${base()}/api/rooms`, { method: "POST", headers: { Origin: "https://play.example" } });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await wsStatus(codes[0], "https://play.example")).toBe("open");
    expect(await wsStatus(codes[0], "https://evil.example")).toBe("403");
    expect(await wsStatus(codes[0])).toBe("403");
  });
});
