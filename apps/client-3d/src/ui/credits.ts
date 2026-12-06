/** Creator credits and asset attributions (the licence table comes straight from ASSETS.md at build time). */
import assetsMd from "../../ASSETS.md?raw";

export const CREATORS = "Created by Shivani, Karteek & Tarun";

export interface CreditRow {
  name: string;
  license: string;
}

/** Rows of the first markdown table ("Source | License") in ASSETS.md, links reduced to their text. */
export function licenseRows(md: string = assetsMd): CreditRow[] {
  const rows: CreditRow[] = [];
  const lines = md.split("\n");
  let i = lines.findIndex((l) => /^\|\s*Source\s*\|\s*License/i.test(l));
  if (i < 0) return rows;
  for (i += 2; i < lines.length && lines[i].startsWith("|"); i++) {
    const cells = lines[i].split("|").slice(1, -1).map((c) => c.trim().replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/`/g, ""));
    if (cells.length >= 2) rows.push({ name: cells[0], license: cells[1] });
  }
  return rows;
}

/** Model/texture credits: "asset (source) – used for". */
export function assetRows(md: string = assetsMd): string[] {
  const out: string[] = [];
  let section = "";
  for (const l of md.split("\n")) {
    const hdr = /^##\s+(.+)/.exec(l);
    if (hdr) section = hdr[1];
    const m = /^\|\s*\[([^\]]+)\]\(([^)]+)\)\s*\|[^|]*\|[^|]*\|\s*([^|]+)\|/.exec(l);
    if (m && section) out.push(`${m[1]} (${new URL(m[2]).hostname.replace(/^www\./, "")}) – ${m[3].trim()}`);
  }
  return out;
}
