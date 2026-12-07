/* global PointerEvent */
/**
 * Camera follow (Tarun's bug: "if I move a person backwards then the view is not moving").
 * Walk forwards, backwards and on both back diagonals (keyboard on desktop, joystick on a phone) and check that the
 * player moves AND the camera moves with them, staying a sensible distance behind instead of pinning to a wall.
 */
import { boot, hostRoom, joinRoom, startRun, world, waitFor, Q } from "./lib3d.mjs";
import { log } from "./lib.mjs";

const ROOM = process.env.ROOM ?? "lighthouse"; // round room, spawn near the back wall: where the bug showed
const env = await boot("camera-follow-3d");
const { base, newPage, errors } = env;
let failed = 0;
const check = (ok, what) => (ok ? log("  ✓", what) : (failed++, log("  ✗", what)));
const d2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const camXZ = (w) => ({ x: w.cam.p[0], z: w.cam.p[2] });
const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Simulated hold (game time, 60 fps) via the debug hook, then compare before/after. */
async function measure(p, label, keysHeld, joy = null, seconds = 1, follow = 0.5, strict = false) {
  const a = await world(p);
  await p.evaluate(({ k, j, s }) => window.__ms3d.hold(k, j, s), { k: keysHeld, j: joy, s: seconds });
  await p.evaluate(() => window.__ms3d.hold([], { x: 0, y: 0 }, 0.7)); // let go; the camera eases in behind
  const b = await world(p);
  const moved = d2(a.pos, b.pos), camMoved = d3(a.cam.p, b.cam.p);
  const gap = d2(camXZ(b), b.pos);
  log(`  ${label}: player ${moved.toFixed(2)} m, camera ${camMoved.toFixed(2)} m, camera-player gap ${gap.toFixed(2)} m, cam y ${b.cam.p[1]}`);
  if (moved < 0.3 && !strict) {
    log(`  · ${label}: the player is up against the wall (only ${moved.toFixed(2)} m), skipping the follow check`);
    return b;
  }
  check(moved > 0.3, `${label}: the player walks`);
  check(camMoved > moved * follow, `${label}: the camera follows (moved ${camMoved.toFixed(2)} of ${moved.toFixed(2)} m)`);
  check(gap > 0.6, `${label}: the camera stays behind the player, not on top of them`);
  return b;
}

try {
  const host = await newPage("host");
  const phoneCtx = await env.browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  const phone = await newPage("phone", { context: phoneCtx });
  const code = await hostRoom(base, host, "Tarun");
  await joinRoom(base, phone, code, "Shivani");
  await startRun(host, [host, phone], ROOM);
  log(`camera follow (${ROOM}, quality=${Q})`);
  await host.click("canvas").catch(() => {});
  await host.evaluate(() => document.querySelector("canvas")?.focus());
  // real input path: holding S / the down arrow registers as movement and the player actually moves
  const w0 = await world(host);
  await host.keyboard.down("s");
  const held = await waitFor(async () => ((await world(host))?.keys ?? []).includes("s") && d2((await world(host)).pos, w0.pos) > 0.02, "S moves the player", 20000).catch(() => false);
  await host.keyboard.up("s");
  check(!!held, "holding S (real key press) walks the player backwards");
  // follow checks (deterministic game time): backwards straight from the spawn towards the wall behind the camera,
  // further back, then forwards and both back diagonals
  await measure(host, "S backwards", ["s"], null, 0.6, 0.5, true);
  await measure(host, "S backwards again (closer to the wall)", ["s"], null, 0.8, 0.3);
  await measure(host, "W forwards", ["w"], null, 2);
  await measure(host, "S+A back-left", ["s", "a"]);
  await measure(host, "W forwards", ["w"], null, 1);
  await measure(host, "ArrowDown+ArrowRight back-right", ["arrowdown", "arrowright"]);
  // touch: a real joystick drag registers, then backwards / back-left on the stick
  const pad = await phone.$("[data-testid=joystick]");
  const box = pad ? await pad.boundingBox() : null;
  check(!!box, "phone shows the joystick");
  if (box) {
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await phone.evaluate(({ x, y, ty }) => {
      const el = document.querySelector("[data-testid=joystick]");
      const ev = (t, X, Y) => el.dispatchEvent(new PointerEvent(t, { pointerId: 7, clientX: X, clientY: Y, bubbles: true, pointerType: "touch" }));
      ev("pointerdown", x, y);
      ev("pointermove", x, ty);
    }, { x: cx, y: cy, ty: cy + box.height * 0.45 });
    const js = (await world(phone))?.joystick;
    check(js && js.y > 0.5, `pulling the joystick down registers as backwards (y=${js?.y?.toFixed(2)})`);
    await phone.evaluate(() => document.querySelector("[data-testid=joystick]").dispatchEvent(new PointerEvent("pointerup", { pointerId: 7, bubbles: true, pointerType: "touch" })));
    await measure(phone, "joystick down (backwards)", [], { x: 0, y: 0.8 }, 0.6, 0.5, true);
    await measure(phone, "joystick down again", [], { x: 0, y: 0.8 }, 0.8, 0.3);
    await measure(phone, "joystick up", [], { x: 0, y: -0.8 }, 2);
    await measure(phone, "joystick down-left", [], { x: -0.55, y: 0.55 });
  }
  await env.shot(host, "camera-follow-desktop.png");
  await env.shot(phone, "camera-follow-phone.png");
  check(errors.length === 0, `no page errors${errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""}`);
} catch (e) {
  failed++;
  log("  ✗ crashed:", e.message);
} finally {
  await env.close();
}
log(failed ? `camera follow: ${failed} FAILED` : "camera follow: all passed");
process.exit(failed ? 1 : 0);
