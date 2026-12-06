/** Measures what one solo player downloads: the menu (first paint) and everything until the first room is playable. */
import { boot, hostRoom, joinRoom, startRun, Q } from "./lib3d.mjs";
import { log } from "./lib.mjs";

const ROOM = process.env.ROOM ?? "study";
const { base, newPage, close } = await boot("download-3d");
const host = await newPage("host");
const guest = await newPage("guest");
let phase = "menu";
const bytes = { menu: 0, room: 0 };
const kinds = {};
const files = [];
host.on("response", async (r) => {
  if (!r.url().startsWith(base) || r.url().includes("/api/")) return;
  const len = Number(r.headers()["content-length"] ?? 0) || (await r.body().catch(() => Buffer.alloc(0))).length;
  bytes[phase] += len;
  const ext = (r.url().split("?")[0].match(/\.(\w+)$/)?.[1] ?? "html").toLowerCase();
  kinds[`${phase}:${ext}`] = (kinds[`${phase}:${ext}`] ?? 0) + len;
  if (process.env.FILES && len > 100000) files.push([phase, r.url().replace(base, ""), len]);
});
const code = await hostRoom(base, host, "Asha");
await host.waitForTimeout(1500);
phase = "room";
await joinRoom(base, guest, code, "Ravi");
const t0 = Date.now();
await startRun(host, [host, guest], ROOM);
const MB = (n) => (n / 1048576).toFixed(2) + " MB";
log(`quality=${Q} room=${ROOM}: menu ${MB(bytes.menu)}, first room +${MB(bytes.room)} (total ${MB(bytes.menu + bytes.room)}), playable in ${Date.now() - t0} ms`);
log(JSON.stringify(Object.fromEntries(Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, MB(v)]))));
if (process.env.FILES) for (const f of files.sort((a, b) => b[2] - a[2])) log(f[0], (f[2] / 1048576).toFixed(2), f[1]);
log("world", JSON.stringify(await host.evaluate(() => window.__ms3d.world.stats)));
await close();
