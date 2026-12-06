/* global Event */
/** Shared helpers for the 3D browser tests (real-player, reliability, post-deploy smoke). */
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { root, sleep, log } from "./lib.mjs";

/** Anti-throttling flags: headless Chrome may treat an off-screen test window as occluded and pause it. */
export const CHROME_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
export const ADMIN_TOKEN = process.env.ADMIN_TOKEN ?? "local-e2e-admin-token-0123456789";

/** BASE_URL = test a deployed site (e.g. https://mysteryscapes-3d.pages.dev); otherwise boot the local server + 3D dist. */
export async function boot(name) {
  let server = null;
  let base = process.env.BASE_URL?.replace(/\/$/, "");
  if (!base) {
    const port = 17000 + Math.floor(Math.random() * 900);
    server = spawn(process.execPath, [join(root, "apps/server/dist/server.mjs")], {
      env: { ...process.env, PORT: String(port), DATA_DIR: mkdtempSync(join(tmpdir(), `ms-${name}-`)), CLIENT_DIST: join(root, "apps/client-3d/dist"), ADMIN_TOKEN },
      stdio: ["ignore", "ignore", "inherit"],
    });
    process.on("exit", () => server?.kill());
    base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 75; i++) {
      try {
        if ((await fetch(`${base}/api/health`)).ok) break;
      } catch {
        /* booting */
      }
      await sleep(200);
    }
  }
  const browser = await chromium.launch({ headless: !process.env.HEADED, executablePath: process.env.CHROME_PATH || undefined, args: CHROME_ARGS });
  const errors = [];
  const OUT = process.env.SCREENSHOT_DIR ?? `/workspace/mysteryscapes-artifacts/${name}`;
  mkdirSync(OUT, { recursive: true });
  async function newPage(label, opts = {}) {
    const ctx = opts.context ?? (await browser.newContext({ viewport: { width: 1280, height: 720 }, ...(opts.contextOptions ?? {}) }));
    const p = await ctx.newPage();
    p.on("pageerror", (e) => errors.push(`${label}: ${e.message}`));
    p.on("console", (m) => m.type() === "error" && !/favicon|ERR_|WebSocket|WebGL: INVALID_ENUM|net::|CONTEXT_LOST|context lost/i.test(m.text()) && errors.push(`${label} console: ${m.text().slice(0, 200)}`));
    return p;
  }
  const shot = async (p, file) => {
    await sleep(1200);
    await p.screenshot({ path: join(OUT, file), timeout: 60000 }).catch((e) => log("  (screenshot failed)", e.message));
    log("  📸", join(OUT, file));
  };
  return { base, server, browser, errors, newPage, shot, OUT, close: async () => (await browser.close(), server?.kill()) };
}

export const view = (p) => p.evaluate(() => window.__ms3d?.view ?? null).catch(() => null);
export const world = (p) => p.evaluate(() => window.__ms3d?.world ?? null).catch(() => null);
export async function until(p, pred, what, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = await view(p);
    if (v && pred(v)) return v;
    await sleep(250);
  }
  throw new Error(`timeout: ${what}`);
}
export async function waitFor(fn, what, timeout = 30000, every = 250) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(every);
  }
  throw new Error(`timeout: ${what}`);
}

export const Q = process.env.Q ?? "low";
/** Host opens a new case; returns the room code. */
export async function hostRoom(base, host, name) {
  await host.goto(`${base}/?quality=${Q}&adms=300`);
  await host.fill("[data-testid=name-input]", name);
  await host.press("[data-testid=name-input]", "Tab");
  await host.click("[data-testid=create-room]");
  return (await until(host, (v) => v.phase === "lobby", "lobby")).roomCode;
}
/** Join through the invite link the way a friend would (?room=CODE). */
export async function joinRoom(base, p, code, name) {
  await p.goto(`${base}/?room=${code}&quality=${Q}&adms=300`);
  await p.fill("[data-testid=join-code]", code).catch(() => {});
  await p.fill("[data-testid=name-input]", name).catch(() => {});
  await p.press("[data-testid=name-input]", "Tab").catch(() => {});
  // on a busy CI runner (other players rendering in software GL) Playwright's "stable" check can starve; fall back
  // to a plain DOM click, which is what a real tap does anyway
  await p.click("[data-testid=join-room]", { timeout: 20000 }).catch(() => p.$eval("[data-testid=join-room]", (b) => b.click()));
}
export async function startRun(host, players, roomId = "study") {
  await host.click(`[data-testid=room-select-${roomId}]`);
  for (const p of players) {
    const v = await view(p);
    if (!v.players.find((x) => x.id === v.you)?.ready) await p.click("[data-testid=ready]");
  }
  await until(host, (v) => v.players.filter((x) => !x.left).every((x) => x.ready), "all ready");
  await host.click("[data-testid=start]");
  for (const p of players) await until(p, (v) => v.phase === "playing" && v.run?.roomId === roomId, "playing", 60000);
  for (const p of players) await p.waitForSelector("[data-testid=loading]", { state: "detached", timeout: 240000 });
  for (const p of players) await p.click("[data-testid=intro-begin]", { timeout: 5000 }).catch(() => {});
  for (const p of players) await p.click("[data-testid=tutorial-skip]", { timeout: 1500 }).catch(() => {});
  for (const p of players) await p.click("[data-testid=coach-skip]", { timeout: 1500 }).catch(() => {});
}
/** Emulate the tab being hidden/shown (visibilityState + visibilitychange), like switching apps or tabs. */
export const setVisible = (p, visible) =>
  p.evaluate((vis) => {
    if (!window.__visPatched) {
      window.__visPatched = true;
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (window.__vis ? "visible" : "hidden") });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => !window.__vis });
    }
    window.__vis = vis;
    document.dispatchEvent(new Event("visibilitychange"));
  }, visible);
