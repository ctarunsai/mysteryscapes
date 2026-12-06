import { h } from "./dom";

export const CREATORS = "Created by Shivani, Karteek & Tarun";

/** Mirrors ASSETS.md (keep the two in sync). */
const ASSETS: { what: string; source: string; licence: string }[] = [
  { what: "Room backgrounds and close-up photos", source: "Made for Mysteryscapes with an AI image tool; all readable text is drawn by the game", licence: "Made for this project" },
  { what: "Character bodies, skins, hair and clothes", source: "MakeHuman system assets via the MPFB 2 Blender add-on (makehumancommunity.org)", licence: "CC0 1.0" },
  { what: "Walk, idle and lean motion", source: "The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.", licence: "CMU Motion Capture Database, free for any use" },
  { what: "Sprite rendering", source: "Our own scripts, rendered headless in Blender 4.5 LTS", licence: "Project licence" },
  { what: "Fonts: Cinzel, Cormorant Garamond, Source Sans 3, Caveat, Special Elite", source: "Google Fonts via @fontsource", licence: "SIL Open Font License 1.1 (Special Elite: Apache 2.0)" },
  { what: "Ambient and UI sound", source: "Synthesised live with WebAudio, no audio files", licence: "Project code" },
];

export function creditsLine(extra = ""): HTMLElement {
  return h("p", { class: `credits-line ${extra}`, testid: "credits-line" }, CREATORS);
}

export function creditsPanel(onClose: () => void): HTMLElement {
  return h(
    "div",
    { class: "modal-box credits-box", role: "dialog", "aria-modal": "true", "aria-label": "Credits", testid: "credits" },
    h("div", { class: "cert-kicker" }, "Mysteryscapes"),
    h("h3", { class: "credits-title" }, CREATORS),
    h("p", { class: "muted small" }, "Free assets and their licences:"),
    h("ul", { class: "credits-list" }, ...ASSETS.map((a) => h("li", {}, h("b", {}, a.what), h("span", {}, a.source), h("em", {}, a.licence)))),
    h("div", { class: "row actions" }, h("button", { class: "btn primary", testid: "credits-close", onclick: onClose }, "Close")),
  );
}
