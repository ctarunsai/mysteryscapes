/**
 * Mobile pass check (360-390 px phone, touch): bottom-sheet tabs, big targets, tap-to-inspect, and that the puzzle
 * panel and the close-up's answer input + submit button are visible together (nothing covers them).
 * Run: npm run build && node --import tsx e2e/mobile-2d.mjs
 */
import { chromium, devices } from "playwright";
import { join } from "node:path";
import { root, log, sleep, stats, check, startServer, waitView, shot, setShotDir } from "./lib.mjs";

setShotDir(process.env.SCREENSHOT_DIR ?? join(root, "e2e", "screenshots"));
const inView = (b, vp) => !!b && b.y >= 0 && b.x >= 0 && b.y + b.height <= vp.height + 1 && b.x + b.width <= vp.width + 1;

async function main() {
  const { base, stop } = await startServer();
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined, args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--ignore-gpu-blocklist"] });
  const errors = [];
  try {
    const desk = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    const phoneCtx = await browser.newContext({ ...devices["Pixel 5"], viewport: { width: 393, height: 851 } });
    const phone = await phoneCtx.newPage();
    for (const p of [desk, phone]) p.on("pageerror", (e) => errors.push(e.message));
    await desk.goto(`${base}/?res=1&tutorial=0`);
    await desk.click("[data-testid=create-room]");
    const code = (await waitView(desk, (v) => v.phase === "lobby", "lobby")).roomCode;
    await phone.goto(`${base}/?room=${code}&res=1`);
    check((await phone.locator("[data-testid=invited]").count()) === 1, "phone: invite link shows 'You've been invited' banner");
    await shot(phone, "mobile-01-invited.png");
    await phone.tap("[data-testid=invited-join]");
    await waitView(phone, (v) => v.phase === "lobby", "phone lobby");
    await sleep(600);
    const inviteBox = await phone.locator("[data-testid=invite]").boundingBox();
    check(!!inviteBox && inviteBox.height >= 44, `phone: Invite button is a big tap target (${Math.round(inviteBox?.height ?? 0)} px)`);
    await shot(phone, "mobile-02-lobby.png");
    await desk.click("[data-testid=room-select-study]");
    await desk.click("[data-testid=ready]");
    await phone.tap("[data-testid=ready]");
    await waitView(desk, (v) => v.players.every((p) => p.ready), "ready");
    await desk.click("[data-testid=start]");
    await waitView(phone, (v) => v.phase === "playing", "phone playing");
    await sleep(2500);
    const vp = phone.viewportSize();
    check(await phone.locator(".side-tabs").isVisible(), "phone: bottom-sheet tabs visible");
    await shot(phone, "mobile-03-playing.png");
    if (await phone.locator("[data-testid=coach]:visible").count()) {
      check(true, "phone: first-run coach mark shown");
      await shot(phone, "mobile-04-coach.png");
      await phone.tap("[data-testid=coach-skip]");
    }
    await phone.tap("[data-testid=tab-lock]");
    const gotoBtn = phone.locator("[data-testid=goto-device]");
    await gotoBtn.scrollIntoViewIfNeeded();
    check(await gotoBtn.isVisible(), "phone: puzzle panel visible in the sheet");
    await gotoBtn.tap();
    await phone.waitForSelector("[data-testid=closeup]", { timeout: 60000 });
    await sleep(1200);
    const submit = await phone.locator("[data-testid=submit-answer]").boundingBox();
    const inputSel = (await phone.locator("[data-testid=answer-digits]").count()) ? "[data-testid=answer-digits]" : (await phone.locator("[data-testid=answer-word]").count()) ? "[data-testid=answer-word]" : "[data-testid=clear-answer]";
    const input = await phone.locator(inputSel).boundingBox();
    check(inView(submit, vp) && inView(input, vp), `phone: close-up answer control and submit button both on screen (submit y=${Math.round(submit?.y ?? -1)})`);
    await shot(phone, "mobile-05-closeup.png");
    await phone.tap("[data-testid=tab-notes]").catch(() => {});
  } catch (e) {
    stats.failures++;
    log("ERROR", e.stack ?? e);
  } finally {
    check(errors.length === 0, `no page errors (${errors.length}) ${errors.slice(0, 3).join(" | ")}`);
    await browser.close();
    stop();
  }
  log(stats.failures ? `FAILED (${stats.failures})` : "ALL PASSED");
  process.exit(stats.failures ? 1 : 0);
}
main();
