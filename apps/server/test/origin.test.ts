import { describe, expect, it } from "vitest";
import { corsHeaders, isOriginAllowed, parseAllowList } from "../src/origin";

const allow = parseAllowList("https://mysteryscapes.pages.dev, https://*.mysteryscapes.pages.dev,http://localhost:5173");

describe("origin allow-list", () => {
  it("allows the production site, its preview deployments and local dev", () => {
    expect(isOriginAllowed("https://mysteryscapes.pages.dev", allow)).toBe(true);
    expect(isOriginAllowed("https://9c509aed.mysteryscapes.pages.dev", allow)).toBe(true);
    expect(isOriginAllowed("http://localhost:5173", allow)).toBe(true);
  });
  it("rejects other sites and look-alikes", () => {
    expect(isOriginAllowed("https://evil.example", allow)).toBe(false);
    expect(isOriginAllowed("https://mysteryscapes.pages.dev.evil.example", allow)).toBe(false);
    expect(isOriginAllowed("https://evilmysteryscapes.pages.dev", allow)).toBe(false);
    expect(isOriginAllowed("http://x.mysteryscapes.pages.dev", allow)).toBe(false);
  });
  it("allows clients without an Origin header and '*' lists", () => {
    expect(isOriginAllowed(null, allow)).toBe(true);
    expect(isOriginAllowed("https://anything.example", parseAllowList("*"))).toBe(true);
    expect(isOriginAllowed("https://anything.example", parseAllowList(undefined))).toBe(true);
  });
  it("reflects allowed origins in CORS headers only", () => {
    expect(corsHeaders("https://mysteryscapes.pages.dev", allow)["Access-Control-Allow-Origin"]).toBe("https://mysteryscapes.pages.dev");
    expect(corsHeaders("https://evil.example", allow)["Access-Control-Allow-Origin"]).toBeUndefined();
    expect(corsHeaders("https://x.example", parseAllowList("*"))["Access-Control-Allow-Origin"]).toBe("*");
  });
});
