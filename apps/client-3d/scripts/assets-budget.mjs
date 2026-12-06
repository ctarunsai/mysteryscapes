#!/usr/bin/env node
/**
 * Asset diet check (round 2): every room's download (its own models, textures and HDRI, found by scanning the
 * room builder for assets.prop/pbr/hdri/ktx/image calls, plus shared models it loads) must stay under
 * ROOM_BUDGET_BYTES; the player characters (shared by every room) under CHARACTER_BUDGET_BYTES.
 * Usage: npm run assets:budget -w @mysteryscapes/client-3d   (exit code 1 when over budget)
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ROOM_BUDGET_BYTES, CHARACTER_BUDGET_BYTES, TEVY_MODELS } from "./assets.manifest.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const A = join(root, "public", "assets");
const roomsDir = join(root, "src", "three", "rooms");
const size = (f) => (existsSync(f) ? statSync(f).size : 0);
const dirSize = (d) => (existsSync(d) ? readdirSync(d).reduce((n, f) => n + size(join(d, f)), 0) : 0);
const mb = (n) => `${(n / 1024 / 1024).toFixed(2)} MB`;

let failed = false;
const rooms = readdirSync(roomsDir).filter((f) => f.endsWith(".ts") && !["index.ts", "types.ts"].includes(f));
for (const file of rooms) {
  const src = readFileSync(join(roomsDir, file), "utf8");
  const files = new Map();
  for (const m of src.matchAll(/assets\.(prop|model)\(\s*"([^"]+)"/g)) files.set(`models/${m[2]}.glb`, size(join(A, "models", `${m[2]}.glb`)));
  for (const m of src.matchAll(/assets\.pbr\(\s*"([^"]+)"/g)) files.set(`textures/${m[1]}/`, dirSize(join(A, "textures", m[1])));
  for (const m of src.matchAll(/assets\.hdri\(\s*"([^"]+)"/g)) files.set(`hdri/${m[1]}.hdr`, size(join(A, "hdri", `${m[1]}.hdr`)));
  for (const m of src.matchAll(/assets\.(ktx|image)\(\s*"([^"]+)"/g)) files.set(m[2], size(join(A, m[2])));
  const missing = [...files].filter(([, n]) => n === 0).map(([f]) => f);
  const total = [...files.values()].reduce((a, b) => a + b, 0);
  const over = total > ROOM_BUDGET_BYTES;
  if (over || missing.length) failed = true;
  console.log(`${over ? "✘" : "✔"} ${file.replace(".ts", "")}: ${mb(total)} / ${mb(ROOM_BUDGET_BYTES)} (${files.size} files)`);
  const top = [...files].sort((a, b) => b[1] - a[1]).slice(0, process.env.ALL ? 99 : 5);
  for (const [f, n] of top) console.log(`    ${mb(n).padStart(9)}  ${f}`);
  if (missing.length) console.log(`    missing: ${missing.join(", ")}`);
}
const chars = TEVY_MODELS.filter(([, , out]) => out.startsWith("characters/")).map(([, , out]) => size(join(A, "models", `${out}.glb`)));
const ct = chars.reduce((a, b) => a + b, 0);
if (ct > CHARACTER_BUDGET_BYTES) failed = true;
console.log(`${ct > CHARACTER_BUDGET_BYTES ? "✘" : "✔"} characters (shared): ${mb(ct)} / ${mb(CHARACTER_BUDGET_BYTES)} (${chars.length} bodies)`);
process.exit(failed ? 1 : 0);
