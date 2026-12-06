#!/usr/bin/env node
/**
 * Downloads every CC0 asset listed in assets.manifest.mjs and optimises it for the web:
 *  - glTF models: meshopt geometry + KTX2 (Basis ETC1S) textures, max 1024 px (Poly Haven 1k sources).
 *  - tevy.dev models are already meshopt + KTX2, copied as-is (LOD chosen in the manifest).
 *  - PBR texture sets: KTX2 (ETC1S; normal maps with --normal_mode), with mipmaps.
 *  - HDRIs: 1k .hdr for PMREM environment lighting.
 * Requires KTX-Software (toktx + ktx) on PATH, e.g. export PATH=/path/to/KTX-Software/bin:$PATH.
 * Usage: node scripts/fetch-assets.mjs [--force]
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { POLYHAVEN_HDRIS, POLYHAVEN_MODELS, POLYHAVEN_TEXTURES, TEVY_MODELS } from "./assets.manifest.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const SRC = join(root, "asset-src"); // raw downloads (gitignored)
const OUT = join(root, "public", "assets");
const force = process.argv.includes("--force");
const gltfTransform = join(root, "..", "..", "node_modules", ".bin", "gltf-transform");

async function download(url, file) {
  if (existsSync(file) && !force) return;
  mkdirSync(dirname(file), { recursive: true });
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  writeFileSync(file, Buffer.from(await r.arrayBuffer()));
}

async function phFiles(id) {
  const r = await fetch(`https://api.polyhaven.com/files/${id}`);
  if (!r.ok) throw new Error(`polyhaven files ${id}: ${r.status}`);
  return r.json();
}

async function polyhavenModel(id, outName, size = 1024, simplifyError = 0) {
  const out = join(OUT, "models", `${outName}.glb`);
  if (existsSync(out) && !force) return;
  const files = await phFiles(id);
  const g = files.gltf["1k"].gltf;
  const dir = join(SRC, "ph", id);
  await download(g.url, join(dir, `${id}.gltf`));
  for (const [rel, inc] of Object.entries(g.include ?? {})) await download(inc.url, join(dir, rel));
  mkdirSync(dirname(out), { recursive: true });
  const gt = (args) => execFileSync(gltfTransform, args, { stdio: "inherit" });
  // 1) geometry: meshopt, textures resized to <= 1024 px (no recompression yet)
  gt(["optimize", join(dir, `${id}.gltf`), out, "--compress", "meshopt", "--texture-compress", "false", "--texture-size", String(size), ...(simplifyError ? ["--simplify", "true", "--simplify-error", String(simplifyError)] : ["--simplify", "false"]), "--palette", "false"]);
  // 2) KTX2 / Basis ETC1S for every slot: ~8x less GPU memory than PNG/JPEG and small downloads (mid-range phones)
  gt(["etc1s", out, out, "--quality", "160", "--jobs", "4"]);
}

async function tevyModel(slug, lod, outName) {
  const out = join(OUT, "models", `${outName}.glb`);
  await download(`https://tevy.dev/models/${slug}/v1/lod${lod}.glb`, out);
}

function toktx(args) {
  execFileSync("toktx", args, { stdio: "inherit" });
}

async function polyhavenTexture(id) {
  const files = await phFiles(id);
  const maps = { diff: "Diffuse", nor_gl: "nor_gl", arm: "arm" };
  for (const [key, field] of Object.entries(maps)) {
    const entry = files[field]?.["1k"]?.jpg ?? files[field]?.["1k"]?.png;
    if (!entry) {
      console.warn(`  (no ${field} for ${id})`);
      continue;
    }
    const raw = join(SRC, "tex", id, `${key}.${entry.url.endsWith(".png") ? "png" : "jpg"}`);
    await download(entry.url, raw);
    const out = join(OUT, "textures", id, `${key}.ktx2`);
    if (existsSync(out) && !force) continue;
    mkdirSync(dirname(out), { recursive: true });
    const common = ["--t2", "--genmipmap", "--encode", "etc1s", "--clevel", "2", "--qlevel", "160"];
    if (key === "diff") toktx([...common, "--assign_oetf", "srgb", out, raw]);
    else if (key === "nor_gl") toktx([...common.slice(0, -2), "--qlevel", "220", "--assign_oetf", "linear", out, raw]);
    else toktx([...common, "--assign_oetf", "linear", out, raw]);
  }
}

async function polyhavenHdri(id) {
  const files = await phFiles(id);
  await download(files.hdri["1k"].hdr.url, join(OUT, "hdri", `${id}_1k.hdr`));
}

const kb = (f) => (existsSync(f) ? Math.round(statSync(f).size / 1024) : 0);
for (const [id, out, , size, simplifyError] of POLYHAVEN_MODELS) {
  console.log(`polyhaven model ${id}`);
  await polyhavenModel(id, out, size ?? 1024, simplifyError ?? 0);
  console.log(`  -> ${out}.glb ${kb(join(OUT, "models", out + ".glb"))} KB`);
}
for (const [slug, lod, out] of TEVY_MODELS) {
  console.log(`tevy model ${slug} lod${lod}`);
  await tevyModel(slug, lod, out);
}
for (const [id] of POLYHAVEN_TEXTURES) {
  console.log(`polyhaven texture ${id}`);
  await polyhavenTexture(id);
}
for (const [id] of POLYHAVEN_HDRIS) {
  console.log(`polyhaven hdri ${id}`);
  await polyhavenHdri(id);
}
console.log("done");
