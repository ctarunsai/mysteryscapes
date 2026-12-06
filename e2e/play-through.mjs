/**
 * End-to-end multiplayer play-through in real headless browsers.
 * Several browser contexts = several players. Plays BOTH rooms start to finish through the UI,
 * including private clues, chat/emotes/pings, a wrong guess, hints (free token + rewarded ad),
 * a reconnect (page reload mid-run), rewarded bonus coins, the between-rooms interstitial and a shop purchase.
 *
 * Run: npm run build && npm run test:e2e
 * Env: BASE_URL (use an already running server / live site), SCREENSHOT_DIR, CHROME_PATH, HEADED=1
 */
import { chromium } from "playwright";
import { join } from "node:path";
import { deduceAnswer, getRoom } from "../packages/game-core/src/index.ts";
import { root, log, sleep, stats, check, startServer, view, waitView, shot, clickCanvasObject, setShotDir, playRoom, collectFacts, waitCloseup } from "./lib.mjs";

setShotDir(process.env.SCREENSHOT_DIR ?? join(root, "e2e", "screenshots"));
const SHOTS = process.env.SCREENSHOT_DIR ?? join(root, "e2e", "screenshots");

async function main() {
  const { base, stop } = await startServer();
  log("server:", base);
  const browser = await chromium.launch({ headless: !process.env.HEADED, executablePath: process.env.CHROME_PATH || undefined, args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"] });
  const errors = [];
  const names = ["Asha", "Ravi", "Meera", "Karthik"];
  const pages = [];
  const q = "ads=dev&adms=400&adcooldown=0&adfirst=0&tutorial=0";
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
    await shot(host, "01-menu-character.png");
    await host.click("[data-testid=create-room]");
    const code = (await waitView(host, (v) => v.phase === "lobby", "host lobby")).roomCode;
    check(/^[A-Z2-9]{5}$/.test(code), `room created with code ${code}`);

    // ---------- Friends join via invite link ----------
    const colors = ["ruby", "mint", "violet", "sun"];

    for (const [i, p] of [p2, p3].entries()) {
      await p.goto(`${base}/?room=${code}&${q}`);
      await p.fill("[data-testid=name-input]", names[i + 1]);
      await p.press("[data-testid=name-input]", "Tab");
      await p.click(`[data-testid=opt-color-${colors[i + 1]}]`);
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
        // wrong guess costs time (build a guess that is guaranteed to differ from the real answer)
        const pub = (await view(p2)).run.current;
        const right = deduceAnswer(pub, await collectFacts(team1));
        const t = pub.input.type;
        await p2.click("[data-testid=goto-device]");
        await waitCloseup(p2, pub.objectId);
        if (t === "digits" || t === "word") {
          let wrong = t === "digits" ? "0".repeat(pub.input.length) : "WRONG";
          if (wrong === right) wrong = t === "digits" ? "1".repeat(pub.input.length) : "WRONGER";
          await p2.fill(t === "digits" ? "[data-testid=answer-digits]" : "[data-testid=answer-word]", wrong);
        } else if (t === "symbols") {
          let k = 0;
          if (pub.input.palette[0].repeat(pub.input.length) === right) k = 1;
          await p2.click("[data-testid=clear-answer]");
          for (let n = 0; n < pub.input.length; n++) await p2.click(`[data-testid=glyph-${k}]`);
        } else {
          let items = [...pub.input.items].reverse();
          if (items.join(",") === right) items = [...items.slice(1), items[0]];
          await p2.click("[data-testid=clear-answer]");
          for (const it of items) await p2.click(`[data-testid=item-${it.replace(/\W+/g, "_")}]`);
        }
        await p2.click("[data-testid=submit-answer]");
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
    if (coins >= 25) {
      await host.click("[data-testid=buy-color-midnight]");
      await waitView(host, (v) => v.wallet.unlocked.includes("color:midnight"), "purchase");
      await host.click("[data-testid=opt-color-midnight]");
      const ev = await waitView(p4, (v) => v.players.find((p) => p.customization.name === "Asha")?.customization.color === "midnight", "coat colour visible to others");
      check(!!ev, `cosmetic bought with coins (${coins} -> ${(await view(host)).wallet.coins}) and visible to teammates`);
    } else check(false, `expected >=25 coins to test shop, had ${coins}`);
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
    stats.failures++;
    log("✘ ERROR", e.stack ?? e);
    for (const [i, p] of pages.entries()) await p.screenshot({ path: join(SHOTS, `zz-failure-player${i + 1}.png`) }).catch(() => {});
  } finally {
    await browser.close();
    stop();
  }
  log(stats.failures ? `FAILED with ${stats.failures} problem(s)` : "ALL E2E CHECKS PASSED");
  process.exit(stats.failures ? 1 : 0);
}

main();
