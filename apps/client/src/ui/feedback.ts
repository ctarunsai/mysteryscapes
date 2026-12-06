import { PROTOCOL_VERSION, shortHash, type FeedbackKind, type FeedbackPayload } from "@mysteryscapes/game-core";
import { h } from "./dom";
import { sendFeedback } from "../net";

const GUEST_KEY = "mysteryscapes.guest.v1";
/** Random per-device id used only to rate-limit feedback (separate from the coin profile id). */
function guestId(): string {
  try {
    let g = localStorage.getItem(GUEST_KEY);
    if (!g) {
      g = "fb_" + [...crypto.getRandomValues(new Uint8Array(9))].map((b) => b.toString(16).padStart(2, "0")).join("");
      localStorage.setItem(GUEST_KEY, g);
    }
    return g;
  } catch {
    return "fb_anonymous";
  }
}

export interface FeedbackContext {
  roomId?: string;
  runId?: string;
}

export function buildPayload(kind: FeedbackKind, stars: number | undefined, text: string, contact: string, ctx: FeedbackContext): FeedbackPayload {
  return {
    kind,
    ...(stars ? { stars: stars as FeedbackPayload["stars"] } : {}),
    ...(text.trim() ? { text: text.trim().slice(0, 1000) } : {}),
    ...(ctx.roomId ? { roomId: ctx.roomId, levelId: ctx.roomId } : {}),
    ...(ctx.runId ? { runSeedHash: shortHash(ctx.runId) } : {}), // a hash of the public run id, never the seed
    protocolVersion: PROTOCOL_VERSION,
    client: "2d",
    userAgent: navigator.userAgent.slice(0, 300),
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    ...(contact.trim() ? { contact: contact.trim() } : {}),
    guestId: guestId(),
  };
}

function starPicker(onPick: (n: number) => void, initial = 0): HTMLElement {
  let cur = initial;
  const row = h("div", { class: "star-pick", role: "radiogroup", "aria-label": "Your rating" });
  const paint = () => row.querySelectorAll("button").forEach((b, i) => {
    b.classList.toggle("on", i < cur);
    b.setAttribute("aria-checked", String(i + 1 === cur));
  });
  for (let i = 1; i <= 5; i++)
    row.append(h("button", { class: "star", role: "radio", type: "button", testid: `fb-star-${i}`, "aria-label": `${i} star${i > 1 ? "s" : ""}`, onclick: () => ((cur = i), paint(), onPick(i)) }, "★"));
  paint();
  return row;
}

/** Full feedback form (menu "Send feedback" / "Report a bug"). */
export function feedbackForm(start: FeedbackKind, ctx: FeedbackContext, done: (ok: boolean, msg?: string) => void): HTMLElement {
  let kind: FeedbackKind = start;
  let stars = 0;
  const text = h("textarea", { class: "fb-text", testid: "fb-text", maxlength: 1000, rows: 5, placeholder: "" });
  const email = h("input", { type: "email", class: "fb-email", testid: "fb-email", placeholder: "Email (optional, only if you'd like a reply)", maxlength: 200 });
  const err = h("p", { class: "fb-err", role: "alert" });
  const stars$ = starPicker((n) => (stars = n));
  const tabs = h("div", { class: "row fb-kinds", role: "tablist" });
  const send = h("button", { class: "btn primary", testid: "fb-send" }, "Send");
  const paint = () => {
    tabs.replaceChildren(
      ...(
        [
          ["rating", "★ Rate the game"],
          ["bug", "🐞 Report a bug"],
          ["idea", "💡 Share an idea"],
        ] as const
      ).map(([k, label]) => h("button", { class: `chip${kind === k ? " sel" : ""}`, role: "tab", type: "button", "aria-selected": String(kind === k), testid: `fb-kind-${k}`, onclick: () => ((kind = k), paint()) }, label)),
    );
    text.placeholder = kind === "bug" ? "What happened? What did you expect? Which room?" : kind === "idea" ? "What would make Mysteryscapes better?" : "Anything you'd like to tell us? (optional)";
  };
  paint();
  send.addEventListener("click", async () => {
    err.textContent = "";
    if (kind === "rating" && !stars) return void (err.textContent = "Pick 1 to 5 stars first.");
    if (kind !== "rating" && !text.value.trim()) return void (err.textContent = "Please write a few words.");
    send.disabled = true;
    const e = await sendFeedback(buildPayload(kind, stars || undefined, text.value, email.value, ctx));
    send.disabled = false;
    if (e) err.textContent = e;
    else done(true);
  });
  return h(
    "div",
    { class: "modal-box parchment fb-box", role: "dialog", "aria-modal": "true", "aria-label": "Send feedback", testid: "feedback-form" },
    h("h3", {}, "Tell the makers"),
    tabs,
    stars$,
    text,
    email,
    err,
    h("div", { class: "row actions" }, send, h("button", { class: "btn ghost", type: "button", testid: "fb-cancel", onclick: () => done(false) }, "Cancel")),
  );
}

/** Inline quick rating on the results screen: tap stars, add an optional note, send. */
export function quickRating(ctx: FeedbackContext, thanks: () => void, fail: (m: string) => void, more: () => void): HTMLElement {
  let stars = 0;
  const note = h("input", { class: "fb-note", testid: "qr-note", maxlength: 1000, placeholder: "Add a note (optional)" });
  const send = h("button", { class: "btn small", testid: "qr-send", disabled: true }, "Send rating");
  const box = h(
    "div",
    { class: "quick-rate", testid: "quick-rate" },
    h("span", { class: "qr-label" }, "Enjoying it? Rate this case:"),
    starPicker((n) => ((stars = n), (send.disabled = false))),
    note,
    send,
    h("button", { class: "btn ghost small", testid: "report-bug", onclick: more }, "🐞 Report a bug"),
  );
  send.addEventListener("click", async () => {
    send.disabled = true;
    const e = await sendFeedback(buildPayload("rating", stars, note.value, "", ctx));
    if (e) {
      send.disabled = false;
      fail(e);
    } else {
      box.replaceChildren(h("span", { class: "qr-thanks", testid: "qr-thanks" }, "Thank you! Your rating reached the makers."));
      thanks();
    }
  });
  return box;
}
