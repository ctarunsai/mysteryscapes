"""Pack raw Blender frames into per-animation sprite sheets (+ garment tint layers) for the Phaser client.
   python3 pack_sprites.py <raw_dir> <out_dir>
Output per role: <role>_<anim>.webp, <role>_<anim>_tint.webp and <role>.json (frame size, feet origin, height)."""
import json, os, sys, glob
from PIL import Image, ImageOps

RAW, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
index = {}
for role_dir in sorted(glob.glob(os.path.join(RAW, "*"))):
    man_p = os.path.join(role_dir, "manifest.json")
    if not os.path.exists(man_p):
        continue
    man = json.load(open(man_p))
    role, W, H, dirs = man["role"], man["w"], man["h"], man["dirs"]
    frames = {}
    union = None
    for anim, n in man["anims"].items():
        for d in dirs:
            for i in range(n):
                name = f"{anim}_{d}_{i:02d}"
                im = Image.open(os.path.join(role_dir, name + ".png")).convert("RGBA")
                mask_files = glob.glob(os.path.join(role_dir, "_mask", name + "_*.png"))
                mask = Image.open(mask_files[0]).convert("L") if mask_files else Image.new("L", im.size, 0)
                frames[name] = (im, mask)
                bb = im.getchannel("A").point(lambda a: 255 if a > 6 else 0).getbbox()
                if bb:
                    union = bb if union is None else (min(union[0], bb[0]), min(union[1], bb[1]), max(union[2], bb[2]), max(union[3], bb[3]))
    pad = 4
    x0, y0 = max(0, union[0] - pad), max(0, union[1] - pad)
    x1, y1 = min(W, union[2] + pad), min(H, union[3] + pad)
    fw, fh = x1 - x0, y1 - y0
    # feet line = lowest solid pixel of the standing (idle) frames; head = top of the front-facing idle frame
    idle_bbs = [frames[f"idle_{d}_00"][0].getchannel("A").point(lambda a: 255 if a > 40 else 0).getbbox() for d in dirs]
    foot_px = sorted(b[3] for b in idle_bbs)[len(idle_bbs) // 2] - 3
    top = frames["idle_S_00"][0].getchannel("A").point(lambda a: 255 if a > 40 else 0).getbbox()[1]
    meta = {"frameWidth": fw, "frameHeight": fh, "originX": round((W / 2 - x0) / fw, 4), "originY": round((foot_px - y0) / fh, 4),
            "heightPx": round(foot_px - top, 1), "dirs": dirs, "anims": {}}
    for anim, n in man["anims"].items():
        sheet = Image.new("RGBA", (fw * n, fh * len(dirs)), (0, 0, 0, 0))
        tint = Image.new("RGBA", sheet.size, (0, 0, 0, 0))
        for r, d in enumerate(dirs):
            for i in range(n):
                im, mask = frames[f"{anim}_{d}_{i:02d}"]
                crop = im.crop((x0, y0, x1, y1))
                m = mask.crop((x0, y0, x1, y1))
                sheet.alpha_composite(crop, (i * fw, r * fh))
                # tint layer: luminance of the garment (multiply-tinted at runtime), alpha = garment mask
                lum = ImageOps.grayscale(crop)
                a = Image.composite(m, Image.new("L", m.size, 0), crop.getchannel("A"))
                layer = Image.merge("RGBA", (lum, lum, lum, a))
                tint.alpha_composite(layer, (i * fw, r * fh))
        sheet.save(os.path.join(OUT, f"{role}_{anim}.webp"), "WEBP", quality=88, method=6)
        tint.save(os.path.join(OUT, f"{role}_{anim}_tint.webp"), "WEBP", quality=80, method=6)
        meta["anims"][anim] = {"frames": n, "sheet": f"{role}_{anim}.webp", "tint": f"{role}_{anim}_tint.webp"}
    json.dump(meta, open(os.path.join(OUT, f"{role}.json"), "w"), indent=1)
    index[role] = meta
    print(role, fw, fh, meta["originY"], meta["heightPx"])
json.dump(index, open(os.path.join(OUT, "characters.json"), "w"), indent=1)
