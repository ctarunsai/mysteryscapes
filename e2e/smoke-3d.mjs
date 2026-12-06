/** Quick visual smoke for the 3D client: 2 players, start a room, screenshot. */
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { root, sleep, log } from "./lib.mjs";

const OUT = process.env.OUT ?? "/workspace/mysteryscapes-artifacts/3d/dev";
const ROOM = process.env.ROOM ?? "study";
const port = 18000 + Math.floor(Math.random() * 1000);
const proc = spawn(process.execPath, [join(root, "apps/server/dist/server.mjs")], {
  env: { ...process.env, PORT: String(port), DATA_DIR: mkdtempSync(join(tmpdir(), "ms3d-")), CLIENT_DIST: join(root, "apps/client-3d/dist") },
  stdio: ["ignore", "ignore", "inherit"],
});
process.on("exit", () => proc.kill());
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 50; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* booting */ } await sleep(200); }
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--ignore-gpu-blocklist"] });
const pages = [];
for (let i = 0; i < 2; i++) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const p = await ctx.newPage();
  p.on("console", (m) => (m.type() === "error" || m.type() === "warning") && log(`p${i} ${m.type()}:`, m.text().slice(0, 300)));
  p.on("pageerror", (e) => log(`p${i} pageerror:`, e.message));
  pages.push(p);
}
const v = (p) => p.evaluate(() => window.__ms3d?.view);
const until = async (p, f, what, t = 60000) => { const end = Date.now() + t; while (Date.now() < end) { const x = await v(p); if (x && f(x)) return x; await sleep(150); } throw new Error("timeout " + what); };
const [a, b] = pages;
await a.goto(base + "/?quality=" + (process.env.Q ?? "medium"));
await a.fill("[data-testid=name-input]", "Asha"); await a.press("[data-testid=name-input]", "Tab");
await a.click("[data-testid=create-room]");
const lv = await until(a, (x) => x.phase === "lobby", "lobby");
await b.goto(`${base}/?room=${lv.roomCode}&quality=${process.env.Q ?? "medium"}`);
await b.click("[data-testid=opt-body-round]").catch(() => {});
if (process.env.LOOK) for (const id of ["opt-skin-ebony", "opt-hair-blonde", "opt-outfit-burgundy"]) await b.click(`[data-testid=${id}]`).catch((e) => log("look click", e.message));
if (process.env.LOOK) for (const id of ["opt-skin-porcelain", "opt-hair-auburn", "opt-outfit-navy"]) await a.click(`[data-testid=${id}]`).catch((e) => log("look click", e.message));
await b.fill("[data-testid=join-code]", lv.roomCode).catch(() => {});
await b.click("[data-testid=join-room]").catch(() => {});
await until(b, (x) => x.phase === "lobby", "b lobby");
await a.click(`[data-testid=room-select-${ROOM}]`);
for (const p of pages) await p.click("[data-testid=ready]");
await sleep(300);
await a.click("[data-testid=start]");
for (const p of pages) await until(p, (x) => x.phase === "playing", "playing");
const t0 = Date.now();
for (const p of pages) {
  for (let k = 0; k < 120; k++) {
    if (!(await p.$("[data-testid=loading]"))) break;
    if (k % 5 === 0) log("loading", await p.$eval("[data-testid=loading]", (e) => e.textContent + " " + e.querySelector(".bar span")?.style.width).catch(() => "?"));
    await sleep(1000);
  }
}
log("loaded in", Date.now() - t0, "ms");
for (const p of pages) await p.click("[data-testid=intro-begin]").catch(() => {});
await sleep(2500);
await a.screenshot({ path: `${OUT}/${ROOM}-a.png` });
await b.screenshot({ path: `${OUT}/${ROOM}-b.png` });
log(JSON.stringify(await a.evaluate(() => window.__ms3d.world)));
log("probe", JSON.stringify(await a.evaluate(() => window.__ms3d.probe())));
log(await a.evaluate(() => { const c = document.querySelector("canvas.gl"); return JSON.stringify({ w: c.width, h: c.height, cw: c.clientWidth, ch: c.clientHeight }); }));
if (process.env.HOLD) await sleep(Number(process.env.HOLD));
await browser.close();
proc.kill();
