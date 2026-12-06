/* global WebSocket, clearTimeout */
/**
 * Live origin checks for the 3D site: the Worker must accept the 3D Pages origin (REST + WebSocket + CORS),
 * keep accepting the 2D origin, and refuse an unknown origin.
 *   SERVER_URL=https://mysteryscapes-server.<sub>.workers.dev node e2e/live-3d-origins.mjs
 */
import { log, check, stats } from "./lib.mjs";

const SERVER = (process.env.SERVER_URL ?? "https://mysteryscapes-server.ctarunsai.workers.dev").replace(/\/$/, "");
const O3D = process.env.ORIGIN_3D ?? "https://mysteryscapes-3d.pages.dev";
const O2D = "https://mysteryscapes.pages.dev";
const EVIL = "https://evil.example.com";

async function create(origin) {
  const r = await fetch(`${SERVER}/api/rooms`, { method: "POST", headers: { Origin: origin } });
  return { status: r.status, acao: r.headers.get("access-control-allow-origin"), body: r.ok ? await r.json() : null };
}
function ws(code, origin) {
  return new Promise((resolve) => {
    const s = new WebSocket(`${SERVER.replace(/^http/, "ws")}/ws/${code}`, { headers: { Origin: origin } });
    const t = setTimeout(() => (s.close(), resolve("timeout")), 8000);
    s.addEventListener("open", () => (clearTimeout(t), s.close(), resolve("open")));
    s.addEventListener("error", () => (clearTimeout(t), resolve("refused")));
  });
}

const a = await create(O3D);
check(a.status === 201 && a.acao === O3D, `3D origin can create a room (status ${a.status}, ACAO ${a.acao})`);
const b = await create(O2D);
check(b.status === 201 && b.acao === O2D, `2D origin still can (status ${b.status})`);
const c = await create(EVIL);
check(c.status === 403, `unknown origin is refused (status ${c.status})`);
const pre = await fetch(`${SERVER}/api/feedback`, { method: "OPTIONS", headers: { Origin: O3D, "Access-Control-Request-Method": "POST" } });
check(pre.ok && pre.headers.get("access-control-allow-origin") === O3D, `feedback CORS preflight allows the 3D origin (${pre.status})`);
const code = a.body?.roomCode;
if (code) {
  check((await ws(code, O3D)) === "open", "WebSocket from the 3D origin opens");
  check((await ws(code, EVIL)) !== "open", "WebSocket from an unknown origin is refused");
}
// clean up the probe rooms on production (admin token from the environment, never printed)
if (process.env.ADMIN_TOKEN) {
  let n = 0;
  for (const r of [a, b]) if (r.body?.roomCode && (await fetch(`${SERVER}/api/rooms/${r.body.roomCode}`, { method: "DELETE", headers: { Authorization: `Bearer ${process.env.ADMIN_TOKEN}`, Origin: O3D } })).ok) n++;
  log(`cleanup: ${n} probe room(s) closed`);
}
log(stats.failures ? `❌ ${stats.failures} origin check(s) failed` : "✅ origin checks passed");
process.exit(stats.failures ? 1 : 0);
