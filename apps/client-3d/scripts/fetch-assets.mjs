#!/usr/bin/env node
/**
 * Downloads every CC0 asset listed in assets.manifest.mjs and optimises it for the web:
 *  - glTF models: meshopt geometry + KTX2 (Basis ETC1S) textures, 512 px (1024 px for hero devices; Poly Haven 1k sources).
 *  - tevy.dev models are already meshopt + KTX2, copied as-is (LOD chosen in the manifest).
 *  - PBR texture sets: KTX2 (ETC1S; normal maps with --normal_mode), with mipmaps.
 *  - HDRIs: 1k .hdr downloaded, then halved to 512x256 (Blender, if BLENDER is set) for PMREM lighting.
 * Requires KTX-Software (toktx + ktx) on PATH, e.g. export PATH=/path/to/KTX-Software/bin:$PATH.
 * Usage: node scripts/fetch-assets.mjs [--force]
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, writeFileSync, statSync } from "node:fs";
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

async function polyhavenModel(id, outName, size = 512, simplifyError = 0) {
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
  // hero devices (1024 px, seen in close-up) keep quality 160; props get a lighter 100
  gt(["etc1s", out, out, "--quality", size >= 1024 ? "160" : "100", "--jobs", "4"]);
}

async function tevyModel(slug, lod, outName) {
  const out = join(OUT, "models", `${outName}.glb`);
  await download(`https://tevy.dev/models/${slug}/v1/lod${lod}.glb`, out);
}

function toktx(args) {
  execFileSync("toktx", args, { stdio: "inherit" });
}

async function polyhavenTexture(id, size = 1024) {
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
    const common = ["--t2", "--genmipmap", ...(size < 1024 ? ["--resize", `${size}x${size}`] : []), "--encode", "etc1s", "--clevel", "2", "--qlevel", "160"];
    if (key === "diff") toktx([...common, "--assign_oetf", "srgb", out, raw]);
    else if (key === "nor_gl") toktx([...common.slice(0, -2), "--qlevel", "220", "--assign_oetf", "linear", out, raw]);
    else toktx([...common, "--assign_oetf", "linear", out, raw]);
  }
}

async function polyhavenHdri(id) {
  const out = join(OUT, "hdri", `${id}.hdr`);
  if (existsSync(out) && !force) return;
  const files = await phFiles(id);
  const raw = join(SRC, "hdri", `${id}_1k.hdr`);
  await download(files.hdri["1k"].hdr.url, raw);
  mkdirSync(dirname(out), { recursive: true });
  // environment lighting only needs a small map: 512x256 is ~4x smaller than the 1k download
  const blender = process.env.BLENDER;
  if (!blender) {
    copyFileSync(raw, out);
    console.warn("  (BLENDER not set: shipping the 1k HDRI unresized)");
    return;
  }
  const py = `import bpy\nimg = bpy.data.images.load(${JSON.stringify(raw)})\nimg.scale(512, 256)\nimg.filepath_raw = ${JSON.stringify(out)}\nimg.file_format = 'HDR'\nimg.save()\n`;
  const script = join(SRC, "hdri", "resize.py");
  writeFileSync(script, py);
  execFileSync(blender, ["-b", "--python", script], { stdio: "ignore" });
}

const kb = (f) => (existsSync(f) ? Math.round(statSync(f).size / 1024) : 0);
for (const [id, out, , size, simplifyError] of POLYHAVEN_MODELS) {
  console.log(`polyhaven model ${id}`);
  await polyhavenModel(id, out, size ?? 512, simplifyError ?? 0);
  console.log(`  -> ${out}.glb ${kb(join(OUT, "models", out + ".glb"))} KB`);
}
for (const [slug, lod, out] of TEVY_MODELS) {
  console.log(`tevy model ${slug} lod${lod}`);
  await tevyModel(slug, lod, out);
}
for (const [id, , size] of POLYHAVEN_TEXTURES) {
  console.log(`polyhaven texture ${id}`);
  await polyhavenTexture(id, size ?? 1024);
}
for (const [id] of POLYHAVEN_HDRIS) {
  console.log(`polyhaven hdri ${id}`);
  await polyhavenHdri(id);
}
console.log("done");
