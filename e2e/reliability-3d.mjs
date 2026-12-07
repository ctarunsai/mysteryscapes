/* global sessionStorage */
/**
 * 3D reliability edge cases (owner: "it should be like an official game, it shouldn't fail like this"):
 * client error reporting, duplicate tabs, the same seat opened elsewhere ("Play here"), invite to a full room,
 * a late joiner mid-run (waits, then joins automatically), friendly "Reconnecting…" banner, WebGL context loss
 * recovery, and host migration when the host's connection disappears.
 * Run: npm run build:3d && npm run build -w @mysteryscapes/server && node --import tsx e2e/reliability-3d.mjs
 */
import { log, check, stats } from "./lib.mjs";
import { ADMIN_TOKEN, boot, view, world, until, waitFor, hostRoom, joinRoom, startRun } from "./lib3d.mjs";

const T = await boot("3d-reliability");
const { base, errors, newPage, shot } = T;
const local = !process.env.BASE_URL;
const banner = (p) => p.evaluate(() => window.__ms3d.banner).catch(() => "");
const seatOf = (p) => p.evaluate(() => sessionStorage.getItem("mysteryscapes3d.seat.v1"));
/** A page whose sessionStorage starts with `seat` (what a duplicated tab or a copied session looks like). */
async function pageWithSeat(label, seat, context) {
  const p = await newPage(label, context ? { context } : {});
  await p.addInitScript((s) => {
    if (!sessionStorage.getItem("__seeded")) {
      sessionStorage.setItem("mysteryscapes3d.seat.v1", s);
      sessionStorage.setItem("__seeded", "1");
    }
  }, seat);
  return p;
}

const host = await newPage("host");
const guest = await newPage("guest");
try {
  const code = await hostRoom(base, host, "Tarun");
  await joinRoom(base, guest, code, "Karthik");
  await until(host, (v) => v.players.length === 2, "guest joined");
  const hostId = (await view(host)).you;

  // ---- (a) error reporting: an uncaught error and a rejected promise are reported, scrubbed
  await host.evaluate(() => {
    setTimeout(() => {
      throw new Error("e2e boom for tarun@example.com");
    });
    void Promise.reject(new Error("e2e rejected promise"));
  });
  const elog = await waitFor(async () => { const l = await host.evaluate(() => window.__ms3d.errorLog); return l.length >= 2 ? l : null; }, "error reports", 10000).catch(() => []);
  check(elog.some((e) => e.source === "error" && /e2e boom/.test(e.message)) && elog.some((e) => e.source === "rejection"), `window errors and unhandled rejections are reported (${elog.map((e) => e.source).join(",")})`);
  check(!JSON.stringify(elog).includes("tarun@example.com") && !JSON.stringify(elog).includes(code), "error reports carry no email or room code");
  if (local) {
    const stored = await waitFor(async () => { const r = await fetch(`${base}/api/errors`, { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } }); const j = await r.json(); return j.items?.length >= 2 ? j.items : null; }, "stored errors", 10000).catch(() => []);
    check(stored.length >= 2 && stored.every((e) => e.kind === "error" && !("guestHash" in e)), `POST /api/errors stored ${stored.length} reports, admin-readable, no guest id`);
    check((await fetch(`${base}/api/errors`)).status === 401, "GET /api/errors needs the admin token");
  }

  // a busy CI runner can take a while to boot a fresh tab (software GL in other tabs); wait for the join button,
  // then click it, falling back to a plain DOM click (what a real tap does) if Playwright's stability check starves
  async function clickJoin(p) {
    await p.waitForSelector("[data-testid=join-room]", { timeout: 45000 }).catch(() => {});
    await p.click("[data-testid=join-room]", { timeout: 15000 }).catch(() => p.$eval("[data-testid=join-room]", (b) => b.click()).catch(() => {}));
  }

  // ---- (d) duplicated tab (sessionStorage copied, same browser): joins as a NEW player, the original keeps its seat
  const hostSeat = await seatOf(host);
  const dup = await pageWithSeat("dup-tab", hostSeat, host.context());
  await dup.goto(`${base}/?room=${code}&quality=low`);
  await clickJoin(dup);
  await until(host, (v) => v.players.length === 3, "duplicate tab seated as a third player", 45000).catch(() => null);
  const hv = await view(host);
  const dv = await view(dup);
  check(hv.players.length === 3 && dv?.you && dv.you !== hostId && hv.players.find((p) => p.id === hostId)?.connected, `duplicate tab joined as its own player; the original tab stayed connected (${hv.players.length} players)`);
  await dup.click("[data-testid=leave]", { timeout: 15000 }).catch(() => dup.$eval("[data-testid=leave]", (b) => b.click()).catch(() => {}));
  await until(host, (v) => v.players.length === 2, "dup tab left", 30000).catch(() => {});
  await dup.close();

  // ---- (d) same seat opened in another browser/window: the old one shows "open in another tab" + "Play here"
  const other = await pageWithSeat("other-window", hostSeat);
  await other.goto(`${base}/?room=${code}&quality=low`);
  await clickJoin(other);
  const ob = await waitFor(async () => ((await banner(host)) === "othertab" ? "othertab" : null), "host banner other tab", 30000).catch(() => "");
  check(ob === "othertab", `the replaced tab says the case is open elsewhere (banner=${ob})`);
  await shot(host, "rel-01-other-tab-banner.png");
  await host.click("[data-testid=banner-action-0]");
  await until(host, (v) => v.you === hostId, "host plays here again", 30000);
  const ob2 = await waitFor(async () => ((await banner(other)) === "othertab" ? "othertab" : null), "other banner", 30000).catch(() => "");
  check((await banner(host)) === "" && ob2 === "othertab", "\"Play here\" takes the seat back; the other window now shows the banner");
  await other.close();

  // ---- (d) invite link to a full room: friendly "full" banner, not a silent failure
  const extra = [await newPage("p3"), await newPage("p4")];
  for (const [i, p] of extra.entries()) await joinRoom(base, p, code, `Extra${i}`);
  await until(host, (v) => v.players.length === 4, "4 players", 45000);
  const fifth = await newPage("p5");
  await fifth.goto(`${base}/?room=${code}&quality=low`);
  await clickJoin(fifth);
  const fb = await waitFor(async () => ((await banner(fifth)) === "full" ? "full" : null), "full banner", 30000).catch(() => "");
  check(fb === "full", `5th player via invite sees "this case is full" (banner=${fb})`);
  await shot(fifth, "rel-02-room-full.png");
  for (const p of extra) await p.click("[data-testid=leave]", { timeout: 15000 }).catch(() => p.$eval("[data-testid=leave]", (b) => b.click()).catch(() => {}));
  await until(host, (v) => v.players.length === 2, "extras left", 30000);
  for (const p of extra) await p.close();

  // ---- invite link to a closed room
  await fifth.goto(`${base}/?room=ZZZZ9&quality=low`);
  await clickJoin(fifth);
  const gb = await waitFor(async () => ((await banner(fifth)) === "gone" ? "gone" : null), "gone banner", 15000).catch(() => "");
  check(gb === "gone", `invite to a closed/finished room explains it has closed (banner=${gb})`);

  // ---- run starts; a late joiner waits politely
  await startRun(host, [host, guest], "study");
  await joinRoom(base, fifth, code, "Late");
  const wb = await waitFor(async () => ((await banner(fifth)) === "waiting" ? "waiting" : null), "waiting banner", 15000).catch(() => "");
  check(wb === "waiting", `late joiner mid-run is told a case is in progress and waits (banner=${wb})`);
  await shot(fifth, "rel-03-late-joiner-waiting.png");

  // ---- friendly "Reconnecting…" banner while the connection is down
  await guest.context().setOffline(true);
  await guest.evaluate(() => window.__ms3d.drop());
  const rb = await waitFor(async () => ((await banner(guest)) === "reconnecting" ? "reconnecting" : null), "reconnecting banner", 15000).catch(() => "");
  check(rb === "reconnecting", `dropped connection shows "Reconnecting…" (banner=${rb})`);
  await shot(guest, "rel-04-reconnecting.png");
  await guest.context().setOffline(false);
  const back = await waitFor(async () => ((await banner(guest)) === "" ? "ok" : null), "banner clears", 40000).catch(() => "");
  check(back === "ok" && (await view(guest)).phase === "playing", "back online: banner clears and the run continues");

  // ---- WebGL context loss: graceful pause banner, then the room is rebuilt on the restored context
  const lost = await guest.evaluate(() => window.__ms3d.loseContext(2500));
  if (lost) {
    const lb = await waitFor(async () => ((await banner(guest)) === "gl-lost" ? "gl-lost" : null), "gl-lost banner", 10000).catch(() => "");
    check(lb === "gl-lost", `WebGL context loss shows a friendly "graphics paused" banner (banner=${lb})`);
    const rebuilt = await waitFor(async () => { const w = await world(guest); return (await banner(guest)) === "" && w?.pos ? w : null; }, "room rebuilt", 120000).catch(() => null);
    check(!!rebuilt, "after the context comes back the room is rebuilt and playable");
    await guest.waitForSelector("[data-testid=loading]", { state: "detached", timeout: 180000 }).catch(() => {});
    await guest.click("[data-testid=intro-begin]", { timeout: 3000 }).catch(() => {});
    const el = await guest.evaluate(() => window.__ms3d.errorLog);
    check(el.some((e) => e.source === "webgl"), "context loss was reported");
    await shot(guest, "rel-05-after-context-restore.png");
  } else log("  (WEBGL_lose_context not available here; skipped)");

  // ---- host migration: the host's connection vanishes; after ~20 s Karthik becomes host
  const guestId = (await view(guest)).you;
  await host.context().setOffline(true);
  await host.evaluate(() => window.__ms3d.drop());
  const mig = await until(guest, (v) => v.hostId === guestId, "host migrates to Karthik", 60000).catch(() => null);
  check(!!mig, "host migration: a disconnected host hands over to a connected teammate");
  // the new host can end the run; the waiting late joiner then joins automatically
  await guest.evaluate(() => window.__ms3d.abandon());
  const lj = await until(fifth, (v) => v.phase === "lobby" && v.players.some((p) => p.id === v.you), "late joiner auto-joins the lobby", 40000).catch(() => null);
  check(!!lj, `late joiner joined automatically once the room was back in its lobby (${lj ? lj.players.map((p) => p.customization.name).join(", ") : "no lobby view"})`);
  await host.context().setOffline(false);
} catch (e) {
  check(false, `aborted: ${e.message}`);
  await host.screenshot({ path: `${T.OUT}/rel-fail-host.png` }).catch(() => {});
  await guest.screenshot({ path: `${T.OUT}/rel-fail-guest.png` }).catch(() => {});
}
// the deliberate e2e errors above are expected page errors
const unexpected = errors.filter((e) => !/e2e boom|e2e rejected|status of 404/.test(e)); // 404 = the deliberately closed room
check(unexpected.length === 0, `no unexpected page errors${unexpected.length ? ": " + unexpected.slice(0, 5).join(" | ") : ""}`);
await T.close();
log(stats.failures ? `✘ ${stats.failures} failure(s)` : "✔ 3D reliability test passed");
process.exit(stats.failures ? 1 : 0);
