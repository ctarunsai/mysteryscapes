/**
 * Realistic-2D multiplayer play-through in real headless browsers (3 players, both rooms).
 * Proves: characters spawn and walk (WASD + click-to-walk, synced to teammates), "Press E" prompt, close-ups
 * with readable game-rendered text, teammates see who is inspecting, puzzles solved on the device,
 * wrong-code "+15 s" feedback, results; screenshots for review.
 *
 * Run: npm run build && npm run test:e2e   (SCREENSHOT_DIR to change the output folder)
 */
import { chromium } from "playwright";
import { join } from "node:path";
import { deduceAnswer, getRoom, FLOOR_PLANS } from "../packages/game-core/src/index.ts";
import { root, log, sleep, stats, check, startServer, view, waitView, shot, setShotDir, collectFacts, waitCloseup } from "./lib.mjs";
const lockoutState = { done: false };

setShotDir(process.env.SCREENSHOT_DIR ?? join(root, "e2e", "screenshots"));
const RES = process.env.E2E_RES ?? "1";
const hook = (page, expr, arg) => page.evaluate(expr, arg);
const chars = (page) => hook(page, () => window.__mysteryscapes.chars);

async function closeupOpen(page, objectId, timeout = 90000) {
  await waitCloseup(page, objectId, timeout);
}
async function closeCloseup(page) {
  await page.keyboard.press("Escape");
  await page.waitForSelector("[data-testid=closeup]", { state: "detached", timeout: 5000 });
}

async function searchAllSpots(page, roomId) {
  for (const o of getRoom(roomId).objects.filter((x) => x.kind === "hiding")) {
    await page.$eval(`[data-testid=search-${o.id}]`, (el) => el.click());
    await closeupOpen(page, o.id);
    await closeCloseup(page);
  }
}

async function enterOnDevice(page, pub, answer) {
  const t = pub.input.type;
  if (t === "digits") await page.fill("[data-testid=answer-digits]", answer);
  else if (t === "word") await page.fill("[data-testid=answer-word]", answer);
  else if (t === "symbols") {
    await page.click("[data-testid=clear-answer]");
    for (const ch of [...answer]) await page.click(`[data-testid=glyph-${pub.input.palette.indexOf(ch)}]`);
  } else if (t === "grid") {
    await page.click("[data-testid=clear-answer]");
    for (const rc of answer.split(",")) await page.click(`[data-testid=cell-${rc.replace(":", "-")}]`);
  } else if (t === "colors") {
    await page.click("[data-testid=clear-answer]");
    for (const name of answer.split(",")) await page.click(`[data-testid=dye-${name}]`);
  } else {
    await page.click("[data-testid=clear-answer]");
    for (const item of answer.split(",")) await page.click(`[data-testid=item-${item.replace(/\W+/g, "_")}]`);
  }
}

async function playRoom2d(pages, roomId, tag) {
  const [host, p2, p3] = pages;
  for (const p of pages) await waitView(p, (v) => v.phase === "playing" && v.run?.roomId === roomId, `${tag} playing`);
  for (const p of pages) await p.waitForFunction((n) => window.__mysteryscapes.chars.length === n, pages.length, { timeout: 30000 });
  check(true, `${tag}: all ${pages.length} characters visible on every screen`);
  await sleep(1200);
  await shot(host, `${tag}-01-room-overview.png`);

  // --- WASD walking, seen live by a teammate
  const me0 = (await view(host)).you;
  const before = (await chars(host)).find((c) => c.id === me0);
  await host.locator("[data-testid=stage] canvas").click({ position: { x: 5, y: 5 } }).catch(() => {});
  await host.keyboard.down("a");
  // sample the walk animation early and keep the best one: after ~1.5 s the character can reach a wall and idle (CI flake)
  let midAnim = "";
  for (let t = 0; t < 6 && midAnim !== "walk"; t++) {
    await sleep(250);
    midAnim = (await chars(host)).find((c) => c.id === me0).anim;
  }
  await sleep(300);
  await host.keyboard.down("w");
  await sleep(450);
  await shot(p2, `${tag}-02-teammate-walking.png`);
  await host.keyboard.up("w");
  await host.keyboard.up("a");
  await sleep(1500);
  const after = (await chars(host)).find((c) => c.id === me0);
  check(midAnim === "walk" && Math.hypot(after.x - before.x, after.y - before.y) > 40, `${tag}: WASD walks the character (${Math.round(before.x)},${Math.round(before.y)} → ${Math.round(after.x)},${Math.round(after.y)})`);
  const seen = (await chars(p2)).find((c) => c.id === me0);
  check(Math.hypot(seen.x - after.x, seen.y - after.y) < 25, `${tag}: teammate sees the walk synced (Δ ${Math.round(Math.hypot(seen.x - after.x, seen.y - after.y))})`);

  // --- click-to-walk on the floor (p2)
  const box = await p2.locator("[data-testid=stage] canvas").boundingBox();
  const s = box.width / 960;
  const you2 = (await view(p2)).you;
  await p2.mouse.click(box.x + 300 * s, box.y + 500 * s);
  await p2.waitForFunction((id) => { const c = window.__mysteryscapes.chars.find((x) => x.id === id); return c && Math.hypot(c.x - 300, c.y - 500) < 20; }, you2, { timeout: 15000 }).catch(() => {});
  const c2 = (await chars(p2)).find((c) => c.id === you2);
  check(Math.hypot(c2.x - 300, c2.y - 500) < 20, `${tag}: click-to-walk reaches the clicked floor spot (${Math.round(c2.x)},${Math.round(c2.y)})`);

  // --- depth: p3 walks behind furniture (desk / sea chest)
  const behind = roomId === "study" ? { x: 380, y: 336 } : roomId === "lighthouse" ? { x: 170, y: 392 } : { x: 320, y: 400 };
  await hook(p3, (b) => window.__mysteryscapes.walkTo(b.x, b.y), behind);
  await p3.waitForFunction((b) => { const v = window.__mysteryscapes.view; const c = window.__mysteryscapes.chars.find((x) => x.id === v.you); return c && Math.hypot(c.x - b.x, c.y - b.y) < 12; }, behind, { timeout: 20000 }).catch(() => {});
  await sleep(1500);
  await shot(host, `${tag}-03-depth-behind-furniture.png`);

  // --- Press E prompt: host walks to the desk / logbook, sees the prompt, presses E, reads the paper
  const paperSpot = roomId === "study" ? "desk" : roomId === "lighthouse" ? "logbook" : "fountain";
  const a = FLOOR_PLANS[roomId].approach[paperSpot];
  await hook(host, (b) => window.__mysteryscapes.walkTo(b.x, b.y), a);
  await host.waitForSelector("[data-testid=inspect-prompt]:not([hidden])", { timeout: 60000 });
  const promptText = await host.textContent("[data-testid=inspect-prompt]");
  check(/Press E to inspect/.test(promptText), `${tag}: walking up to an object shows “${promptText.trim()}”`);
  await shot(host, `${tag}-04-press-e-prompt.png`);
  const near = await hook(host, () => window.__mysteryscapes.near);
  await host.keyboard.press("e");
  await closeupOpen(host, near);
  await sleep(600);
  const teammateSees = await waitView(p2, (v) => v.players.find((p) => p.id === me0)?.inspecting === near, "teammate sees inspecting").then(() => true, () => false);
  check(teammateSees, `${tag}: teammates see that ${near} is being inspected`);
  await shot(host, `${tag}-05-closeup-${near}.png`);
  await closeCloseup(host);

  for (let i = 0; i < 3; i++) {
    if (i === 0) {
      for (const p of pages) if (await p.locator("[data-testid=coach]:visible").count()) await p.click("[data-testid=coach-skip]");
    }
    const v0 = await waitView(host, (v) => v.run?.puzzleIndex === i, `puzzle ${i}`);
    const pub = v0.run.current;
    log(`${tag} lock ${i + 1}/3: ${pub.kind} at ${pub.objectId}`);
    await Promise.all(pages.map((p) => searchAllSpots(p, roomId)));
    const perPlayer = [];
    for (const p of pages) perPlayer.push(await p.$$eval("[data-testid=clue]", (els) => els.map((e) => e.textContent)));
    check(perPlayer.filter((c) => c.length).length >= 2, `${tag} lock ${i + 1}: clues split across players`);
    // a found clue in its close-up, rendered by the game
    if (i === 0) {
      const v2 = await view(p2);
      const clue = v2.myClues[0];
      if (clue) {
        await p2.$eval(`[data-testid=search-${clue.objectId}]`, (el) => el.click());
        await closeupOpen(p2, clue.objectId);
        const txt = await p2.textContent("[data-testid=closeup-clue]");
        check(txt.includes(clue.text.slice(0, 12)), `${tag}: clue text is readable in the close-up (“${clue.text}”)`);
        await sleep(400);
        await shot(p2, `${tag}-06-clue-closeup-${clue.objectId}.png`);
        await closeCloseup(p2);
      }
    }
    const answer = deduceAnswer(pub, await collectFacts(pages));
    check(!!answer, `${tag} lock ${i + 1}: pooled clues give the answer`);
    const solver = pages[i % pages.length];
    await solver.click("[data-testid=goto-device]");
    await closeupOpen(solver, pub.objectId);
    if (i === 1) {
      const old = await Promise.all(pages.map((p) => p.locator("[data-testid=clue-old]").count()));
      check(old.some((n) => n > 0), `${tag}: notebook keeps clues from the opened lock (earlier-lock group)`);
    }
    if (i === 0) {
      // one wrong attempt to show the "+15 s" feedback
      const wrong = pub.input.type === "digits" ? (answer === "0000" ? "1111" : "0000").slice(0, pub.input.length) : null;
      if (wrong) {
        await solver.fill("[data-testid=answer-digits]", wrong);
        await solver.click("[data-testid=submit-answer]");
        await solver.waitForSelector("[data-testid=closeup-wrong]", { timeout: 5000 }).then(() => check(true, `${tag}: wrong code shows “+15 s” stamp`), () => check(false, `${tag}: wrong-code stamp`));
        await shot(solver, `${tag}-07-wrong-code.png`);
        await sleep(400);
      }
    }
    if (!lockoutState.done && (pub.input.type === "digits" || pub.input.type === "word")) {
      // R9: wrong codes up to 3 jam the lock for everyone (escalating lockout); runs on the first digit lock of the session
      lockoutState.done = true;
      const isDigits = pub.input.type === "digits";
      const wrong = isDigits ? (answer === "0000" ? "1111" : "0000").slice(0, pub.input.length) : (/^z+$/i.test(answer) ? "q" : "z").repeat(answer.length);
      for (let k = i === 0 && isDigits ? 1 : 0; k < 3; k++) {
        await sleep(1000);
        await solver.fill(`[data-testid=answer-${isDigits ? "digits" : "word"}]`, wrong);
        await solver.click("[data-testid=submit-answer]");
      }
      // poll with evaluate (not rAF-driven selector waits, which stall on 2-5 fps software-GL CI pages)
      let jammed = false;
      let disabled = false;
      for (let t = 0; t < 30 && !(jammed && disabled); t++) {
        [jammed, disabled] = await solver.evaluate(() => [!!document.querySelector("[data-testid=lockout]"), !!document.querySelector("[data-testid=submit-answer]")?.disabled]);
        if (!(jammed && disabled)) await sleep(250);
      }
      check(jammed && disabled, `${tag}: 3 wrong codes jam the ${pub.objectId} (countdown shown, submit disabled)`);
      // the teammate's view arrives over its own socket; give it a moment on a slow runner
      let lv = await view(pages[(i + 1) % pages.length]);
      for (let t = 0; t < 20 && !lv?.run?.lockedUntil; t++) {
        await sleep(250);
        lv = await view(pages[(i + 1) % pages.length]);
      }
      check(!!lv?.run?.lockedUntil, `${tag}: teammates get the same lock countdown`);
      await shot(solver, `${tag}-07b-lockout.png`);
      await waitView(pages[0], (v) => !v.run.lockedUntil || v.run.lockedUntil < v.serverNow, "lock released", 20000).catch(() => {});
      await sleep(600);
      const released = await solver.$eval("[data-testid=submit-answer]", (b) => !b.disabled).catch(() => false);
      check(released, `${tag}: the jammed lock unlocks again after the countdown`);
    }
    await enterOnDevice(solver, pub, answer);
    await sleep(300);
    await shot(solver, `${tag}-08-puzzle-${pub.objectId}.png`);
    await solver.click("[data-testid=submit-answer]");
    if (i < 2) await waitView(host, (v) => v.run?.puzzleIndex === i + 1, "advance");
    await sleep(1600);
    if (await solver.locator("[data-testid=closeup]").count()) await closeCloseup(solver);
  }
  for (const p of pages) await waitView(p, (v) => v.phase === "results", `${tag} results`);
  const r = (await view(host)).result;
  check(r.escaped, `${tag}: escaped with ${r.stars}★ (score ${r.score})`);
  check((r.epilogue?.length ?? 0) >= 3 && (await host.locator("[data-testid=epilogue]").count()) === 1, `${tag}: Case Closed epilogue on results`);
  const awards = await host.locator("[data-testid=award]").count();
  check(awards === 3, `${tag}: team awards for every player (${awards})`);
  const share = await host.textContent("[data-testid=share-text]");
  check(/Mysteryscapes: .*⭐.*\n🔍.*🚪/s.test(share) && !share.includes(r.storyId), `${tag}: spoiler-free share text (${share.split("\n")[1]})`);
  check((await host.textContent("[data-testid=results]")).includes("Created by Shivani, Karteek & Tarun"), `${tag}: credits on the results screen`);
  if (tag === "study") {
    await p2.click("[data-testid=fb-star-5]");
    await p2.fill("[data-testid=qr-note]", "Loved the lighthouse vibes");
    await p2.click("[data-testid=qr-send]");
    await p2.waitForSelector("[data-testid=qr-thanks]", { timeout: 5000 }).then(() => check(true, `${tag}: quick star rating sent from results`), () => check(false, `${tag}: quick rating`));
  }
  if (tag === "conservatory") {
    await host.waitForSelector("[data-testid=new-achievements]", { timeout: 8000 }).then(() => check(true, `${tag}: new achievements shown on results (Grand Tour)`), () => check(false, `${tag}: new achievements on results`));
  }
  await sleep(4500); // let the typewriter epilogue finish
  await shot(host, `${tag}-09-results.png`);
}

/** Round 2: family-safe chat (host toggle, safe-chat enforcement), report, achievements + streak in the lobby. */
async function safetyChecks(pages) {
  const [host, p2] = pages;
  await host.click("[data-testid=chat-mode]");
  await waitView(p2, (v) => v.chatMode === "safe", "safe chat on");
  check((await p2.textContent("[data-testid=chat-mode-badge]")).includes("Safe chat on"), "chat: teammates see the Safe chat badge");
  const lines0 = (await view(host)).chat.length;
  await p2.fill("[data-testid=chat-input]", "meet me on instagram later");
  await p2.press("[data-testid=chat-input]", "Enter");
  await sleep(800);
  check((await view(host)).chat.length === lines0, "chat: Safe chat blocks free text that isn't game words");
  await p2.fill("[data-testid=chat-input]", "try 4 on the door");
  await p2.press("[data-testid=chat-input]", "Enter");
  await waitView(host, (v) => v.chat.some((c) => c.text === "try 4 on the door"), "safe chat line").then(() => check(true, "chat: game words and numbers still go through"), () => check(false, "chat: safe line delivered"));
  await host.click("[data-testid=chat-mode]");
  await waitView(p2, (v) => (v.chatMode ?? "filtered") === "filtered", "safe chat off");
  await p2.fill("[data-testid=chat-input]", "my email is someone@example.com ok");
  await p2.press("[data-testid=chat-input]", "Enter");
  const em = await waitView(host, (v) => v.chat.some((c) => c.text.includes("my email is")), "filtered line").catch(() => null);
  check(!!em && !em.chat.some((c) => c.text.includes("@example.com")), "chat: contact details are removed from typed chat");
  // report a teammate (stored privately for the developers)
  await p2.click("[data-testid=people-Meera]");
  await p2.waitForSelector("[data-testid=player-actions]");
  await shot(p2, "10-player-actions.png");
  await p2.click("[data-testid=pa-report-0]");
  // the ticker shows one message at a time; wait for the confirmation to come up in the queue
  const confirmed = await p2.waitForFunction(() => /report about/i.test(document.querySelector("[data-testid=toasts]")?.textContent ?? ""), null, { timeout: 30000 }).then(() => true, () => false);
  check(confirmed, "chat: report a player shows a confirmation");
  // achievements + streak
  const w = (await view(host)).wallet;
  check((w.achievements ?? []).includes("first_escape") && w.streak?.count === 1, `achievements: First Escape unlocked, streak ${w.streak?.count}`);
  await host.click("[data-testid=achievements]");
  await host.waitForSelector("[data-testid=achievements-modal]");
  await shot(host, "10-achievements.png");
  await host.click("[data-testid=achievements-close]");
  check(w.tutorialDone === true, "tutorial: skipping the coach marks is saved on the server profile");
}

async function main() {
  const { base, stop } = await startServer();
  log("server:", base);
  const browser = await chromium.launch({ headless: !process.env.HEADED, executablePath: process.env.CHROME_PATH || undefined, args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--ignore-gpu-blocklist"] });
  const errors = [];
  const names = ["Asha", "Ravi", "Meera"];
  const pages = [];
  for (let i = 0; i < 3; i++) {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 960 } });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`${names[i]}: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && !/favicon|WebSocket/.test(m.text()) && errors.push(`${names[i]} console: ${m.text()}`));
    pages.push(page);
  }
  const [host, p2, p3] = pages;
  try {
    await host.goto(`${base}/?res=${RES}`);
    await host.fill("[data-testid=name-input]", names[0]);
    await host.press("[data-testid=name-input]", "Tab");
    await host.click("[data-testid=opt-color-ruby]");
    await sleep(800);
    await shot(host, "00-menu.png");
    check((await host.textContent("[data-testid=credits-line]")).includes("Created by Shivani, Karteek & Tarun"), "menu: creator credits line");
    await host.click("[data-testid=open-credits]");
    await host.waitForSelector("[data-testid=credits]");
    check(/CC0/.test(await host.textContent("[data-testid=credits]")), "credits panel lists asset licences");
    await shot(host, "00-credits.png");
    await host.click("[data-testid=credits-close]");
    await host.click("[data-testid=menu-report-bug]");
    await host.fill("[data-testid=fb-text]", "E2E: the <b>bookshelf</b> prompt flickers");
    await shot(host, "00-feedback-form.png");
    await host.click("[data-testid=fb-send]");
    await host.waitForSelector("[data-testid=feedback-form]", { state: "detached", timeout: 5000 }).then(() => check(true, "menu: bug report sent (thank-you toast)"), () => check(false, "menu: bug report sent"));
    await host.click("[data-testid=create-room]");
    const code = (await waitView(host, (v) => v.phase === "lobby", "lobby")).roomCode;
    const colors = ["mint", "violet"];
    for (const [i, p] of [p2, p3].entries()) {
      await p.goto(`${base}/?room=${code}&res=${RES}`);
      await p.fill("[data-testid=name-input]", names[i + 1]);
      await p.press("[data-testid=name-input]", "Tab");
      await p.click(`[data-testid=opt-color-${colors[i]}]`);
      await p.click("[data-testid=join-room]");
      await waitView(p, (v) => v.phase === "lobby", "join");
    }
    await p2.click("[data-testid=role-engineer]").catch(() => {});
    await p3.click("[data-testid=role-medium]").catch(() => {});
    await host.click("[data-testid=room-select-study]");
    for (const p of pages) await p.click("[data-testid=ready]");
    await waitView(host, (v) => v.players.length === 3 && v.players.every((p) => p.ready), "ready");
    await sleep(1000);
    check((await host.locator("[data-testid=room-select-daily]").count()) === 1, "lobby: Daily Case card");
    check((await host.locator("[data-testid=invite]").count()) === 1, "lobby: one-tap Invite friends button");
    await shot(host, "00-lobby.png");
    await host.click("[data-testid=settings]");
    await host.waitForSelector("[data-testid=settings-modal]");
    await shot(host, "00-settings.png");
    await host.click("[data-testid=settings-close]");
    await host.click("[data-testid=start]");
    await playRoom2d(pages, "study", "study");

    await host.click("[data-testid=next-room]");
    await waitView(host, (v) => v.phase === "lobby", "back to lobby");
    await host.click("[data-testid=room-select-lighthouse]");
    for (const p of pages) {
      await waitView(p, (v) => v.phase === "lobby", "lobby");
      const pv = await view(p);
      if (!pv.players.find((x) => x.id === pv.you).ready) await p.click("[data-testid=ready]");
    }
    await waitView(host, (v) => v.players.every((p) => p.ready) && v.selectedRoom === "lighthouse", "ready 2");
    await host.click("[data-testid=start]");
    await playRoom2d(pages, "lighthouse", "lighthouse");

    await host.click("[data-testid=next-room]");
    await waitView(host, (v) => v.phase === "lobby", "back to lobby 2");
    for (const p of pages) await waitView(p, (v) => v.phase === "lobby", "lobby");
    await safetyChecks(pages);
    await host.click("[data-testid=room-select-conservatory]");
    for (const p of pages) {
      const pv = await view(p);
      if (!pv.players.find((x) => x.id === pv.you).ready) await p.click("[data-testid=ready]");
    }
    await waitView(host, (v) => v.players.every((p) => p.ready) && v.selectedRoom === "conservatory", "ready 3");
    await host.click("[data-testid=start]");
    await playRoom2d(pages, "conservatory", "conservatory");

    // host removes a player: they land on the menu and cannot rejoin that room
    await host.click("[data-testid=next-room]");
    await waitView(host, (v) => v.phase === "lobby", "back to lobby 3");
    host.once("dialog", (d) => d.accept());
    await host.click("[data-testid=people-Meera]");
    await host.click("[data-testid=pa-kick]");
    await p3.waitForSelector("[data-testid=create-room]", { timeout: 8000 }).then(() => check(true, "kick: removed player is sent back to the menu"), () => check(false, "kick: removed player back on menu"));
    await waitView(host, (v) => v.players.length === 2, "2 players left").then(() => check(true, "kick: host sees 2 players"), () => check(false, "kick: player count"));
  } catch (e) {
    stats.failures++;
    log("ERROR", e.stack ?? e);
    for (const [i, p] of pages.entries()) await shot(p, `zz-error-${i}.png`).catch(() => {});
  } finally {
    if (errors.length) log("page errors:", errors.slice(0, 10));
    check(errors.length === 0, `no page errors (${errors.length})`);
    await browser.close();
    stop();
  }
  log(stats.failures ? `FAILED (${stats.failures})` : "ALL PASSED");
  process.exit(stats.failures ? 1 : 0);
}
main();
