import { audio } from "../audio";
import { vigenereDecrypt, type ClientView, type PuzzlePublic } from "@mysteryscapes/game-core";
import { h } from "./dom";
import type { Interactable } from "../three/rooms";

export interface CloseupDeps {
  view: ClientView;
  it: Interactable;
  found: string[] | null; // texts from the server's inspect event (null = still searching)
  solvedDevices: Set<string>;
  submit(answer: string): void;
  close(): void;
  typewriter?(lines: string[]): void;
  spinDial?(turns: number): void;
}

const ROMAN = ["I", "II", "III", "IV", "V"];

/** HTML overlay for a close-up: crisp, readable clue text and themed device controls (never canvas-rendered). */
export function closeupPanel(d: CloseupDeps): HTMLElement {
  const { view, it } = d;
  const run = view.run;
  const wrap = h("div", { class: `closeup closeup-${it.kind}`, testid: "closeup" });
  const back = h("button", { class: "btn ghost back", testid: "closeup-back", onclick: () => d.close() }, "← Step back (Esc)");
  const head = h("div", { class: "closeup-head" }, h("div", { class: "eyebrow" }, it.kind === "device" ? "Mechanism" : it.kind === "door" ? "Exit" : "Searching"), h("h2", {}, it.label));
  wrap.append(back, head);
  // tactile sounds for every mechanism control (one delegated listener; the panel is rebuilt on each change)
  wrap.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest("button");
    if (!b || b.disabled) return;
    if (b.classList.contains("wheel-btn")) audio.dial();
    else if (b.classList.contains("tkey")) audio.key();
    else if (b.matches(".glyph, .item-card, .tray-cell")) audio.click();
  });

  if (it.kind === "hiding") {
    const mine = view.myClues.filter((c) => c.objectId === it.id);
    const texts = [...new Set([...mine.map((c) => c.text), ...(d.found ?? [])])];
    const searchers = run?.searched.find((s) => s.objectId === it.id)?.by.filter((id) => id !== view.you).map((id) => view.players.find((p) => p.id === id)?.customization.name ?? "?") ?? [];
    if (d.found === null && !texts.length) wrap.append(h("p", { class: "muted searching", testid: "closeup-searching" }, "You run your fingers along every edge…"));
    else if (texts.length) {
      wrap.append(
        h("p", { class: "muted" }, texts.length === 1 ? "You found something meant only for you:" : `You found ${texts.length} things meant only for you:`),
        h("div", { class: "notes" }, ...texts.map((t, i) => h("article", { class: `note note-${i % 3}`, testid: "closeup-clue" }, h("span", { class: "pin" }), h("p", {}, t)))),
        h("p", { class: "muted small" }, "Only you can read this. Tell your team in chat — they hold the other pieces."),
      );
    } else {
      wrap.append(
        h("p", { class: "empty-search", testid: "closeup-empty" }, "Nothing for you here — a teammate may find something."),
        h("p", { class: "muted small", testid: "closeup-empty-split" }, "Clues are split between players. Try other spots, and ask your team what they found."),
      );
    }
    if (searchers.length) wrap.append(h("p", { class: "muted small" }, `Also searched by ${searchers.join(", ")}.`));
    return wrap;
  }

  if (it.kind === "door") {
    const n = run?.puzzleCount ?? 3;
    const done = run?.solved.length ?? 0;
    wrap.append(
      h("div", { class: "locks" }, ...Array.from({ length: n }, (_, i) => h("span", { class: `lock${i < done ? " open" : ""}` }, i < done ? "🔓" : "🔒", h("small", {}, ROMAN[i] ?? String(i + 1))))),
      h("p", {}, done >= n ? "The last bolt slides back…" : `Locked tight. ${n - done} lock${n - done === 1 ? "" : "s"} still hold the door.`),
      h("p", { class: "muted small" }, "Every mechanism you open draws back one bolt."),
    );
    return wrap;
  }

  // device
  const cur = run?.current ?? null;
  if (!cur || cur.objectId !== it.id) {
    const solved = d.solvedDevices.has(it.id);
    wrap.append(h("p", { testid: "closeup-device-idle" }, solved ? "Already opened. ✔" : "This mechanism is quiet for now."));
    if (!solved && cur) wrap.append(h("p", { class: "muted small" }, "Something else in the room is waiting to be solved first."));
    return wrap;
  }
  wrap.append(h("p", { class: "prompt" }, cur.prompt));
  const myForPuzzle = view.myClues.filter((c) => c.puzzleId === cur.id);
  const body = h("div", { class: "device-body" });
  body.append(deviceWidget(cur, d));
  body.append(
    h(
      "aside",
      { class: "device-notes" },
      h("h4", {}, "Your notes for this lock"),
      myForPuzzle.length ? h("ul", {}, ...myForPuzzle.map((c) => h("li", { testid: "closeup-note" }, c.text))) : h("p", { class: "muted small" }, "You haven't found any clues for this one yet. Search the room, and ask your team."),
    ),
  );
  wrap.append(body);
  return wrap;
}

function deviceWidget(pub: PuzzlePublic, d: CloseupDeps): HTMLElement {
  const input = pub.input;
  switch (input.type) {
    case "digits": {
      const digits = Array.from({ length: input.length }, () => 0);
      const wheels = h("div", { class: "wheels", testid: "dial-wheels" });
      const dial = h("div", { class: "brass-dial" }, h("div", { class: "dial-face" }), h("div", { class: "dial-knob" }));
      const draw = () => {
        wheels.replaceChildren(
          ...digits.map((v, i) =>
            h(
              "div",
              { class: "wheel" },
              h("button", { class: "wheel-btn", testid: `wheel-up-${i}`, "aria-label": "up", onclick: () => set(i, (v + 1) % 10) }, "▲"),
              h("div", { class: "wheel-digit", testid: `wheel-${i}` }, String(v)),
              h("button", { class: "wheel-btn", testid: `wheel-down-${i}`, "aria-label": "down", onclick: () => set(i, (v + 9) % 10) }, "▼"),
            ),
          ),
        );
        const turns = digits.reduce((a, v, i) => a + v * (i % 2 ? -1 : 1), 0) / 10;
        (dial.firstChild as HTMLElement).style.transform = `rotate(${turns * 360}deg)`;
        d.spinDial?.(turns);
      };
      const set = (i: number, v: number) => {
        digits[i] = v;
        draw();
      };
      draw();
      const typed = h("input", { class: "code-input", testid: "answer-digits", inputmode: "numeric", maxlength: input.length, placeholder: "or type it", autocomplete: "off" });
      typed.addEventListener("input", () => {
        typed.value = typed.value.replace(/\D/g, "").slice(0, input.length);
        typed.value.split("").forEach((ch, i) => (digits[i] = Number(ch)));
        draw();
      });
      const go = () => d.submit(digits.join(""));
      typed.addEventListener("keydown", (e) => e.key === "Enter" && go());
      return h("div", { class: "widget digits" }, dial, wheels, h("div", { class: "row" }, typed, h("button", { class: "btn primary", testid: "submit-answer", onclick: go }, "Try the handle")));
    }
    case "symbols": {
      let picked: string[] = [];
      const slots = h("div", { class: "slots", testid: "symbol-slots" });
      const draw = () => slots.replaceChildren(...Array.from({ length: input.length }, (_, i) => h("span", { class: `slot${picked[i] ? " set" : ""}` }, picked[i] ?? "·")));
      draw();
      const ring = h("div", { class: "symbol-ring" });
      input.palette.forEach((s, i) => {
        const a = (i / input.palette.length) * Math.PI * 2 - Math.PI / 2;
        const b = h("button", { class: "glyph", testid: `glyph-${i}`, title: s, style: `left:${50 + Math.cos(a) * 40}%;top:${50 + Math.sin(a) * 40}%`, onclick: () => { if (picked.length < input.length) { picked.push(s); draw(); } } }, s);
        ring.append(b);
      });
      ring.append(h("div", { class: "ring-centre" }, "✶"));
      return h(
        "div",
        { class: "widget symbols" },
        ring,
        slots,
        h("div", { class: "row" },
          h("button", { class: "btn ghost", testid: "clear-answer", onclick: () => { picked = []; draw(); } }, "Reset"),
          h("button", { class: "btn primary", testid: "submit-answer", onclick: () => picked.length === input.length && d.submit(picked.join("")) }, "Set the sequence"),
        ),
      );
    }
    case "order": {
      let seq: string[] = [];
      const shelf = h("ol", { class: "order-shelf", testid: "order-list" });
      const buttons = new Map<string, HTMLButtonElement>();
      const draw = () => {
        shelf.replaceChildren(...Array.from({ length: input.items.length }, (_, i) => h("li", { class: seq[i] ? "filled" : "" }, seq[i] ?? "")));
        for (const [item, b] of buttons) b.disabled = seq.includes(item);
      };
      const pool = h(
        "div",
        { class: "items" },
        ...input.items.map((item) => {
          const b = h("button", { class: "item-card", testid: `item-${item.replace(/\W+/g, "_")}`, onclick: () => { seq.push(item); draw(); } }, item);
          buttons.set(item, b);
          return b;
        }),
      );
      draw();
      return h(
        "div",
        { class: "widget order" },
        pool,
        shelf,
        h("div", { class: "row" },
          h("button", { class: "btn ghost", testid: "clear-answer", onclick: () => { seq = []; draw(); } }, "Take them back"),
          h("button", { class: "btn primary", testid: "submit-answer", onclick: () => seq.length === input.items.length && d.submit(seq.join(",")) }, "Place them"),
        ),
      );
    }
    case "word": {
      let text = "";
      const sheet = h("div", { class: "type-sheet", testid: "type-sheet" });
      const draw = () => {
        sheet.textContent = text + "▌";
        d.typewriter?.(["", "  " + (text || "_".repeat(input.length)).split("").join(" "), "", "  ~ " + (pub.title || "") + " ~"]);
      };
      const type = (ch: string) => {
        if (ch === "⌫") text = text.slice(0, -1);
        else if (text.length < input.length + 4) text += ch;
        draw();
      };
      const rows = ["QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM⌫"];
      const kb = h("div", { class: "type-keys" }, ...rows.map((r) => h("div", { class: "krow" }, ...r.split("").map((ch) => h("button", { class: "tkey", testid: `key-${ch === "⌫" ? "back" : ch}`, onclick: () => type(ch) }, ch)))));
      const onKey = (e: KeyboardEvent) => {
        const t = e.target as HTMLElement;
        if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
        if (/^[a-z]$/i.test(e.key)) type(e.key.toUpperCase());
        else if (e.key === "Backspace") type("⌫");
        else if (e.key === "Enter") go();
      };
      document.addEventListener("keydown", onKey);
      const go = () => text && d.submit(text);
      const msg = h("input", { placeholder: "intercepted message", testid: "decoder-msg", autocomplete: "off" });
      const key = h("input", { placeholder: "key word", testid: "decoder-key", autocomplete: "off" });
      const out = h("div", { class: "decoder-out", testid: "decoder-out" }, "—");
      const upd = () => (out.textContent = msg.value && key.value ? vigenereDecrypt(msg.value, key.value) : "—");
      msg.addEventListener("input", upd);
      key.addEventListener("input", upd);
      draw();
      const w = h(
        "div",
        { class: "widget word" },
        sheet,
        kb,
        h("div", { class: "row" }, h("button", { class: "btn primary", testid: "submit-answer", onclick: go }, pub.objectId === "telegraph" ? "Transmit ▸" : "Pull the lever ▸")),
        h("details", { class: "decoder", open: true }, h("summary", {}, "Decoder wheel"), h("div", { class: "row" }, msg, key), out),
      );
      // remove the global key handler when the panel leaves the DOM
      const mo = new MutationObserver(() => {
        if (!w.isConnected) {
          document.removeEventListener("keydown", onKey);
          mo.disconnect();
        }
      });
      setTimeout(() => mo.observe(document.body, { childList: true, subtree: true }), 0);
      return w;
    }
    case "grid": {
      // Seed Tray: one seedling per row and per column; tapping a cell plants it (replacing that row's seedling)
      const picks: (number | null)[] = Array.from({ length: input.rows }, () => null);
      const cols = "ABCDEFGH".slice(0, input.cols).split("");
      const tray = h("div", { class: "seed-tray", testid: "seed-tray", style: `grid-template-columns: 1.6em repeat(${input.cols}, 1fr)` });
      const draw = () => {
        tray.replaceChildren(
          h("span", {}),
          ...cols.map((c) => h("span", { class: "tray-label" }, c)),
          ...picks.flatMap((p, r) => [
            h("span", { class: "tray-label" }, String(r + 1)),
            ...cols.map((c, ci) =>
              h("button", { class: `tray-cell${p === ci ? " on" : ""}`, testid: `cell-${r}-${ci}`, "aria-label": `Row ${r + 1}, column ${c}`, "aria-pressed": String(p === ci), onclick: () => { picks[r] = picks[r] === ci ? null : ci; draw(); } }, p === ci ? "🌱" : ""),
            ),
          ]),
        );
      };
      draw();
      return h(
        "div",
        { class: "widget grid" },
        tray,
        h("div", { class: "row" },
          h("button", { class: "btn ghost", testid: "clear-answer", onclick: () => { picks.fill(null); draw(); } }, "Clear"),
          h("button", { class: "btn primary", testid: "submit-answer", onclick: () => picks.every((p) => p !== null) && d.submit(picks.map((c, r) => `${r}:${c}`).join(",")) }, "Plant the seeds"),
        ),
      );
    }
    case "colors": {
      // Dye Bench: fill the vials left to right; colour names are always shown (colour-blind friendly)
      let picked: string[] = [];
      const vials = h("div", { class: "vials", testid: "vials" });
      const nice = (n: string) => n[0] + n.slice(1).toLowerCase();
      const draw = () =>
        vials.replaceChildren(
          ...Array.from({ length: input.length }, (_, i) => {
            const c = input.palette.find((p) => p.name === picked[i]);
            return h("div", { class: `vial${c ? " filled" : ""}`, testid: `vial-${i}` }, h("div", { class: "liquid", style: c ? `background:${c.hex}` : "" }), h("small", {}, c ? nice(c.name) : String(i + 1)));
          }),
        );
      draw();
      const pal = h("div", { class: "dyes" }, ...input.palette.map((c) => h("button", { class: "dye", testid: `dye-${c.name}`, onclick: () => { if (picked.length < input.length) { picked.push(c.name); draw(); } } }, h("span", { class: "sw", style: `background:${c.hex}` }), nice(c.name))));
      return h(
        "div",
        { class: "widget colors" },
        vials,
        pal,
        h("div", { class: "row" },
          h("button", { class: "btn ghost", testid: "clear-answer", onclick: () => { picked = []; draw(); } }, "Empty"),
          h("button", { class: "btn primary", testid: "submit-answer", onclick: () => picked.length === input.length && d.submit(picked.join(",")) }, "Seal the vials"),
        ),
      );
    }
  }
}
