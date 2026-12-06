/**
 * End-to-end multiplayer play-through in real headless browsers.
 * Several browser contexts = several players. Plays BOTH rooms start to finish through the UI,
 * including private clues, chat/emotes/pings, a wrong guess, hints (free token + rewarded ad),
 * a reconnect (page reload mid-run), rewarded bonus coins, the between-rooms interstitial and a shop purchase.
 *
 * Run: npm run build && npm run test:e2e
 * Env: BASE_URL (use an already running server), SCREENSHOT_DIR, CHROME_PATH, HEADED=1
 */
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { deduceAnswer, getRoom, WORLD } from "../packages/game-core/src/index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.env.SCREENSHOT_DIR ?? join(root, "e2e", "screenshots");
mkdirSync(SHOTS, { recursive: true });
const log = (...a) => console.log(`[e2e ${new Date().toISOString().slice(11, 19)}]`, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(cond, msg) {
  if (cond) log("  ✔", msg);
  else {
    failures++;
    log("  ✘ FAIL:", msg);
  }
}

async function startServer() {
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

const view = (page) => page.evaluate(() => window.__mysteryscapes?.view ?? null);
async function waitView(page, pred, what, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = await view(page);
    if (v && pred(v)) return v;
    await sleep(100);
  }
  throw new Error(`timeout waiting for ${what}`);
}
const shot = async (page, name) => {
  const path = join(SHOTS, name);
  await page.screenshot({ path });
  log("  📸", path);
};

/** Click a room object on the Phaser canvas by its world coordinates (proves canvas input works). */
async function clickCanvasObject(page, roomId, objectId, opts = {}) {
  const o = getRoom(roomId).objects.find((x) => x.id === objectId);
  const box = await page.locator("[data-testid=stage] canvas").boundingBox();
  const s = box.width / WORLD.width;
  await page.mouse.click(box.x + o.x * s, box.y + o.y * s, opts);
}

async function enterAnswer(page, pub, answer) {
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
  }
  await page.click("[data-testid=submit-answer]");
}

async function searchAll(page, roomId, useCanvasFor = null) {
  for (const o of getRoom(roomId).objects.filter((x) => x.kind === "hiding")) {
    if (o.id === useCanvasFor) await clickCanvasObject(page, roomId, o.id);
    else await page.click(`[data-testid=search-${o.id}]`);
    await sleep(60);
  }
}

async function collectFacts(pages) {
  const all = [];
  for (const p of pages) all.push(...(await p.$$eval("[data-testid=clue]", (els) => els.map((e) => JSON.parse(e.dataset.fact)))));
  return all;
}

async function assertNoInterstitial(pages, when) {
  for (const p of pages) if ((await p.locator("[data-testid=ad-overlay-interstitial]").count()) > 0) check(false, `no interstitial during ${when}`);
}

async function playRoom(pages, roomId, label, extras) {
  const [host] = pages;
  for (const p of pages) await waitView(p, (v) => v.phase === "playing" && v.run?.roomId === roomId, `${label} playing`);
  check(true, `${label}: all ${pages.length} players are in the shared room (${roomId})`);
  for (let i = 0; i < 3; i++) {
    const v0 = await waitView(host, (v) => v.run?.puzzleIndex === i, `puzzle ${i}`);
    const pub = v0.run.current;
    log(`${label} lock ${i + 1}/3: ${pub.kind} (“${pub.title}”)`);
    for (const [idx, p] of pages.entries()) await searchAll(p, roomId, idx === 1 && i === 0 ? getRoom(roomId).objects.find((o) => o.kind === "hiding").id : null);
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
    const submitter = pages[i % pages.length];
    await enterAnswer(submitter, pub, answer);
    if (i < 2) await waitView(host, (v) => v.run?.puzzleIndex === i + 1, "advance");
  }
  for (const p of pages) await waitView(p, (v) => v.phase === "results", `${label} results`);
  const v = await view(host);
  check(v.result.escaped && v.result.coins > 0, `${label}: escaped with ${v.result.stars}★, score ${v.result.score}, +${v.result.coins} coins`);
  return v.result;
}

async function main() {
  const { base, stop } = await startServer();
  log("server:", base);
  const browser = await chromium.launch({ headless: !process.env.HEADED, executablePath: process.env.CHROME_PATH || undefined, args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"] });
  const errors = [];
  const names = ["Asha", "Ravi", "Meera", "Karthik"];
  const pages = [];
  const q = "ads=dev&adms=400&adcooldown=0";
  for (let i = 0; i < 4; i++) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`${names[i]}: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && !/favicon|WebSocket connection to .* failed/.test(m.text()) && errors.push(`${names[i]} console: ${m.text()}`));
    pages.push(page);
  }
  try {
    // ---------- Menu + create room ----------
    const [host, p2, p3, p4] = pages;
    await host.goto(`${base}/?${q}`);
    await host.fill("[data-testid=name-input]", names[0]);
    await host.press("[data-testid=name-input]", "Tab");
    await host.click("[data-testid=opt-color-ruby]");
    await host.click("[data-testid=opt-hat-cap]");
    await shot(host, "01-menu-character.png");
    await host.click("[data-testid=create-room]");
    const code = (await waitView(host, (v) => v.phase === "lobby", "host lobby")).roomCode;
    check(/^[A-Z2-9]{5}$/.test(code), `room created with code ${code}`);

    // ---------- Friends join via invite link ----------
    const colors = ["ruby", "mint", "violet", "sun"];
    const bodies = ["classic", "round", "classic", "round"];
    for (const [i, p] of [p2, p3].entries()) {
      await p.goto(`${base}/?room=${code}&${q}`);
      await p.fill("[data-testid=name-input]", names[i + 1]);
      await p.press("[data-testid=name-input]", "Tab");
      await p.click(`[data-testid=opt-color-${colors[i + 1]}]`);
      await p.click(`[data-testid=opt-body-${bodies[i + 1]}]`);
      check((await p.inputValue("[data-testid=join-code]")) === code, `${names[i + 1]}: invite link pre-fills the code`);
      await p.click("[data-testid=join-room]");
      await waitView(p, (v) => v.phase === "lobby", `${names[i + 1]} lobby`);
    }
    await waitView(host, (v) => v.players.length === 3, "3 players");
    await p3.click("[data-testid=role-medium]").catch(() => {});
    await p2.click("[data-testid=role-navigator]").catch(() => {});
    for (const p of [host, p2, p3]) await p.click("[data-testid=ready]");
    await host.click("[data-testid=room-select-study]");
    await waitView(host, (v) => v.players.every((p) => p.ready), "all ready");
    const lv = await view(host);
    check(new Set(lv.players.map((p) => p.role)).size === 3, "roles are unique");
    await shot(host, "02-lobby-3-players.png");
    await host.click("[data-testid=start]");

    // ---------- Room 1: The Study (3 players) ----------
    const team1 = [host, p2, p3];
    const result1 = await playRoom(team1, "study", "Room 1", {
      0: async () => {
        // wrong guess costs time
        await p2.click("[data-testid=submit-answer]").catch(() => {});
        const pub = (await view(p2)).run.current;
        const wrong = pub.input.type === "digits" ? "0000" : pub.input.type === "word" ? "WRONG" : null;
        if (wrong) {
          await (pub.input.type === "digits" ? p2.fill("[data-testid=answer-digits]", wrong) : p2.fill("[data-testid=answer-word]", wrong));
          await p2.click("[data-testid=submit-answer]");
        } else {
          if (pub.input.type === "symbols") for (let k = 0; k < pub.input.length; k++) await p2.click(`[data-testid=glyph-${k}]`);
          else for (const it of [...pub.input.items].reverse()) await p2.click(`[data-testid=item-${it.replace(/\W+/g, "_")}]`);
          await p2.click("[data-testid=submit-answer]");
        }
        const v = await waitView(host, (v) => v.run.wrongGuesses >= 1, "wrong guess registered", 5000).catch(() => null);
        check(!!v, "a wrong guess is shared with the team (+15s penalty)");
        await sleep(900);
        // chat, quick phrase, emote, ping (canvas shift-click)
        await p2.fill("[data-testid=chat-input]", "I have digit #2! <b>not bold</b>");
        await p2.press("[data-testid=chat-input]", "Enter");
        await p3.click("[data-testid=quick-1]");
        await host.click("[data-testid=emote-4]");
        await host.keyboard.down("Shift");
        await clickCanvasObject(host, "study", getRoom("study").devices[pub.kind]);
        await host.keyboard.up("Shift");
        const cv = await waitView(p3, (v) => v.chat.length >= 2, "chat delivered");
        check(cv.chat.some((c) => c.text.includes("<b>not bold</b>")), "chat delivered to teammates as plain text (no HTML injection)");
        check((await p3.locator(".chat-log b:has-text('not bold')").count()) === 0, "chat text not rendered as HTML");
        // free hint token through the hint modal
        await host.click("[data-testid=hint]");
        await host.click("[data-testid=hint-token]");
        await waitView(host, (v) => v.run.hints.length === 1, "hint revealed");
        check(true, "free hint token used via the hint modal");
        await sleep(300);
        await shot(host, "03-study-host-view.png");
        await shot(p2, "04-study-teammate-private-clues.png");
      },
      1: async () => {
        // reconnect: Meera reloads her tab mid-run and keeps her seat + clues
        const before = await view(p3);
        await p3.reload();
        const after = await waitView(p3, (v) => v.phase === "playing", "Meera back");
        check(after.you === before.you, "reload/reconnect resumes the same seat");
        check(JSON.stringify(after.myClues.map((c) => c.id)) === JSON.stringify(before.myClues.map((c) => c.id)), "private clues restored after reconnect");
        await waitView(host, (v) => v.players.every((p) => p.connected), "everyone connected again");
        // use the 2nd free token, then a rewarded ad hint
        await host.click("[data-testid=hint]");
        await host.click("[data-testid=hint-token]");
        await waitView(host, (v) => v.run.hintTokens === 0, "tokens used");
        await sleep(200);
        await host.click("[data-testid=hint]");
        await host.waitForSelector("[data-testid=hint-modal]");
        await shot(host, "05-hint-modal-ad-or-coins.png");
        await host.click("[data-testid=hint-ad]");
        await host.waitForSelector("[data-testid=ad-overlay-rewarded]");
        await shot(host, "06-rewarded-ad-placeholder.png");
        await host.waitForSelector("[data-testid=ad-claim]:not([disabled])");
        await host.click("[data-testid=ad-claim]");
        const hv = await waitView(host, (v) => v.run.hints.length === 2 && v.run.adHintsLeft === 1, "ad hint granted");
        check(hv.run.hints.length === 2, "rewarded ad grants exactly one extra hint");
      },
    });

    // ---------- Results + rewarded bonus coins ----------
    await sleep(300);
    await shot(host, "07-study-escaped-results.png");
    const walletBefore = (await view(p2)).wallet.coins;
    check(walletBefore === result1.coins, `coins credited by the server (${walletBefore})`);
    await p2.click("[data-testid=bonus-ad]");
    await p2.waitForSelector("[data-testid=ad-claim]:not([disabled])");
    await p2.click("[data-testid=ad-claim]");
    const bv = await waitView(p2, (v) => v.wallet.coins > walletBefore, "bonus coins");
    check(bv.wallet.coins === walletBefore + Math.ceil(result1.coins * 0.5), `rewarded bonus coins: ${walletBefore} -> ${bv.wallet.coins}`);

    // ---------- Between rooms: interstitial ----------
    await host.click("[data-testid=next-room]");
    await p2.waitForSelector("[data-testid=ad-overlay-interstitial]", { timeout: 5000 });
    await shot(p2, "08-interstitial-between-rooms.png");
    check(true, "interstitial shown only between rooms");
    for (const p of team1) {
      await p.waitForSelector("[data-testid=ad-claim]:not([disabled])", { timeout: 5000 }).catch(() => {});
      if (await p.locator("[data-testid=ad-claim]").count()) await p.click("[data-testid=ad-claim]");
    }
    // ---------- 4th friend joins; host buys + equips a cosmetic ----------
    await p4.goto(`${base}/?room=${code}&${q}`);
    await p4.fill("[data-testid=name-input]", names[3]);
    await p4.press("[data-testid=name-input]", "Tab");
    await p4.click("[data-testid=opt-color-sun]");
    await p4.click("[data-testid=join-room]");
    await waitView(host, (v) => v.players.length === 4, "4 players");
    const coins = (await view(host)).wallet.coins;
    if (coins >= 20) {
      await host.click("[data-testid=buy-hat-detective]");
      await waitView(host, (v) => v.wallet.unlocked.includes("hat:detective"), "purchase");
      await host.click("[data-testid=opt-hat-detective]");
      const ev = await waitView(p4, (v) => v.players.find((p) => p.customization.name === "Asha")?.customization.hat === "detective", "hat visible to others");
      check(!!ev, `cosmetic bought with coins (${coins} -> ${(await view(host)).wallet.coins}) and visible to teammates`);
    } else check(false, `expected >=20 coins to test shop, had ${coins}`);
    const lv2 = await view(host);
    check(lv2.selectedRoom === "lighthouse", "next room pre-selected: Lighthouse Cellar");
    for (const p of pages) await p.click("[data-testid=ready]");
    await waitView(host, (v) => v.players.length === 4 && v.players.every((p) => p.ready), "4 ready");
    await shot(host, "09-lobby-4-players-room2.png");
    await host.click("[data-testid=start]");

    // ---------- Room 2: Lighthouse Cellar (4 players) ----------
    await playRoom(pages, "lighthouse", "Room 2", {
      0: async () => {
        await sleep(300);
        await shot(p4, "10-lighthouse-4-players.png");
      },
      2: async (pub) => {
        if (pub.kind === "cipher") {
          await sleep(100);
        }
        await shot(host, "11-lighthouse-final-lock.png");
      },
    });
    await sleep(300);
    await shot(host, "12-lighthouse-escaped-results.png");
    check(errors.length === 0, `no browser errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  } catch (e) {
    failures++;
    log("✘ ERROR", e.stack ?? e);
    for (const [i, p] of pages.entries()) await p.screenshot({ path: join(SHOTS, `zz-failure-player${i + 1}.png`) }).catch(() => {});
  } finally {
    await browser.close();
    stop();
  }
  log(failures ? `FAILED with ${failures} problem(s)` : "ALL E2E CHECKS PASSED");
  process.exit(failures ? 1 : 0);
}

main();
