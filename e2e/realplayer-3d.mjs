/* global innerWidth, innerHeight */
/**
 * 3D "real player" test: plays like people do, not like a robot that knows the answers.
 *  - 3 players: two on laptops, one on a phone viewport (touch, joystick, tap prompts);
 *  - players explore spots in a random order without being told where their clues are, and must be guided by the
 *    clue counter, the "nothing for you here" line, hints and the delayed glint on their own spots;
 *  - one player switches tabs mid-room (stays visible as "away" for teammates, comes back on the same seat).
 * Run: npm run build:3d && npm run build -w @mysteryscapes/server && node --import tsx e2e/realplayer-3d.mjs
 */
import { getRoom } from "../packages/game-core/src/index.ts";
import { sleep, log, check, stats } from "./lib.mjs";
import { boot, view, world, until, waitFor, hostRoom, joinRoom, startRun, setVisible } from "./lib3d.mjs";

const T = await boot("3d-realplayer");
const { base, errors, newPage, shot } = T;
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1" };
const host = await newPage("laptop-host");
const guest = await newPage("laptop-guest");
const phone = await newPage("phone", { contextOptions: PHONE });
const players = [host, guest, phone];
const names = new Map([[host, "Tarun"], [guest, "Karthik"], [phone, "Shivani"]]);
const room = getRoom("study");
const spots = room.objects.filter((o) => o.kind === "hiding").map((o) => o.id);
const shuffle = (a) => a.map((x) => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map((p) => p[1]);
const counter = (p) => p.textContent("[data-testid=clue-count]").catch(() => "");

/** Walk up to a spot, inspect it the way this player would (E on laptops, tap the prompt on phones), and read the result. */
async function search(p, id) {
  await p.evaluate((x) => window.__ms3d.teleportTo(x), id);
  // walk up to it: the prompt should name this spot; if a neighbouring object wins the prompt, players tap/click the
  // object itself instead (same as __ms3d.inspect)
  let prompt = await waitFor(async () => ((await world(p))?.prompt === id ? id : null), `prompt for ${id}`, 6000).catch(() => null);
  if (prompt) {
    if (p === phone) await p.tap("[data-testid=inspect-prompt]", { timeout: 10000 }).catch(() => p.$eval("[data-testid=inspect-prompt]", (b) => b.click()).catch(() => {})); // busy runner: Playwright's stability wait can starve
    else await p.keyboard.press("e");
  } else {
    prompt = id;
    await p.evaluate((x) => window.__ms3d.inspect(x), id);
  }
  const result = await waitFor(
    () => p.evaluate(() => (document.querySelector("[data-testid=closeup-clue]") ? "clue" : document.querySelector("[data-testid=closeup-empty]") ? "empty" : document.querySelector("[data-testid=closeup-device-idle]") ? "device" : null)),
    `close-up result at ${prompt}`,
    45000,
  ).catch(() => "timeout");
  return { id: prompt, result };
}
async function closeCloseup(p) {
  await p.click("[data-testid=closeup-back]", { timeout: 5000 }).catch(() => p.evaluate(() => window.__ms3d.closeCloseup()));
  await sleep(600);
}
const myCount = async (p) => (await view(p))?.run?.myClueCount ?? { found: 0, total: 0 };

try {
  const code = await hostRoom(base, host, "Tarun");
  await joinRoom(base, guest, code, "Karthik");
  await joinRoom(base, phone, code, "Shivani");
  await until(host, (v) => v.players.length === 3, "3 players in the lobby");
  check(true, "three players (one on a phone) joined through the invite link");
  await startRun(host, players, "study");
  check(true, "everyone entered The Study");

  // ---- phone layout
  const ph = await phone.evaluate(() => ({
    joystick: !!document.querySelector("[data-testid=joystick]"),
    overflowX: document.documentElement.scrollWidth > innerWidth + 1,
    counter: (() => { const r = document.querySelector("[data-testid=clue-count]")?.getBoundingClientRect(); return r ? r.right <= innerWidth + 1 && r.bottom <= innerHeight && r.width > 0 : false; })(),
    canvas: (() => { const c = document.querySelector("canvas.gl"); return c ? c.clientWidth >= innerWidth - 1 && c.clientHeight >= innerHeight * 0.9 : false; })(),
  }));
  check(ph.joystick && !ph.overflowX && ph.counter && ph.canvas, `phone: joystick shown, no sideways scroll, clue counter on screen, 3D view fills the screen (${JSON.stringify(ph)})`);
  await shot(phone, "rp-01-phone-arrival.png");

  // ---- everyone sees a counter telling them how many clues are theirs
  for (const p of players) {
    const c = await myCount(p);
    const txt = (await counter(p)).trim();
    check(/Clues for you: 0 of \d+ found|No clues for you/.test(txt) && c.found === 0, `${names.get(p)}: counter says "${txt}" before searching`);
  }

  // ---- blind exploration: 3 random spots each; empty spots must say a teammate may find something
  const visited = new Map(players.map((p) => [p, new Set()]));
  let sawEmpty = false;
  let tabSwitched = false;
  for (const p of players) {
    for (const id of shuffle(spots).slice(0, 3)) {
      const before = await myCount(p);
      const r = await search(p, id);
      visited.get(p).add(r.id);
      const after = await myCount(p);
      if (r.result === "empty") {
        sawEmpty = true;
        const txt = await p.textContent("[data-testid=closeup-empty]").catch(() => "");
        if (!/teammate may find something/.test(txt ?? "")) check(false, `${names.get(p)}: empty spot ${r.id} explains itself ("${txt}")`);
      }
      if (r.result === "clue" && after.found <= before.found && before.found < before.total) check(false, `${names.get(p)}: found a clue at ${r.id} but the counter did not move (${before.found} -> ${after.found})`);
      log(`  ${names.get(p)} searched ${r.id}: ${r.result} (${after.found}/${after.total})`);
      await closeCloseup(p);

      // mid-room tab switch: Karthik flips to another tab for 15 s after his first spot
      if (p === guest && !tabSwitched) {
        tabSwitched = true;
        const gid = (await view(guest)).you;
        await setVisible(guest, false);
        await until(host, (v) => v.players.find((x) => x.id === gid)?.away === true, "host sees Karthik away", 45000);
        const g = (await world(host)).remotes.find((x) => x.id === gid);
        check(g && g.visible && g.away, `tab switch: Karthik stays in the room for teammates, marked away (${JSON.stringify(g)})`);
        await shot(host, "rp-02-teammate-switched-tab.png");
        await sleep(15000);
        await setVisible(guest, true);
        await until(host, (v) => { const x = v.players.find((y) => y.id === gid); return x && x.connected && !x.away; }, "Karthik back", 20000);
        const gv = await view(guest);
        check(gv.you === gid && gv.phase === "playing", "tab back: Karthik resumes on the same seat, still in the run");
      }
    }
  }
  check(sawEmpty, "blind searching hit at least one empty spot, and it said a teammate may find something");

  // ---- a hint is available and readable (and makes your own spots glint sooner)
  // busy runner: Playwright's stability wait can starve, so fall back to a plain DOM click (what a tap does)
  await host.click("[data-testid=hint-tokens]", { timeout: 15000 }).catch(() => host.$eval("[data-testid=hint-tokens]", (b) => b.click()).catch(() => {}));
  const modal = await host.waitForSelector("[data-testid=hint-modal]", { timeout: 30000 }).then(() => true, () => false);
  check(modal, "hint button opens the hint options");
  const tokenBtn = await host.$("[data-testid=hint-token]");
  if (tokenBtn) {
    await tokenBtn.click();
    const hv = await until(host, (v) => (v.run?.hints?.length ?? 0) >= 1, "hint arrives", 20000).catch(() => null);
    check(!!hv && String(hv.run.hints[0]?.text ?? hv.run.hints[0] ?? "").length > 5, "a free hint token gives a readable hint");
  } else {
    await host.click("[data-testid=hint-cancel]").catch(() => {});
    log("  (no free hint token in this run; hint purchase path is covered by play-through-3d)");
  }

  // ---- glint guides each player to their own remaining spots; following it finds every clue for this lock
  for (const p of players) {
    let c = await myCount(p);
    if (c.total === 0) {
      check(/No clues for you/.test(await counter(p)), `${names.get(p)}: holds no clues for this lock and the counter says so`);
      continue;
    }
    for (let round = 0; round < 6 && c.found < c.total; round++) {
      const v = await until(p, (x) => (x.run?.glint?.length ?? 0) > 0 || (x.run?.myClueCount?.found ?? 0) >= (x.run?.myClueCount?.total ?? 0), `${names.get(p)} glint`, 150000);
      const g = v.run.glint ?? [];
      if (!g.length) break;
      const shown = (await world(p))?.glinting ?? [];
      check(g.every((id) => shown.includes(id)), `${names.get(p)}: the glint is drawn on ${g.join(", ")}`);
      if (round === 0 && p === phone) await shot(phone, "rp-03-phone-glint.png");
      const r = await search(p, g[0]);
      await sleep(800);
      const after = await myCount(p);
      check(r.result === "clue" && after.found > c.found, `${names.get(p)}: following the glint to ${g[0]} finds a clue (${c.found} -> ${after.found} of ${after.total})`);
      await closeCloseup(p);
      c = after;
    }
    const txt = (await counter(p)).trim();
    check(c.found === c.total, `${names.get(p)}: found all ${c.total} of their clues, guided only by the counter, empty-spot lines and glint ("${txt}")`);
  }
  await shot(host, "rp-04-all-clues-found.png");
} catch (e) {
  check(false, `aborted: ${e.message}`);
  for (const p of players) await p.screenshot({ path: `${T.OUT}/rp-fail-${names.get(p)}.png` }).catch(() => {});
}
check(errors.length === 0, `no page errors${errors.length ? ": " + errors.slice(0, 5).join(" | ") : ""}`);
await T.close();
log(stats.failures ? `✘ ${stats.failures} failure(s)` : "✔ 3D real-player test passed");
process.exit(stats.failures ? 1 : 0);
