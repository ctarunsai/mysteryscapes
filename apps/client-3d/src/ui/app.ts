import {
  ACHIEVEMENTS, achievementById, isSafeChatText, COSMETICS, EMOTES, QUICK_PHRASES, ROLES, ROOMS, ROOM_IDS, HINT_COIN_COST, MAX_PLAYERS, getRoom, colorHex, dailyLabel, SKIN_TONES, HAIR_COLORS, OUTFIT_COLORS, LOOK_PRESETS,
  type ClientView, type Customization, type GameEvent, type ServerMessage, type CosmeticItem, type RoleId,
} from "@mysteryscapes/game-core";
import { h, clear, fmtTime } from "./dom";
import { closeupPanel } from "./closeup";
import { loadPrefs, savePrefs, applyPrefsToDocument, loadAdStats, saveAdStats, canShowInterstitial, LowFpsWatch, type Prefs } from "./prefs";
import { TUTORIAL_STEPS } from "./tutorial-steps";
import { sendFeedback, runSeedHash, FEEDBACK_MAX, type FeedbackKind } from "./feedback";
import { CREATORS, licenseRows, assetRows } from "./credits";
import { shareText, groupCluesByLock, lockoutSecondsFromError, AWARD_NAMES, type ResultExtras } from "./extras";

type ViewResultX = NonNullable<ClientView["result"]> & ResultExtras;
import { Connection, createRoom, roomInfo, seatHeldElsewhere, type NetStatus } from "../net";
import { errors } from "../errors";
import { loadProfile, saveProfile, type LocalProfile } from "../profile";
import { INVITE_CODE } from "../config";
import type { AdManager } from "../ads";
import { Engine, defaultQuality, type Quality } from "../three/engine";
import { Assets, BASE } from "../three/assets";
import { World } from "../three/world";
import type { Interactable } from "../three/rooms";
import { audio } from "../audio";
import { buzz, confetti, juiceSettings } from "../juice";

type Screen = "menu" | "lobby" | "playing" | "results";
type Tab = "clues" | "team" | "chat" | "hints";

const BODY_PREVIEW: Record<string, string> = { classic: "casual-walker", round: "hiker", tall: "dog-walker", tiny: "cyclist" };
const BODY_NAME: Record<string, string> = { classic: "Wren", round: "Hollis", tall: "Margot", tiny: "Pip" };
const isTouch = () => matchMedia("(pointer: coarse)").matches;

/** Shown while a room downloads: short, useful, no spoilers. */
export const LOADING_TIPS = [
  "Tip: every detective holds different clues. Talk it through in chat.",
  "Tip: a spot glows warm when you're close enough to inspect it.",
  "Tip: stuck? Spots holding your clues start to glint gold after a while.",
  "Tip: on a phone, tap the floor to walk there, or use the left thumb pad.",
  "Tip: press F (or the point button) to ping a spot for your team.",
  "Tip: hints cost a token, so share what you found before spending one.",
  "Tip: the notebook (Tab) keeps every clue you've read.",
  "Tip: choppy? Tap the ⚙ quality button and pick low.",
];

export class App {
  private profile: LocalProfile = loadProfile();
  private conn: Connection | null = null;
  private view: ClientView | null = null;
  private clockSkew = 0;
  /** Playtest 1: empty searches in a row, pending glint resync, split-clues tip state. */
  private emptySearches = 0;
  private glintTimer = 0;
  private glintFor = 0;
  private splitTipShownRun = "";
  private splitTip: HTMLElement | null = null;
  private splitTipWait = 0;
  private rateDraft = { key: "", stars: 0, note: "" };
  private lastClueLock = "";
  private screen: Screen | null = null;
  private root: HTMLElement;
  private toastBox = h("div", { class: "toasts", testid: "toasts" });
  private statusBadge = h("div", { class: "net-status", testid: "net-status" });
  /** Reliability: one friendly banner for connection / graphics / room-availability problems (never silent). */
  private banner = h("div", { class: "banner hidden", testid: "banner", role: "status" });
  private bannerKind = "";
  private waitTimer = 0;
  private chatLog = h("div", { class: "chat-log", testid: "chat-log" });
  private chatInput = h("input", { class: "chat-input", testid: "chat-input", placeholder: "Say something…", maxlength: 200 });
  private chatPanel: HTMLElement;
  private modal: HTMLElement | null = null;
  private timerHandle = 0;
  // 3D
  private canvas: HTMLCanvasElement | null = null;
  private engine: Engine | null = null;
  private assets: Assets | null = null;
  private world: World | null = null;
  private loadedRun = "";
  private play: Record<string, HTMLElement> = {};
  private tab: Tab = "clues";
  private drawerOpen = false;
  private closeup: { it: Interactable; found: string[] | null; sig: string } | null = null;
  private solvedDevices = new Set<string>();
  private lastPuzzleObject: string | null = null;
  private introSeen = "";
  private unread = 0;
  private prefs: Prefs = loadPrefs();
  private lowFps = new LowFpsWatch(30, 3);
  private fpsHandle = 0;
  private lockUntil = 0; // A4: local mirror of the server's wrong-guess lockout
  private tutorialStep = -1;
  /** Round 2: players muted on this device, safe-chat bar, people row, achievements from the last escape. */
  private mutedIds = new Set<string>();
  private chatModeBar = h("div", { class: "chat-mode", testid: "chat-mode-bar" });
  private chatPeople = h("div", { class: "chat-people", testid: "chat-people" });
  private newAchievements: string[] = [];

  constructor(mount: HTMLElement, private ads: AdManager) {
    const qp = new URLSearchParams(location.search).get("quality");
    if (qp === "low" || qp === "medium" || qp === "high") localStorage.setItem("mysteryscapes3d.quality", qp);
    applyPrefsToDocument(this.prefs);
    juiceSettings.reducedMotion = this.prefs.reducedMotion;
    juiceSettings.haptics = this.prefs.haptics;
    audio.setVolume(this.prefs.volume);
    audio.setMusic(this.prefs.music);
    this.chatLog.setAttribute("aria-live", "polite");
    this.chatLog.setAttribute("role", "log");
    this.toastBox.setAttribute("aria-live", "polite");
    this.root = h("div", { class: "app" });
    mount.append(this.root, this.toastBox, this.statusBadge, this.banner);
    errors.context = () => ({ phase: this.view?.phase ?? this.screen ?? "menu", roomId: this.view?.run?.roomId });
    this.chatInput.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") this.sendChat();
      if (e.key === "Escape") this.chatInput.blur();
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
    ads.onAdStart = () => document.body.classList.add("ad-playing");
    ads.onAdEnd = () => document.body.classList.remove("ad-playing");
    window.addEventListener("keydown", (e) => this.onGlobalKey(e));
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- getters on the debug hook need the instance
    const app = this;
    (window as unknown as { __ms3d: unknown }).__ms3d = {
      get view() {
        return app.view;
      },
      get world() {
        return app.world?.debugState() ?? null;
      },
      teleportTo: (id: string) => app.world?.teleportTo(id) ?? false,
      inspect: (id: string) => {
        const it = app.world?.room?.interactables.get(id);
        if (it) app.openCloseup(it);
        return !!it;
      },
      closeCloseup: () => app.closeCloseup(),
      /** Camera-follow test: simulate holding keys / the joystick for some seconds of game time. */
      hold: (keys: string[], joystick: { x: number; y: number } | null, seconds: number) => app.world?.debugHold(keys, joystick, seconds),
      /** Reliability tests: simulate a GPU reset; read what the error reporter sent. */
      loseContext: (ms?: number) => app.engine?.simulateContextLoss(ms) ?? false,
      get errorLog() {
        return errors.log;
      },
      get banner() {
        return app.bannerKind;
      },
      setQuality: (q: Quality) => app.setQuality(q),
      drop: () => app.conn?.dropForTest(),
      abandon: () => app.send({ type: "abandon" }),
      get prefs() {
        return app.prefs;
      },
      setPrefs: (p: Partial<Prefs>) => app.updatePrefs(p),
      tutorial: () => app.startTutorial(true),
      tutorialStep: () => app.tutorialStep,
      adLog: ads.log,
      /** Debug: average luminance of a direct (no post) render, to detect black frames in headless runs. */
      probe: () => {
        const e = app.engine;
        if (!e) return null;
        const out: Record<string, number> = {};
        const gl = e.renderer.getContext();
        const px = new Uint8Array(4);
        e.renderer.render(e.scene, e.camera);
        for (const [k, x, y] of [["c", 0.5, 0.5], ["l", 0.25, 0.5], ["b", 0.5, 0.2]] as const) {
          gl.readPixels(Math.floor(gl.drawingBufferWidth * x), Math.floor(gl.drawingBufferHeight * y), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          out[k] = px[0] + px[1] + px[2];
        }
        return out;
      },
    };
    // keep the classic hook name too, so shared e2e helpers work
    (window as unknown as { __mysteryscapes: unknown }).__mysteryscapes = (window as unknown as { __ms3d: unknown }).__ms3d;
    const seat = Connection.savedSeat();
    if (seat) void this.joinRoom(seat.roomCode, true);
    else this.showMenu();
  }

  /* ---------------- networking ---------------- */
  private send(m: Parameters<Connection["send"]>[0]): void {
    if (!this.conn?.send(m)) this.toast("Not connected – retrying…", "warn");
  }

  private async joinRoom(code: string, resuming = false): Promise<void> {
    code = code.toUpperCase().trim();
    if (!/^[A-Z0-9]{5}$/.test(code)) return this.toast("Room codes have 5 letters/numbers", "warn");
    window.clearTimeout(this.waitTimer);
    let info;
    try {
      info = await roomInfo(code);
    } catch {
      this.showBanner("offline", "Can't reach the game server. Check your internet and try again.", [["Try again", () => void this.joinRoom(code, resuming)]]);
      return;
    }
    const seat = Connection.savedSeat();
    const mySeat = seat?.roomCode === code ? seat : null;
    if (!info.exists) {
      Connection.clearSeat();
      if (resuming) return this.showMenu();
      this.showMenu();
      this.showBanner("gone", `Case ${code} has closed (rooms close a while after everyone leaves). Open a new case and share its invite link.`, [["OK", () => this.hideBanner()]]);
      return;
    }
    if (!mySeat && info.phase === "lobby" && (info.players ?? 0) >= MAX_PLAYERS) {
      this.showMenu();
      this.showBanner("full", `Case ${code} is full (${MAX_PLAYERS} detectives). Ask them to finish, or open a new case.`, [["OK", () => this.hideBanner()]]);
      return;
    }
    // a duplicated tab carries this tab's seat token: join as a new player instead of kicking the original tab off
    if (mySeat && (await seatHeldElsewhere(mySeat.playerId))) Connection.clearSeat();
    this.hideBanner();
    this.conn?.close();
    const conn = new Connection(code, () => ({ type: "hello", profileId: this.profile.profileId, customization: this.profile.customization }));
    this.conn = conn;
    conn.onMessage = (m) => this.onMessage(m);
    conn.onStatus = (s) => this.onStatus(s);
    conn.onTrouble = (t) => errors.report("ws", `reconnect failing (attempt ${t.attempts}, close code ${t.code})`);
    conn.open();
    history.replaceState(null, "", `?room=${code}`);
  }

  /** Late joiner: a run is in progress. Wait (politely) and join as soon as the room is back in its lobby. */
  private waitForLobby(code: string): void {
    this.showBanner("waiting", `A case is in progress in room ${code}. You'll join automatically when they're back in the lobby.`, [["Stop waiting", () => {
      window.clearTimeout(this.waitTimer);
      this.hideBanner();
    }]]);
    const poll = async () => {
      if (this.bannerKind !== "waiting") return;
      const info = await roomInfo(code).catch(() => null);
      if (this.bannerKind !== "waiting") return;
      if (info && !info.exists) {
        this.showBanner("gone", `Case ${code} has closed. Open a new case and share its invite link.`, [["OK", () => this.hideBanner()]]);
        return;
      }
      if (info?.phase === "lobby" && (info.players ?? 0) < MAX_PLAYERS) return void this.joinRoom(code);
      this.waitTimer = window.setTimeout(poll, 5000);
    };
    this.waitTimer = window.setTimeout(poll, 5000);
  }

  private showBanner(kind: string, text: string, actions: [string, () => void][] = [], spinner = false): void {
    this.bannerKind = kind;
    this.banner.className = `banner ${kind}`;
    this.banner.dataset.kind = kind;
    this.banner.replaceChildren(
      ...(spinner ? [h("span", { class: "spin", "aria-hidden": "true" })] : []),
      h("span", { class: "banner-text" }, text),
      ...actions.map(([label, fn], i) => h("button", { class: "btn small", testid: `banner-action-${i}`, onclick: fn }, label)),
    );
  }

  private hideBanner(kind?: string): void {
    if (kind && this.bannerKind !== kind) return;
    this.bannerKind = "";
    this.banner.className = "banner hidden";
    this.banner.dataset.kind = "";
    this.banner.replaceChildren();
  }

  private onStatus(s: NetStatus): void {
    this.statusBadge.textContent = s === "connecting" ? "Connecting…" : "";
    this.statusBadge.className = `net-status ${s}`;
    const conn = this.conn;
    if (s === "online") {
      this.hideBanner("reconnecting");
      this.hideBanner("closed");
      this.hideBanner("othertab");
    } else if (s === "reconnecting") {
      this.showBanner("reconnecting", "Reconnecting… your seat and clues are saved.", [], true);
    } else if (s === "closed" && conn && this.view) {
      const code = this.view.roomCode;
      if (conn.lastCloseCode === 4001) this.showBanner("othertab", "This case is open in another tab or window.", [["Play here", () => void this.joinRoom(code)]]);
      else if (conn.lastCloseCode === 4005 || conn.lastCloseCode === 4006) this.hideBanner();
      else if (conn.lastCloseCode !== 4003) this.showBanner("closed", "Disconnected from the case.", [["Rejoin", () => void this.joinRoom(code)]]);
    }
  }

  private onMessage(m: ServerMessage): void {
    if (m.type === "error") {
      // pose / inspecting chatter can be dropped during transitions; don't toast those
      if (/pose/i.test(m.message)) return;
      const lock = lockoutSecondsFromError(m.message);
      if (lock) {
        this.lockUntil = Date.now() + lock * 1000;
        this.refreshCloseup(true);
      }
      // join problems get the friendlier banner below instead of a toast
      if (!(m.code === "join_failed" && /in progress|full/i.test(m.message))) this.toast(m.message, "warn");
      if (m.code === "join_failed") {
        const code = this.conn?.roomCode ?? "";
        Connection.clearSeat();
        this.conn?.close();
        this.conn = null;
        this.showMenu();
        if (/in progress/i.test(m.message) && code) this.waitForLobby(code);
        else if (/full/i.test(m.message)) this.showBanner("full", `That case is full (${MAX_PLAYERS} detectives). Open a new case, or try again when someone leaves.`, [["OK", () => this.hideBanner()]]);
      }
      return;
    }
    if (m.type === "event") return this.onEvent(m.event);
    if (m.type === "state") {
      const prev = this.view;
      this.view = m.view;
      this.clockSkew = m.view.serverNow - Date.now();
      if (m.view.wallet) {
        this.profile.unlockedCache = m.view.wallet.unlocked;
        saveProfile(this.profile);
        if (m.view.wallet.tutorialDone && !this.prefs.tutorialDone) this.updatePrefs({ tutorialDone: true });
      }
      this.ads.setGameplay(m.view.phase === "playing");
      if (prev?.phase === "playing" && m.view.phase === "results") {
        const st = loadAdStats();
        st.roomsFinished += 1;
        saveAdStats(st);
      }
      if (prev?.phase === "results" && m.view.phase === "lobby") {
        // A10 pacing guard: never in the first two rooms, at most one per 5 minutes
        const st = loadAdStats();
        if (canShowInterstitial(st, Date.now())) {
          void this.ads.interstitial("between_rooms").then((shown) => {
            if (shown) saveAdStats({ ...loadAdStats(), lastInterstitialAt: Date.now() });
          });
        } else this.ads.log.push(`interstitial between_rooms: paced (rooms=${st.roomsFinished})`);
      }
      this.render();
    }
  }

  private name(id: string): string {
    return this.view?.players.find((p) => p.id === id)?.customization.name ?? "Someone";
  }

  private onEvent(e: GameEvent): void {
    if (e.e === "lockout") {
      this.lockUntil = e.until - this.clockSkew;
      this.refreshCloseup(true);
      return;
    }
    switch (e.e) {
      case "pose3d":
        this.world?.onRemotePose(e.playerId, e.pose);
        return;
      case "inspecting":
        this.world?.onRemoteInspecting(e.playerId, e.objectId);
        return;
      case "chat":
        if (this.view && !this.view.chat.some((c) => c.id === e.entry.id)) {
          this.view.chat = [...this.view.chat.slice(-49), e.entry];
          this.renderChat(this.view);
          if (e.entry.playerId !== this.view.you) {
            this.world?.emote(e.entry.playerId, e.entry.text.length > 60 ? e.entry.text.slice(0, 57) + "…" : e.entry.text);
            if (this.screen === "playing" && !(this.drawerOpen && this.tab === "chat")) {
              this.unread++;
              this.renderTabs();
            }
          }
        }
        return;
      case "emote":
        this.world?.emote(e.playerId, e.emote);
        if (this.screen !== "playing") this.toast(`${this.name(e.playerId)} ${e.emote}`);
        return;
      case "ping": {
        const color = colorHex(this.view?.players.find((p) => p.id === e.playerId)?.customization.color ?? "sky");
        this.world?.ping(e.objectId, color);
        const label = this.world?.room?.interactables.get(e.objectId)?.label ?? e.objectId;
        this.toast(`${this.name(e.playerId)} points at the ${label}`);
        return;
      }
      case "inspect": {
        if (e.playerId !== this.view?.you) return;
        if (this.closeup?.it.id === e.objectId) {
          this.closeup.found = e.found;
          this.refreshCloseup(true);
        }
        if (!e.found.length && this.world?.room?.interactables.get(e.objectId)?.kind === "hiding") {
          this.emptySearches++;
          if (this.emptySearches >= 3) this.showSplitTip(true);
        }
        if (e.found.length) {
          this.emptySearches = 0;
          audio.sparkle();
          buzz("clue");
        }
        if (e.found.length) this.toast(`You found ${e.found.length === 1 ? "a clue" : e.found.length + " clues"}! Only you can see ${e.found.length === 1 ? "it" : "them"}.`, "good");
        return;
      }
      case "guess":
        if (e.correct) {
          audio.unlock();
          buzz("unlock");
          this.toast(`${this.name(e.playerId)} cracked it!`, "good");
        } else {
          audio.wrong();
          buzz("wrong");
          this.toast(`${this.name(e.playerId)} tried a wrong answer (+15s)`, "warn");
          if (e.playerId === this.view?.you) this.play.closeupLayer?.querySelector(".closeup")?.animate([{ transform: "translateX(0)" }, { transform: "translateX(-10px)" }, { transform: "translateX(10px)" }, { transform: "translateX(0)" }], { duration: 300 });
        }
        return;
      case "hint":
        this.toast(`Hint: ${e.text}`, "info");
        return;
      case "advance":
        return;
      case "escaped":
        audio.fanfare();
        buzz("escape");
        confetti(document.body);
        this.newAchievements = [];
        this.toast("You escaped! 🎉", "good");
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
        this.toast(e.ok ? "Unlocked! Equip it in Customise." : `Purchase failed: ${e.error}`, e.ok ? "good" : "warn");
        return;
      case "bonus":
        this.toast(`+${e.coins} bonus coins!`, "good");
        return;
    }
  }

  private sendChat(): void {
    const t = this.chatInput.value.trim();
    if (!t) return;
    if (this.view?.chatMode === "safe" && !isSafeChatText(t, this.view.run?.roomId ?? null)) {
      this.toast("Safe chat is on: use game words, numbers, letters or the quick phrases.", "warn");
      return;
    }
    this.send({ type: "chat", text: t });
    this.chatInput.value = "";
  }

  private onGlobalKey(e: KeyboardEvent): void {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
    if (e.key === "Escape") {
      if (this.modal) this.closeModal();
      else if (this.closeup) this.closeCloseup();
      else if (this.play.intro?.isConnected) this.play.intro.remove();
      return;
    }
    if (this.closeup && !this.modal && this.prefs.toggleInteract && e.key.toLowerCase() === "e" && !e.repeat) {
      e.preventDefault();
      this.closeCloseup();
      return;
    }
    if (this.screen !== "playing" || this.closeup) return;
    const k = e.key.toLowerCase();
    if (k === "tab" || k === "n") {
      e.preventDefault();
      this.toggleDrawer();
    } else if (k === "enter") {
      e.preventDefault();
      this.toggleDrawer(true, "chat");
      this.chatInput.focus();
    } else if (k === "h") this.openHintModal();
    else if (k === "f") {
      const it = this.currentPrompt;
      if (it) this.send({ type: "ping", objectId: it.id });
    } else if (/^[1-6]$/.test(k)) {
      const em = EMOTES[Number(k) - 1];
      if (em) this.send({ type: "emote", emote: em });
    }
  }

  /* ---------------- shared rendering ---------------- */
  private toast(text: string, kind: "info" | "good" | "warn" = "info"): void {
    const t = h("div", { class: `toast ${kind}` }, text);
    this.toastBox.append(t);
    while (this.toastBox.children.length > 4) this.toastBox.firstChild?.remove();
    setTimeout(() => t.remove(), kind === "info" && text.startsWith("Hint") ? 9000 : 4200);
  }

  private setScreen(s: Screen): boolean {
    if (this.screen === s) return false;
    this.screen = s;
    clear(this.root);
    this.root.className = `app screen-${s}`;
    document.body.dataset.screen = s;
    if (s !== "playing") this.teardownWorld();
    return true;
  }

  private teardownWorld(): void {
    window.clearInterval(this.timerHandle);
    window.clearInterval(this.fpsHandle);
    this.tutorialStep = -1;
    this.closeup = null;
    audio.setAmbience(null);
    this.world?.dispose();
    this.world = null;
    this.loadedRun = "";
    this.play = {};
    this.closeModal();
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
    this.chatLog.replaceChildren(...v.chat.filter((c) => !this.mutedIds.has(c.playerId)).map((c) => h("div", { class: `chat-line${c.quick ? " quick" : ""}` }, h("b", { style: `color:${color(c.playerId)}` }, c.name + ": "), c.text)));
    if (atBottom) this.chatLog.scrollTop = this.chatLog.scrollHeight;
  }

  /** Safe-chat toggle (host) or badge (others), and the people row with mute / report / remove. */
  private paintChatSafety(v: ClientView): void {
    const safe = v.chatMode === "safe";
    const isHost = v.hostId === v.you;
    this.chatInput.placeholder = safe ? "Safe chat: game words, numbers, quick phrases" : "Say something…";
    const sig = `${safe}|${isHost}`;
    if (this.chatModeBar.dataset.sig !== sig) {
      this.chatModeBar.dataset.sig = sig;
      this.chatModeBar.replaceChildren(
        h("span", { class: `badge${safe ? "" : " off"}`, testid: "chat-mode-badge" }, safe ? "🛡 Safe chat on" : "Filtered chat"),
        ...(isHost ? [h("button", { class: "btn ghost small", testid: "chat-mode", "aria-pressed": String(safe), onclick: () => this.send({ type: "set_chat_mode", mode: safe ? "filtered" : "safe" }) }, safe ? "Allow typed chat" : "Turn on Safe chat")] : []),
      );
    }
    const others = v.players.filter((p) => p.id !== v.you);
    const psig = others.map((p) => `${p.id}:${p.customization.name}:${this.mutedIds.has(p.id)}`).join(",") + `|${isHost}`;
    if (this.chatPeople.dataset.sig === psig) return;
    this.chatPeople.dataset.sig = psig;
    this.chatPeople.replaceChildren(...others.map((p) => h("button", { class: `chip small${this.mutedIds.has(p.id) ? " muted-p" : ""}`, testid: `people-${p.customization.name}`, onclick: () => this.openPlayerActions(p.id) }, `⋯ ${p.customization.name}`)));
  }

  private openPlayerActions(playerId: string): void {
    const v = this.view;
    const p = v?.players.find((x) => x.id === playerId);
    if (!v || !p) return;
    this.closeModal();
    const isHost = v.hostId === v.you;
    const muted = this.mutedIds.has(playerId);
    const reasons = ["Rude or mean", "Sharing personal info", "Spam", "Cheating", "Other"];
    const box = h(
      "div",
      { class: "modal-box pa-box", testid: "player-actions" },
      h("h3", {}, p.customization.name),
      h("p", { class: "muted small" }, "Mute hides their chat on this device only. Reports go privately to the developers with the last few chat lines."),
      h("div", { class: "row" },
        h("button", { class: "btn", testid: "pa-mute", onclick: () => { if (muted) this.mutedIds.delete(playerId); else this.mutedIds.add(playerId); this.closeModal(); this.renderChat(v); } }, muted ? "🔊 Unmute chat" : "🔇 Mute chat"),
        ...(isHost ? [h("button", { class: "btn danger", testid: "pa-kick", onclick: () => { if (!window.confirm(`Remove ${p.customization.name} from this room? They won't be able to rejoin it.`)) return; this.send({ type: "kick", playerId }); this.closeModal(); } }, "Remove from room")] : []),
      ),
      h("h4", {}, "Report"),
      h("div", { class: "reasons" }, ...reasons.map((r, i) => h("button", { class: "chip", testid: `pa-report-${i}`, onclick: () => { this.send({ type: "report", playerId, reason: r }); this.closeModal(); } }, r))),
      h("div", { class: "row" }, h("button", { class: "btn primary", testid: "pa-close", onclick: () => this.closeModal() }, "Close")),
    );
    this.modal = h("div", { class: "modal", role: "dialog", "aria-modal": "true", onclick: (e: Event) => e.target === this.modal && this.closeModal() }, box);
    document.body.append(this.modal);
    box.querySelector<HTMLElement>("button")?.focus();
  }

  private openAchievements(): void {
    const w = this.view?.wallet;
    this.closeModal();
    const got = new Set(w?.achievements ?? []);
    const box = h(
      "div",
      { class: "modal-box", testid: "achievements-modal" },
      h("h3", {}, `Achievements (${got.size}/${ACHIEVEMENTS.length})`),
      w?.streak ? h("p", {}, h("span", { class: "streak" }, `🔥 ${w.streak.count}-day streak`), ` · best ${w.streak.best}`) : h("p", { class: "muted" }, "Escape a room today to start a daily streak."),
      h("div", { class: "ach-grid" }, ...ACHIEVEMENTS.map((a) => h("div", { class: `ach${got.has(a.id) ? "" : " locked"}`, testid: `ach-${a.id}` }, h("span", { class: "ico" }, a.icon), h("span", {}, h("b", {}, a.name), h("small", {}, a.desc))))),
      h("div", { class: "row" }, h("button", { class: "btn primary", testid: "achievements-close", onclick: () => this.closeModal() }, "Close")),
    );
    this.modal = h("div", { class: "modal", role: "dialog", "aria-modal": "true", onclick: (e: Event) => e.target === this.modal && this.closeModal() }, box);
    document.body.append(this.modal);
    box.querySelector<HTMLElement>("button")?.focus();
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
        h("header", { class: "hero" }, h("div", { class: "eyebrow" }, "A cooperative mystery for 2–4 detectives"), h("h1", {}, "Mysteryscapes"), h("p", {}, "Walk into rooms full of secrets with friends anywhere in the world. Everyone finds different clues — only together can you open the last lock.")),
        h(
          "div",
          { class: "menu-grid" },
          h("section", { class: "panel" }, h("h2", {}, "Your detective"), this.customizer((c) => {
            this.profile.customization = c;
            saveProfile(this.profile);
          }, this.profile.unlockedCache)),
          h(
            "section",
            { class: "panel play-box" },
            h("h2", {}, "Play"),
            createBtn,
            h("div", { class: "or" }, "or join friends"),
            h("div", { class: "row" }, codeInput, h("button", { class: "btn big", testid: "join-room", onclick: () => void this.joinRoom(codeInput.value) }, "Join")),
            h("ul", { class: "how" },
              h("li", {}, h("b", {}, "Walk"), " with WASD / arrows (Shift to hurry), drag to look around."),
              h("li", {}, h("b", {}, "Press E"), " near anything that glints to inspect it up close."),
              h("li", {}, "Some clues appear only to ", h("i", {}, "you"), " — tell your team in chat."),
              h("li", {}, "Open every lock to escape. Faster escapes earn more stars."),
            ),
            h("p", { class: "muted small" }, "Prefer the classic top-down board? It shares rooms with this one."),
          ),
        ),
        h(
          "footer",
          { class: "menu-foot" },
          h("p", { class: "creators", testid: "creators" }, CREATORS),
          h(
            "div",
            { class: "row foot-links" },
            h("button", { class: "btn ghost small", testid: "open-credits", onclick: () => this.openCredits() }, "Credits"),
            h("button", { class: "btn ghost small", testid: "open-feedback", onclick: () => this.openFeedback("idea") }, "Send feedback"),
            h("button", { class: "btn ghost small", testid: "open-bug", onclick: () => this.openFeedback("bug") }, "Report a bug"),
          ),
        ),
      ),
    );
  }

  private customizer(onChange: (c: Customization) => void, unlocked: string[], role?: RoleId): HTMLElement {
    const c = { ...this.profile.customization };
    const preview = h("div", { class: "preview" });
    const box = h("div", { class: "customizer" });
    const owns = (it: CosmeticItem) => it.cost === 0 || unlocked.includes(it.id);
    const opts = h("div", { class: "opts" });
    const draw = () => {
      preview.replaceChildren(
        h("img", { src: `${BASE}assets/images/characters/${BODY_PREVIEW[c.body] ?? "casual-walker"}.webp`, alt: "character", draggable: "false" }),
        h("span", { class: "ring", style: `--pc:${colorHex(c.color)}` }),
      );
      clear(opts);
      for (const slot of ["color", "body", "hat"] as const) {
        const row = h("div", { class: "opt-row" }, h("span", { class: "opt-label" }, slot === "body" ? "character" : slot));
        for (const it of COSMETICS.filter((x) => x.slot === slot)) {
          const selected = (c as unknown as Record<string, string>)[slot] === it.value;
          const label = slot === "body" ? (BODY_NAME[it.value] ?? it.name) : it.name;
          const b = h(
            "button",
            { class: `opt${selected ? " sel" : ""}${owns(it) ? "" : " locked"}`, testid: `opt-${slot}-${it.value}`, title: owns(it) ? label : `${label} – unlock for ${it.cost} coins in the shop`, disabled: !owns(it) },
            slot === "color" ? h("span", { class: "swatch", style: `background:${colorHex(it.value)}` }) : label,
            owns(it) ? null : ` 🔒${it.cost}`,
          );
          b.addEventListener("click", () => {
            (c as unknown as Record<string, string>)[slot] = it.value;
            onChange({ ...c });
            draw();
          });
          row.append(b);
        }
        opts.append(row);
      }
      // 3D look: skin / hair / outfit colours (free) + quick-look presets for your role
      const looks = [["skin", "skin", SKIN_TONES], ["hair", "hair", HAIR_COLORS], ["outfit", "outfit", OUTFIT_COLORS]] as const;
      for (const [slot, label, list] of looks) {
        const row = h("div", { class: "opt-row" }, h("span", { class: "opt-label" }, label));
        const def = h("button", { class: `opt${c[slot] ? "" : " sel"}`, testid: `opt-${slot}-default`, title: "The character's own look" }, "Original");
        def.addEventListener("click", () => {
          delete c[slot];
          onChange({ ...c });
          draw();
        });
        row.append(def);
        for (const it of list) {
          const b = h("button", { class: `opt${c[slot] === it.id ? " sel" : ""}`, testid: `opt-${slot}-${it.id}`, title: it.name, "aria-label": `${label} ${it.name}` }, h("span", { class: "swatch", style: `background:${it.hex}` }));
          b.addEventListener("click", () => {
            c[slot] = it.id;
            onChange({ ...c });
            draw();
          });
          row.append(b);
        }
        opts.append(row);
      }
      if (role && LOOK_PRESETS[role]) {
        const row = h("div", { class: "opt-row presets" }, h("span", { class: "opt-label" }, "quick looks"));
        for (const p of LOOK_PRESETS[role]) {
          const on = c.body === p.body && c.hat === p.hat && c.skin === p.skin && c.hair === p.hair && c.outfit === p.outfit;
          const b = h(
            "button",
            { class: `opt preset${on ? " sel" : ""}`, testid: `preset-${p.id}`, title: p.name },
            h("span", { class: "swatch", style: `background:${SKIN_TONES.find((x) => x.id === p.skin)?.hex}` }),
            h("span", { class: "swatch", style: `background:${OUTFIT_COLORS.find((x) => x.id === p.outfit)?.hex}` }),
            ` ${p.name}`,
          );
          b.addEventListener("click", () => {
            Object.assign(c, { body: p.body, hat: p.hat, skin: p.skin, hair: p.hair, outfit: p.outfit });
            onChange({ ...c });
            draw();
          });
          row.append(b);
        }
        opts.append(row);
      }
    };
    const name = h("input", { class: "name-input", testid: "name-input", value: c.name, maxlength: 16, placeholder: "Your name" });
    name.addEventListener("change", () => {
      c.name = name.value.trim().slice(0, 16) || "Player";
      onChange({ ...c });
      draw();
    });
    box.append(h("div", { class: "row" }, preview, h("div", { class: "grow" }, h("label", {}, "Name"), name)), opts);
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
          { class: `player-card${p.ready ? " ready" : ""}${p.connected ? "" : " offline"}`, testid: "player-card", style: `--pc:${colorHex(p.customization.color)}` },
          h("img", { src: `${BASE}assets/images/characters/${BODY_PREVIEW[p.customization.body] ?? "casual-walker"}.webp`, alt: "" }),
          h("div", { class: "pname" }, p.customization.name, p.isHost ? " 👑" : "", p.id === v.you ? " (you)" : ""),
          h("div", { class: "prole" }, ROLES.find((r) => r.id === p.role)?.name ?? p.role),
          h("div", { class: "pready" }, !p.connected ? "💤 reconnecting…" : p.away ? "💤 away" : p.ready ? "✔ Ready" : "Not ready"),
        ),
      ),
      ...Array.from({ length: MAX_PLAYERS - v.players.length }, () => h("div", { class: "player-card empty" }, "Waiting for a friend…")),
    );
    const roles = h(
      "div",
      { class: "roles" },
      ...ROLES.map((r) => {
        const takenBy = v.players.find((p) => p.role === r.id && p.id !== v.you);
        return h(
          "button",
          { class: `role${me?.role === r.id ? " sel" : ""}`, testid: `role-${r.id}`, disabled: !!takenBy, title: r.blurb, onclick: () => this.send({ type: "select_role", role: r.id }) },
          h("b", {}, r.name),
          h("small", {}, takenBy ? `taken by ${takenBy.customization.name}` : r.blurb),
        );
      }),
    );
    const roomPick = h(
      "div",
      { class: "room-pick" },
      ...[...(v.daily ? (["daily"] as const) : []), ...ROOM_IDS, "random" as const].map((id) =>
        h(
          "button",
          { class: `room-opt room-${id}${v.selectedRoom === id ? " sel" : ""}`, testid: `room-select-${id}`, disabled: !isHost, onclick: () => this.send({ type: "select_room", roomId: id }) },
          h("b", {}, id === "daily" ? `📅 Daily Case · ${dailyLabel(v.daily!.key)}` : id === "random" ? "Surprise me" : ROOMS[id].name),
          h("small", {}, id === "daily" ? `Today's shared case: ${ROOMS[v.daily!.roomId].name}. Same puzzle for every team your size.` : id === "random" ? "Random room" : ROOMS[id].tagline),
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
          h("div", {}, h("div", { class: "muted" }, "Case file"), h("div", { class: "room-code big-code", testid: "room-code", "aria-label": `Room code ${v.roomCode.split("").join(" ")}` }, v.roomCode)),
          h(
            "div",
            { class: "invite" },
            h("input", { readonly: true, value: invite, testid: "invite-link", "aria-label": "Invite link" }),
            typeof navigator.share === "function"
              ? h("button", { class: "btn primary", testid: "share-invite", onclick: () => void navigator.share({ title: "Mysteryscapes", text: `Join my Mysteryscapes case (code ${v.roomCode})`, url: invite }).catch(() => undefined) }, "📨 Invite friends")
              : "",
            h("button", { class: "btn", testid: "copy-invite", onclick: () => void navigator.clipboard?.writeText(invite).then(() => this.toast("Invite link copied", "good"), () => this.toast(`Code: ${v.roomCode}`, "info")) }, "Copy invite"),
          ),
          h("div", { class: "wallet", testid: "wallet-coins" }, `🪙 ${v.wallet?.coins ?? 0}`),
          h("button", { class: "btn ghost small", testid: "achievements", title: "Achievements and daily streak", onclick: () => this.openAchievements() }, v.wallet?.streak?.count ? h("span", { class: "streak", testid: "streak" }, `🔥 ${v.wallet.streak.count}`) : "🏅", ` ${(v.wallet?.achievements ?? []).length}/${ACHIEVEMENTS.length}`),
          h("button", { class: "btn ghost", testid: "leave", onclick: () => this.leave() }, "Leave"),
        ),
        h("p", { class: "muted" }, v.roomsCompleted ? `Rooms escaped together: ${v.roomsCompleted}. Pick the next one!` : "Share the code. 2–4 players. Everyone picks a role and readies up."),
        players,
        h(
          "div",
          { class: "lobby-grid" },
          h(
            "section",
            { class: "panel" },
            h("h3", {}, "Your role"),
            roles,
            h("h3", {}, "Room ", isHost ? "(you're the host)" : "(host picks)"),
            roomPick,
            h(
              "div",
              { class: "row actions" },
              h("button", { class: `btn big${me?.ready ? "" : " primary"}`, testid: "ready", onclick: () => this.send({ type: "set_ready", ready: !me?.ready }) }, me?.ready ? "Not ready" : "I'm ready"),
              isHost ? h("button", { class: "btn big primary", testid: "start", disabled: !allReady, onclick: () => this.send({ type: "start" }) }, allReady ? "Start!" : "Waiting for everyone…") : null,
            ),
          ),
          h(
            "section",
            { class: "panel" },
            h("h3", {}, "Customise"),
            this.customizer((c) => {
              this.profile.customization = c;
              saveProfile(this.profile);
              this.send({ type: "set_customization", customization: c });
            }, v.wallet?.unlocked ?? [], v.players.find((p) => p.id === v.you)?.role ?? undefined),
            h("h3", {}, "Shop"),
            this.shop(v),
          ),
          this.chatPanel,
        ),
      ),
    );
  }

  private shop(v: ClientView): HTMLElement {
    const items = COSMETICS.filter((c) => c.cost > 0);
    return h(
      "div",
      { class: "shop", testid: "shop" },
      ...items.map((it) => {
        const owned = v.wallet?.unlocked.includes(it.id);
        const afford = (v.wallet?.coins ?? 0) >= it.cost;
        return h(
          "button",
          { class: `shop-item${owned ? " owned" : ""}`, testid: `buy-${it.id.replace(":", "-")}`, disabled: owned || !afford, onclick: () => this.send({ type: "buy", itemId: it.id }) },
          `${it.slot === "body" ? (BODY_NAME[it.value] ?? it.name) : it.name} (${it.slot === "body" ? "character" : it.slot})`,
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

  /* ---------------- playing (3D) ---------------- */
  private ensureEngine(): Engine {
    if (!this.engine) {
      this.canvas = h("canvas", { class: "gl", testid: "gl" });
      this.engine = new Engine(this.canvas, defaultQuality());
      this.assets = new Assets(this.engine.renderer);
      this.engine.onFrameError = (err) => errors.report("render", err);
      let lostTimer = 0;
      this.engine.onContextLost = () => {
        errors.report("webgl", "WebGL context lost");
        this.showBanner("gl-lost", "Graphics paused while your device resets them. Restoring…", [], true);
        // some devices never give the context back: offer a reload (the seat survives it, sessionStorage)
        lostTimer = window.setTimeout(() => this.showBanner("gl-lost", "Graphics stopped on this device. Reloading brings you straight back to your seat.", [["Reload", () => location.reload()]]), 8000);
      };
      this.engine.onContextRestored = () => {
        window.clearTimeout(lostTimer);
        this.hideBanner("gl-lost");
        // rebuild the room on the fresh context (cached models/textures are re-uploaded)
        if (this.view?.phase === "playing") {
          this.loadedRun = "";
          this.render();
        }
      };
      window.addEventListener("resize", () => this.engine?.resize());
    }
    return this.engine;
  }

  private setQuality(q: Quality): void {
    if (!this.engine) return;
    this.engine.applyQuality(q);
    localStorage.setItem("mysteryscapes3d.quality", q);
    this.renderHud();
  }

  private get currentPrompt(): Interactable | null {
    return (this.play.prompt as HTMLElement & { it?: Interactable | null })?.it ?? null;
  }

  private renderPlaying(v: ClientView): void {
    const run = v.run!;
    if (this.setScreen("playing") || this.loadedRun !== run.runId) this.buildPlay(v);
    // device solved tracking (advance happened when the current device changes)
    const curObj = run.current?.objectId ?? null;
    if (this.lastPuzzleObject && this.lastPuzzleObject !== curObj) {
      this.solvedDevices.add(this.lastPuzzleObject);
      if (this.closeup?.it.id === this.lastPuzzleObject) {
        const it = this.closeup.it;
        this.toast(`${it.label}: click! It's open.`, "good");
        setTimeout(() => this.closeup?.it.id === it.id && this.closeCloseup(), 1400);
      }
    }
    this.lastPuzzleObject = curObj;
    void this.world?.syncPlayers(v);
    this.world?.setSearched(new Set(run.searched.filter((s) => s.by.includes(v.you)).map((s) => s.objectId)));
    this.paintClueDiscovery(v);
    this.renderHud();
    this.renderDrawer();
    this.refreshCloseup(false);
    if (this.modal && !run.current) this.closeModal();
  }

  private buildPlay(v: ClientView): void {
    const run = v.run!;
    this.teardownWorld();
    clear(this.root);
    this.loadedRun = run.runId;
    this.solvedDevices = new Set();
    this.lastPuzzleObject = run.current?.objectId ?? null;
    const engine = this.ensureEngine();
    const overlay = h("div", { class: "overlay" });
    const hud = h("header", { class: "hud3d", testid: "hud" });
    const prompt = h("button", { class: "prompt3d hidden", testid: "inspect-prompt" });
    prompt.addEventListener("click", () => {
      const it = (prompt as HTMLElement & { it?: Interactable | null }).it;
      if (it) this.openCloseup(it);
    });
    const drawer = h("aside", { class: `drawer${this.drawerOpen ? " open" : ""}`, testid: "drawer" });
    const tabs = h("nav", { class: "tabs" });
    const drawerBody = h("div", { class: "drawer-body" });
    drawer.append(tabs, drawerBody);
    const closeupLayer = h("div", { class: "closeup-layer", testid: "closeup-layer" });
    const emotes = h("div", { class: "emote-bar" }, ...EMOTES.map((em, i) => h("button", { class: "emote", testid: `emote-${i}`, title: `Emote (${i + 1})`, onclick: () => this.send({ type: "emote", emote: em }) }, em)));
    const loading = h("div", { class: "loading", testid: "loading" }, h("div", { class: "loading-card" }, h("div", { class: "eyebrow" }, "Opening the case"), h("h2", {}, getRoom(run.roomId).name), h("div", { class: "bar" }, h("span", {})), h("p", { class: "muted small" }, "Polishing the brass…"), h("p", { class: "tip", testid: "loading-tip" }, LOADING_TIPS[Math.floor(Math.random() * LOADING_TIPS.length)])));
    const help = h("div", { class: "help3d" }, isTouch() ? "Left stick to walk · drag to look · tap objects" : "WASD walk · Shift hurry · drag look · E inspect · F point · Tab notebook · Enter chat");
    const stage = h("div", { class: "stage3d", testid: "stage" }, this.canvas!, overlay);
    const playEl = h("div", { class: "play3d" }, stage, hud, prompt, emotes, help, drawer, closeupLayer, loading);
    if (isTouch()) playEl.append(this.joystick());
    this.root.append(playEl);
    this.play = { hud, prompt, drawer, tabs, drawerBody, closeupLayer, loading, overlay };
    engine.resize();
    const bar = loading.querySelector<HTMLElement>(".bar span")!;
    const tipEl = loading.querySelector<HTMLElement>(".tip")!;
    let tipI = Math.floor(Math.random() * LOADING_TIPS.length);
    const tipTimer = window.setInterval(() => {
      if (!loading.isConnected) return window.clearInterval(tipTimer);
      tipI = (tipI + 1) % LOADING_TIPS.length;
      tipEl.textContent = LOADING_TIPS[tipI];
    }, 4000);
    this.assets!.onProgress = (d, t) => (bar.style.width = `${Math.round((d / Math.max(1, t)) * 100)}%`);
    const world = new World(engine, this.assets!, overlay, {
      sendPose: (p) => this.conn?.send({ type: "pose3d", x: p.x, z: p.z, ry: p.ry, anim: p.anim }),
      onPrompt: (it) => {
        (prompt as HTMLElement & { it?: Interactable | null }).it = it;
        prompt.classList.toggle("hidden", !it);
        if (it) {
          prompt.replaceChildren(h("kbd", {}, isTouch() ? "Tap" : "E"), h("span", {}, it.kind === "door" ? `Check the ${it.label}` : `Inspect ${it.label}`));
          this.tutorialEvent("prompt");
        }
      },
      onInteract: (it) => this.openCloseup(it),
    });
    this.world = world;
    world.lookSensitivity = this.prefs.lookSensitivity;
    world.invertY = this.prefs.invertY;
    world.onActivity = (what) => this.tutorialEvent(what);
    world
      .load(run.roomId, run.runId, v)
      .then(() => {
        audio.setAmbience(run.roomId);
        loading.classList.add("done");
        setTimeout(() => loading.remove(), 700);
        if (this.introSeen !== run.runId) this.showIntro();
      })
      .catch((err) => {
        console.error(err);
        loading.querySelector("p")!.textContent = `Couldn't load the room: ${String(err?.message ?? err)}`;
      });
    this.timerHandle = window.setInterval(() => this.updateTimer(), 500);
    // A6: sustained low frame rate on a phone/laptop -> drop to low graphics once (automation browsers excluded)
    this.lowFps.reset();
    window.clearInterval(this.fpsHandle);
    this.fpsHandle = window.setInterval(() => {
      const e = this.engine;
      if (!e || !this.world?.room || !this.prefs.autoLowGraphics || e.quality === "low" || navigator.webdriver || document.hidden) return;
      if (this.lowFps.sample(e.stats.fps)) {
        this.setQuality("low");
        this.toast("Switched to low graphics for smoother play (Aa to change)", "info");
      }
    }, 1000);
  }

  /* ---------------- A5 settings ---------------- */
  private updatePrefs(p: Partial<Prefs>): void {
    this.prefs = { ...this.prefs, ...p };
    savePrefs(this.prefs);
    applyPrefsToDocument(this.prefs);
    juiceSettings.reducedMotion = this.prefs.reducedMotion;
    juiceSettings.haptics = this.prefs.haptics;
    audio.setVolume(this.prefs.volume);
    audio.setMusic(this.prefs.music);
    if (this.world) {
      this.world.lookSensitivity = this.prefs.lookSensitivity;
      this.world.invertY = this.prefs.invertY;
    }
  }

  private openSettings(): void {
    this.closeModal();
    const pr = this.prefs;
    const q = this.engine?.quality ?? "medium";
    const check = (key: "reducedMotion" | "invertY" | "toggleInteract" | "autoLowGraphics" | "haptics", text: string) =>
      h("label", { class: "set-row" }, h("input", { type: "checkbox", testid: `pref-${key}`, checked: pr[key], onchange: (e: Event) => this.updatePrefs({ [key]: (e.target as HTMLInputElement).checked }) }), h("span", {}, text));
    const seg = <T extends string | number>(name: string, opts: [T, string][], cur: T, set: (v: T) => void) =>
      h("div", { class: "set-row", role: "group", "aria-label": name }, h("span", { class: "set-name" }, name), ...opts.map(([v, l]) => h("button", { class: `chip small${v === cur ? " sel" : ""}`, "aria-pressed": String(v === cur), testid: `pref-${name.toLowerCase().replace(/\W+/g, "-")}-${v}`, onclick: () => { set(v); this.openSettings(); } }, l)));
    const sens = h("input", { type: "range", min: 0.5, max: 2, step: 0.1, value: pr.lookSensitivity, testid: "pref-look", "aria-label": "Look sensitivity", oninput: (e: Event) => this.updatePrefs({ lookSensitivity: Number((e.target as HTMLInputElement).value) }) });
    const m = h(
      "div",
      { class: "modal", testid: "settings", role: "dialog", "aria-modal": "true", "aria-label": "Settings" },
      h(
        "div",
        { class: "modal-box settings-box" },
        h("h3", {}, "Settings"),
        seg<Quality>("Graphics", [["low", "Low"], ["medium", "Medium"], ["high", "High"]], q, (v) => this.setQuality(v)),
        seg<1 | 1.15 | 1.3>("Text size", [[1, "A"], [1.15, "A+"], [1.3, "A++"]], pr.textScale, (v) => this.updatePrefs({ textScale: v })),
        h("label", { class: "set-row" }, h("span", { class: "set-name" }, "Look sensitivity"), sens),
        check("invertY", "Invert vertical look"),
        check("toggleInteract", "E opens and closes close-ups"),
        check("reducedMotion", "Reduce motion (no camera sway, softer transitions)"),
        check("autoLowGraphics", "Lower graphics automatically if the game stutters"),
        h("label", { class: "set-row" }, h("span", { class: "set-name" }, "Sound"), h("input", { type: "range", min: 0, max: 1, step: 0.05, value: pr.volume, testid: "pref-volume", "aria-label": "Sound volume", oninput: (e: Event) => this.updatePrefs({ volume: Number((e.target as HTMLInputElement).value) }) }), h("button", { class: "btn ghost small", testid: "mute", onclick: (e: Event) => { audio.toggleMute(); (e.currentTarget as HTMLElement).textContent = audio.muted ? "🔇 Off" : "🔊 On"; } }, audio.muted ? "🔇 Off" : "🔊 On")),
        h("label", { class: "set-row" }, h("span", { class: "set-name" }, "Music"), h("input", { type: "range", min: 0, max: 1, step: 0.05, value: pr.music, testid: "pref-music", "aria-label": "Music volume", oninput: (e: Event) => this.updatePrefs({ music: Number((e.target as HTMLInputElement).value) }) })),
        "vibrate" in navigator ? check("haptics", "Vibrate on clues, wrong answers and unlocks") : "",
        h("div", { class: "row" }, h("button", { class: "btn", testid: "replay-tutorial", onclick: () => { this.closeModal(); this.updatePrefs({ tutorialDone: false }); this.startTutorial(); } }, "Show the tutorial again"), h("button", { class: "btn primary", testid: "settings-close", onclick: () => this.closeModal() }, "Done")),
      ),
    );
    this.modal = m;
    document.body.append(m);
    m.querySelector<HTMLElement>("button")?.focus();
  }

  /* ---------------- A3 onboarding ---------------- */
  private startTutorial(force = false): void {
    if ((this.prefs.tutorialDone && !force) || this.screen !== "playing") return;
    if (!force && this.view?.wallet?.tutorialDone) return;
    // automation runs skip the coach marks unless asked for (?tutorial=1 or the debug hook)
    if (!force && navigator.webdriver && !new URLSearchParams(location.search).has("tutorial")) return;
    this.tutorialStep = 0;
    this.renderTutorial();
  }

  private tutorialEvent(what: "move" | "look" | "prompt" | "closeup" | "notebook"): void {
    if (this.tutorialStep < 0) return;
    const step = TUTORIAL_STEPS[this.tutorialStep];
    if (step?.until !== what) return;
    this.tutorialStep++;
    if (this.tutorialStep >= TUTORIAL_STEPS.length) this.endTutorial();
    else this.renderTutorial();
  }

  private endTutorial(): void {
    this.tutorialStep = -1;
    this.play.coach?.remove();
    this.updatePrefs({ tutorialDone: true });
    void this.conn?.send({ type: "tutorial_done" });
  }

  private renderTutorial(): void {
    const step = TUTORIAL_STEPS[this.tutorialStep];
    if (!step) return;
    this.play.coach?.remove();
    const coach = h(
      "div",
      { class: `coach coach-${step.id}`, testid: "coach", role: "status", "aria-live": "polite" },
      h("div", { class: "eyebrow" }, `Tip ${this.tutorialStep + 1} of ${TUTORIAL_STEPS.length}`),
      h("b", {}, step.title),
      h("p", {}, isTouch() ? step.touch : step.desktop),
      h("div", { class: "row" }, h("button", { class: "btn small ghost", testid: "coach-skip", onclick: () => this.endTutorial() }, "Skip tips"), h("button", { class: "btn small", testid: "coach-next", onclick: () => this.tutorialEvent(step.until as "move") }, "Next")),
    );
    this.play.coach = coach;
    this.root.querySelector(".play3d")?.append(coach);
  }

  /* ---------------- A4 lockout ---------------- */
  private lockedUntil(): number {
    const cur = this.view?.run?.current as { lockedUntil?: number } | null | undefined;
    const server = cur?.lockedUntil ? cur.lockedUntil - this.clockSkew : 0;
    return Math.max(this.lockUntil, server);
  }

  private decorateLockout(panel: HTMLElement): void {
    const until = this.lockedUntil();
    if (until <= Date.now()) return;
    const btns = panel.querySelectorAll<HTMLButtonElement>("[data-testid=submit-answer]");
    btns.forEach((b) => (b.disabled = true));
    const note = h("div", { class: "lockout", testid: "lockout", role: "status" });
    const tick = () => {
      const left = Math.ceil((until - Date.now()) / 1000);
      if (left <= 0 || !note.isConnected) {
        btns.forEach((b) => (b.disabled = false));
        note.remove();
        return;
      }
      note.textContent = `🔒 Too many wrong tries: the mechanism is jammed for ${left} s`;
      setTimeout(tick, 250);
    };
    panel.prepend(note);
    note.textContent = "🔒 Jammed";
    setTimeout(tick, 0);
  }

  private joystick(): HTMLElement {
    const knob = h("div", { class: "knob" });
    const pad = h("div", { class: "joystick", testid: "joystick" }, knob);
    let id: number | null = null;
    const move = (e: PointerEvent) => {
      const r = pad.getBoundingClientRect();
      let x = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
      let y = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
      const m = Math.hypot(x, y);
      if (m > 1) {
        x /= m;
        y /= m;
      }
      knob.style.transform = `translate(${x * 38}px, ${y * 38}px)`;
      if (this.world) this.world.joystick = { x, y };
    };
    pad.addEventListener("pointerdown", (e) => {
      id = e.pointerId;
      try {
        pad.setPointerCapture(e.pointerId);
      } catch {
        /* some Android browsers drop the pointer before capture; the move handler still works */
      }
      move(e);
    });
    pad.addEventListener("pointermove", (e) => e.pointerId === id && move(e));
    const end = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = null;
      knob.style.transform = "";
      if (this.world) this.world.joystick = { x: 0, y: 0 };
    };
    pad.addEventListener("pointerup", end);
    pad.addEventListener("pointercancel", end);
    return pad;
  }

  private showIntro(): void {
    const v = this.view;
    const run = v?.run;
    if (!run) return;
    this.introSeen = run.runId;
    const room = getRoom(run.roomId);
    const story = room.stories.find((s) => s.id === run.storyId);
    const card = h(
      "div",
      { class: "intro", testid: "story-intro" },
      h(
        "div",
        { class: "intro-card" },
        h("div", { class: "eyebrow" }, room.name),
        h("h2", {}, room.tagline),
        h("p", {}, story?.intro ?? ""),
        h("p", { class: "muted small" }, `${run.puzzleCount} locks stand between you and the way out. Search everything that glints — each of you will find different things.`),
        h("button", { class: "btn primary big", testid: "intro-begin", onclick: () => { card.remove(); this.startTutorial(); } }, "Begin"),
      ),
    );
    this.play.intro = card;
    this.root.querySelector(".play3d")?.append(card);
  }

  private renderHud(): void {
    const v = this.view;
    const run = v?.run;
    const hud = this.play.hud;
    if (!v || !run || !hud) return;
    const room = getRoom(run.roomId);
    const q = this.engine?.quality ?? "medium";
    hud.replaceChildren(
      h("div", { class: "hud-left" }, h("div", { class: "hud-room" }, room.name), h("div", { class: "locks-mini", testid: "puzzle-progress" }, ...Array.from({ length: run.puzzleCount }, (_, i) => h("span", { class: i < run.solved.length ? "open" : i === run.puzzleIndex ? "cur" : "" }, i < run.solved.length ? "🔓" : "🔒")), h("span", { class: "muted" }, ` Lock ${Math.min(run.puzzleIndex + 1, run.puzzleCount)}/${run.puzzleCount}`)),
        run.current ? h("button", { class: "objective", testid: "objective", title: "Walk there", onclick: () => run.current && this.world?.walkTo(run.current.objectId) }, h("b", {}, run.current.title), ` · ${this.world?.room?.interactables.get(run.current.objectId)?.label ?? room.objects.find((o) => o.id === run.current?.objectId)?.label ?? ""}`) : "", this.clueCountChip(v)),
      h("div", { class: "hud-mid" }, h("span", { class: "timer", testid: "timer" }), h("span", { class: "muted small" }, `target ${fmtTime(run.targetSeconds)}`)),
      h(
        "div",
        { class: "hud-right" },
        h("span", { testid: "wrong-count", title: "Wrong guesses" }, `✗ ${run.wrongGuesses}`),
        h("button", { class: "chip", testid: "hint-tokens", title: "Hints (H)", onclick: () => this.openHintModal() }, `💡 ${run.hintTokens}`),
        h("span", { class: "wallet", testid: "wallet-coins" }, `🪙 ${v.wallet?.coins ?? 0}`),
        h("button", { class: "chip", testid: "quality-toggle", title: "Graphics quality", onclick: () => this.setQuality(q === "low" ? "medium" : q === "medium" ? "high" : "low") }, `⚙ ${q}`),
        h("button", { class: "chip", testid: "settings-toggle", title: "Settings", "aria-label": "Settings", onclick: () => this.openSettings() }, "Aa"),
        h("button", { class: "chip", testid: "drawer-toggle", title: "Notebook (Tab)", onclick: () => this.toggleDrawer() }, this.unread ? `📓 ${this.unread}` : "📓"),
      ),
    );
    this.updateTimer();
  }

  /* ---------------- playtest 1: clue discovery ---------------- */
  private clueCountChip(v: ClientView): HTMLElement {
    const cc = v.run?.myClueCount;
    if (!cc) return h("span", {});
    if (cc.total === 0) return h("div", { class: "clue-count none", testid: "clue-count", title: "Your teammates hold this lock's clues" }, "🔎 No clues for you this lock: ask your team");
    const done = cc.found >= cc.total;
    return h(
      "div",
      { class: `clue-count${done ? " done" : ""}`, testid: "clue-count", "data-found": String(cc.found), "data-total": String(cc.total), title: "Clues only you can find. Teammates have different ones." },
      `🔎 Clues for you: ${cc.found} of ${cc.total} found`,
    );
  }

  private paintClueDiscovery(v: ClientView): void {
    const run = v.run;
    if (!run) return;
    if (run.current && run.current.id !== this.lastClueLock) {
      this.lastClueLock = run.current.id;
      this.emptySearches = 0;
    }
    this.world?.setGlint(new Set(run.glint ?? []));
    if (run.glintAt && !run.glint && run.glintAt !== this.glintFor) {
      this.glintFor = run.glintAt;
      window.clearTimeout(this.glintTimer);
      const wait = Math.max(250, run.glintAt - (Date.now() + this.clockSkew) + 300);
      this.glintTimer = window.setTimeout(() => this.conn?.send({ type: "sync" }), wait);
    }
    if (run.puzzleIndex === 0 && this.splitTipShownRun !== run.runId) this.showSplitTip(false);
  }

  private showSplitTip(afterEmpty: boolean): void {
    const run = this.view?.run;
    const host = this.play.hud?.parentElement;
    if (!run || this.splitTip || !host) return;
    // Live playtest: over the internet the room can take >20 s to load, so the tip expired behind the loading screen.
    if (this.play.loading?.isConnected || document.querySelector("[data-testid=intro-begin]")) {
      window.clearTimeout(this.splitTipWait);
      this.splitTipWait = window.setTimeout(() => this.showSplitTip(afterEmpty), 1000);
      return;
    }
    const KEY = "mysteryscapes3d.splittip.v1";
    let seen = false;
    try {
      seen = localStorage.getItem(KEY) === "1";
    } catch {
      /* private mode */
    }
    if (!afterEmpty && seen) {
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
      h("p", { class: "muted small" }, "Spots that hold one of your clues glint gold if you're stuck for a while."),
      h("button", { class: "btn small", testid: "split-tip-ok", onclick: close }, "Got it"),
    );
    this.splitTip = tip;
    host.append(tip);
    window.setTimeout(() => this.splitTip === tip && close(), 30_000);
  }

  private updateTimer(): void {
    const run = this.view?.run;
    const el = this.play.hud?.querySelector<HTMLElement>("[data-testid=timer]");
    if (!run || !el) return;
    const elapsed = (Date.now() + this.clockSkew - run.startedAt) / 1000 + run.penaltySeconds;
    el.textContent = `⏱ ${fmtTime(elapsed)}`;
    el.classList.toggle("over", elapsed > run.targetSeconds);
  }

  private toggleDrawer(force?: boolean, tab?: Tab): void {
    this.drawerOpen = force ?? !this.drawerOpen;
    if (tab) this.tab = tab;
    if (this.drawerOpen && this.tab === "chat") this.unread = 0;
    this.play.drawer?.classList.toggle("open", this.drawerOpen);
    if (this.drawerOpen) this.tutorialEvent("notebook");
    this.renderDrawer();
    this.renderHud();
  }

  private renderTabs(): void {
    const tabs = this.play.tabs;
    if (!tabs) return;
    const names: [Tab, string][] = [["clues", "Clues"], ["team", "Team"], ["chat", this.unread ? `Chat (${this.unread})` : "Chat"], ["hints", "Hints"]];
    tabs.replaceChildren(
      ...names.map(([id, label]) => h("button", { class: `tab${this.tab === id ? " sel" : ""}`, testid: `tab-${id}`, onclick: () => { this.tab = id; if (id === "chat") this.unread = 0; this.renderDrawer(); } }, label)),
      h("button", { class: "tab close", "aria-label": "close", onclick: () => this.toggleDrawer(false) }, "×"),
    );
  }

  private renderDrawer(): void {
    const v = this.view;
    const run = v?.run;
    const body = this.play.drawerBody;
    if (!v || !run || !body) return;
    this.renderTabs();
    const room = getRoom(run.roomId);
    const label = (id: string) => this.world?.room?.interactables.get(id)?.label ?? room.objects.find((o) => o.id === id)?.label ?? id;
    if (this.tab === "clues") {
      const cur = run.current;
      body.replaceChildren(
        cur ? h("div", { class: "current-lock", testid: "puzzle-panel" }, h("div", { class: "eyebrow" }, `Lock ${run.puzzleIndex + 1} · at the ${label(cur.objectId)}`), h("h3", {}, cur.title), h("p", {}, cur.prompt), h("button", { class: "btn small", onclick: () => this.world?.walkTo(cur.objectId) }, "Walk there")) : "",
        h("h4", {}, "Your private clues"),
        v.myClues.length + (v.notebook?.length ?? 0)
          ? h(
              "div",
              { class: "clue-list", testid: "clue-list" },
              ...groupCluesByLock([...v.myClues, ...(v.notebook ?? [])], run, cur).map((g) =>
                h(
                  "section",
                  { class: `clue-group${g.current ? " now" : " old"}`, testid: "clue-group" },
                  h("h5", {}, g.title),
                  h("ul", {}, ...g.clues.map((c) => h("li", { "data-fact": JSON.stringify(c.fact), "data-clue": c.id, testid: "clue", class: g.current ? "now" : "old" }, h("span", { class: "where" }, label(c.objectId)), c.text))),
                ),
              ),
            )
          : h("p", { class: "muted", testid: "clue-list-empty" }, "Search things in the room. Clues meant for you will be noted here."),
      );
    } else if (this.tab === "team") {
      const searched = new Map(run.searched.map((s) => [s.objectId, s.by]));
      body.replaceChildren(
        h("div", { class: "team" }, ...v.players.filter((p) => !p.left).map((p) => h("div", { class: `team-row${p.connected ? "" : " offline"}`, style: `--pc:${colorHex(p.customization.color)}` }, h("span", { class: "dot" }), h("b", {}, p.customization.name, p.id === v.you ? " (you)" : ""), h("small", {}, ROLES.find((r) => r.id === p.role)?.name ?? ""), h("span", { class: "muted small" }, !p.connected ? "💤 reconnecting…" : p.away ? "💤 away" : p.inspecting ? `🔍 ${label(p.inspecting)}` : "exploring")))),
        h("h4", {}, "Searched so far"),
        h(
          "div",
          { class: "search-grid" },
          ...room.objects.filter((o) => o.kind === "hiding").map((o) => {
            const by = searched.get(o.id) ?? [];
            return h(
              "button",
              { class: `chip small${by.includes(v.you) ? " done" : ""}`, testid: `search-${o.id}`, title: by.length ? `Searched by ${by.map((id) => this.name(id)).join(", ")}` : "Not searched yet", onclick: () => this.world?.walkTo(o.id) },
              label(o.id),
              by.length ? ` ${"✓".repeat(by.length)}` : "",
            );
          }),
        ),
        h("p", { class: "muted small" }, "Click a spot to walk there. F points it out to your team."),
      );
    } else if (this.tab === "chat") {
      body.replaceChildren(this.chatPanel);
      this.chatLog.scrollTop = this.chatLog.scrollHeight;
    } else {
      body.replaceChildren(
        run.hints.length ? h("ol", { class: "hint-list", testid: "hint-list" }, ...run.hints.map((t) => h("li", {}, t))) : h("p", { class: "muted" }, "Stuck? Hints nudge you without giving the answer away."),
        h("button", { class: "btn", testid: "hint", disabled: run.hints.length >= 3, onclick: () => this.openHintModal() }, run.hints.length >= 3 ? "No more hints for this lock" : "Get a hint…"),
      );
    }
  }

  /* close-ups */
  openCloseup(it: Interactable): void {
    if (!this.view?.run || !this.world) return;
    this.closeup = { it, found: it.kind === "hiding" ? null : [], sig: "" };
    this.world.enterCloseup(it.id);
    this.world.enabled = false;
    if (it.kind === "hiding") audio.paper();
    else audio.click();
    this.send({ type: "inspecting", objectId: it.id });
    if (it.kind === "hiding") this.send({ type: "inspect", objectId: it.id });
    this.play.closeupLayer?.classList.add("open");
    this.refreshCloseup(true);
    this.tutorialEvent("closeup");
    setTimeout(() => {
      // the server answers quickly; if it didn't (offline), stop pretending to search
      if (this.closeup?.it.id === it.id && this.closeup.found === null) {
        this.closeup.found = [];
        this.refreshCloseup(true);
      }
    }, 2500);
  }

  closeCloseup(): void {
    if (!this.closeup) return;
    this.closeup = null;
    this.world?.exitCloseup();
    if (this.world) this.world.enabled = true;
    this.send({ type: "inspecting", objectId: null });
    this.play.closeupLayer?.classList.remove("open");
    this.play.closeupLayer?.replaceChildren();
  }

  private refreshCloseup(force: boolean): void {
    const c = this.closeup;
    const v = this.view;
    const layer = this.play.closeupLayer;
    if (!c || !v || !layer) return;
    const run = v.run;
    const sig =
      c.it.kind === "hiding"
        ? `${v.myClues.filter((x) => x.objectId === c.it.id).map((x) => x.id).join()}|${c.found?.join("|") ?? "?"}|${run?.searched.find((s) => s.objectId === c.it.id)?.by.join() ?? ""}`
        : c.it.kind === "door"
          ? `${run?.solved.length}`
          : `${run?.current?.id}|${this.solvedDevices.has(c.it.id)}|${v.myClues.filter((x) => x.puzzleId === run?.current?.id).length}`;
    if (!force && sig === c.sig) return;
    c.sig = sig;
    const devices = this.world?.room?.devices;
    const panel = closeupPanel({
      view: v,
      it: c.it,
      found: c.found,
      solvedDevices: this.solvedDevices,
      submit: (answer) => {
        const left = Math.ceil((this.lockedUntil() - Date.now()) / 1000);
        if (left > 0) return this.toast(`The mechanism is jammed. Try again in ${left} s.`, "warn");
        if (run?.current) this.send({ type: "submit", puzzleId: run.current.id, answer });
      },
      close: () => this.closeCloseup(),
      typewriter: c.it.id === "typewriter" ? devices?.typewriterText : undefined,
      spinDial: c.it.id === "safe" ? devices?.spinDial : undefined,
    });
    const ping = h("button", { class: "btn ghost small ping-btn", testid: "closeup-ping", onclick: () => this.send({ type: "ping", objectId: c.it.id }) }, "📍 Point this out to the team");
    panel.append(ping);
    this.decorateLockout(panel);
    layer.replaceChildren(panel);
  }

  /** Hint modal: free token if available; otherwise rewarded ad OR coins (both server-checked). */
  private openHintModal(): void {
    const run = this.view?.run;
    if (!run) return;
    this.closeModal();
    const coins = this.view?.wallet?.coins ?? 0;
    const adOk = this.ads.canShowRewarded() && run.adHintsLeft > 0;
    const body = h("div", { class: "modal-box", testid: "hint-modal" }, h("h3", {}, "Need a nudge?"), h("p", { class: "muted" }, "Hints never reveal the answer. Using hints lowers your stars a little."));
    const actions = h("div", { class: "col" });
    if (run.hints.length >= 3) actions.append(h("p", {}, "That's every hint for this lock."));
    else if (run.hintTokens > 0) {
      actions.append(h("button", { class: "btn primary", testid: "hint-token", onclick: () => (this.send({ type: "hint" }), this.closeModal()) }, `Use a free hint token (${run.hintTokens} left)`));
    } else {
      actions.append(
        h(
          "button",
          { class: "btn primary", testid: "hint-ad", disabled: !adOk, onclick: async () => {
            this.closeModal();
            const r = await this.ads.rewarded("hint_boost");
            if (r === "rewarded") this.send({ type: "hint", viaAd: true });
            else this.toast(r === "skipped" ? "Ad closed early – no hint this time" : "No ad available right now", "warn");
          } },
          adOk ? `📺 Watch a short ad for a hint (${run.adHintsLeft} left this run)` : "📺 Ad hint unavailable",
        ),
        h("button", { class: "btn", testid: "hint-coins", disabled: coins < HINT_COIN_COST, onclick: () => (this.send({ type: "hint", viaCoins: true }), this.closeModal()) }, `🪙 Spend ${HINT_COIN_COST} coins for a hint (you have ${coins})`),
      );
    }
    actions.append(h("button", { class: "btn ghost", testid: "hint-cancel", onclick: () => this.closeModal() }, "Keep trying"));
    body.append(actions);
    if (run.hints.length) body.append(h("ol", { class: "hint-list" }, ...run.hints.map((t) => h("li", {}, t))));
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
      r.bonusClaimed ? "Bonus claimed ✔" : `📺 Watch an ad: +${Math.ceil(r.coins * 0.5)} bonus coins`,
    );
    this.root.append(
      h(
        "div",
        { class: "results" },
        h(
          "section",
          { class: "panel result-card", testid: "results" },
          h("div", { class: "eyebrow" }, room.name),
          h("h1", {}, r.escaped ? "Case closed!" : "Run over"),
          h("div", { class: "stars", testid: "stars" }, "★".repeat(r.stars) + "☆".repeat(3 - r.stars)),
          h("p", { class: "ending" }, story?.ending ?? ""),
          h("div", { class: "stat-grid" },
            h("div", {}, h("small", {}, "Time"), h("b", {}, fmtTime(r.elapsedSeconds))),
            h("div", {}, h("small", {}, "Score"), h("b", { testid: "score" }, String(r.score))),
            h("div", {}, h("small", {}, "Wrong guesses"), h("b", {}, String(r.wrongGuesses))),
            h("div", {}, h("small", {}, "Hints"), h("b", {}, String(r.hintsUsed))),
          ),
          ...this.resultExtras(v),
          this.quickRating(v),
          h("div", { class: "coins-earned", testid: "result-coins" }, `+${r.coins} coins (everyone)`),
          this.newAchievements.length
            ? h("div", { class: "new-ach", testid: "new-achievements" }, ...this.newAchievements.map((id) => achievementById(id)).filter((a) => !!a).map((a) => h("div", { class: "ach" }, h("span", { class: "ico" }, a!.icon), h("span", {}, h("b", {}, a!.name), h("small", {}, a!.desc)))))
            : "",
          h("div", { class: "wallet", testid: "wallet-coins" }, `Wallet: 🪙 ${v.wallet?.coins ?? 0}`),
          h("div", { class: "row actions" }, bonusBtn, isHost ? h("button", { class: "btn big", testid: "next-room", onclick: () => this.send({ type: "next_room" }) }, "Next room →") : h("span", { class: "muted" }, "Waiting for the host to pick the next room…")),
        ),
        this.chatPanel,
        h("p", { class: "creators small", testid: "creators-results" }, CREATORS, " · ", h("button", { class: "linkish", testid: "results-credits", onclick: () => this.openCredits() }, "Credits"), " · ", h("button", { class: "linkish", testid: "results-bug", onclick: () => this.openFeedback("bug") }, "Report a bug")),
      ),
    );
  }

  /* ---------------- feedback & credits ---------------- */
  private feedbackContext(): { roomId?: string; levelId?: string; runSeedHash?: string } {
    const v = this.view;
    const roomId = v?.run?.roomId ?? v?.result?.roomId;
    const runId = v?.run?.runId;
    return { roomId, levelId: v?.run?.current?.id, runSeedHash: runId ? runSeedHash(runId) : undefined };
  }

  private async submitFeedback(kind: FeedbackKind, text: string, stars?: number, contact?: string): Promise<void> {
    const ok = await sendFeedback({ kind, text, stars, contact, guestId: this.profile.profileId, ...this.feedbackContext() });
    this.toast(ok ? "Thank you! Your feedback reached the team. 💌" : "Thanks! We'll send it as soon as the server is reachable.", "good");
  }

  /** Results: one-tap 1–5 stars plus an optional note. */
  private quickRating(v: ClientView): HTMLElement {
    const key = `rated:${v.roomCode}:${v.roomsCompleted}`;
    const box = h("div", { class: "rate", testid: "rate-box" });
    if (sessionStorage.getItem(key)) {
      box.append(h("span", { class: "muted small" }, "Thanks for rating this case!"));
      return box;
    }
    // the results screen re-renders on every room update; keep the half-filled rating so it isn't wiped
    if (this.rateDraft.key !== key) this.rateDraft = { key, stars: 0, note: "" };
    const draft = this.rateDraft;
    let stars = draft.stars;
    const note = h("input", { class: "rate-note", testid: "rate-note", placeholder: "Anything to tell us? (optional)", maxlength: FEEDBACK_MAX, "aria-label": "Feedback note", value: draft.note });
    note.addEventListener("keydown", (e) => e.stopPropagation());
    note.addEventListener("input", () => (draft.note = (note as HTMLInputElement).value));
    const send = h("button", { class: "btn small", testid: "rate-send", disabled: stars === 0, onclick: () => {
      sessionStorage.setItem(key, "1");
      void this.submitFeedback("rating", (note as HTMLInputElement).value, stars);
      box.replaceChildren(h("span", { class: "muted small" }, "Thanks for rating this case!"));
    } }, "Send");
    const starBtns = [1, 2, 3, 4, 5].map((n) =>
      h("button", { class: `star${n <= stars ? " on" : ""}`, testid: `rate-${n}`, "aria-label": `${n} star${n > 1 ? "s" : ""}`, onclick: () => {
        stars = n;
        draft.stars = n;
        starBtns.forEach((b, i) => b.classList.toggle("on", i < n));
        (send as HTMLButtonElement).disabled = false;
      } }, "★"),
    );
    box.append(h("span", { class: "muted small" }, "How was this case?"), h("span", { class: "stars-pick", role: "group", "aria-label": "Rate this case" }, ...starBtns), note, send);
    return box;
  }

  private openFeedback(kind: "idea" | "bug"): void {
    this.closeModal();
    let cur: FeedbackKind = kind;
    const text = h("textarea", { class: "fb-text", testid: "feedback-text", maxlength: FEEDBACK_MAX, rows: 5, placeholder: "" }) as HTMLTextAreaElement;
    const contact = h("input", { class: "fb-contact", testid: "feedback-contact", type: "email", placeholder: "Email, if you'd like a reply (optional)" }) as HTMLInputElement;
    const count = h("small", { class: "muted" }, `0/${FEEDBACK_MAX}`);
    for (const el of [text, contact]) el.addEventListener("keydown", (e) => e.stopPropagation());
    text.addEventListener("input", () => (count.textContent = `${text.value.length}/${FEEDBACK_MAX}`));
    const kinds = h("div", { class: "row", role: "group", "aria-label": "Feedback type" });
    const setKind = (k: FeedbackKind) => {
      cur = k;
      text.placeholder = k === "bug" ? "What went wrong? What did you expect? (Room and device info is added for you.)" : "Ideas, wishes, things you loved…";
      kinds.replaceChildren(...([["idea", "💡 Idea"], ["bug", "🐞 Bug"]] as const).map(([id, l]) => h("button", { class: `chip small${cur === id ? " sel" : ""}`, testid: `feedback-kind-${id}`, "aria-pressed": String(cur === id), onclick: () => setKind(id) }, l)));
    };
    setKind(kind);
    const sendBtn = h("button", { class: "btn primary", testid: "feedback-send", onclick: () => {
      if (!text.value.trim()) return this.toast("Write a few words first", "warn");
      this.closeModal();
      void this.submitFeedback(cur, text.value, undefined, contact.value);
    } }, "Send");
    const m = h("div", { class: "modal", testid: "feedback", role: "dialog", "aria-modal": "true", "aria-label": "Send feedback" },
      h("div", { class: "modal-box settings-box" }, h("h3", {}, kind === "bug" ? "Report a bug" : "Send feedback"), kinds, text, count, contact, h("div", { class: "row" }, h("button", { class: "btn ghost", onclick: () => this.closeModal() }, "Cancel"), sendBtn)),
    );
    this.modal = m;
    document.body.append(m);
    text.focus();
  }

  private openCredits(): void {
    this.closeModal();
    const m = h(
      "div",
      { class: "modal", testid: "credits", role: "dialog", "aria-modal": "true", "aria-label": "Credits" },
      h(
        "div",
        { class: "modal-box credits-box" },
        h("div", { class: "eyebrow" }, "Mysteryscapes"),
        h("h3", { class: "creators" }, CREATORS),
        h("h4", {}, "Assets & licences"),
        h("table", { class: "lic" }, ...licenseRows().map((r) => h("tr", {}, h("td", {}, r.name), h("td", {}, r.license)))),
        h("details", {}, h("summary", {}, "Every model, texture and HDRI"), h("ul", { class: "asset-list" }, ...assetRows().map((t) => h("li", {}, t)))),
        h("p", { class: "muted small" }, "All third-party 3D assets are CC0 / public domain. Thank you, Poly Haven and tevy.dev."),
        h("button", { class: "btn primary", testid: "credits-close", onclick: () => this.closeModal() }, "Close"),
      ),
    );
    this.modal = m;
    document.body.append(m);
  }

  /** A7 epilogue, A8 awards (both optional server fields) and the A2 share card. */
  private resultExtras(v: ClientView): HTMLElement[] {
    const r = v.result! as ViewResultX;
    const out: HTMLElement[] = [];
    if (r.epilogue?.length) out.push(h("div", { class: "epilogue", testid: "epilogue" }, h("div", { class: "eyebrow" }, "Case closed"), ...r.epilogue.map((line) => h("p", {}, line))));
    if (r.awards?.length)
      out.push(h("div", { class: "awards", testid: "awards" }, ...r.awards.map((a) => h("span", { class: "chip award", testid: "award" }, h("b", {}, a.title ?? AWARD_NAMES[a.awardId] ?? a.awardId), ` ${this.name(a.playerId)}`, a.line ? h("small", {}, ` · ${a.line}`) : ""))));
    const text = shareText(r, v.players.filter((p) => !p.left).length, "https://mysteryscapes-3d.pages.dev");
    out.push(
      h(
        "div",
        { class: "share-card", testid: "share-card" },
        h("pre", { testid: "share-text" }, text),
        h("button", { class: "btn", testid: "share-result", onclick: () => {
          if (typeof navigator.share === "function") void navigator.share({ text }).catch(() => undefined);
          else void navigator.clipboard?.writeText(text).then(() => this.toast("Result copied: paste it anywhere", "good"));
        } }, "Share result"),
      ),
    );
    return out;
  }
}
