import { h } from "./dom";
import { T } from "./strings";

/** First-run coach marks in The Study, driven by local events. Non-blocking: a small card that never covers the controls. */
export type CoachEvent = "moved" | "inspected" | "clue" | "guess";
type Step = "move" | "inspect" | "clue" | "guess";
const ORDER: Step[] = ["move", "inspect", "clue", "guess"];
const DONE_ON: Record<Step, CoachEvent> = { move: "moved", inspect: "inspected", clue: "clue", guess: "guess" };
const KEY = "mysteryscapes.tutorial.v1";

export function tutorialSeen(): boolean {
  if (new URLSearchParams(location.search).get("tutorial") === "0") return true;
  try {
    return localStorage.getItem(KEY) === "done";
  } catch {
    return false;
  }
}

/** The server profile says the tutorial was done on another device. */
export function adoptTutorialSeen(): void {
  markSeen();
}

function markSeen(): void {
  try {
    localStorage.setItem(KEY, "done");
  } catch {
    /* private mode */
  }
}

export class Coach {
  readonly el = h("div", { class: "coach", testid: "coach", role: "dialog", "aria-live": "polite", hidden: true });
  private i = 0;
  private waitingForClue = false;

  /** Called once when the tutorial is finished or skipped (the app saves it on the server profile). */
  onDone: () => void = () => {};

  constructor(private touch: boolean) {}

  start(): void {
    this.i = 0;
    this.waitingForClue = false;
    this.paint();
  }

  get active(): boolean {
    return !this.el.hidden;
  }

  on(ev: CoachEvent): void {
    if (this.el.hidden && !this.waitingForClue) return;
    const step = ORDER[this.i];
    // the clue card only makes sense once a clue is actually found; wait quietly for it
    if (this.waitingForClue && ev === "clue") {
      this.waitingForClue = false;
      this.paint();
      return;
    }
    if (step && DONE_ON[step] === ev) this.next();
  }

  private next(): void {
    this.i++;
    if (this.i >= ORDER.length) return this.finish();
    if (ORDER[this.i] === "clue") {
      this.waitingForClue = true;
      this.el.hidden = true;
      return;
    }
    this.paint();
  }

  private finish(): void {
    this.el.hidden = true;
    this.waitingForClue = false;
    markSeen();
    this.onDone();
  }

  private paint(): void {
    const step = ORDER[this.i];
    const c = T.coach[step];
    const body = this.touch && "touch" in c ? c.touch : c.body;
    this.el.hidden = false;
    this.el.dataset.step = step;
    this.el.replaceChildren(
      h("div", { class: "coach-step" }, `${this.i + 1} / ${ORDER.length}`),
      h("b", {}, c.title),
      h("p", {}, body),
      h(
        "div",
        { class: "row" },
        h("button", { class: "btn small primary", testid: "coach-next", onclick: () => this.next() }, T.coach.next),
        h("button", { class: "btn small ghost", testid: "coach-skip", onclick: () => this.finish() }, T.coach.skip),
      ),
    );
  }
}
