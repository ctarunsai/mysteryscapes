/**
 * 3D client frame-rate + render-cost benchmark and "beauty" screenshots.
 * Host on desktop 1280x720, guest on a phone viewport (touch: joystick + tap-to-inspect), both rooms.
 * NOTE: on a box without a GPU this runs on SwiftShader (CPU rasteriser), so FPS here is a worst case;
 * draw calls / triangles are GPU-independent and are the numbers to compare against the budget.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { root, sleep, log } from "./lib.mjs";

const OUT = process.env.SCREENSHOT_DIR ?? "/workspace/mysteryscapes-artifacts/3d";
mkdirSync(OUT, { recursive: true });
const port = 19000 + Math.floor(Math.random() * 900);
const server = spawn(process.execPath, [join(root, "apps/server/dist/server.mjs")], {
  env: { ...process.env, PORT: String(port), DATA_DIR: mkdtempSync(join(tmpdir(), "ms3d-b-")), CLIENT_DIST: join(root, "apps/client-3d/dist") },
  stdio: ["ignore", "ignore", "inherit"],
});
process.on("exit", () => server.kill());
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 50; i++) {
  try {
    if ((await fetch(`${base}/api/health`)).ok) break;
  } catch {
    /* booting */
  }
  await sleep(200);
}
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--ignore-gpu-blocklist"] });
const host = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36" })).newPage();
const view = (p) => p.evaluate(() => window.__ms3d?.view ?? null);
async function until(p, pred, what, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = await view(p);
    if (v && pred(v)) return v;
    await sleep(150);
  }
  throw new Error(`timeout ${what}`);
}
const results = {};
await host.goto(`${base}/?quality=medium`);
await host.click("[data-testid=create-room]");
const lv = await until(host, (v) => v.phase === "lobby", "lobby");

for (const roomId of ["study", "lighthouse"]) {
  if (roomId === "study") {
    await phone.goto(`${base}/?room=${lv.roomCode}`);
    await phone.click("[data-testid=opt-body-tall]").catch(() => {});
    await phone.click("[data-testid=join-room]");
  }
  await until(host, (v) => v.phase === "lobby" && v.players.filter((p) => p.connected).length === 2, "2 players");
  await host.click(`[data-testid=room-select-${roomId}]`);
  for (const p of [host, phone]) {
    const pv = await view(p);
    if (!pv.players.find((x) => x.id === pv.you).ready) await p.click("[data-testid=ready]");
  }
  await until(host, (v) => v.players.every((p) => p.ready), "ready");
  await host.click("[data-testid=start]");
  const t0 = Date.now();
  await Promise.all([host, phone].map((p) => p.waitForSelector("[data-testid=loading]", { state: "detached", timeout: 180000 })));
  const loadMs = Date.now() - t0;
  for (const p of [host, phone]) await p.click("[data-testid=intro-begin]").catch(() => {});
  await sleep(2500);
  // phone: joystick walk + tap prompt
  const pv = (await phone.evaluate(() => window.__ms3d.world)).quality;
  const firstHiding = roomId === "study" ? "globe" : "porthole";
  await phone.evaluate((id) => window.__ms3d.teleportTo(id), firstHiding);
  await sleep(2500);
  await phone.screenshot({ path: join(OUT, `10-${roomId}-phone.png`) });
  await phone.click("[data-testid=inspect-prompt]").catch(() => {});
  await sleep(2500);
  await phone.screenshot({ path: join(OUT, `11-${roomId}-phone-closeup.png`) });
  await phone.keyboard.press("Escape").catch(() => {});
  results[`${roomId}_phone_default_quality`] = pv;
  // measure on the host while the phone page is backgrounded (rAF throttled → host gets the CPU)
  await phone.evaluate(() => window.__ms3d.setQuality("low"));
  const per = {};
  for (const q of ["low", "medium", "high"]) {
    await host.evaluate((qq) => window.__ms3d.setQuality(qq), q);
    await sleep(3000);
    const samples = [];
    for (let i = 0; i < 6; i++) {
      samples.push((await host.evaluate(() => window.__ms3d.world)).stats);
      await sleep(1000);
    }
    const avg = (k) => Math.round((samples.reduce((a, s) => a + s[k], 0) / samples.length) * 10) / 10;
    per[q] = { fps: avg("fps"), cpuSubmitMs: avg("frameMs"), drawCalls: Math.max(...samples.map((s) => s.drawCalls)), triangles: Math.max(...samples.map((s) => s.triangles)) };
    log(roomId, q, JSON.stringify(per[q]));
    if (q !== "low") {
      await host.evaluate((id) => window.__ms3d.teleportTo(id), roomId === "study" ? "rug" : "telegraph");
      await sleep(2500);
      await host.screenshot({ path: join(OUT, `09-${roomId}-${q}.png`) });
    }
  }
  results[roomId] = { loadMsBothClients: loadMs, ...per };
  await host.evaluate(() => window.__ms3d.setQuality("medium"));
  // finish the room quickly through the protocol is not possible without clues; abandon back to the lobby
  await host.evaluate(() => window.__ms3d.abandon());
  if (roomId === "study") {
    await until(host, (v) => v.phase === "lobby", "back in lobby", 15000);
    await until(phone, (v) => v.phase === "lobby", "phone back in lobby", 15000);
  }
}
writeFileSync(join(OUT, "perf.json"), JSON.stringify(results, null, 2));
log(JSON.stringify(results, null, 2));
await browser.close();
process.exit(0);
