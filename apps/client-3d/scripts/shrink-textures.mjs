/**
 * Download budget pass for small props: halves KTX2 (ETC1S) textures to <= MAX px (re-encoded from mip level 1
 * with mipmaps, keeping colour space / normal-map mode) and adds meshopt geometry compression.
 * Usage: node scripts/shrink-textures.mjs MAX file.glb [file.glb...]   (needs KTX-Software `ktx` + `toktx` on PATH)
 */
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { meshopt, reorder, quantize } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [max, ...files] = process.argv.slice(2);
const MAX = Number(max);
await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });
const tmp = mkdtempSync(join(tmpdir(), "shrink-"));
const run = (cmd, args) => execFileSync(cmd, args, { stdio: ["ignore", "ignore", "inherit"] });

for (const file of files) {
  const before = statSync(file).size;
  const doc = await io.read(file);
  const root = doc.getRoot();
  // how each texture is used decides its colour space and encoding
  const use = new Map();
  for (const m of root.listMaterials()) {
    const mark = (t, kind) => t && use.set(t, use.get(t) === "srgb" ? "srgb" : kind);
    mark(m.getBaseColorTexture(), "srgb");
    mark(m.getEmissiveTexture(), "srgb");
    mark(m.getNormalTexture(), "normal");
    mark(m.getOcclusionTexture(), "linear");
    mark(m.getMetallicRoughnessTexture(), "linear");
    for (const ext of m.listExtensions()) for (const k of Object.keys(ext)) {
      // sheen/clearcoat/specular colour textures are sRGB, the rest linear
      const fn = ext[k];
      if (typeof fn === "function" && /^get\w*Texture$/.test(k) && !/Info$/.test(k)) mark(fn.call(ext), /Color/.test(k) ? "srgb" : "linear");
    }
  }
  let i = 0;
  for (const tex of root.listTextures()) {
    if (tex.getMimeType() !== "image/ktx2") continue;
    const size = tex.getSize();
    if (!size || Math.max(...size) <= MAX) continue;
    let level = 0;
    for (let s = Math.max(...size); s > MAX; s /= 2) level++;
    const a = join(tmp, `t${i}.ktx2`), png = join(tmp, `t${i}.png`), b = join(tmp, `t${i}-o.ktx2`);
    i++;
    writeFileSync(a, tex.getImage());
    run("ktx", ["extract", "--transcode", "rgba8", "--level", String(level), a, png]);
    const kind = use.get(tex) ?? "linear";
    run("toktx", ["--t2", "--encode", "etc1s", "--clevel", "2", "--qlevel", kind === "normal" ? "200" : "128", "--genmipmap", "--assign_oetf", kind === "srgb" ? "srgb" : "linear", ...(kind === "normal" ? ["--normal_mode"] : []), b, png]);
    tex.setImage(new Uint8Array(readFileSync(b)));
  }
  if (!root.listExtensionsUsed().some((e) => e.extensionName === "EXT_meshopt_compression")) {
    await doc.transform(reorder({ encoder: MeshoptEncoder }), quantize(), meshopt({ encoder: MeshoptEncoder, level: "medium" }));
  }
  await io.write(file, doc);
  console.log(`${file}: ${(before / 1024) | 0} KB -> ${(statSync(file).size / 1024) | 0} KB (${i} textures halved)`);
}
