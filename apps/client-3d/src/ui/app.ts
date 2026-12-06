import {
  COSMETICS, EMOTES, QUICK_PHRASES, ROLES, ROOMS, ROOM_IDS, HINT_COIN_COST, MAX_PLAYERS, getRoom, colorHex,
  type ClientView, type Customization, type GameEvent, type ServerMessage, type CosmeticItem,
} from "@mysteryscapes/game-core";
import { h, clear, fmtTime } from "./dom";
import { closeupPanel } from "./closeup";
import { Connection, createRoom, roomExists, type NetStatus } from "../net";
import { loadProfile, saveProfile, type LocalProfile } from "../profile";
import { INVITE_CODE } from "../config";
import type { AdManager } from "../ads";
import { Engine, defaultQuality, type Quality } from "../three/engine";
import { Assets, BASE } from "../three/assets";
import { World } from "../three/world";
import type { Interactable } from "../three/rooms";

type Screen = "menu" | "lobby" | "playing" | "results";
type Tab = "clues" | "team" | "chat" | "hints";

const BODY_PREVIEW: Record<string, string> = { classic: "casual-walker", round: "hiker", tall: "dog-walker", tiny: "cyclist" };
const BODY_NAME: Record<string, string> = { classic: "Wren", round: "Hollis", tall: "Margot", tiny: "Pip" };
const isTouch = () => matchMedia("(pointer: coarse)").matches;

export class App {
  private profile: LocalProfile = loadProfile();
  private conn: Connection | null = null;
  private view: ClientView | null = null;
  private clockSkew = 0;
  private screen: Screen | null = null;
  private root: HTMLElement;
  private toastBox = h("div", { class: "toasts", testid: "toasts" });
  private statusBadge = h("div", { class: "net-status", testid: "net-status" });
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

  constructor(mount: HTMLElement, private ads: AdManager) {
    const qp = new URLSearchParams(location.search).get("quality");
    if (qp === "low" || qp === "medium" || qp === "high") localStorage.setItem("mysteryscapes3d.quality", qp);
    this.root = h("div", { class: "app" });
    mount.append(this.root, this.toastBox, this.statusBadge);
    this.chatInput.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") this.sendChat();
      if (e.key === "Escape") this.chatInput.blur();
    });
    this.chatPanel = h(
      "section",
      { class: "panel chat" },
      h("h3", {}, "Team chat"),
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
      setQuality: (q: Quality) => app.setQuality(q),
      drop: () => app.conn?.dropForTest(),
      abandon: () => app.send({ type: "abandon" }),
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
    history.replaceState(null, "", `?room=${code}`);
  }

  private onStatus(s: NetStatus): void {
    this.statusBadge.textContent = s === "online" ? "" : s === "reconnecting" ? "Reconnecting…" : s === "connecting" ? "Connecting…" : s === "closed" ? "Disconnected" : "";
    this.statusBadge.className = `net-status ${s}`;
  }

  private onMessage(m: ServerMessage): void {
    if (m.type === "error") {
      // pose / inspecting chatter can be dropped during transitions; don't toast those
      if (/pose/i.test(m.message)) return;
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
      if (m.view.wallet) {
        this.profile.unlockedCache = m.view.wallet.unlocked;
        saveProfile(this.profile);
      }
      this.ads.setGameplay(m.view.phase === "playing");
      if (prev?.phase === "results" && m.view.phase === "lobby") void this.ads.interstitial("between_rooms");
      this.render();
    }
  }

  private name(id: string): string {
    return this.view?.players.find((p) => p.id === id)?.customization.name ?? "Someone";
  }

  private onEvent(e: GameEvent): void {
    switch (e.e) {
      case "pose":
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
        if (e.found.length) this.toast(`You found ${e.found.length === 1 ? "a clue" : e.found.length + " clues"}! Only you can see ${e.found.length === 1 ? "it" : "them"}.`, "good");
        return;
      }
      case "guess":
        if (e.correct) this.toast(`${this.name(e.playerId)} cracked it!`, "good");
        else {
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
        this.toast("You escaped! 🎉", "good");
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
    this.closeup = null;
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
    this.chatLog.replaceChildren(...v.chat.map((c) => h("div", { class: `chat-line${c.quick ? " quick" : ""}` }, h("b", { style: `color:${color(c.playerId)}` }, c.name + ": "), c.text)));
    if (atBottom) this.chatLog.scrollTop = this.chatLog.scrollHeight;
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
      ),
    );
  }

  private customizer(onChange: (c: Customization) => void, unlocked: string[]): HTMLElement {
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
          h("div", { class: "pready" }, !p.connected ? "reconnecting…" : p.ready ? "✔ Ready" : "Not ready"),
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
      ...[...ROOM_IDS, "random" as const].map((id) =>
        h(
          "button",
          { class: `room-opt room-${id}${v.selectedRoom === id ? " sel" : ""}`, testid: `room-select-${id}`, disabled: !isHost, onclick: () => this.send({ type: "select_room", roomId: id }) },
          h("b", {}, id === "random" ? "Surprise me" : ROOMS[id].name),
          h("small", {}, id === "random" ? "Random room" : ROOMS[id].tagline),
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
          h("div", {}, h("div", { class: "muted" }, "Case file"), h("div", { class: "room-code", testid: "room-code" }, v.roomCode)),
          h("div", { class: "invite" }, h("input", { readonly: true, value: invite, testid: "invite-link" }), h("button", { class: "btn", onclick: () => void navigator.clipboard?.writeText(invite).then(() => this.toast("Invite link copied", "good")) }, "Copy invite")),
          h("div", { class: "wallet", testid: "wallet-coins" }, `🪙 ${v.wallet?.coins ?? 0}`),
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
            }, v.wallet?.unlocked ?? []),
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
    const loading = h("div", { class: "loading", testid: "loading" }, h("div", { class: "loading-card" }, h("div", { class: "eyebrow" }, "Opening the case"), h("h2", {}, getRoom(run.roomId).name), h("div", { class: "bar" }, h("span", {})), h("p", { class: "muted small" }, "Polishing the brass…")));
    const help = h("div", { class: "help3d" }, isTouch() ? "Left stick to walk · drag to look · tap objects" : "WASD walk · Shift hurry · drag look · E inspect · F point · Tab notebook · Enter chat");
    const stage = h("div", { class: "stage3d", testid: "stage" }, this.canvas!, overlay);
    const playEl = h("div", { class: "play3d" }, stage, hud, prompt, emotes, help, drawer, closeupLayer, loading);
    if (isTouch()) playEl.append(this.joystick());
    this.root.append(playEl);
    this.play = { hud, prompt, drawer, tabs, drawerBody, closeupLayer, loading, overlay };
    engine.resize();
    const bar = loading.querySelector<HTMLElement>(".bar span")!;
    this.assets!.onProgress = (d, t) => (bar.style.width = `${Math.round((d / Math.max(1, t)) * 100)}%`);
    const world = new World(engine, this.assets!, overlay, {
      sendPose: (p) => this.conn?.send({ type: "pose", x: p.x, z: p.z, ry: p.ry, anim: p.anim }),
      onPrompt: (it) => {
        (prompt as HTMLElement & { it?: Interactable | null }).it = it;
        prompt.classList.toggle("hidden", !it);
        if (it) prompt.replaceChildren(h("kbd", {}, isTouch() ? "Tap" : "E"), h("span", {}, it.kind === "door" ? `Check the ${it.label}` : `Inspect ${it.label}`));
      },
      onInteract: (it) => this.openCloseup(it),
    });
    this.world = world;
    world
      .load(run.roomId, run.runId, v)
      .then(() => {
        loading.classList.add("done");
        setTimeout(() => loading.remove(), 700);
        if (this.introSeen !== run.runId) this.showIntro();
      })
      .catch((err) => {
        console.error(err);
        loading.querySelector("p")!.textContent = `Couldn't load the room: ${String(err?.message ?? err)}`;
      });
    this.timerHandle = window.setInterval(() => this.updateTimer(), 500);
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
      pad.setPointerCapture(e.pointerId);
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
        h("button", { class: "btn primary big", testid: "intro-begin", onclick: () => card.remove() }, "Begin"),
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
        run.current ? h("button", { class: "objective", testid: "objective", title: "Walk there", onclick: () => run.current && this.world?.walkTo(run.current.objectId) }, h("b", {}, run.current.title), ` · ${this.world?.room?.interactables.get(run.current.objectId)?.label ?? room.objects.find((o) => o.id === run.current?.objectId)?.label ?? ""}`) : ""),
      h("div", { class: "hud-mid" }, h("span", { class: "timer", testid: "timer" }), h("span", { class: "muted small" }, `target ${fmtTime(run.targetSeconds)}`)),
      h(
        "div",
        { class: "hud-right" },
        h("span", { testid: "wrong-count", title: "Wrong guesses" }, `✗ ${run.wrongGuesses}`),
        h("button", { class: "chip", testid: "hint-tokens", title: "Hints (H)", onclick: () => this.openHintModal() }, `💡 ${run.hintTokens}`),
        h("span", { class: "wallet", testid: "wallet-coins" }, `🪙 ${v.wallet?.coins ?? 0}`),
        h("button", { class: "chip", testid: "quality-toggle", title: "Graphics quality", onclick: () => this.setQuality(q === "low" ? "medium" : q === "medium" ? "high" : "low") }, `⚙ ${q}`),
        h("button", { class: "chip", testid: "drawer-toggle", title: "Notebook (Tab)", onclick: () => this.toggleDrawer() }, this.unread ? `📓 ${this.unread}` : "📓"),
      ),
    );
    this.updateTimer();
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
        v.myClues.length
          ? h("ul", { class: "clue-list", testid: "clue-list" }, ...v.myClues.map((c) => h("li", { "data-fact": JSON.stringify(c.fact), "data-clue": c.id, testid: "clue", class: c.puzzleId === cur?.id ? "now" : "old" }, h("span", { class: "where" }, label(c.objectId)), c.text)))
          : h("p", { class: "muted", testid: "clue-list-empty" }, "Search things in the room. Clues meant for you will be noted here."),
      );
    } else if (this.tab === "team") {
      const searched = new Map(run.searched.map((s) => [s.objectId, s.by]));
      body.replaceChildren(
        h("div", { class: "team" }, ...v.players.filter((p) => !p.left).map((p) => h("div", { class: `team-row${p.connected ? "" : " offline"}`, style: `--pc:${colorHex(p.customization.color)}` }, h("span", { class: "dot" }), h("b", {}, p.customization.name, p.id === v.you ? " (you)" : ""), h("small", {}, ROLES.find((r) => r.id === p.role)?.name ?? ""), h("span", { class: "muted small" }, !p.connected ? "reconnecting…" : p.inspecting ? `🔍 ${label(p.inspecting)}` : "exploring")))),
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
    this.send({ type: "set_inspecting", objectId: it.id });
    if (it.kind === "hiding") this.send({ type: "inspect", objectId: it.id });
    this.play.closeupLayer?.classList.add("open");
    this.refreshCloseup(true);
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
    this.send({ type: "set_inspecting", objectId: null });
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
      submit: (answer) => run?.current && this.send({ type: "submit", puzzleId: run.current.id, answer }),
      close: () => this.closeCloseup(),
      typewriter: c.it.id === "typewriter" ? devices?.typewriterText : undefined,
      spinDial: c.it.id === "safe" ? devices?.spinDial : undefined,
    });
    const ping = h("button", { class: "btn ghost small ping-btn", testid: "closeup-ping", onclick: () => this.send({ type: "ping", objectId: c.it.id }) }, "📍 Point this out to the team");
    panel.append(ping);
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
          h("div", { class: "coins-earned", testid: "result-coins" }, `+${r.coins} coins (everyone)`),
          h("div", { class: "wallet", testid: "wallet-coins" }, `Wallet: 🪙 ${v.wallet?.coins ?? 0}`),
          h("div", { class: "row actions" }, bonusBtn, isHost ? h("button", { class: "btn big", testid: "next-room", onclick: () => this.send({ type: "next_room" }) }, "Next room →") : h("span", { class: "muted" }, "Waiting for the host to pick the next room…")),
        ),
        this.chatPanel,
      ),
    );
  }
}
