/**
 * Realistic close-ups: the object's own photo with readable, game-rendered text (Caveat handwriting,
 * Special Elite typewriter, Cormorant print) and the lock puzzles operated right on the device.
 * Everything is drawn in a fixed 960x540 "virtual canvas" that is scaled to fit, so overlays line up with the art.
 */
import { vigenereDecrypt, type ClientView, type PuzzlePublic, type RoomId, type ViewClue } from "@mysteryscapes/game-core";
import { getRoom, symbolName } from "@mysteryscapes/game-core";
import { T } from "./strings";
import { h } from "./dom";
import { LAYOUTS, EMPTY_LINES } from "../game/layouts";
import { audio } from "../audio";
import { buzz, burst } from "../juice";

type XY = [number, number];
interface Quad {
  tl: XY;
  tr: XY;
  bl: XY;
  w: number;
  h: number;
}

const CW = 960;
const CH = 540;

/** Paper/device geometry traced on each close-up image (960x540 px). */
const SPOTS = {
  deskPaper: { tl: [168, 206], tr: [458, 156], bl: [296, 446], w: 430, h: 370 } as Quad,
  logLeft: { tl: [282, 132], tr: [476, 114], bl: [300, 440], w: 300, h: 470 } as Quad,
  logRight: { tl: [510, 112], tr: [726, 102], bl: [546, 410], w: 320, h: 430 } as Quad,
  typePaper: { tl: [408, 30], tr: [744, 30], bl: [406, 186], w: 520, h: 240 } as Quad,
  telePad: { tl: [650, 270], tr: [800, 258], bl: [712, 372], w: 300, h: 200 } as Quad,
  tape: { tl: [170, 364], tr: [950, 428], bl: [170, 384], w: 1300, h: 32 } as Quad,
  safeDial: [475, 247] as XY,
  chestWheels: { x0: 455, x1: 538, y: 342 },
  clockWindows: [[480, 130], [570, 165], [607, 248], [570, 330], [480, 373], [390, 330], [355, 248], [390, 165]] as XY[],
  caseSlots: [[195, 228], [300, 254], [410, 278], [522, 304], [640, 330], [762, 357]] as XY[],
  gearPegs: [[252, 213], [362, 216], [470, 222], [580, 226], [702, 232]] as XY[],
  lampSockets: [[340, 422], [388, 422], [436, 421], [484, 420], [528, 418]] as XY[],
  lamp: [655, 232] as XY,
  // Moonlit Conservatory
  padlockWheels: { x0: 424, x1: 536, y: 462 },
  orchidRings: [[190, 322], [295, 322], [400, 322], [497, 322], [595, 322], [697, 322], [797, 322]] as XY[],
  herbPage: { tl: [438, 128], tr: [646, 112], bl: [552, 392], w: 300, h: 380 } as Quad,
  /** Seed tray cell centres: back row (y 177) to front row (y 357), with the x spread widening in perspective. */
  trayRows: [177, 229, 287, 357],
  trayBack: [343, 437, 535, 630] as number[],
  trayFront: [310, 428, 550, 670] as number[],
  vials: [[395, 268], [458, 268], [522, 268], [586, 268]] as XY[],
};

function quad(q: Quad, cls: string, ...kids: (Node | string)[]): HTMLElement {
  const [ax, ay] = [(q.tr[0] - q.tl[0]) / q.w, (q.tr[1] - q.tl[1]) / q.w];
  const [bx, by] = [(q.bl[0] - q.tl[0]) / q.h, (q.bl[1] - q.tl[1]) / q.h];
  return h("div", { class: `cu-quad ${cls}`, style: `width:${q.w}px;height:${q.h}px;transform:matrix(${ax},${ay},${bx},${by},${q.tl[0]},${q.tl[1]})` }, ...kids);
}

function at([x, y]: XY, cls: string, attrs: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElement {
  return h("div", { ...attrs, class: `cu-at ${cls}`, style: `left:${x}px;top:${y}px;${attrs.style ?? ""}` }, ...kids);
}

function hash(s: string): number {
  let x = 7;
  for (const c of s) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return x;
}

const HANDS = ["hand", "type", "print"] as const;
export function clueHand(clueId: string): (typeof HANDS)[number] {
  return HANDS[hash(clueId) % 3];
}

/** A loose clue note (used for every hiding spot that has no paper of its own). */
function noteCard(c: ViewClue, i: number, n: number): HTMLElement {
  const hand = clueHand(c.id);
  const rot = ((hash(c.id) % 7) - 3) * 1.2;
  const x = n === 1 ? 480 : 300 + (i * 360) / Math.max(1, n - 1);
  return h(
    "div",
    { class: `cu-note ${hand}`, testid: "closeup-clue", "data-clue": c.id, style: `left:${x}px;top:${n > 2 ? 230 + (i % 2) * 90 : 270}px;transform:translate(-50%,-50%) rotate(${rot}deg)` },
    h("div", { class: "cu-note-text" }, c.text),
  );
}

export interface CloseupHost {
  roomId: RoomId;
  objectId: string;
  view: () => ClientView | null;
  submit(puzzleId: string, answer: string): void;
  /** Server-clock now (for the lockout countdown). */
  serverNow(): number;
  search(objectId: string): void;
  solvedObjects(): Set<string>;
  close(): void;
}

export class Closeup {
  readonly el: HTMLElement;
  private canvas: HTMLElement;
  private stageLayer: HTMLElement;
  private caption: HTMLElement;
  private controls: HTMLElement;
  private ro: ResizeObserver;
  private searching = false;
  private renderedSig = "";
  private label: string;
  private kind: "hiding" | "device" | "door";
  puzzleId: string | null = null;
  private hold = 0;
  private onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      this.host.close();
    }
  };

  constructor(private host: CloseupHost) {
    const obj = getRoom(host.roomId).objects.find((o) => o.id === host.objectId);
    this.label = obj?.label ?? host.objectId;
    this.kind = obj?.kind ?? "hiding";
    this.canvas = h("div", { class: "cu-canvas" });
    // double-tap / double-click to lean in closer on small screens (and pinch, via the browser, stays allowed)
    this.canvas.addEventListener("dblclick", (e) => {
      if ((e.target as HTMLElement).closest("button,input")) return;
      const r = this.canvas.getBoundingClientRect();
      this.zoom = this.zoom ? null : { dx: (e.clientX - r.left) / r.width - 0.5, dy: (e.clientY - r.top) / r.height - 0.5 };
      this.canvas.classList.toggle("zoomed", !!this.zoom);
      this.fit();
    });
    this.stageLayer = h("div", { class: "cu-stage" }, this.canvas);
    this.caption = h("div", { class: "cu-caption" });
    this.controls = h("div", { class: "cu-controls" });
    this.el = h(
      "div",
      { class: `closeup kind-${this.kind}`, testid: "closeup", "data-object": host.objectId },
      h(
        "div",
        { class: "cu-top" },
        h("div", { class: "cu-title" }, h("small", {}, "Close-up"), this.label),
        h("button", { class: "btn ghost cu-back", testid: "closeup-back", onclick: () => host.close() }, "← Back to the room", h("kbd", {}, "Esc")),
      ),
      this.stageLayer,
      h("div", { class: "cu-bottom" }, this.caption, this.controls),
    );
    this.ro = new ResizeObserver(() => this.fit());
    this.ro.observe(this.stageLayer);
    window.addEventListener("keydown", this.onKey);
    audio.paper();
    const v = host.view();
    if (this.kind === "hiding" && v?.run) {
      const by = v.run.searched.find((s) => s.objectId === host.objectId)?.by ?? [];
      if (!by.includes(v.you)) {
        this.searching = true;
        host.search(host.objectId);
        window.setTimeout(() => {
          if (this.searching) {
            this.searching = false;
            this.update();
          }
        }, 2500);
      }
    }
    this.update();
  }

  private fit(): void {
    const r = this.stageLayer.getBoundingClientRect();
    const s = Math.min(r.width / CW, r.height / CH);
    const z = this.zoom;
    this.canvas.style.transform = z ? `translate(${-50 - z.dx * 180 * s}%,${-50 - z.dy * 180 * s}%) scale(${s * 1.8})` : `translate(-50%,-50%) scale(${s})`;
  }

  /** Called after the server answered our search. */
  searched(): void {
    this.searching = false;
    this.renderedSig = "";
    this.update();
  }

  /** Re-render when state changes (clues arrive, puzzle advances). Inputs are preserved while the puzzle is unchanged. */
  update(): void {
    const v = this.host.view();
    if (!v?.run || Date.now() < this.hold) return;
    const run = v.run;
    const cur = run.current;
    const clues = v.myClues.filter((c) => c.objectId === this.host.objectId);
    const isDevice = this.kind === "device";
    const active = isDevice && cur?.objectId === this.host.objectId ? cur : null;
    const sig = [this.searching, clues.map((c) => c.id).join(), active?.id ?? "", run.solved.length, run.puzzleIndex].join("|");
    if (sig === this.renderedSig) return this.paintLock();
    // keep a half-entered answer when only unrelated state changed
    if (active && this.puzzleId === active.id && this.renderedSig.split("|")[2] === active.id) {
      this.renderedSig = sig;
      return this.paintLock();
    }
    this.renderedSig = sig;
    this.puzzleId = active?.id ?? null;
    this.canvas.replaceChildren();
    this.controls.replaceChildren();
    const def = LAYOUTS[this.host.roomId].closeups[this.host.objectId];
    if (def) this.canvas.append(h("img", { class: "cu-art", src: def.image, alt: this.label, draggable: "false" }));
    else this.canvas.append(this.roomCrop());
    if (this.kind === "hiding") this.renderHiding(clues, v);
    else if (this.kind === "door") this.renderDoor(v);
    else if (active) this.renderPuzzle(active, v);
    else this.renderIdleDevice(v);
    this.canvas.append(h("div", { class: "cu-vignette" }));
    requestAnimationFrame(() => this.fit());
    this.paintLock();
  }

  private zoom: { dx: number; dy: number } | null = null;
  private lockTimer = 0;
  private lockBanner: HTMLElement | null = null;
  /** Team-wide lockout after repeated wrong codes: disable the submit button and show the same countdown everywhere. */
  private paintLock(): void {
    const run = this.host.view()?.run;
    const active = run?.current && run.current.objectId === this.host.objectId && this.kind === "device";
    const left = active && run?.lockedUntil ? Math.ceil((run.lockedUntil - this.host.serverNow()) / 1000) : 0;
    const btns = this.el.querySelectorAll<HTMLButtonElement>("[data-testid=submit-answer]");
    btns.forEach((b) => (b.disabled = left > 0));
    if (left > 0) {
      // a re-render (replaceChildren) drops the old banner from the DOM: make a new one, or the countdown silently vanishes
      if (!this.lockBanner?.isConnected) {
        this.lockBanner = h("div", { class: "cu-lock", testid: "lockout", role: "status", "aria-live": "polite" });
        this.controls.prepend(this.lockBanner);
      }
      this.lockBanner.textContent = `🔒 ${T.lockedFor(left)}`;
      window.clearTimeout(this.lockTimer);
      this.lockTimer = window.setTimeout(() => this.paintLock(), 250);
    } else {
      this.lockBanner?.remove();
      this.lockBanner = null;
      if (active && (run?.strikes ?? 0) === 2 && !this.el.querySelector(".cu-lock-warn")) this.controls.prepend(h("div", { class: "cu-lock-warn muted small" }, T.lockWarn));
    }
  }

  /** Generic spots: zoom the room photo onto the object as the backdrop. */
  private roomCrop(): HTMLElement {
    const layout = LAYOUTS[this.host.roomId];
    const poly = layout.hotspots[this.host.objectId] ?? [[380, 200], [580, 200], [580, 340], [380, 340]];
    const xs = poly.map((p) => p[0]);
    const ys = poly.map((p) => p[1]);
    let [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const padX = (x1 - x0) * 0.35 + 20;
    const padY = (y1 - y0) * 0.35 + 20;
    [x0, x1, y0, y1] = [x0 - padX, x1 + padX, y0 - padY, y1 + padY];
    const s = Math.min(3, Math.max(CW / (x1 - x0), CH / (y1 - y0)) * 0.98);
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const left = Math.min(0, Math.max(CW - CW * s, CW / 2 - cx * s));
    const top = Math.min(0, Math.max(CH - CH * s, CH / 2 - cy * s));
    return h("div", {
      class: "cu-crop",
      style: `background-image:url(${layout.background});background-size:${CW * s}px ${CH * s}px;background-position:${left}px ${top}px`,
    });
  }

  private setCaption(...kids: (Node | string)[]): void {
    this.caption.replaceChildren(...kids);
  }

  /* ---------- hiding spots ---------- */

  private renderHiding(clues: ViewClue[], v: ClientView): void {
    const run = v.run!;
    const story = getRoom(this.host.roomId).stories.find((s) => s.id === run.storyId);
    const id = this.host.objectId;
    if (this.searching) {
      this.canvas.append(at([480, 270], "cu-searching", {}, "Searching…"));
      this.setCaption(h("i", {}, "You look closely…"));
      return;
    }
    const lines = EMPTY_LINES[id] ?? ["Nothing for you here right now."];
    const empty = lines[hash(run.runId + id) % lines.length];
    if (id === "desk") {
      // the letter on the desk: the story's opening note + any clue meant for you, in handwriting
      const body = h(
        "div",
        { class: "cu-letter hand" },
        h("p", {}, "My dear friends,"),
        h("p", {}, story?.intro ?? ""),
        ...clues.map((c) => h("p", { class: "cu-clue-line", testid: "closeup-clue", "data-clue": c.id }, "P.S. ", c.text)),
        h("p", { class: "sig" }, "— A."),
      );
      this.canvas.append(quad(SPOTS.deskPaper, "paper-text", body));
    } else if (id === "logbook") {
      const left = h(
        "div",
        { class: "cu-log hand" },
        h("p", { class: "date" }, "Keeper's log"),
        h("p", {}, "Wind NE, rising. Glass falling fast. Lamp trimmed at dusk."),
        h("p", {}, "Tide turned at the second bell. Gulls flying low."),
      );
      const right = h(
        "div",
        { class: "cu-log hand" },
        ...(clues.length
          ? clues.map((c) => h("p", { class: "cu-clue-line", testid: "closeup-clue", "data-clue": c.id }, c.text))
          : [h("p", { class: "faint" }, "(the rest of the page is blank)")]),
      );
      this.canvas.append(quad(SPOTS.logLeft, "paper-text", left), quad(SPOTS.logRight, "paper-text", right));
    } else {
      clues.forEach((c, i) => this.canvas.append(noteCard(c, i, clues.length)));
    }
    if (clues.length) {
      this.setCaption(
        h("b", { class: "good" }, clues.length === 1 ? "You found a clue." : `You found ${clues.length} clues.`),
        " Only you can see it, so read it out to your team. It's also saved in your notebook.",
      );
    } else {
      // Playtest 1: say plainly that an empty spot is normal in a co-op room
      const split = "Clues are split between you: a teammate may find something here.";
      if (id !== "desk" && id !== "logbook") this.canvas.append(at([480, 470], "cu-empty-card", { testid: "closeup-empty" }, empty, h("small", { class: "cu-empty-split", testid: "closeup-empty-split" }, split)));
      else this.canvas.append(h("span", { testid: "closeup-empty", class: "sr" }, empty, " ", split));
      this.setCaption(id !== "desk" && id !== "logbook" ? h("i", {}, "Try other spots, and ask your team what they found.") : h("span", {}, h("i", {}, empty), " ", h("b", { class: "cu-split-cap" }, split)));
    }
  }

  private renderDoor(v: ClientView): void {
    const run = v.run!;
    const left = run.puzzleCount - run.solved.length;
    this.canvas.append(at([480, 470], "cu-empty-card", {}, `The door won't budge. ${left} ${left === 1 ? "lock" : "locks"} still to open.`));
    this.setCaption(h("i", {}, "Open every lock in the room and this door swings free."));
  }

  private renderIdleDevice(v: ClientView): void {
    const run = v.run!;
    const solved = this.host.solvedObjects().has(this.host.objectId);
    this.canvas.append(at([480, 470], "cu-empty-card", { testid: "closeup-idle" }, solved ? "Already open. Nice work, team." : "Locked tight. The team needs a different lock first."));
    this.setCaption(h("i", {}, solved ? "Nothing more to do here." : run.current ? `Current lock: ${run.current.title}. Look for it elsewhere in the room.` : ""));
  }

  /* ---------- puzzles on the device ---------- */

  private submitBtn(label: string, go: () => void): HTMLButtonElement {
    return h("button", { class: "btn primary", testid: "submit-answer", onclick: () => go() }, label);
  }

  private renderPuzzle(p: PuzzlePublic, v: ClientView): void {
    this.setCaption(h("b", {}, p.title), " · ", p.prompt);
    const id = this.host.objectId;
    const send = (answer: string) => this.host.submit(p.id, answer);
    const input = p.input;
    if (input.type === "digits") return this.digits(p, input.length, send, id === "safe" ? "safe" : id === "tool_locker" ? "padlock" : "chest");
    if (input.type === "symbols") return this.symbols(input.palette, input.length, send, id === "signal_lamp" ? "lamp" : "clock");
    if (input.type === "order") return this.order(input.items, send, id === "tide_gears" ? "gears" : id === "orchid_shelf" ? "rings" : "case");
    if (input.type === "word") return this.word(input.length, send, id === "telegraph" ? "telegraph" : id === "herbarium" ? "book" : "typewriter", v);
    if (input.type === "grid") return this.grid(input.rows, input.cols, send);
    if (input.type === "colors") return this.colors(input.palette, input.length, send);
  }

  private digits(p: PuzzlePublic, len: number, send: (a: string) => void, style: "safe" | "chest" | "padlock"): void {
    const field = h("input", { class: "cu-digits", testid: "answer-digits", inputmode: "numeric", maxlength: len, placeholder: "·".repeat(len), autocomplete: "off", "aria-label": "Combination" });
    let dialAt = 0;
    const wheels: HTMLElement[] = [];
    const sync = () => {
      field.value = field.value.replace(/\D/g, "").slice(0, len);
      wheels.forEach((w, i) => (w.textContent = field.value[i] ?? "0"));
    };
    field.addEventListener("input", () => {
      sync();
      audio.dial();
      const last = field.value.at(-1);
      if (last !== undefined) turnTo(Number(last));
    });
    const go = () => field.value.length === len && send(field.value);
    field.addEventListener("keydown", (e) => e.key === "Enter" && go());
    let ring: HTMLElement | null = null;
    const turnTo = (d: number) => {
      dialAt = ((d % 10) + 10) % 10;
      if (ring) ring.style.transform = `rotate(${-dialAt * 36}deg)`;
    };
    if (style === "safe") {
      ring = h("div", { class: "dial-ring" }, ...Array.from({ length: 10 }, (_, i) => h("span", { style: `transform:rotate(${i * 36}deg) translateY(-49px) rotate(${-i * 36}deg)` }, String(i))));
      const dial = at(SPOTS.safeDial, "cu-dial", {}, ring, h("div", { class: "dial-mark" }));
      const turn = (dir: number) => {
        turnTo(dialAt + dir);
        audio.dial();
      };
      dial.addEventListener("click", (e) => {
        const r = dial.getBoundingClientRect();
        turn(e.clientX < r.left + r.width / 2 ? -1 : 1);
      });
      dial.addEventListener("wheel", (e) => {
        e.preventDefault();
        turn(e.deltaY > 0 ? 1 : -1);
      });
      this.canvas.append(
        dial,
        at([395, 247], "cu-round-btn", { testid: "dial-left", title: "Turn left", role: "button" }, "↺"),
        at([555, 247], "cu-round-btn", { testid: "dial-right", title: "Turn right", role: "button" }, "↻"),
        at([475, 350], "cu-plate", {}, field),
      );
      this.canvas.querySelector("[data-testid=dial-left]")!.addEventListener("click", () => turn(-1));
      this.canvas.querySelector("[data-testid=dial-right]")!.addEventListener("click", () => turn(1));
      this.controls.append(
        h("button", { class: "btn", testid: "dial-set", onclick: () => { if (field.value.length < len) { field.value += String(dialAt); sync(); audio.click(); } } }, "Set this number"),
        h("button", { class: "btn ghost", testid: "clear-answer", onclick: () => { field.value = ""; sync(); } }, "Reset"),
        this.submitBtn("Turn the handle", go),
      );
    } else {
      const { x0, x1, y } = style === "padlock" ? SPOTS.padlockWheels : SPOTS.chestWheels;
      for (let i = 0; i < len; i++) {
        const x = len === 1 ? (x0 + x1) / 2 : x0 + ((x1 - x0) * i) / (len - 1);
        const face = h("div", { class: "wheel-face" }, "0");
        wheels.push(face);
        const bump = (d: number) => {
          const digits = (field.value.padEnd(len, "0")).split("").map(Number);
          digits[i] = (digits[i] + d + 10) % 10;
          field.value = digits.join("");
          sync();
          audio.dial();
        };
        this.canvas.append(
          at([x, y], "cu-wheel", {}, h("button", { class: "wheel-up", testid: `wheel-${i}-up`, onclick: () => bump(1) }, "▲"), face, h("button", { class: "wheel-down", testid: `wheel-${i}-down`, onclick: () => bump(-1) }, "▼")),
        );
      }
      this.canvas.append(at(style === "padlock" ? [480, 520] : [496, 452], "cu-plate small", {}, field));
      this.controls.append(h("button", { class: "btn ghost", testid: "clear-answer", onclick: () => { field.value = ""; sync(); } }, "Reset"), this.submitBtn("Pull the shackle", go));
    }
    setTimeout(() => field.focus(), 50);
    void p;
  }

  private symbols(palette: string[], len: number, send: (a: string) => void, style: "clock" | "lamp"): void {
    let picked: string[] = [];
    const spots = style === "clock" ? SPOTS.clockWindows : SPOTS.lampSockets;
    const slotEls = spots.map((xy, i) => at(xy, `cu-socket ${i < len ? "live" : "dead"}`, { testid: i < len ? `socket-${i}` : "" }));
    const lamp = style === "lamp" ? at(SPOTS.lamp, "cu-lamp-flash") : null;
    const draw = () => slotEls.forEach((s, i) => {
      s.textContent = i < len ? (picked[i] ?? "") : "";
      s.classList.toggle("filled", !!picked[i]);
    });
    this.canvas.append(h("div", { class: "symbols-slots", testid: "symbol-slots" }, ...slotEls));
    if (lamp) this.canvas.append(lamp);
    draw();
    const tokens = h(
      "div",
      { class: "cu-tokens" },
      ...palette.map((s, i) =>
        h("button", { class: "glyph token", testid: `glyph-${i}`, title: symbolName(s), "aria-label": symbolName(s), onclick: () => {
          if (picked.length >= len) return;
          picked.push(s);
          draw();
          audio.click();
          if (lamp) {
            lamp.classList.remove("on");
            void lamp.offsetWidth;
            lamp.classList.add("on");
          }
        } }, h("span", { class: "g" }, s), h("small", { class: "g-name" }, symbolName(s))),
      ),
    );
    this.controls.append(
      tokens,
      h("button", { class: "btn ghost", testid: "clear-answer", onclick: () => { picked = []; draw(); } }, "Clear"),
      this.submitBtn(style === "clock" ? "Set the dials" : "Flash the signal", () => picked.length === len && send(picked.join(""))),
    );
  }

  private order(items: string[], send: (a: string) => void, style: "case" | "gears" | "rings"): void {
    let seq: string[] = [];
    const base = style === "case" ? SPOTS.caseSlots : style === "rings" ? SPOTS.orchidRings : SPOTS.gearPegs;
    const n = items.length;
    const pos = (i: number): XY => {
      if (n === base.length) return base[i];
      const t = n === 1 ? 0.5 : i / (n - 1);
      const f = t * (base.length - 1);
      const a = base[Math.floor(f)];
      const b = base[Math.min(base.length - 1, Math.ceil(f))];
      const k = f - Math.floor(f);
      return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    };
    const slots = items.map((_, i) => at(pos(i), `cu-slot ${style}`, {}, h("small", {}, String(i + 1))));
    this.canvas.append(h("ol", { class: "order-list sr-list", testid: "order-list" }), ...slots);
    const list = this.canvas.querySelector("ol")!;
    const buttons = new Map<string, HTMLButtonElement>();
    const draw = () => {
      slots.forEach((s, i) => {
        s.replaceChildren(h("small", {}, String(i + 1)), seq[i] ? h("span", { class: "tag" }, seq[i]) : "");
        s.classList.toggle("filled", !!seq[i]);
      });
      list.replaceChildren(...seq.map((x) => h("li", {}, x)));
      for (const [item, b] of buttons) b.disabled = seq.includes(item);
    };
    const pool = h(
      "div",
      { class: "cu-tokens" },
      ...items.map((item) => {
        const b = h("button", { class: `chip piece ${style}`, testid: `item-${item.replace(/\W+/g, "_")}`, onclick: () => { seq.push(item); draw(); audio.click(); } }, item);
        buttons.set(item, b);
        return b;
      }),
    );
    draw();
    this.controls.append(
      pool,
      h("button", { class: "btn ghost", testid: "clear-answer", onclick: () => { seq = []; draw(); } }, "Clear"),
      this.submitBtn(style === "case" ? "Close the case" : style === "rings" ? "Set the pots" : "Pull the lever", () => seq.length === items.length && send(seq.join(","))),
    );
  }

  private word(len: number, send: (a: string) => void, style: "typewriter" | "telegraph" | "book", v: ClientView): void {
    const field = h("input", { class: `cu-type ${style}`, testid: "answer-word", maxlength: len + 4, placeholder: "_".repeat(len), autocomplete: "off", spellcheck: "false", "aria-label": "Type the decoded word" });
    field.addEventListener("input", () => {
      field.value = field.value.toUpperCase().replace(/[^A-Z]/g, "");
      audio.key();
    });
    const go = () => field.value.trim() && send(field.value.trim().toUpperCase());
    field.addEventListener("keydown", (e) => e.key === "Enter" && go());
    // decoder notes (Engineer's decoder) written on a card / the message pad
    const msg = h("input", { placeholder: "scrambled message", testid: "decoder-msg", autocomplete: "off", spellcheck: "false" });
    const key = h("input", { placeholder: "key word", testid: "decoder-key", autocomplete: "off", spellcheck: "false" });
    const out = h("div", { class: "decoder-out", testid: "decoder-out" }, "—");
    const upd = () => (out.textContent = msg.value && key.value ? vigenereDecrypt(msg.value, key.value) : "—");
    msg.addEventListener("input", upd);
    key.addEventListener("input", upd);
    // prefill from your own clues when you hold them (only you see these)
    for (const c of v.myClues) {
      if (c.fact.k === "ciphertext") msg.value = c.fact.text;
      if (c.fact.k === "cipher_key") key.value = c.fact.key;
    }
    upd();
    const decoder = h("div", { class: "cu-decoder hand" }, h("div", { class: "dec-title" }, "Decoder notes"), h("label", {}, "Message", msg), h("label", {}, "Key", key), h("div", { class: "dec-out" }, "Reads: ", out));
    if (style === "typewriter") {
      this.canvas.append(quad(SPOTS.typePaper, "paper-text", h("div", { class: "cu-typed type" }, h("div", { class: "faint" }, "TO WHOM IT MAY CONCERN —"), field)));
      this.canvas.append(at([170, 300], "cu-card-left", {}, decoder));
    } else if (style === "book") {
      this.canvas.append(quad(SPOTS.herbPage, "paper-text", h("div", { class: "cu-typed hand" }, h("div", { class: "faint" }, "Specimen name:"), field)));
      this.canvas.append(at([170, 330], "cu-card-left", {}, decoder));
    } else {
      this.canvas.append(quad(SPOTS.tape, "tape-text", field));
      this.canvas.append(quad(SPOTS.telePad, "paper-text", decoder));
    }
    this.controls.append(h("button", { class: "btn ghost", testid: "clear-answer", onclick: () => (field.value = "") }, "Clear"), this.submitBtn(style === "typewriter" ? "Type it out" : style === "book" ? "Write it in" : "Transmit", go));
    setTimeout(() => field.focus(), 50);
  }

  /** Seed Tray: one seedling per row and per column; tap a cell to plant (replaces that row's seedling). */
  private grid(rows: number, cols: number, send: (a: string) => void): void {
    const picks: (number | null)[] = Array.from({ length: rows }, () => null);
    const names = "ABCDEFGH".slice(0, cols).split("");
    const cells: HTMLElement[][] = [];
    const rowY = (r: number) => SPOTS.trayRows[Math.min(r, SPOTS.trayRows.length - 1)];
    const cellX = (r: number, c: number) => {
      const t = rows === 1 ? 0 : r / (rows - 1);
      return SPOTS.trayBack[c] + (SPOTS.trayFront[c] - SPOTS.trayBack[c]) * t;
    };
    const status = h("span", { class: "sr", "aria-live": "polite", testid: "grid-status" });
    const draw = () => {
      cells.forEach((row, r) => row.forEach((el, c) => {
        const on = picks[r] === c;
        el.classList.toggle("on", on);
        el.setAttribute("aria-pressed", String(on));
      }));
      status.textContent = picks.map((c, r) => (c === null ? `row ${r + 1} empty` : `row ${r + 1} column ${names[c]}`)).join(", ");
    };
    for (let r = 0; r < rows; r++) {
      const row: HTMLElement[] = [];
      const scale = 0.85 + (0.3 * r) / Math.max(1, rows - 1);
      for (let c = 0; c < cols; c++) {
        const el = h("button", {
          class: "cu-at cu-cell",
          testid: `cell-${r}-${c}`,
          "aria-label": `Row ${r + 1}, column ${names[c]}`,
          style: `left:${cellX(r, c)}px;top:${rowY(r)}px;transform:translate(-50%,-50%) scale(${scale})`,
          onclick: () => {
            picks[r] = picks[r] === c ? null : c;
            audio.click();
            draw();
          },
        });
        row.push(el);
        this.canvas.append(el);
      }
      cells.push(row);
      this.canvas.append(at([cellX(r, 0) - 70 - r * 6, rowY(r)], "cu-grid-label", {}, String(r + 1)));
    }
    names.forEach((n, c) => this.canvas.append(at([cellX(0, c), rowY(0) - 42], "cu-grid-label", {}, n)));
    this.canvas.append(status);
    draw();
    const answer = () => picks.map((c, r) => `${r}:${c}`).join(",");
    this.controls.append(
      h("button", { class: "btn ghost", testid: "clear-answer", onclick: () => { picks.fill(null); draw(); } }, "Clear"),
      this.submitBtn("Plant the seeds", () => picks.every((c) => c !== null) && send(answer())),
    );
  }

  /** Dye Bench: fill the vials left to right with named colours (names shown for colour-blind players). */
  private colors(palette: { name: string; hex: string }[], len: number, send: (a: string) => void): void {
    let picked: string[] = [];
    const vials = Array.from({ length: len }, (_, i) => {
      const xy = SPOTS.vials[i] ?? [395 + i * 64, 268];
      const fill = h("div", { class: "fill" });
      const name = at([xy[0], 372], "cu-vial-name", { testid: `vial-name-${i}` }, "");
      const vial = at(xy, "cu-vial", { testid: `vial-${i}` }, fill);
      this.canvas.append(vial, name);
      return { vial, fill, name };
    });
    const draw = () => vials.forEach((v, i) => {
      const c = palette.find((p) => p.name === picked[i]);
      v.vial.classList.toggle("filled", !!c);
      v.fill.style.background = c ? c.hex : "transparent";
      v.name.textContent = c ? c.name[0] + c.name.slice(1).toLowerCase() : `${i + 1}`;
    });
    draw();
    const tokens = h(
      "div",
      { class: "cu-tokens" },
      ...palette.map((c) =>
        h("button", { class: "dye chip", testid: `dye-${c.name}`, "aria-label": c.name.toLowerCase(), onclick: () => {
          if (picked.length >= len) return;
          picked.push(c.name);
          audio.paper();
          draw();
        } }, h("span", { class: "sw", style: `background:${c.hex}` }), c.name[0] + c.name.slice(1).toLowerCase()),
      ),
    );
    this.controls.append(
      tokens,
      h("button", { class: "btn ghost", testid: "clear-answer", onclick: () => { picked = []; draw(); } }, "Empty"),
      this.submitBtn("Seal the vials", () => picked.length === len && send(picked.join(","))),
    );
  }

  /** Visual feedback after the server judged a guess made by anyone at this device. */
  feedback(correct: boolean): void {
    if (correct) {
      audio.unlock();
      this.hold = Date.now() + 1400;
      setTimeout(() => {
        this.renderedSig = "";
        this.update();
      }, 1450);
      this.canvas.append(at([480, 250], "cu-stamp good", {}, "Unlocked!"));
      this.canvas.classList.remove("unlocked");
      void this.canvas.offsetWidth;
      this.canvas.classList.add("unlocked");
      burst(this.canvas, 480, 250);
      buzz("unlock");
    } else {
      audio.wrong();
      buzz("wrong");
      this.canvas.classList.remove("shake");
      void this.canvas.offsetWidth;
      this.canvas.classList.add("shake");
      const stamp = at([480, 250], "cu-stamp bad", { testid: "closeup-wrong" }, "Wrong code · +15 s");
      this.canvas.append(stamp);
      setTimeout(() => stamp.remove(), 1800);
    }
  }

  destroy(): void {
    window.clearTimeout(this.lockTimer);
    this.ro.disconnect();
    window.removeEventListener("keydown", this.onKey);
    this.el.remove();
  }
}
