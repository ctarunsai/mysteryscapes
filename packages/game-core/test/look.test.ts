import { describe, it, expect } from "vitest";
import { sanitizeCustomization, LOOK_PRESETS, ROLES, SKIN_TONES, HAIR_COLORS, OUTFIT_COLORS, COSMETICS, lookHex } from "../src/index";

describe("3D character look (skin, hair, outfit)", () => {
  it("keeps known free look ids and drops unknown or hostile values", () => {
    const c = sanitizeCustomization({ name: "Asha", color: "sky", body: "classic", hat: "none", skin: "umber", hair: "silver", outfit: "navy" }, []);
    expect(c).toMatchObject({ skin: "umber", hair: "silver", outfit: "navy" });
    const bad = sanitizeCustomization({ name: "Asha", skin: "<script>", hair: "#ff0000", outfit: 42 as unknown as string }, []);
    expect("skin" in bad || "hair" in bad || "outfit" in bad).toBe(false);
  });
  it("old profiles without a look stay valid and unchanged", () => {
    const c = sanitizeCustomization({ name: "Old", color: "ruby", body: "round", hat: "cap" }, []);
    expect(c).toEqual({ name: "Old", color: "ruby", body: "round", hat: "cap" });
  });
  it("every role has 4 presets using only free items and known colours", () => {
    const free = (slot: string, v: string) => COSMETICS.some((x) => x.slot === slot && x.value === v && x.cost === 0);
    for (const r of ROLES) {
      const ps = LOOK_PRESETS[r.id];
      expect(ps).toHaveLength(4);
      for (const p of ps) {
        expect(free("body", p.body) && free("hat", p.hat)).toBe(true);
        expect(lookHex("skin", p.skin) && lookHex("hair", p.hair) && lookHex("outfit", p.outfit)).toBeTruthy();
      }
    }
    expect(new Set([...SKIN_TONES, ...HAIR_COLORS, ...OUTFIT_COLORS].map((x) => x.hex)).size).toBe(SKIN_TONES.length + HAIR_COLORS.length + OUTFIT_COLORS.length);
  });
});
