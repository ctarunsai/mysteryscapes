import {
  isSafeChatText, ACHIEVEMENTS, achievementById, COSMETICS, EMOTES, QUICK_PHRASES, ROLES, ROOMS, ROOM_IDS, HINT_COIN_COST, MAX_PLAYERS, getRoom, colorHex, dailyLabel, formatShareText,
  type ClientView, type Customization, type GameEvent, type ServerMessage, type CosmeticItem, type RoleId,
} from "@mysteryscapes/game-core";
import { h, clear, fmtTime } from "./dom";
import { Closeup, clueHand } from "./closeup";
import { portrait } from "./portrait";
import { Connection, createRoom, roomExists, type NetStatus } from "../net";
import { loadProfile, saveProfile, type LocalProfile } from "../profile";
import { INVITE_CODE } from "../config";
import { createGame, type RoomScene } from "../game/RoomScene";
import { loadCharacterMeta } from "../game/characters";
import { LAYOUTS } from "../game/layouts";
import { audio } from "../audio";
import type { AdManager } from "../ads";
import { noteRoomFinished } from "../ads/pacing";
import { T } from "./strings";
import { creditsLine, creditsPanel } from "./credits";
import { feedbackForm, quickRating, type FeedbackContext } from "./feedback";
import type { FeedbackKind } from "@mysteryscapes/game-core";
import { Coach, adoptTutorialSeen, tutorialSeen } from "./coach";
import { buzz, confetti } from "../juice";
import { applySettings, settings, updateSettings } from "../settings";

type Screen = "menu" | "lobby" | "playing" | "results";
type ToastKind = "info" | "good" | "warn" | "hint";

const ROLE_COLORS: Record<RoleId, string> = { detective: "#c9a46a", engineer: "#7fb0c9", navigator: "#8fc98a", medium: "#c39ad6" };
const isTouch = () => window.matchMedia?.("(pointer: coarse)").matches ?? false;

export class App {
  private profile: LocalProfile = loadProfile();
  private conn: Connection | null = null;
  private view: ClientView | null = null;
  private clockSkew = 0; // serverNow - Date.now()
  /** Playtest 1: empty searches in a row (drives the "clues are split" tip), and the pending glint resync. */
  private emptySearches = 0;
  private glintTimer = 0;
  private glintFor = 0;
  private splitTipShownRun = "";
  private splitTip: HTMLElement | null = null;
  private screen: Screen | null = null;
  private root: HTMLElement;
  private toastBox = h("div", { class: "ticker", testid: "toasts", role: "status", "aria-live": "polite" });
  private toastQueue: { text: string; kind: ToastKind }[] = [];
  private toastBusy = false;
  private statusBadge = h("div", { class: "net-status", testid: "net-status" });
  private chatPanel: HTMLElement;
  private chatLog = h("div", { class: "chat-log", testid: "chat-log", role: "log", "aria-live": "polite", "aria-label": "Team chat" });
  private chatInput = h("input", { class: "chat-input", testid: "chat-input", placeholder: "Say something to your team…", maxlength: 200 });
  private scene: RoomScene | null = null;
  private game: { destroy(removeCanvas: boolean): void } | null = null;
  private stageWrap: HTMLElement | null = null;
  private playParts: Record<string, HTMLElement> = {};
  private currentPuzzleId: string | null = null;
  private clueSig = "\u0000";
  private hintSig = "\u0000";
  private timerHandle = 0;
  private modal: HTMLElement | null = null;
  private closeup: Closeup | null = null;
  private prompt = h("button", { class: "inspect-prompt", testid: "inspect-prompt", hidden: true });
  private solvedObjects = new Set<string>();
  private lastRun: { runId: string; objectId: string | null; index: number } | null = null;
  private muteBtns: HTMLButtonElement[] = [];
  private coach = new Coach(isTouch());
  private sideTab: "lock" | "notes" | "hints" | "chat" = "lock";
  /** Players this device has muted (client-only; their chat lines are hidden here). */
  private mutedIds = new Set<string>();
  private chatModeBar = h("div", { class: "chat-mode", testid: "chat-mode-bar" });
  private chatPeople = h("div", { class: "chat-people", testid: "chat-people" });
  /** Achievements unlocked by the escape that just happened (shown on the results card). */
  private newAchievements: string[] = [];

  constructor(mount: HTMLElement, private ads: AdManager) {
    applySettings();
    audio.setVolume(settings.volume);
    audio.setMusic(settings.music);
    this.coach.onDone = () => void this.conn?.send({ type: "tutorial_done" });
    this.root = h("div", { class: "app" });
    window.addEventListener("keydown", (e) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      if (this.screen === "playing" && !this.closeup && (e.key === "n" || e.key === "N")) this.toggleNotebook();
    });
    mount.append(this.root, this.toastBox, this.statusBadge);
    this.chatInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") this.sendChat();
      if (e.key === "Escape") {
        this.chatInput.blur(); // let Esc still close a close-up even while the chat box has focus
        return;
      }
      e.stopPropagation();
    });
    this.chatPanel = h(
      "section",
      { class: "panel chat" },
      h("h3", {}, "Team chat"),
      this.chatModeBar,
      this.chatPeople,
      this.chatLog,
      h("div", { class: "row" }, this.chatInput, h("button", { class: "btn", testid: "chat-send", onclick: () => this.sendChat() }, "Send")),
      h("div", { class: "quick" }, ...QUICK_PHRASES.map((q, i) => h("button", { class: "chip small", testid: `quick-${i}`, onclick: () => this.send({ type: "chat", text: q, quick: true }) }, q))),
    );
    this.prompt.addEventListener("click", () => this.scene?.tryInspect());
    audio.onChange = () => this.muteBtns.forEach((b) => this.paintMute(b));
    ads.onAdStart = () => document.body.classList.add("ad-playing");
    ads.onAdEnd = () => document.body.classList.remove("ad-playing");
    // test/debug hook (read-only state + simulated network drop + scene helpers for e2e)
    const getView = () => this.view;
    const drop = () => this.conn?.dropForTest();
    const sceneHook = () => this.scene;
    const debugWalk = () => ({ closeupOpen: !!this.closeup, closeupObject: this.closeup?.el.dataset.object ?? null, closeupInDom: !!this.closeup?.el.isConnected, screen: this.screen, ...(this.scene?.walkDebug() ?? {}) });
    (window as unknown as { __mysteryscapes: unknown }).__mysteryscapes = {
      get view() {
        return getView();
      },
      get chars() {
        return sceneHook()?.debugState() ?? [];
      },
      get walk() {
        return debugWalk();
      },
      get near() {
        return sceneHook()?.nearObject ?? null;
      },
      get fps() {
        return sceneHook()?.game.loop.actualFps ?? 0;
      },
      get mood() {
        return sceneHook()?.moodName ?? "";
      },
      goInspect: (id: string) => sceneHook()?.goInspect(id),
      get glinting() {
        return sceneHook()?.glinting ?? [];
      },
      walkTo: (x: number, y: number) => sceneHook()?.walkTo({ x, y }),
      drop,
      adLog: ads.log,
    };
    const seat = Connection.savedSeat();
    if (seat) void this.joinRoom(seat.roomCode, true);
    else this.showMenu();
  }

  /* ---------------- networking ---------------- */

  private send(m: Parameters<Connection["send"]>[0]): void {
    if (!this.conn?.send(m)) this.toast("Not connected. Retrying…", "warn");
  }

  private async joinRoom(code: string, resuming = false): Promise<void> {
    code = code.toUpperCase().trim();
    if (!/^[A-Z0-9]{5}$/.test(code)) return this.toast("Room codes have 5 letters or numbers", "warn");
    try {
      if (!(await roomExists(code))) {
        Connection.clearSeat();
        if (resuming) return this.showMenu();
        return this.toast(`Room ${code} doesn't exist (or has closed)`, "warn");
      }
    } catch {
      return this.toast("Can't reach the game server", "warn");
    }
    this.conn?.close();
    const conn = new Connection(code, () => ({ type: "hello", profileId: this.profile.profileId, customization: this.profile.customization }));
    this.conn = conn;
    conn.onMessage = (m) => this.onMessage(m);
    conn.onStatus = (s) => this.onStatus(s);
    conn.open();
    const q = new URLSearchParams(location.search);
    q.set("room", code);
    history.replaceState(null, "", `?${q}`);
  }

  private onStatus(s: NetStatus): void {
    this.statusBadge.textContent = s === "online" ? "" : s === "reconnecting" ? "Reconnecting…" : s === "connecting" ? "Connecting…" : s === "closed" ? "Disconnected" : "";
    this.statusBadge.className = `net-status ${s}`;
  }

  private onMessage(m: ServerMessage): void {
    if (m.type === "error") {
      this.toast(m.message, "warn");
      if (m.code === "join_failed") {
        Connection.clearSeat();
        this.conn?.close();
        this.conn = null;
        this.showMenu();
      }
      return;
    }
    if (m.type === "event") return this.onEvent(m.event);
    if (m.type === "state") {
      const prev = this.view;
      this.view = m.view;
      this.clockSkew = m.view.serverNow - Date.now();
      this.trackSolved(m.view);
      if (m.view.wallet) {
        this.profile.unlockedCache = m.view.wallet.unlocked;
        saveProfile(this.profile);
        if (m.view.wallet.tutorialDone) adoptTutorialSeen();
      }
      this.ads.setGameplay(m.view.phase === "playing");
      // Interstitial ONLY between rooms (results -> lobby), never mid-puzzle.
      if (prev?.phase === "results" && m.view.phase === "lobby") void this.ads.interstitial("between_rooms");
      this.render();
    }
  }

  /** Remember which devices are already open (the public view only names the current lock). */
  private trackSolved(v: ClientView): void {
    const run = v.run;
    if (!run) return;
    if (!this.lastRun || this.lastRun.runId !== run.runId) {
      this.solvedObjects.clear();
      this.lastRun = { runId: run.runId, objectId: run.current?.objectId ?? null, index: run.puzzleIndex };
      return;
    }
    if (run.puzzleIndex > this.lastRun.index && this.lastRun.objectId) this.solvedObjects.add(this.lastRun.objectId);
    this.lastRun = { runId: run.runId, objectId: run.current?.objectId ?? null, index: run.puzzleIndex };
  }

  private name(id: string): string {
    return this.view?.players.find((p) => p.id === id)?.customization.name ?? "Someone";
  }

  private onEvent(e: GameEvent): void {
    switch (e.e) {
      case "chat":
        if (this.view && !this.view.chat.some((c) => c.id === e.entry.id)) {
          this.view.chat = [...this.view.chat.slice(-49), e.entry];
          this.renderChat(this.view);
        }
        if (e.entry.playerId !== this.view?.you) audio.click();
        return;
      case "emote":
        this.scene?.showEmote(e.playerId, e.emote);
        if (this.screen !== "playing") this.toast(`${this.name(e.playerId)} ${e.emote}`);
        return;
      case "ping":
        this.scene?.showPing(e.playerId, e.objectId);
        audio.chime();
        return;
      case "pose":
        this.scene?.onRemotePose(e.playerId, e.x, e.y, e.facing, e.anim);
        return;
      case "inspecting":
        this.scene?.onRemoteInspecting(e.playerId, e.objectId);
        return;
      case "inspect": {
        this.scene?.flashObject(e.objectId, e.found.length > 0);
        if (this.closeup && this.closeup.el.dataset.object === e.objectId) this.closeup.searched();
        if (!e.found.length && getRoom(this.view?.run?.roomId ?? "study").objects.find((o) => o.id === e.objectId)?.kind === "hiding") {
          this.emptySearches++;
          if (this.emptySearches >= 3) this.showSplitTip(true);
        }
        if (e.found.length) {
          this.emptySearches = 0;
          this.coach.on("clue");
          audio.sparkle();
          buzz("clue");
          this.toast(e.found.length === 1 ? "Clue added to your notebook. Only you can see it." : `${e.found.length} clues added to your notebook.`, "good");
        }
        return;
      }
      case "guess":
        this.coach.on("guess");
        if (this.closeup?.puzzleId === e.puzzleId) this.closeup.feedback(e.correct);
        else if (e.correct) {
          audio.unlock();
          buzz("unlock");
        } else {
          audio.wrong();
          buzz("wrong");
        }
        this.toast(
          e.correct ? `${this.name(e.playerId)} opened a lock!` : `The team tried a wrong code: +15 s on the clock.`,
          e.correct ? "good" : "warn",
        );
        return;
      case "hint":
        this.toast(`Hint: ${e.text}`, "hint");
        return;
      case "advance":
        return;
      case "escaped":
        noteRoomFinished();
        audio.fanfare();
        buzz("escape");
        confetti(document.body);
        this.newAchievements = [];
        this.toast("The door swings open. You escaped!", "good");
        return;
      case "achievements":
        this.newAchievements = e.ids;
        for (const id of e.ids) {
          const a = achievementById(id);
          if (a) this.toast(`${a.icon} Achievement: ${a.name}`, "good");
        }
        if (this.view?.phase === "results") this.renderResults(this.view);
        return;
      case "kicked":
        Connection.clearSeat();
        this.conn?.close();
        this.conn = null;
        history.replaceState(null, "", location.pathname);
        this.showMenu();
        this.toast("The host removed you from that room.", "warn");
        return;
      case "reported":
        this.toast(`Thanks. Your report about ${this.name(e.playerId)} was sent to the developers.`, "good");
        return;
      case "chat_mode":
        if (this.view) {
          this.view.chatMode = e.mode;
          this.renderChat(this.view);
        }
        return;
      case "info":
        this.toast(e.text);
        return;
      case "purchase":
        this.toast(e.ok ? "Unlocked! Pick it under Coat colour." : `Purchase failed: ${e.error}`, e.ok ? "good" : "warn");
        return;
      case "bonus":
        this.toast(`+${e.coins} bonus coins!`, "good");
        return;
      case "lockout":
        this.closeup?.update();
        return;
    }
  }

  private sendChat(): void {
    const t = this.chatInput.value.trim();
    if (!t) return;
    const room = this.view?.run?.roomId ?? null;
    if (this.view?.chatMode === "safe" && !isSafeChatText(t, room)) {
      this.toast("Safe chat is on: use game words, numbers, letters or the quick phrases.", "warn");
      return;
    }
    this.send({ type: "chat", text: t });
    this.chatInput.value = "";
  }

  /* ---------------- rendering helpers ---------------- */

  /** One message at a time in a single "case notes" ticker; a short queue keeps bursts readable. */
  private toast(text: string, kind: ToastKind = "info"): void {
    this.toastQueue.push({ text, kind });
    while (this.toastQueue.length > 4) {
      const i = this.toastQueue.findIndex((t) => t.kind === "info");
      this.toastQueue.splice(i >= 0 ? i : 0, 1);
    }
    if (!this.toastBusy) this.nextToast();
  }

  private nextToast(): void {
    const t = this.toastQueue.shift();
    if (!t) {
      this.toastBusy = false;
      return;
    }
    this.toastBusy = true;
    const icon = { info: "✒", good: "✦", warn: "!", hint: "?" }[t.kind];
    const el = h("div", { class: `toast ${t.kind}` }, h("span", { class: "t-icon" }, icon), h("span", { class: "t-text" }, t.text));
    this.toastBox.replaceChildren(el);
    const ms = t.kind === "hint" ? 9000 : Math.min(6000, 2600 + t.text.length * 35) / (this.toastQueue.length ? 1.6 : 1);
    window.setTimeout(() => {
      el.classList.add("out");
      window.setTimeout(() => {
        el.remove();
        this.nextToast();
      }, 250);
    }, ms);
  }

  private paintMute(b: HTMLButtonElement): void {
    b.textContent = audio.muted ? "🔇 Sound off" : "🔊 Sound on";
    b.title = audio.muted ? "Turn ambient sound on" : "Mute ambient sound";
    b.classList.toggle("off", audio.muted);
  }

  private muteButton(): HTMLButtonElement {
    const b = h("button", { class: "btn ghost small mute", testid: "mute", onclick: () => audio.toggleMute() });
    this.muteBtns = [...this.muteBtns.filter((x) => x.isConnected), b];
    this.paintMute(b);
    return b;
  }

  private setScreen(s: Screen): boolean {
    if (this.screen === s) return false;
    this.screen = s;
    clear(this.root);
    this.root.className = `app screen-${s}`;
    document.body.dataset.screen = s;
    window.scrollTo(0, 0); // new screen starts at the top (matters on phones, where the lobby scrolls)
    this.clueSig = this.hintSig = "\u0000";
    if (s !== "playing") {
      this.closeCloseup(false);
      this.game?.destroy(true);
      this.game = null;
      this.scene = null;
      this.stageWrap = null;
      window.clearInterval(this.timerHandle);
      this.currentPuzzleId = null;
      this.clueSig = this.hintSig = "\u0000";
      audio.setAmbience(null);
    }
    return true;
  }

  private render(): void {
    const v = this.view;
    if (!v) return;
    this.renderChat(v);
    if (v.phase === "lobby") this.renderLobby(v);
    else if (v.phase === "playing") this.renderPlaying(v);
    else this.renderResults(v);
  }

  private renderChat(v: ClientView): void {
    const atBottom = this.chatLog.scrollTop + this.chatLog.clientHeight >= this.chatLog.scrollHeight - 10;
    const color = (id: string) => colorHex(v.players.find((p) => p.id === id)?.customization.color ?? "sky");
    this.paintChatSafety(v);
    this.chatLog.replaceChildren(
      ...v.chat
        .filter((c) => !this.mutedIds.has(c.playerId))
        .map((c) => h("div", { class: `chat-line${c.quick ? " quick" : ""}` }, h("b", { style: `color:${color(c.playerId)}` }, c.name + ": "), c.text)),
    );
    if (atBottom) this.chatLog.scrollTop = this.chatLog.scrollHeight;
  }

  /** Safe-chat toggle (host) or badge (others), and the people row with mute / report / remove. */
  private paintChatSafety(v: ClientView): void {
    const safe = v.chatMode === "safe";
    const isHost = v.hostId === v.you;
    this.chatInput.placeholder = safe ? "Safe chat: game words, numbers, quick phrases" : "Say something to your team…";
    const sig = `${safe}|${isHost}`;
    if (this.chatModeBar.dataset.sig !== sig) {
      this.chatModeBar.dataset.sig = sig;
      const badge = h("span", { class: `badge${safe ? "" : " off"}`, testid: "chat-mode-badge" }, safe ? "🛡 Safe chat on" : "Filtered chat");
      this.chatModeBar.replaceChildren(
        badge,
        ...(isHost
          ? [h("button", { class: "btn ghost small", testid: "chat-mode", "aria-pressed": String(safe), title: "Safe chat allows only game words, numbers, letters and quick phrases", onclick: () => this.send({ type: "set_chat_mode", mode: safe ? "filtered" : "safe" }) }, safe ? "Allow typed chat" : "Turn on Safe chat")]
          : []),
      );
    }
    const others = v.players.filter((p) => p.id !== v.you);
    const psig = others.map((p) => `${p.id}:${p.customization.name}:${this.mutedIds.has(p.id)}`).join(",") + `|${isHost}`;
    if (this.chatPeople.dataset.sig === psig) return;
    this.chatPeople.dataset.sig = psig;
    this.chatPeople.replaceChildren(
      ...others.map((p) =>
        h("button", { class: `chip small${this.mutedIds.has(p.id) ? " muted-p" : ""}`, testid: `people-${p.customization.name}`, title: `Mute, report${isHost ? " or remove" : ""} ${p.customization.name}`, onclick: () => this.openPlayerActions(p.id) }, `⋯ ${p.customization.name}`),
      ),
    );
  }

  private openPlayerActions(playerId: string): void {
    const v = this.view;
    const p = v?.players.find((x) => x.id === playerId);
    if (!v || !p) return;
    this.closeModal();
    const isHost = v.hostId === v.you;
    const muted = this.mutedIds.has(playerId);
    const reasons = ["Rude or mean", "Sharing personal info", "Spam", "Cheating", "Other"];
    const body = h(
      "div",
      { class: "modal-box pa-box", role: "dialog", "aria-modal": "true", "aria-label": `Options for ${p.customization.name}`, testid: "player-actions" },
      h("h3", {}, p.customization.name),
      h("p", { class: "muted" }, "Mute hides their chat on this device only. Reports go privately to the developers with the last few chat lines."),
      h(
        "div",
        { class: "row" },
        h("button", { class: "btn", testid: "pa-mute", onclick: () => {
          if (muted) this.mutedIds.delete(playerId);
          else this.mutedIds.add(playerId);
          this.closeModal();
          this.renderChat(v);
          this.toast(muted ? `${p.customization.name} unmuted.` : `${p.customization.name} muted on this device.`);
        } }, muted ? "🔊 Unmute chat" : "🔇 Mute chat"),
        isHost
          ? h("button", { class: "btn danger", testid: "pa-kick", onclick: () => {
              if (!window.confirm(`Remove ${p.customization.name} from this room? They won't be able to rejoin it.`)) return;
              this.send({ type: "kick", playerId });
              this.closeModal();
            } }, "Remove from room")
          : null,
      ),
      h("h4", {}, "Report"),
      h("div", { class: "reasons" }, ...reasons.map((r, i) => h("button", { class: "chip", testid: `pa-report-${i}`, onclick: () => {
        this.send({ type: "report", playerId, reason: r });
        this.closeModal();
      } }, r))),
      h("div", { class: "row actions" }, h("button", { class: "btn primary", testid: "pa-close", onclick: () => this.closeModal() }, T.close)),
    );
    this.modal = h("div", { class: "modal", onclick: (e) => e.target === this.modal && this.closeModal() }, body);
    this.modal.addEventListener("keydown", (e) => e.key === "Escape" && this.closeModal());
    document.body.append(this.modal);
    body.querySelector<HTMLElement>("button")?.focus();
  }

  private openAchievements(): void {
    const w = this.view?.wallet;
    this.closeModal();
    const got = new Set(w?.achievements ?? []);
    const body = h(
      "div",
      { class: "modal-box", role: "dialog", "aria-modal": "true", "aria-label": "Achievements", testid: "achievements-modal" },
      h("h3", {}, `Achievements (${got.size}/${ACHIEVEMENTS.length})`),
      w?.streak ? h("p", {}, h("span", { class: "streak" }, `🔥 ${w.streak.count}-day streak`), ` · best ${w.streak.best}`) : h("p", { class: "muted" }, "Escape a room today to start a daily streak."),
      h("div", { class: "ach-grid" }, ...ACHIEVEMENTS.map((a) => h("div", { class: `ach${got.has(a.id) ? "" : " locked"}`, testid: `ach-${a.id}` }, h("span", { class: "ico" }, a.icon), h("span", {}, h("b", {}, a.name), h("small", {}, a.desc))))),
      h("div", { class: "row actions" }, h("button", { class: "btn primary", testid: "achievements-close", onclick: () => this.closeModal() }, T.close)),
    );
    this.modal = h("div", { class: "modal", onclick: (e) => e.target === this.modal && this.closeModal() }, body);
    this.modal.addEventListener("keydown", (e) => e.key === "Escape" && this.closeModal());
    document.body.append(this.modal);
    body.querySelector<HTMLElement>("button")?.focus();
  }

  /* ---------------- menu ---------------- */

  private showMenu(): void {
    this.view = null;
    this.setScreen("menu");
    const codeInput = h("input", { class: "code-input", testid: "join-code", placeholder: "CODE", maxlength: 5, value: INVITE_CODE, autocomplete: "off" });
    codeInput.addEventListener("input", () => (codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "")));
    codeInput.addEventListener("keydown", (e) => e.key === "Enter" && void this.joinRoom(codeInput.value));
    const createBtn = h("button", { class: "btn primary big", testid: "create-room" }, "Open a new case");
    createBtn.addEventListener("click", async () => {
      createBtn.disabled = true;
      try {
        await this.joinRoom(await createRoom());
      } catch (e) {
        this.toast(String((e as Error).message), "warn");
      } finally {
        createBtn.disabled = false;
      }
    });
    this.root.append(
      h(
        "div",
        { class: "menu" },
        h(
          "header",
          { class: "hero" },
          h("div", { class: "hero-kicker" }, "A co-op mystery for 2–4 friends"),
          h("h1", {}, "Mysteryscapes"),
          h("p", {}, "Step into a real room. Walk around, lean in, read what's written. Everyone finds different clues, and no case plays the same way twice."),
        ),
        h(
          "div",
          { class: "menu-grid" },
          h(
            "section",
            { class: "panel play-box" },
            h("h2", {}, "Play"),
            INVITE_CODE
              ? h(
                  "div",
                  { class: "invited", testid: "invited" },
                  h("p", {}, T.invitedBanner(INVITE_CODE)),
                  h("button", { class: "btn primary big", testid: "invited-join", onclick: () => void this.joinRoom(INVITE_CODE) }, T.invitedJoin),
                )
              : null,
            createBtn,
            h("div", { class: "or" }, "or join your friends"),
            h("div", { class: "row" }, codeInput, h("button", { class: "btn big", testid: "join-room", onclick: () => void this.joinRoom(codeInput.value) }, "Join")),
            h(
              "ol",
              { class: "how" },
              h("li", {}, h("b", {}, "Walk"), " with WASD, the arrow keys, or a click or tap on the floor."),
              h("li", {}, h("b", {}, "Inspect"), ": walk up to something and press ", h("kbd", {}, "E"), " to lean in and read it."),
              h("li", {}, h("b", {}, "Share"), ": your clues are private, so talk it through and open every lock together."),
            ),
            h("div", { class: "row" }, this.muteButton(), this.settingsButton()),
            h(
              "div",
              { class: "row menu-links" },
              h("button", { class: "btn ghost small", testid: "send-feedback", onclick: () => this.openFeedback("rating") }, "✉ Send feedback"),
              h("button", { class: "btn ghost small", testid: "menu-report-bug", onclick: () => this.openFeedback("bug") }, "🐞 Report a bug"),
              h("button", { class: "btn ghost small", testid: "open-credits", onclick: () => this.openCredits() }, "Credits"),
            ),
          ),
          h("section", { class: "panel" }, h("h2", {}, "Your character"), this.customizer((c) => {
            this.profile.customization = c;
            saveProfile(this.profile);
          }, this.profile.unlockedCache, "detective")),
        ),
        creditsLine("menu-credits"),
        h("div", { class: "room-strip" }, ...ROOM_IDS.map((id) => h("figure", { class: "room-thumb", style: `background-image:url(${LAYOUTS[id].background})` }, h("figcaption", {}, h("b", {}, ROOMS[id].name), h("span", {}, ROOMS[id].tagline))))),
      ),
    );
  }

  private customizer(onChange: (c: Customization) => void, unlocked: string[], role: RoleId): HTMLElement {
    const c = { ...this.profile.customization };
    const preview = h("div", { class: "preview" });
    const box = h("div", { class: "customizer" });
    const owns = (it: CosmeticItem) => it.cost === 0 || unlocked.includes(it.id);
    const opts = h("div", { class: "opts" });
    const draw = () => {
      preview.replaceChildren(portrait(role, c.color, 190));
      clear(opts);
      const row = h("div", { class: "opt-row" }, h("span", { class: "opt-label" }, "Coat colour"));
      for (const it of COSMETICS.filter((x) => x.slot === "color")) {
        const selected = c.color === it.value;
        const b = h(
          "button",
          { class: `opt swatch-btn${selected ? " sel" : ""}${owns(it) ? "" : " locked"}`, testid: `opt-color-${it.value}`, title: owns(it) ? it.name : `${it.name}: unlock for ${it.cost} coins`, disabled: !owns(it), "aria-label": it.name },
          h("span", { class: "swatch", style: `background:${colorHex(it.value)}` }),
          owns(it) ? null : h("small", {}, `🔒${it.cost}`),
        );
        b.addEventListener("click", () => {
          c.color = it.value;
          onChange({ ...c });
          draw();
        });
        row.append(b);
      }
      opts.append(row);
    };
    const name = h("input", { class: "name-input", testid: "name-input", value: c.name, maxlength: 16, placeholder: "Your name" });
    name.addEventListener("change", () => {
      c.name = name.value.trim().slice(0, 16) || "Player";
      onChange({ ...c });
      draw();
    });
    box.append(h("div", { class: "row cust-row" }, preview, h("div", { class: "grow col" }, h("label", {}, "Name"), name, opts)));
    draw();
    return box;
  }

  /* ---------------- lobby ---------------- */

  private renderLobby(v: ClientView): void {
    this.setScreen("lobby");
    clear(this.root);
    const me = v.players.find((p) => p.id === v.you);
    const isHost = v.hostId === v.you;
    const invite = `${location.origin}${location.pathname}?room=${v.roomCode}`;
    const allReady = v.players.length >= 2 && v.players.every((p) => p.ready && p.connected);
    const players = h(
      "div",
      { class: "players" },
      ...v.players.map((p) =>
        h(
          "div",
          { class: `player-card${p.ready ? " ready" : ""}${p.connected ? "" : " offline"}`, testid: "player-card" },
          h("div", { class: "pc-portrait" }, portrait(p.role, p.customization.color, 150)),
          h("div", { class: "pname" }, p.customization.name, p.isHost ? " 👑" : "", p.id === v.you ? " (you)" : ""),
          h("div", { class: "prole", style: `color:${ROLE_COLORS[p.role]}` }, ROLES.find((r) => r.id === p.role)?.name ?? p.role),
          h("div", { class: "pready" }, !p.connected ? "💤 reconnecting…" : p.away ? "💤 away" : p.ready ? "✔ Ready" : "Not ready"),
        ),
      ),
      ...Array.from({ length: MAX_PLAYERS - v.players.length }, () => h("div", { class: "player-card empty" }, h("span", {}, "An empty chair"), h("small", {}, "Share the code to invite a friend"))),
    );
    const roles = h(
      "div",
      { class: "roles" },
      ...ROLES.map((r) => {
        const takenBy = v.players.find((p) => p.role === r.id && p.id !== v.you);
        return h(
          "button",
          { class: `role${me?.role === r.id ? " sel" : ""}`, testid: `role-${r.id}`, disabled: !!takenBy, title: r.blurb, onclick: () => this.send({ type: "select_role", role: r.id }) },
          portrait(r.id, me?.customization.color ?? "sky", 64, "bust"),
          h("span", { class: "role-txt" }, h("b", {}, r.name), h("small", {}, takenBy ? `taken by ${takenBy.customization.name}` : r.blurb)),
        );
      }),
    );
    const daily = v.daily;
    const dailyCard = daily
      ? h(
          "button",
          { class: `room-opt daily${v.selectedRoom === "daily" ? " sel" : ""}`, testid: "room-select-daily", disabled: !isHost, onclick: () => this.send({ type: "select_room", roomId: "daily" }), style: `--thumb:url(${LAYOUTS[daily.roomId].background})` },
          h("b", {}, `🗓 ${T.dailyTitle}`),
          h("small", {}, T.dailySub(dailyLabel(daily.key))),
        )
      : null;
    const roomPick = h(
      "div",
      { class: "room-pick" },
      dailyCard,
      ...[...ROOM_IDS, "random" as const].map((id) =>
        h(
          "button",
          { class: `room-opt${v.selectedRoom === id ? " sel" : ""}`, testid: `room-select-${id}`, disabled: !isHost, onclick: () => this.send({ type: "select_room", roomId: id }), style: id === "random" ? "" : `--thumb:url(${LAYOUTS[id].background})` },
          h("b", {}, id === "random" ? "Surprise me" : ROOMS[id].name),
          h("small", {}, id === "random" ? "A random room" : ROOMS[id].tagline),
        ),
      ),
    );
    this.root.append(
      h(
        "div",
        { class: "lobby" },
        h(
          "header",
          { class: "lobby-head" },
          h("div", {}, h("div", { class: "muted small" }, "Case number"), h("div", { class: "room-code", testid: "room-code" }, v.roomCode)),
          h(
            "div",
            { class: "invite" },
            h("button", { class: "btn primary big invite-btn", testid: "invite", onclick: () => void this.shareOrCopy({ title: T.inviteShareTitle, text: T.inviteShareText(v.roomCode), url: invite }, invite, T.inviteCopied) }, `✉ ${T.invite}`),
            h("input", { readonly: true, value: invite, testid: "invite-link", "aria-label": "Invite link", onclick: (e) => (e.currentTarget as HTMLInputElement).select() }),
          ),
          h("div", { class: "wallet", testid: "wallet-coins", title: "Coins: earned by escaping, spent on hints and coat colours" }, `🪙 ${v.wallet?.coins ?? 0}`),
          h("button", { class: "btn ghost small", testid: "achievements", title: "Achievements and daily streak", onclick: () => this.openAchievements() }, v.wallet?.streak?.count ? h("span", { class: "streak", testid: "streak" }, `🔥 ${v.wallet.streak.count}`) : "🏅", ` ${(v.wallet?.achievements ?? []).length}/${ACHIEVEMENTS.length}`),
          this.muteButton(),
          this.settingsButton(),
          h("button", { class: "btn ghost", testid: "leave", onclick: () => this.leave() }, "Leave"),
        ),
        h("p", { class: "muted lobby-sub" }, v.roomsCompleted ? `Cases closed together: ${v.roomsCompleted}. Pick the next one!` : "2–4 players. Everyone picks a role and gets ready."),
        players,
        h(
          "div",
          { class: "lobby-grid" },
          h(
            "section",
            { class: "panel" },
            h("h3", {}, "Your role"),
            roles,
            h("h3", {}, "Room ", h("small", { class: "muted" }, isHost ? "(you're the host)" : "(the host picks)")),
            roomPick,
            h(
              "div",
              { class: "row actions" },
              h("button", { class: `btn big${me?.ready ? "" : " primary"}`, testid: "ready", onclick: () => this.send({ type: "set_ready", ready: !me?.ready }) }, me?.ready ? "Not ready" : "I'm ready"),
              isHost ? h("button", { class: "btn big primary", testid: "start", disabled: !allReady, onclick: () => this.send({ type: "start" }) }, allReady ? "Start the case" : "Waiting for everyone…") : null,
            ),
          ),
          h(
            "section",
            { class: "panel" },
            h("h3", {}, "Your look"),
            this.customizer((c) => {
              this.profile.customization = c;
              saveProfile(this.profile);
              this.send({ type: "set_customization", customization: c });
            }, v.wallet?.unlocked ?? [], me?.role ?? "detective"),
            h("h3", {}, "Tailor ", h("small", { class: "muted" }, "(extra coat colours)")),
            this.shop(v),
          ),
          this.chatPanel,
        ),
      ),
    );
  }

  private shop(v: ClientView): HTMLElement {
    const items = COSMETICS.filter((c) => c.cost > 0 && c.slot === "color");
    return h(
      "div",
      { class: "shop", testid: "shop" },
      ...items.map((it) => {
        const owned = v.wallet?.unlocked.includes(it.id);
        const afford = (v.wallet?.coins ?? 0) >= it.cost;
        return h(
          "button",
          { class: `shop-item${owned ? " owned" : ""}`, testid: `buy-${it.id.replace(":", "-")}`, disabled: owned || !afford, onclick: () => this.send({ type: "buy", itemId: it.id }) },
          h("span", { class: "swatch", style: `background:${colorHex(it.value)}` }),
          `${it.name} coat`,
          h("span", {}, owned ? "Owned" : `🪙 ${it.cost}`),
        );
      }),
    );
  }

  private leave(): void {
    this.send({ type: "leave" });
    Connection.clearSeat();
    this.conn?.close();
    this.conn = null;
    history.replaceState(null, "", location.pathname);
    this.showMenu();
  }

  /* ---------------- playing ---------------- */

  private renderPlaying(v: ClientView): void {
    const run = v.run!;
    const room = getRoom(run.roomId);
    if (this.setScreen("playing")) {
      const stage = h("div", { class: "stage", testid: "stage" });
      const hud = h("div", { class: "hud" });
      this.prompt.hidden = true;
      const wrap = h("div", { class: "stage-wrap" }, stage, hud, this.prompt);
      this.stageWrap = wrap;
      const puzzle = h("section", { class: "panel casefile", testid: "puzzle-panel" });
      const clues = h("section", { class: "panel notebook" });
      const search = h("details", { class: "panel search", open: true });
      const hints = h("section", { class: "panel hints" });
      const pingBtn = h("button", { class: "btn small", testid: "ping-mode", title: "Point at something for your team (or Shift/right-click it)", onclick: (e) => this.togglePing(e.currentTarget as HTMLButtonElement) }, "📍 Point at…");
      const tools = h(
        "div",
        { class: "tools" },
        pingBtn,
        h("span", { class: "emotes" }, ...EMOTES.map((em, i) => h("button", { class: "emote", testid: `emote-${i}`, onclick: () => this.send({ type: "emote", emote: em }) }, em))),
        h("button", { class: "btn small", testid: "notebook-toggle", title: "Your private notebook (N)", onclick: () => this.toggleNotebook() }, `📓 ${T.notebook}`),
        h("button", { class: "btn small", testid: "help", title: T.help, "aria-label": T.help, onclick: () => this.coach.start() }, "?"),
        h("span", { class: "grow" }),
        h("span", { class: "help small" }, isTouch() ? "Tap the floor to walk · tap an object to go and look" : "WASD / arrows or click to walk · E to inspect · Shift+click to point"),
      );
      clues.id = "notebook";
      clues.tabIndex = -1;
      const tabs = h(
        "div",
        { class: "side-tabs", role: "tablist" },
        ...(
          [
            ["lock", "🔒 Lock"],
            ["notes", "📓 Notes"],
            ["hints", "💡 Hints"],
            ["chat", "💬 Chat"],
          ] as const
        ).map(([id, label]) => h("button", { class: `side-tab${this.sideTab === id ? " sel" : ""}`, role: "tab", testid: `tab-${id}`, onclick: () => this.setSideTab(id) }, label)),
      );
      puzzle.dataset.tab = "lock";
      search.dataset.tab = "lock";
      clues.dataset.tab = "notes";
      hints.dataset.tab = "hints";
      this.chatPanel.dataset.tab = "chat";
      const side = h("aside", { class: "side", "data-tab": this.sideTab }, tabs, puzzle, clues, hints, search, this.chatPanel);
      this.playParts = { hud, puzzle, clues, search, hints, side };
      this.root.append(h("div", { class: "play" }, h("div", { class: "main" }, wrap, this.coach.el, tools), side));
      if (run.roomId === "study" && !tutorialSeen() && !v.wallet?.tutorialDone) this.coach.start();
      void Promise.all([loadCharacterMeta(), document.fonts?.ready]).then(([meta]) => {
        if (this.stageWrap !== wrap) return;
        const { game, scene } = createGame(stage, meta);
        this.game = game;
        void scene.then((sc) => {
          if (this.stageWrap !== wrap) return;
          this.scene = sc;
          sc.cb = {
            onInspect: (id) => this.openCloseup(id),
            onPing: (id) => this.send({ type: "ping", objectId: id }),
            onPose: (x, y, facing, anim) => {
              this.conn?.send({ type: "pose", x, y, facing, anim });
              if (anim === "walk") this.coach.on("moved");
            },
            onNear: (id) => this.updatePrompt(id),
            onLightning: () => audio.thunder(),
          };
          if (this.view) sc.applyView(this.view);
          this.paintHud();
        });
      });
      this.timerHandle = window.setInterval(() => this.updateTimer(), 500);
      audio.setAmbience(LAYOUTS[run.roomId].ambience);
    }
    this.scene?.applyView(v);
    this.closeup?.update();
    this.paintHud();
    const p = this.playParts;
    const cur = run.current;
    if (cur && cur.id !== this.currentPuzzleId) {
      this.currentPuzzleId = cur.id;
      this.emptySearches = 0;
      const device = room.objects.find((o) => o.id === cur.objectId);
      p.puzzle.replaceChildren(
        h("div", { class: "cf-kicker" }, `Lock ${run.puzzleIndex + 1} of ${run.puzzleCount}`),
        h("h3", {}, cur.title),
        h("p", {}, cur.prompt),
        h("p", { class: "muted small" }, `It's at the ${device?.label ?? "device"}. Walk up to it and press E, or:`),
        h("button", { class: "btn primary", testid: "goto-device", onclick: () => this.scene?.goInspect(cur.objectId) }, `Go to the ${device?.label ?? "lock"}`),
      );
    }
    const sig = [...v.myClues, ...(v.notebook ?? [])].map((c) => c.id).join();
    if (sig !== this.clueSig) {
      this.clueSig = sig;
      const earlier = new Map<string, NonNullable<ClientView["notebook"]>>();
      for (const c of v.notebook ?? []) earlier.set(c.puzzleLabel ?? "", [...(earlier.get(c.puzzleLabel ?? "") ?? []), c]);
      p.clues.replaceChildren(
        h("h3", {}, `Your ${T.notebook.toLowerCase()} `, h("small", { class: "muted" }, T.notebookHint)),
        v.myClues.length
          ? h(
              "ul",
              { class: "clue-list", testid: "clue-list" },
              ...v.myClues.map((c) =>
                h("li", { class: `hand-${clueHand(c.id)}`, "data-fact": JSON.stringify(c.fact), "data-clue": c.id, testid: "clue" }, h("span", { class: "where" }, room.objects.find((o) => o.id === c.objectId)?.label ?? ""), c.text),
              ),
            )
          : h("p", { class: "muted", testid: "clue-list-empty" }, T.notebookEmpty),
        ...[...earlier.entries()].map(([label, list]) =>
          h(
            "details",
            { class: "clue-earlier" },
            h("summary", {}, T.notebookEarlier(label)),
            h("ul", { class: "clue-list old" }, ...list.map((c) => h("li", { class: `hand-${clueHand(c.id)}`, testid: "clue-old" }, h("span", { class: "where" }, room.objects.find((o) => o.id === c.objectId)?.label ?? ""), c.text))),
          ),
        ),
      );
    }
    const searched = new Map(run.searched.map((s) => [s.objectId, s.by]));
    const spots = room.objects.filter((o) => o.kind === "hiding");
    const mine = spots.filter((o) => (searched.get(o.id) ?? []).includes(v.you)).length;
    this.paintClueDiscovery(v, spots.filter((o) => (searched.get(o.id) ?? []).includes(v.you)).map((o) => o.id));
    p.search.replaceChildren(
      h("summary", {}, h("b", {}, "Places to look"), h("small", { class: "muted" }, ` ${mine}/${spots.length} searched by you`)),
      this.clueCountLine(v),
      h(
        "div",
        { class: "search-grid" },
        ...spots.map((o) => {
          const by = searched.get(o.id) ?? [];
          return h(
            "button",
            { class: `chip small${by.includes(v.you) ? " done" : ""}`, testid: `search-${o.id}`, title: by.length ? `Searched by ${by.map((id) => this.name(id)).join(", ")}` : "Not searched yet", onclick: () => this.scene?.goInspect(o.id) },
            o.label,
            by.length ? ` ${"✓".repeat(by.length)}` : "",
          );
        }),
      ),
    );
    const hsig = run.hints.join("|") + run.hintTokens;
    if (hsig !== this.hintSig) {
      this.hintSig = hsig;
      p.hints.replaceChildren(
        h("h3", {}, "Hints"),
        run.hints.length ? h("ol", { class: "hint-list", testid: "hint-list" }, ...run.hints.map((t) => h("li", {}, t))) : h("p", { class: "muted" }, "Stuck? A hint nudges you without giving the answer away."),
        h("button", { class: "btn", testid: "hint", disabled: run.hints.length >= 3, onclick: () => this.openHintModal() }, run.hints.length >= 3 ? "No more hints for this lock" : "Ask for a hint…"),
      );
    }
    if (this.modal && !run.current) this.closeModal();
  }

  /* ---------------- playtest 1: clue discovery ---------------- */
  private clueCountLine(v: ClientView): HTMLElement {
    const cc = v.run?.myClueCount;
    if (!cc) return h("span", {});
    if (cc.total === 0)
      return h("p", { class: "clue-count none", testid: "clue-count" }, "🔎 No clues for you in this lock. Your teammates hold them, so ask what they found!");
    const done = cc.found >= cc.total;
    return h(
      "p",
      { class: `clue-count${done ? " done" : ""}`, testid: "clue-count", "data-found": String(cc.found), "data-total": String(cc.total) },
      `🔎 Clues for you: ${cc.found} of ${cc.total} found`,
      h("small", { class: "muted" }, done ? " · now compare notes with your team" : " · teammates have different ones"),
    );
  }

  private paintClueDiscovery(v: ClientView, mineSearched: string[]): void {
    const run = v.run;
    if (!run) return;
    this.scene?.setSpotMarks(run.glint ?? [], mineSearched);
    // ask for a fresh view when the glint is due (the server decides; nothing is revealed early)
    if (run.glintAt && !run.glint && run.glintAt !== this.glintFor) {
      this.glintFor = run.glintAt;
      window.clearTimeout(this.glintTimer);
      const wait = Math.max(250, run.glintAt - (Date.now() + this.clockSkew) + 300);
      this.glintTimer = window.setTimeout(() => this.conn?.send({ type: "sync" }), wait);
    }
    if (run.puzzleIndex === 0 && this.splitTipShownRun !== run.runId) this.showSplitTip(false);
  }

  /** "Clues are split between players" tip: once per device at the first lock, and again after 3 empty searches. */
  private showSplitTip(afterEmpty: boolean): void {
    const run = this.view?.run;
    if (!run || this.splitTip || !this.stageWrap) return;
    const KEY = "mysteryscapes.splittip.v1";
    let seen = false;
    try {
      seen = localStorage.getItem(KEY) === "1";
    } catch {
      /* private mode */
    }
    if (!afterEmpty && (seen || this.coach.active)) {
      this.splitTipShownRun = run.runId;
      return;
    }
    if (afterEmpty && this.splitTipShownRun === run.runId + ":empty") return;
    this.splitTipShownRun = afterEmpty ? run.runId + ":empty" : run.runId;
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      /* private mode */
    }
    const close = () => {
      tip.remove();
      this.splitTip = null;
    };
    const tip = h(
      "div",
      { class: "split-tip", testid: "split-tip", role: "note" },
      h("b", {}, afterEmpty ? "Nothing yet? That's normal." : "Clues are split between you"),
      h("p", {}, "Each detective finds different notes, and only you can read yours. Search different spots, then talk: put your clues together to crack the lock."),
      h("p", { class: "muted small" }, "Spots that hold one of your clues start to shimmer if you're stuck for a while."),
      h("button", { class: "btn small", testid: "split-tip-ok", onclick: close }, "Got it"),
    );
    this.splitTip = tip;
    this.stageWrap.append(tip);
    window.setTimeout(() => this.splitTip === tip && close(), 20_000);
  }

  private paintHud(): void {
    const v = this.view;
    const run = v?.run;
    const hud = this.playParts.hud;
    if (!v || !run || !hud) return;
    const room = getRoom(run.roomId);
    const penalties = run.penaltySeconds;
    const stat = (label: string, value: Node | string, title: string, testid?: string, cls = "") => h("div", { class: `hud-stat ${cls}`, title }, h("small", {}, label), h("b", testid ? { testid } : {}, value));
    hud.replaceChildren(
      h("div", { class: "hud-room" }, h("b", {}, room.name), h("span", {}, this.scene?.moodName ?? "")),
      h(
        "div",
        { class: "hud-stats" },
        stat("Time", h("span", { class: "timer", testid: "timer" }), `Team clock. Aim for ${fmtTime(run.targetSeconds)} or less for 3 stars. Each wrong code adds 15 seconds.`),
        stat("Target", fmtTime(run.targetSeconds), "Escape before this time for the best stars"),
        stat("Locks", `${run.solved.length}/${run.puzzleCount}`, "Locks opened so far", "puzzle-progress"),
        stat("Wrong codes", penalties ? `${run.wrongGuesses} · +${penalties} s` : String(run.wrongGuesses), "Each wrong code adds a 15 second penalty to the team clock", "wrong-count", run.wrongGuesses ? "warn" : ""),
        stat("Free hints", String(run.hintTokens), "Free hints left this run", "hint-tokens"),
        stat("Coins", `🪙 ${v.wallet?.coins ?? 0}`, "Your coins", "wallet-coins"),
        this.muteButton(),
        this.settingsButton(),
      ),
    );
    this.updateTimer();
  }

  private updatePrompt(id: string | null): void {
    const run = this.view?.run;
    if (!id || !run || this.closeup) {
      this.prompt.hidden = true;
      return;
    }
    const label = getRoom(run.roomId).objects.find((o) => o.id === id)?.label ?? id;
    this.prompt.hidden = false;
    this.prompt.dataset.object = id;
    this.prompt.replaceChildren(isTouch() ? h("span", { class: "key" }, "👆") : h("kbd", {}, "E"), h("span", {}, isTouch() ? `Tap to inspect the ${label}` : `Press E to inspect the ${label}`));
  }

  private openCloseup(objectId: string): void {
    const run = this.view?.run;
    if (!run || !this.stageWrap || this.closeup) return;
    this.closeup = new Closeup({
      roomId: run.roomId,
      objectId,
      view: () => this.view,
      serverNow: () => Date.now() + this.clockSkew,
      submit: (puzzleId, answer) => this.send({ type: "submit", puzzleId, answer }),
      search: (id) => this.send({ type: "inspect", objectId: id }),
      solvedObjects: () => this.solvedObjects,
      close: () => this.closeCloseup(true),
    });
    this.stageWrap.append(this.closeup.el);
    this.coach.on("inspected");
    this.stageWrap.classList.add("inspecting");
    this.prompt.hidden = true;
    if (this.scene) {
      this.scene.inputEnabled = false;
      this.scene.setLocalInspecting(objectId);
    }
    this.conn?.send({ type: "inspecting", objectId });
  }

  private closeCloseup(notify: boolean): void {
    if (!this.closeup) return;
    this.closeup.destroy();
    this.closeup = null;
    this.stageWrap?.classList.remove("inspecting");
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (this.scene) {
      this.scene.inputEnabled = true;
      this.scene.setLocalInspecting(null);
      this.updatePrompt(this.scene.nearObject);
    }
    if (notify) this.conn?.send({ type: "inspecting", objectId: null });
  }

  private updateTimer(): void {
    const run = this.view?.run;
    const el = this.playParts.hud?.querySelector<HTMLElement>("[data-testid=timer]");
    if (!run || !el) return;
    const elapsed = (Date.now() + this.clockSkew - run.startedAt) / 1000 + run.penaltySeconds;
    el.textContent = fmtTime(elapsed);
    el.closest(".hud-stat")?.classList.toggle("over", elapsed > run.targetSeconds);
  }

  private togglePing(btn: HTMLButtonElement): void {
    if (!this.scene) return;
    this.scene.pingMode = !this.scene.pingMode;
    btn.classList.toggle("sel", this.scene.pingMode);
    btn.textContent = this.scene.pingMode ? "📍 Click something to point at it" : "📍 Point at…";
  }

  /** Hint modal: free token if available; otherwise rewarded ad OR coins (both server-checked). */
  private openHintModal(): void {
    const run = this.view?.run;
    if (!run) return;
    this.closeModal();
    const coins = this.view?.wallet?.coins ?? 0;
    const adOk = this.ads.canShowRewarded() && run.adHintsLeft > 0;
    const body = h("div", { class: "modal-box parchment", testid: "hint-modal" }, h("h3", {}, "Need a nudge?"), h("p", {}, "A hint points you the right way but never gives the answer. Hints cost a little of your star rating."));
    const actions = h("div", { class: "col" });
    if (run.hintTokens > 0) {
      actions.append(h("button", { class: "btn primary", testid: "hint-token", onclick: () => (this.send({ type: "hint" }), this.closeModal()) }, `Use a free hint (${run.hintTokens} left)`));
    } else {
      actions.append(
        h(
          "button",
          { class: "btn primary", testid: "hint-ad", disabled: !adOk, onclick: async () => {
            this.closeModal();
            const r = await this.ads.rewarded("hint_boost");
            if (r === "rewarded") this.send({ type: "hint", viaAd: true });
            else this.toast(r === "skipped" ? "Ad closed early, so no hint this time" : "No ad available right now", "warn");
          } },
          adOk ? `Watch a short ad for a hint (${run.adHintsLeft} left this run)` : "Ad hints unavailable",
        ),
        h("button", { class: "btn", testid: "hint-coins", disabled: coins < HINT_COIN_COST, onclick: () => (this.send({ type: "hint", viaCoins: true }), this.closeModal()) }, `Spend ${HINT_COIN_COST} coins for a hint (you have ${coins})`),
      );
    }
    actions.append(h("button", { class: "btn ghost", testid: "hint-cancel", onclick: () => this.closeModal() }, "Keep trying"));
    body.append(actions);
    this.modal = h("div", { class: "modal" }, body);
    document.body.append(this.modal);
  }

  private closeModal(): void {
    this.modal?.remove();
    this.modal = null;
  }

  /* ---------------- results ---------------- */

  private renderResults(v: ClientView): void {
    this.setScreen("results");
    this.closeModal();
    clear(this.root);
    const r = v.result!;
    const room = getRoom(r.roomId);
    const story = room.stories.find((s) => s.id === r.storyId);
    const isHost = v.hostId === v.you;
    const bonusBtn = h(
      "button",
      { class: "btn primary", testid: "bonus-ad", disabled: r.bonusClaimed || !this.ads.canShowRewarded(), onclick: async () => {
        bonusBtn.disabled = true;
        const out = await this.ads.rewarded("bonus_coins");
        if (out === "rewarded") this.send({ type: "claim_bonus" });
        else {
          bonusBtn.disabled = false;
          this.toast("No bonus this time", "warn");
        }
      } },
      r.bonusClaimed ? "Bonus claimed ✔" : `Watch an ad: +${Math.ceil(r.coins * 0.5)} bonus coins`,
    );
    this.root.append(
      h(
        "div",
        { class: "results", style: `--room:url(${LAYOUTS[r.roomId].background})` },
        h(
          "section",
          { class: "panel result-card certificate", testid: "results" },
          h("div", { class: "cert-kicker" }, room.name, r.daily ? ` · ${T.dailyResult(dailyLabel(r.daily.key))}` : ""),
          h("h1", {}, r.escaped ? "Case closed" : "The trail went cold"),
          h("div", { class: "stars", testid: "stars", title: `${r.stars} of 3 stars` }, "★".repeat(r.stars) + "☆".repeat(3 - r.stars)),
          h("p", { class: "ending" }, story?.ending ?? ""),
          r.epilogue?.length ? this.epilogueCard(r.epilogue) : null,
          h(
            "div",
            { class: "stat-grid" },
            h("div", {}, h("small", {}, "Time"), h("b", {}, fmtTime(r.elapsedSeconds))),
            h("div", {}, h("small", {}, "Score"), h("b", { testid: "score" }, String(r.score))),
            h("div", {}, h("small", {}, "Wrong codes"), h("b", {}, String(r.wrongGuesses))),
            h("div", {}, h("small", {}, "Hints"), h("b", {}, String(r.hintsUsed))),
          ),
          r.awards?.length ? h("h3", { class: "awards-title" }, T.awardsTitle) : null,
          h(
            "div",
            { class: "team" },
            ...v.players
              .filter((p) => !p.left)
              .map((p) => {
                const aw = r.awards?.find((a) => a.playerId === p.id);
                return h(
                  "div",
                  { class: "team-member" },
                  portrait(p.role, p.customization.color, 96, "bust"),
                  h("small", {}, p.customization.name),
                  aw ? h("div", { class: "award", testid: "award", title: aw.line }, h("b", {}, aw.title), h("span", {}, aw.line)) : null,
                );
              }),
          ),
          this.shareRow(v),
          quickRating(
            this.feedbackCtx(r.roomId),
            () => this.toast("Thank you for the feedback! 💛", "good"),
            (m) => this.toast(m, "warn"),
            () => this.openFeedback("bug", r.roomId),
          ),
          h("div", { class: "coins-earned", testid: "result-coins" }, `+${r.coins} coins for everyone`),
          this.newAchievements.length
            ? h("div", { class: "new-ach", testid: "new-achievements" }, ...this.newAchievements.map((id) => achievementById(id)).filter((a) => !!a).map((a) => h("div", { class: "ach" }, h("span", { class: "ico" }, a!.icon), h("span", {}, h("b", {}, a!.name), h("small", {}, a!.desc)))))
            : null,
          h("div", { class: "wallet", testid: "wallet-coins" }, `Wallet: 🪙 ${v.wallet?.coins ?? 0}`),
          creditsLine("results-credits"),
          h("div", { class: "row actions" }, bonusBtn, isHost ? h("button", { class: "btn big", testid: "next-room", onclick: () => this.send({ type: "next_room" }) }, "Next case →") : h("span", { class: "muted" }, "Waiting for the host to pick the next case…")),
        ),
        this.chatPanel,
      ),
    );
  }

  /* ---------------- v2 helpers ---------------- */

  /** Web Share where available (phones), otherwise copy to the clipboard. */
  private async shareOrCopy(data: ShareData, copyText: string, copied: string): Promise<void> {
    try {
      if (navigator.share && isTouch()) {
        await navigator.share(data);
        return;
      }
    } catch {
      /* cancelled: fall back to copy */
    }
    try {
      await navigator.clipboard.writeText(copyText);
      this.toast(copied, "good");
    } catch {
      this.toast(copyText, "info");
    }
  }

  private shareRow(v: ClientView): HTMLElement | null {
    const r = v.result;
    if (!r?.escaped) return null;
    const text = formatShareText({
      roomId: r.roomId,
      stars: r.stars,
      elapsedSeconds: r.elapsedSeconds,
      hintsUsed: r.hintsUsed,
      players: r.players ?? v.players.filter((p) => !p.left).length,
      puzzles: r.puzzles,
      dailyKey: r.daily?.key,
      url: `${location.origin}${location.pathname}`,
    });
    return h(
      "div",
      { class: "share-row" },
      h("pre", { class: "share-preview", testid: "share-text" }, text),
      h(
        "div",
        { class: "row" },
        h("button", { class: "btn", testid: "share", onclick: () => void this.shareOrCopy({ text }, text, T.shareCopied) }, `📤 ${T.share}`),
        h("button", { class: "btn ghost", testid: "share-copy", onclick: () => void navigator.clipboard?.writeText(text).then(() => this.toast(T.shareCopied, "good")) }, T.copy),
      ),
    );
  }

  /** Typewriter "Case file: CLOSED" reveal; instant with reduced motion, skippable. */
  private epilogueCard(lines: string[]): HTMLElement {
    const body = h("div", { class: "epi-lines" });
    const card = h("section", { class: "epilogue", testid: "epilogue" }, h("div", { class: "epi-stamp" }, T.epilogueKicker), body);
    const full = () => body.replaceChildren(...lines.map((l) => h("p", {}, l)));
    if (settings.reducedMotion) {
      full();
      return card;
    }
    let li = 0;
    let ci = 0;
    let done = false;
    const skip = h("button", { class: "btn ghost small epi-skip", testid: "epilogue-skip", onclick: () => finish() }, T.skip);
    card.append(skip);
    const finish = () => {
      done = true;
      full();
      skip.remove();
    };
    const tick = () => {
      if (done || !card.isConnected && li > 0) return;
      if (li >= lines.length) return finish();
      let p = body.children[li] as HTMLElement | undefined;
      if (!p) body.append((p = h("p", {})));
      ci += 2;
      p.textContent = lines[li].slice(0, ci);
      if (ci >= lines[li].length) {
        li++;
        ci = 0;
        window.setTimeout(tick, 380);
      } else window.setTimeout(tick, 22);
    };
    window.setTimeout(tick, 400);
    return card;
  }

  private toggleNotebook(): void {
    const nb = this.playParts.clues;
    if (!nb) return;
    this.setSideTab("notes");
    nb.classList.add("flash");
    window.setTimeout(() => nb.classList.remove("flash"), 900);
    nb.scrollIntoView({ block: "nearest", behavior: settings.reducedMotion ? "auto" : "smooth" });
    nb.focus({ preventScroll: true });
  }

  private setSideTab(id: "lock" | "notes" | "hints" | "chat"): void {
    this.sideTab = id;
    const side = this.playParts.side;
    if (!side) return;
    side.dataset.tab = id;
    side.querySelectorAll<HTMLElement>(".side-tab").forEach((b) => b.classList.toggle("sel", b.dataset.testid === `tab-${id}`));
  }

  private settingsButton(): HTMLButtonElement {
    return h("button", { class: "btn ghost small", testid: "settings", title: T.settings, "aria-label": T.settings, onclick: () => this.openSettings() }, "⚙");
  }

  private openSettings(): void {
    this.closeModal();
    const size = h(
      "div",
      { class: "row", role: "radiogroup", "aria-label": T.textSize },
      ...([1, 1.25, 1.5] as const).map((v) =>
        h("button", { class: `chip${settings.textScale === v ? " sel" : ""}`, role: "radio", "aria-checked": String(settings.textScale === v), testid: `text-${Math.round(v * 100)}`, onclick: () => (updateSettings({ textScale: v }), this.openSettings()) }, `${Math.round(v * 100)}%`),
      ),
    );
    const check = (label: string, on: boolean, set: (b: boolean) => void, testid: string) => {
      const box = h("input", { type: "checkbox", testid });
      box.checked = on;
      box.addEventListener("change", () => set(box.checked));
      return h("label", { class: "set-check" }, box, h("span", {}, label));
    };
    const vol = h("input", { type: "range", min: 0, max: 100, value: Math.round(settings.volume * 100), testid: "volume", "aria-label": T.volume });
    vol.addEventListener("input", () => {
      updateSettings({ volume: Number(vol.value) / 100 });
      audio.setVolume(settings.volume);
    });
    const music = h("input", { type: "range", min: 0, max: 100, value: Math.round(settings.music * 100), testid: "music-volume", "aria-label": "Music" });
    music.addEventListener("input", () => {
      updateSettings({ music: Number(music.value) / 100 });
      audio.setMusic(settings.music);
    });
    const body = h(
      "div",
      { class: "modal-box settings-box", role: "dialog", "aria-modal": "true", "aria-label": T.settings, testid: "settings-modal" },
      h("h3", {}, T.settings),
      h("div", { class: "set-row" }, h("span", {}, T.textSize), size),
      check(T.reducedMotion, settings.reducedMotion, (b) => updateSettings({ reducedMotion: b }), "reduced-motion"),
      check(T.highContrast, settings.highContrast, (b) => updateSettings({ highContrast: b }), "high-contrast"),
      h("div", { class: "set-row" }, h("span", {}, T.volume), vol, this.muteButton()),
      h("div", { class: "set-row" }, h("span", {}, "Music"), music),
      "vibrate" in navigator ? check("Vibrate on clues, wrong codes and unlocks", settings.haptics, (b) => updateSettings({ haptics: b }), "haptics") : null,
      h("div", { class: "row actions" }, h("button", { class: "btn primary", testid: "settings-close", onclick: () => this.closeModal() }, T.close)),
    );
    this.modal = h("div", { class: "modal", onclick: (e) => e.target === this.modal && this.closeModal() }, body);
    this.modal.addEventListener("keydown", (e) => e.key === "Escape" && this.closeModal());
    document.body.append(this.modal);
    body.querySelector<HTMLElement>("button")?.focus();
  }

  /* ---------------- feedback + credits ---------------- */

  private feedbackCtx(roomId?: string): FeedbackContext {
    const room = roomId ?? this.view?.run?.roomId ?? this.view?.result?.roomId;
    return { ...(room ? { roomId: room } : {}), ...(this.lastRun?.runId ? { runId: this.lastRun.runId } : {}) };
  }

  private openFeedback(kind: FeedbackKind, roomId?: string): void {
    this.closeModal();
    const form = feedbackForm(kind, this.feedbackCtx(roomId), (ok) => {
      this.closeModal();
      if (ok) this.toast("Thank you! Your feedback reached the makers. 💛", "good");
    });
    this.modal = h("div", { class: "modal", onclick: (e) => e.target === this.modal && this.closeModal() }, form);
    this.modal.addEventListener("keydown", (e) => {
      e.stopPropagation(); // typing in the form never moves the character
      if (e.key === "Escape") this.closeModal();
    });
    document.body.append(this.modal);
    form.querySelector<HTMLElement>("textarea")?.focus();
  }

  private openCredits(): void {
    this.closeModal();
    const panel = creditsPanel(() => this.closeModal());
    this.modal = h("div", { class: "modal", onclick: (e) => e.target === this.modal && this.closeModal() }, panel);
    this.modal.addEventListener("keydown", (e) => e.key === "Escape" && this.closeModal());
    document.body.append(this.modal);
    panel.querySelector<HTMLElement>("button")?.focus();
  }
}
