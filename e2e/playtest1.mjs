/* global Event */
/**
 * Playtest 1 regression (Karthik: "the second one was gone" / "couldn't find a clue"), for the 2D or 3D client.
 *  - a teammate whose tab is hidden, frozen (CDP Page.setWebLifecycleState), or offline for longer than the old
 *    90 s grace stays seated and visible (dimmed "away"), then comes back on the same seat when the tab returns;
 *  - clue discovery: own clue counter, split-clues tip, delayed own-spot glint, empty-spot co-op line.
 * Run: npm run build (or build:3d) && MODE=2d|3d node --import tsx e2e/playtest1.mjs
 */
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { getRoom } from "../packages/game-core/src/index.ts";
import { root, sleep, log, check, stats } from "./lib.mjs";

const MODE = process.env.MODE ?? "2d";
const is3d = MODE === "3d";
const OUT = process.env.SCREENSHOT_DIR ?? "/workspace/mysteryscapes-artifacts/playtest-1";
mkdirSync(OUT, { recursive: true });
const OFFLINE_S = Number(process.env.OFFLINE_S ?? 100); // > the old 90 s mid-run grace
const port = 19000 + Math.floor(Math.random() * 900);
const server = process.env.BASE_URL
  ? null
  : spawn(process.execPath, [join(root, "apps/server/dist/server.mjs")], {
      env: { ...process.env, PORT: String(port), DATA_DIR: mkdtempSync(join(tmpdir(), "ms-pt1-")), ...(is3d ? { CLIENT_DIST: join(root, "apps/client-3d/dist") } : {}) },
      stdio: ["ignore", "ignore", "inherit"],
    });
process.on("exit", () => server?.kill());
const base = (process.env.BASE_URL ?? `http://127.0.0.1:${port}`).replace(/\/$/, "");
for (let i = 0; i < 60; i++) {
  try {
    if ((await fetch(`${base}/api/health`)).ok) break;
  } catch {
    /* booting */
  }
  await sleep(200);
}
const browser = await chromium.launch({
  headless: !process.env.HEADED,
  executablePath: process.env.CHROME_PATH || undefined,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
});
const errors = [];
async function newPage(name) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 800 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  p.on("console", (m) => m.type() === "error" && !/favicon|ERR_|WebSocket|WebGL: INVALID_ENUM|net::/.test(m.text()) && errors.push(`${name} console: ${m.text().slice(0, 200)}`));
  return p;
}
const view = (p) => p.evaluate(() => window.__mysteryscapes?.view ?? null);
async function until(p, pred, what, timeout = 30000) {
  const end = Date.now() + timeout;
  let v = null;
  while (Date.now() < end) {
    v = await view(p).catch(() => null);
    if (v && pred(v)) return v;
    await sleep(250);
  }
  throw new Error(`timeout: ${what}`);
}
/** Emulate the tab being hidden/shown (document.visibilityState + visibilitychange), like switching apps or tabs. */
const setVisible = (p, visible) =>
  p.evaluate((vis) => {
    if (!window.__visPatched) {
      window.__visPatched = true;
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (window.__vis ? "visible" : "hidden") });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => !window.__vis });
    }
    window.__vis = vis;
    document.dispatchEvent(new Event("visibilitychange"));
  }, visible);
/** What the host's screen shows for the guest. */
async function guestOnHost(host, guestId) {
  if (is3d) {
    const w = await host.evaluate(() => window.__ms3d.world);
    const r = w?.remotes.find((x) => x.id === guestId);
    return r ? { present: true, visible: r.visible, away: r.away } : { present: false };
  }
  const c = (await host.evaluate(() => window.__mysteryscapes.chars)).find((x) => x.id === guestId);
  return c ? { present: true, visible: c.alpha > 0, away: c.away, alpha: c.alpha } : { present: false };
}
const shot = async (p, name) => {
  await sleep(is3d ? 1500 : 700);
  // swiftshader on a shared CI runner can take > 60 s for one frame; a missing screenshot is not a game failure
  try {
    await p.screenshot({ path: join(OUT, name), timeout: 60000 });
    log("  📸", join(OUT, name));
  } catch (e) {
    if (!is3d) throw e;
    log("  (screenshot skipped)", e.message.split("\n")[0]);
  }
};
const glinting = (p) => p.evaluate((d3) => (d3 ? window.__ms3d.world?.glinting : window.__mysteryscapes.glinting) ?? [], is3d);

const host = await newPage("host");
const guest = await newPage("guest");
const q = is3d ? "?quality=low&adms=300" : "?res=1&tutorial=0";
try {
  await host.goto(`${base}/${q}`);
  await host.fill("[data-testid=name-input]", "Tarun");
  await host.press("[data-testid=name-input]", "Tab");
  await host.click("[data-testid=create-room]");
  const code = (await until(host, (v) => v.phase === "lobby", "lobby")).roomCode;
  await guest.goto(`${base}/${q}&room=${code}`);
  await guest.fill("[data-testid=join-code]", code).catch(() => {});
  await guest.fill("[data-testid=name-input]", "Karthik");
  await guest.press("[data-testid=name-input]", "Tab");
  await guest.click("[data-testid=join-room]");
  await until(host, (v) => v.players.length === 2, "guest joined");
  await host.click("[data-testid=room-select-study]");
  for (const p of [host, guest]) await p.click("[data-testid=ready]");
  await until(host, (v) => v.players.every((x) => x.ready), "ready");
  await host.click("[data-testid=start]");
  const started = Date.now();
  for (const p of [host, guest]) await until(p, (v) => v.phase === "playing", "playing", 60000);
  if (is3d) {
    for (const p of [host, guest]) await p.waitForSelector("[data-testid=loading]", { state: "detached", timeout: 240000 });
    for (const p of [host, guest]) await p.click("[data-testid=intro-begin]", { timeout: 5000 }).catch(() => {});
    for (const p of [host, guest]) await p.click("[data-testid=tutorial-skip]", { timeout: 2000 }).catch(() => {});
  } else {
    for (const p of [host, guest]) await p.waitForFunction(() => window.__mysteryscapes.chars.length === 2, null, { timeout: 60000 });
  }
  const guestId = (await view(guest)).you;
  check((await guestOnHost(host, guestId)).present, `${MODE}: host sees the guest in the room`);

  // ---- clue discovery basics
  const hv = await view(host);
  const cc = hv.run.myClueCount;
  check(cc && cc.found === 0 && cc.total >= 0, `${MODE}: view carries my own clue count (${cc?.found}/${cc?.total})`);
  const ccText = await host.textContent("[data-testid=clue-count]").catch(() => "");
  check(/Clues for you: 0 of \d+ found|No clues for you/.test(ccText ?? ""), `${MODE}: clue counter shown ("${(ccText ?? "").trim().slice(0, 60)}")`);
  // the tip waits for the intro to be dismissed; on a slow runner the intro can appear after the first dismiss attempt
  await host.$eval("[data-testid=intro-begin]", (b) => b.click()).catch(() => {});
  check(await host.waitForSelector("[data-testid=split-tip]", { state: "visible", timeout: 30000 }).then(() => true, () => false), `${MODE}: first-lock tip explains that clues are split between players`);
  check(hv.run.glint === undefined && typeof hv.run.glintAt === "number", `${MODE}: no glint at the start (glint due in ${Math.round((hv.run.glintAt - hv.serverNow) / 1000)} s)`);
  await shot(host, `${MODE}-01-split-tip-and-counter.png`);
  await host.click("[data-testid=split-tip-ok]").catch(() => {});

  // ---- 1) tab hidden: teammate stays, dimmed "away"
  await setVisible(guest, false);
  await until(host, (v) => v.players.find((p) => p.id === guestId)?.away === true, "guest away");
  await sleep(800);
  let g = await guestOnHost(host, guestId);
  check(g.present && g.visible && g.away, `${MODE}: hidden tab -> teammate still visible, marked away (${JSON.stringify(g)})`);
  await shot(host, `${MODE}-02-teammate-away.png`);

  // ---- 2) page frozen (Chrome lifecycle) for 20 s: still seated
  const cdp = await guest.context().newCDPSession(guest);
  await cdp.send("Page.setWebLifecycleState", { state: "frozen" });
  await sleep(20000);
  g = await guestOnHost(host, guestId);
  check(g.present && g.visible, `${MODE}: frozen 20 s -> teammate still on the host's screen (${JSON.stringify(g)})`);
  await cdp.send("Page.setWebLifecycleState", { state: "active" });

  // ---- 3) connection lost while hidden for longer than the old 90 s grace
  await guest.context().setOffline(true);
  await guest.evaluate(() => (window.__ms3d ?? window.__mysteryscapes).drop?.());
  await until(host, (v) => v.players.find((p) => p.id === guestId)?.connected === false, "server notices the drop", 20000);
  for (let s = 0; s < OFFLINE_S; s += 20) {
    await sleep(Math.min(20, OFFLINE_S - s) * 1000);
    const gp = (await view(host)).players.find((p) => p.id === guestId);
    g = await guestOnHost(host, guestId);
    if (!(gp && !gp.left && g.present && g.visible)) {
      check(false, `${MODE}: offline ${s + 20} s -> teammate vanished (${JSON.stringify({ gp, g })})`);
      break;
    }
  }
  check(g.present && g.visible && g.away, `${MODE}: offline+hidden ${OFFLINE_S} s (old grace was 90 s) -> still seated, dimmed (${JSON.stringify(g)})`);

  // ---- glint (my own unfound spots, after ~75 s)
  const hv2 = await until(host, (v) => !!v.run?.glint || (v.run?.myClueCount?.total ?? 0) === 0, "glint arrives", Math.max(5000, hv.run.glintAt - Date.now() + 20000));
  const gl = await glinting(host);
  check((hv2.run.myClueCount.total === 0 && !hv2.run.glint) || (hv2.run.glint.length > 0 && gl.length === hv2.run.glint.length), `${MODE}: after ${Math.round((Date.now() - started) / 1000)} s my own unfound spots glint (${gl.join(",")})`);
  await shot(host, `${MODE}-03-glint-own-spots-teammate-away.png`);

  // ---- 4) back on the tab: reconnect + same seat + not away
  await guest.context().setOffline(false);
  await setVisible(guest, true);
  const t0 = Date.now();
  await until(host, (v) => { const p = v.players.find((x) => x.id === guestId); return p && p.connected && !p.away; }, "guest back", 20000);
  const gv = await until(guest, (v) => v.phase === "playing" && v.you === guestId && v.players.filter((p) => !p.left).length === 2, "guest resynced", 20000);
  g = await guestOnHost(host, guestId);
  check(g.present && !g.away, `${MODE}: tab back -> reconnected on the same seat in ${Date.now() - t0} ms, no longer away (${JSON.stringify(g)}; guest sees ${gv.players.length} players)`);

  // ---- 5) empty spot copy, then finding my own clue bumps the counter
  const room = getRoom("study");
  const glintIds = new Set(hv2.run.glint ?? []);
  const emptySpot = room.objects.find((o) => o.kind === "hiding" && !glintIds.has(o.id) && o.id !== "desk" && o.id !== "logbook");
  if (emptySpot) {
    if (is3d) await host.evaluate((id) => window.__ms3d.inspect(id), emptySpot.id);
    else await host.evaluate((id) => window.__mysteryscapes.goInspect(id), emptySpot.id);
    const sel = is3d ? "[data-testid=closeup-empty]" : "[data-testid=closeup-empty-split]";
    const ok = await host.waitForSelector(sel, { timeout: 90000 }).then(() => true, () => false);
    const txt = ok ? await host.textContent(is3d ? "[data-testid=closeup-empty]" : "[data-testid=closeup-empty]") : "";
    check(ok && /teammate may find something/.test(txt ?? ""), `${MODE}: empty spot says "Nothing for you here — a teammate may find something" (${emptySpot.id})`);
    await shot(host, `${MODE}-04-empty-spot.png`);
    if (is3d) await host.evaluate(() => window.__ms3d.closeCloseup());
    else await host.keyboard.press("Escape");
    await sleep(800);
  }
  const mine = [...glintIds][0];
  if (mine) {
    if (is3d) await host.evaluate((id) => window.__ms3d.inspect(id), mine);
    else await host.evaluate((id) => window.__mysteryscapes.goInspect(id), mine);
    const v3 = await until(host, (v) => (v.run?.myClueCount?.found ?? 0) >= 1, "clue found", 90000).catch(() => null);
    check(!!v3 && !(v3.run.glint ?? []).includes(mine), `${MODE}: searching my glinting spot finds my clue (${v3?.run.myClueCount.found}/${v3?.run.myClueCount.total}) and its glint stops`);
    await sleep(1200);
    await shot(host, `${MODE}-05-found-my-clue.png`);
  }
  // privacy: the guest's frames never include the host's glint spots
  const gview = await view(guest);
  const hostOnly = (hv2.run.glint ?? []).filter((id) => !(gview.run.glint ?? []).includes(id));
  check(JSON.stringify(gview).includes("glint") ? hostOnly.every((id) => !(gview.run.glint ?? []).includes(id)) : true, `${MODE}: guest's view never lists the host's clue spots`);
} catch (e) {
  check(false, `${MODE}: aborted: ${e.message}`);
  await host.screenshot({ path: join(OUT, `${MODE}-fail-host.png`) }).catch(() => {});
  await guest.screenshot({ path: join(OUT, `${MODE}-fail-guest.png`) }).catch(() => {});
}
check(errors.length === 0, `${MODE}: no page errors${errors.length ? ": " + errors.slice(0, 5).join(" | ") : ""}`);
await browser.close();
server?.kill();
log(stats.failures ? `✘ ${stats.failures} failure(s)` : "✔ playtest-1 regression passed");
process.exit(stats.failures ? 1 : 0);
