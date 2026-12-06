/**
 * Post-deploy smoke test for the live 3D site (runs in the Deploy workflow; fails the workflow loudly if broken).
 * Two headless players open BASE_URL, join one case through the invite link, enter The Study, see each other's
 * characters, and one inspects an object (the close-up must open with a clue or the "nothing for you here" line).
 * Run: BASE_URL=https://mysteryscapes-3d.pages.dev node --import tsx e2e/deploy-smoke-3d.mjs
 */
import { getRoom } from "../packages/game-core/src/index.ts";
import { log, check, stats } from "./lib.mjs";
import { boot, view, world, waitFor, hostRoom, joinRoom, startRun, until } from "./lib3d.mjs";

if (!process.env.BASE_URL) {
  console.error("BASE_URL is required (the deployed 3D site)");
  process.exit(2);
}
const T = await boot("3d-deploy-smoke");
const { base, errors, newPage, shot } = T;
const a = await newPage("smoke-a");
const b = await newPage("smoke-b");
const t0 = Date.now();
try {
  const page = await fetch(base);
  check(page.ok, `${base} answers ${page.status}`);
  const code = await hostRoom(base, a, "Smoke A");
  check(/^[A-Z0-9]{5}$/.test(code), `a case opens on the live server (room ${code})`);
  await joinRoom(base, b, code, "Smoke B");
  await until(a, (v) => v.players.length === 2, "second player joined", 30000);
  check(true, "second player joined through the invite link");
  await startRun(a, [a, b], "study");
  check(true, `both entered The Study (loaded in ${Math.round((Date.now() - t0) / 1000)} s)`);
  const bId = (await view(b)).you;
  const aId = (await view(a)).you;
  const seen = await waitFor(async () => {
    const [wa, wb] = [await world(a), await world(b)];
    return wa?.remotes.some((r) => r.id === bId && r.visible) && wb?.remotes.some((r) => r.id === aId && r.visible) ? true : null;
  }, "players see each other", 60000).catch(() => false);
  check(seen, "each player sees the other's character in the room");
  const spot = getRoom("study").objects.find((o) => o.kind === "hiding").id;
  await a.evaluate((id) => window.__ms3d.teleportTo(id), spot);
  await waitFor(async () => (await world(a))?.prompt, "inspect prompt", 20000);
  const result = () => a.evaluate(() => (document.querySelector("[data-testid=closeup-clue]") ? "clue" : document.querySelector("[data-testid=closeup-empty]") ? "empty" : document.querySelector("[data-testid=closeup-device-idle]") ? "device" : null));
  // the story intro can still be up on a slow runner (it swallows E): dismiss it first, like a player would
  await a.click("[data-testid=intro-begin]", { timeout: 15000 }).catch(() => {});
  await a.keyboard.press("e");
  let res = await waitFor(result, "close-up", 20000).catch(() => null);
  if (!res && !(await a.$("[data-testid=closeup]"))) {
    // E didn't land (busy page): open the spot the way a click/tap on the object does
    log("  (E did not open a close-up in 20 s; inspecting the object directly)");
    await a.evaluate((id) => window.__ms3d.inspect(id), spot);
  }
  if (!res) res = await waitFor(result, "close-up", 60000).catch(() => null);
  check(!!res, `inspecting ${spot} opens the close-up (${res})`);
  await shot(a, "smoke-study.png");
  await a.click("[data-testid=closeup-back]").catch(() => {});
  for (const p of [a, b]) await p.click("[data-testid=leave]").catch(() => {});
} catch (e) {
  check(false, `aborted: ${e.message}`);
  await a.screenshot({ path: `${T.OUT}/smoke-fail-a.png` }).catch(() => {});
  await b.screenshot({ path: `${T.OUT}/smoke-fail-b.png` }).catch(() => {});
}
check(errors.length === 0, `no page errors${errors.length ? ": " + errors.slice(0, 5).join(" | ") : ""}`);
await T.close();
log(stats.failures ? `✘ DEPLOY SMOKE FAILED (${stats.failures})` : `✔ deploy smoke passed in ${Math.round((Date.now() - t0) / 1000)} s`);
process.exit(stats.failures ? 1 : 0);
