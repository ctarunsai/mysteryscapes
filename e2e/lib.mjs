/** Shared helpers for the browser play-through tests. */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { deduceAnswer, getRoom, WORLD } from "../packages/game-core/src/index.ts";
import { LAYOUTS } from "../apps/client/src/game/layouts.ts";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export let SHOTS = process.env.SCREENSHOT_DIR ?? join(root, "e2e", "screenshots");
mkdirSync(SHOTS, { recursive: true });
export const log = (...a) => console.log(`[e2e ${new Date().toISOString().slice(11, 19)}]`, ...a);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const stats = { failures: 0 };
export function check(cond, msg) {
  if (cond) log("  ✔", msg);
  else {
    stats.failures++;
    log("  ✘ FAIL:", msg);
  }
}

export async function startServer() {
  if (process.env.BASE_URL) return { base: process.env.BASE_URL.replace(/\/$/, ""), stop: () => {} };
  const port = 18000 + Math.floor(Math.random() * 1000);
  const proc = spawn(process.execPath, [join(root, "apps/server/dist/server.mjs")], {
    env: { ...process.env, PORT: String(port), DATA_DIR: mkdtempSync(join(tmpdir(), "ms-e2e-")) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) break;
    } catch {
      /* not up yet */
    }
    await sleep(200);
  }
  return { base, stop: () => proc.kill() };
}

export const view = (page) => page.evaluate(() => window.__mysteryscapes?.view ?? null);
export async function waitView(page, pred, what, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = await view(page);
    if (v && pred(v)) return v;
    await sleep(100);
  }
  throw new Error(`timeout waiting for ${what}`);
}
export const shot = async (page, name) => {
  const path = join(SHOTS, name);
  await page.screenshot({ path });
  log("  📸", path);
};

/** Click a room object on the Phaser canvas at the centre of its hotspot outline (walks there and opens it; Shift = point). */
export async function clickCanvasObject(page, roomId, objectId, opts = {}) {
  const poly = LAYOUTS[roomId].hotspots[objectId];
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  const box = await page.locator("[data-testid=stage] canvas").boundingBox();
  const s = box.width / WORLD.width;
  await page.mouse.click(box.x + ((Math.min(...xs) + Math.max(...xs)) / 2) * s, box.y + ((Math.min(...ys) + Math.max(...ys)) / 2) * s, opts);
}

/** Wait until the close-up for objectId is open and its search (if any) has resolved. */
export async function waitCloseup(page, objectId, timeout = 90000) {
  const t0 = Date.now();
  const trail = [];
  for (;;) {
    const ok = await page.waitForSelector(`[data-testid=closeup][data-object=${objectId}]`, { timeout: 10000 }).then(() => true, () => false);
    if (ok) break;
    const st = await page.evaluate(async () => ({ vis: document.visibilityState, focus: document.hasFocus(), raf: await Promise.race([new Promise((r) => window.requestAnimationFrame(() => r("ok"))), new Promise((r) => setTimeout(() => r("STALLED"), 3000))]), walk: window.__mysteryscapes.walk, fps: Math.round(window.__mysteryscapes.fps * 10) / 10, cu: [...document.querySelectorAll("[data-testid=closeup]")].map((el) => { const r = el.getBoundingClientRect(); const cs = window.getComputedStyle(el); return `${el.dataset.object} ${Math.round(r.width)}x${Math.round(r.height)} vis=${el.checkVisibility?.()} ${cs.display}/${cs.visibility}/${cs.opacity} parentDisplay=${el.parentElement ? window.getComputedStyle(el.parentElement).display : "-"}`; }) })).catch((er) => ({ evalError: er.message.split("\n")[0] }));
    trail.push(`${Math.round((Date.now() - t0) / 1000)}s ${JSON.stringify(st)}`);
    if (Date.now() - t0 > timeout) throw new Error(`close-up ${objectId} did not open:\n  ${trail.join("\n  ")}`);
  }
  if (trail.length) log(`(slow close-up ${objectId}: ${Math.round((Date.now() - t0) / 1000)} s)\n  ${trail.join("\n  ")}`);
  await page.waitForFunction(() => !document.querySelector(".cu-searching"), null, { timeout: 8000 });
}

export async function closeCloseup(page) {
  if (!(await page.locator("[data-testid=closeup]").count())) return;
  await page.keyboard.press("Escape");
  await page.waitForSelector("[data-testid=closeup]", { state: "detached", timeout: 5000 });
}

/** Search an object the way a player does: walk to it (search list), lean in (close-up), step back (Esc). */
export async function searchSpot(page, roomId, objectId, viaCanvas = false) {
  await closeCloseup(page);
  if (viaCanvas) await clickCanvasObject(page, roomId, objectId);
  else await page.$eval(`[data-testid=search-${objectId}]`, (el) => el.click());
  await waitCloseup(page, objectId);
  await closeCloseup(page);
}

/** Enter an answer on the device's close-up (walks to the lock first). */
export async function enterAnswer(page, pub, answer) {
  if (!(await page.locator(`[data-testid=closeup][data-object=${pub.objectId}]`).count())) {
    await closeCloseup(page);
    await page.click("[data-testid=goto-device]");
    await waitCloseup(page, pub.objectId);
  }
  const t = pub.input.type;
  if (t === "digits") await page.fill("[data-testid=answer-digits]", answer);
  else if (t === "word") {
    await page.fill("[data-testid=answer-word]", answer);
  } else if (t === "symbols") {
    await page.click("[data-testid=clear-answer]");
    for (const ch of [...answer]) await page.click(`[data-testid=glyph-${pub.input.palette.indexOf(ch)}]`);
  } else if (t === "order") {
    await page.click("[data-testid=clear-answer]");
    for (const item of answer.split(",")) await page.click(`[data-testid=item-${item.replace(/\W+/g, "_")}]`);
  } else if (t === "grid") {
    await page.click("[data-testid=clear-answer]");
    for (const rc of answer.split(",")) {
      const [r, c] = rc.split(":");
      await page.click(`[data-testid=cell-${r}-${c}]`);
    }
  } else if (t === "colors") {
    await page.click("[data-testid=clear-answer]");
    for (const name of answer.split(",")) await page.click(`[data-testid=dye-${name}]`);
  }
  await page.click("[data-testid=submit-answer]");
}

export async function searchAll(page, roomId, useCanvasFor = null) {
  for (const o of getRoom(roomId).objects.filter((x) => x.kind === "hiding")) await searchSpot(page, roomId, o.id, o.id === useCanvasFor);
}

export async function collectFacts(pages) {
  const all = [];
  for (const p of pages) all.push(...(await p.$$eval("[data-testid=clue]", (els) => els.map((e) => JSON.parse(e.dataset.fact)))));
  return all;
}


export function setShotDir(dir) {
  SHOTS = dir;
  mkdirSync(SHOTS, { recursive: true });
}

export async function assertNoInterstitial(pages, when) {
  for (const p of pages) if ((await p.locator("[data-testid=ad-overlay-interstitial]").count()) > 0) check(false, `no interstitial during ${when}`);
}

let lockoutDone = false;
export async function playRoom(pages, roomId, label, extras = {}, onAnswer = null) {
  const [host] = pages;
  for (const p of pages) await waitView(p, (v) => v.phase === "playing" && v.run?.roomId === roomId, `${label} playing`);
  check(true, `${label}: all ${pages.length} players are in the shared room (${roomId})`);
  // first-run coach marks are non-blocking, but tests click the canvas: put them away
  await sleep(500);
  for (const p of pages) if (await p.locator("[data-testid=coach]:visible").count()) await p.click("[data-testid=coach-skip]").catch(() => {});
  for (let i = 0; i < 3; i++) {
    const v0 = await waitView(host, (v) => v.run?.puzzleIndex === i, `puzzle ${i}`);
    const pub = v0.run.current;
    log(`${label} lock ${i + 1}/3: ${pub.kind} (“${pub.title}”)`);
    await Promise.all(pages.map((p, idx) => searchAll(p, roomId, idx === 1 && i === 0 ? getRoom(roomId).objects.find((o) => o.kind === "hiding").id : null)));
    for (const p of pages) await waitView(p, (v) => v.run.searched.filter((s) => s.by.length === pages.length).length === getRoom(roomId).objects.filter((o) => o.kind === "hiding").length, "all searched");
    await sleep(200);
    // Private clues differ per player (each sees only their own)
    const perPlayer = [];
    for (const p of pages) perPlayer.push(await p.$$eval("[data-testid=clue]", (els) => els.map((e) => e.textContent)));
    const holders = perPlayer.filter((c) => c.length > 0).length;
    check(holders >= 2, `${label} lock ${i + 1}: clues are split across ${holders} players`);
    const flat = perPlayer.flat();
    check(new Set(flat).size === flat.length, `${label} lock ${i + 1}: no clue is shown to two players`);
    if (extras[i]) await extras[i](pub, perPlayer);
    const facts = await collectFacts(pages);
    const answer = deduceAnswer(pub, facts);
    check(!!answer, `${label} lock ${i + 1}: pooling everyone's clues gives a unique answer`);
    const solo = pages.length > 0 ? perPlayer.map((_, k) => k) : [];
    for (const k of solo) {
      const mine = await pages[k].$$eval("[data-testid=clue]", (els) => els.map((e) => JSON.parse(e.dataset.fact)));
      if (deduceAnswer(pub, mine)) check(false, `${label} lock ${i + 1}: player ${k} could solve alone`);
    }
    await assertNoInterstitial(pages, `${label} lock ${i + 1}`);
    if (onAnswer) onAnswer(pub, answer, Date.now());
    const submitter = pages[i % pages.length];
    if (process.env.E2E_LOCKOUT && !lockoutDone && pub.input.type === "digits") {
      lockoutDone = true;
      // 3 wrong codes on a digit lock jam it for the whole team (escalating lockout, protocol v2)
      const wrong = (answer[0] === "0" ? "1" : "0").repeat(pub.input.length);
      for (let k = 0; k < 3; k++) {
        await enterAnswer(submitter, pub, wrong);
        await sleep(1000);
      }
      const jammed = await submitter.waitForSelector("[data-testid=lockout]", { timeout: 6000 }).then(() => true, () => false);
      const disabled = jammed && (await submitter.$eval("[data-testid=submit-answer]", (b) => b.disabled));
      const other = await view(pages[(i + 1) % pages.length]);
      check(jammed && disabled && !!other.run.lockedUntil, `${label}: 3 wrong codes jam the ${pub.objectId} for everyone (countdown, submit disabled)`);
      await shot(submitter, `${label.replace(/\W+/g, "-")}-lockout.png`);
      await waitView(host, (v) => !v.run.lockedUntil || v.run.lockedUntil < v.serverNow, "lock released", 15000).catch(() => {});
      await sleep(5500);
    }
    await enterAnswer(submitter, pub, answer);
    if (i < 2) await waitView(host, (v) => v.run?.puzzleIndex === i + 1, "advance");
    await sleep(1600);
    if (i < 2) await closeCloseup(submitter);
  }
  for (const p of pages) await waitView(p, (v) => v.phase === "results", `${label} results`);
  const v = await view(host);
  check(v.result.escaped && v.result.coins > 0, `${label}: escaped with ${v.result.stars}★, score ${v.result.score}, +${v.result.coins} coins`);
  return v.result;
}

