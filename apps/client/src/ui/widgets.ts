import { vigenereDecrypt, type PuzzlePublic } from "@mysteryscapes/game-core";
import { h } from "./dom";

/** Input widget for the active puzzle. Calls submit(answer) with the canonical answer format. */
export function puzzleWidget(pub: PuzzlePublic, submit: (answer: string) => void): HTMLElement {
  const input = pub.input;
  switch (input.type) {
    case "digits": {
      const field = h("input", { class: "code-input", testid: "answer-digits", inputmode: "numeric", maxlength: input.length, placeholder: "_ ".repeat(input.length).trim(), autocomplete: "off" });
      field.addEventListener("input", () => (field.value = field.value.replace(/\D/g, "").slice(0, input.length)));
      const go = () => field.value.length === input.length && submit(field.value);
      field.addEventListener("keydown", (e) => e.key === "Enter" && go());
      return h("div", { class: "widget" }, h("div", { class: "row" }, field, h("button", { class: "btn primary", testid: "submit-answer", onclick: go }, "Try code")));
    }
    case "symbols": {
      let picked: string[] = [];
      const slots = h("div", { class: "slots", testid: "symbol-slots" });
      const draw = () => {
        slots.replaceChildren(...Array.from({ length: input.length }, (_, i) => h("span", { class: "slot" }, picked[i] ?? "·")));
      };
      draw();
      const palette = h(
        "div",
        { class: "palette" },
        ...input.palette.map((s, i) =>
          h("button", { class: "glyph", testid: `glyph-${i}`, title: s, onclick: () => { if (picked.length < input.length) { picked.push(s); draw(); } } }, s),
        ),
      );
      return h(
        "div",
        { class: "widget" },
        slots,
        palette,
        h("div", { class: "row" },
          h("button", { class: "btn ghost", testid: "clear-answer", onclick: () => { picked = []; draw(); } }, "Clear"),
          h("button", { class: "btn primary", testid: "submit-answer", onclick: () => picked.length === input.length && submit(picked.join("")) }, "Set dial"),
        ),
      );
    }
    case "order": {
      let seq: string[] = [];
      const list = h("ol", { class: "order-list", testid: "order-list" });
      const buttons = new Map<string, HTMLButtonElement>();
      const draw = () => {
        list.replaceChildren(...seq.map((x) => h("li", {}, x)));
        for (const [item, b] of buttons) b.disabled = seq.includes(item);
      };
      const pool = h(
        "div",
        { class: "palette" },
        ...input.items.map((item) => {
          const b = h("button", { class: "chip", testid: `item-${item.replace(/\W+/g, "_")}`, onclick: () => { seq.push(item); draw(); } }, item);
          buttons.set(item, b);
          return b;
        }),
      );
      return h(
        "div",
        { class: "widget" },
        pool,
        list,
        h("div", { class: "row" },
          h("button", { class: "btn ghost", testid: "clear-answer", onclick: () => { seq = []; draw(); } }, "Clear"),
          h("button", { class: "btn primary", testid: "submit-answer", onclick: () => seq.length === input.items.length && submit(seq.join(",")) }, "Place items"),
        ),
      );
    }
    case "word": {
      const msg = h("input", { placeholder: "message (from a teammate)", testid: "decoder-msg", autocomplete: "off" });
      const key = h("input", { placeholder: "key word", testid: "decoder-key", autocomplete: "off" });
      const out = h("div", { class: "decoder-out", testid: "decoder-out" }, "—");
      const upd = () => (out.textContent = msg.value && key.value ? vigenereDecrypt(msg.value, key.value) : "—");
      msg.addEventListener("input", upd);
      key.addEventListener("input", upd);
      const field = h("input", { class: "code-input wide", testid: "answer-word", maxlength: input.length + 4, placeholder: `${input.length} letters`, autocomplete: "off" });
      const go = () => field.value.trim() && submit(field.value.trim().toUpperCase());
      field.addEventListener("keydown", (e) => e.key === "Enter" && go());
      return h(
        "div",
        { class: "widget" },
        h("details", { class: "decoder", open: true }, h("summary", {}, "Engineer's decoder"), h("div", { class: "row" }, msg, key), out),
        h("div", { class: "row" }, field, h("button", { class: "btn primary", testid: "submit-answer", onclick: go }, "Transmit")),
      );
    }
  }
}
