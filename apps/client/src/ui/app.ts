import {
  COSMETICS, EMOTES, QUICK_PHRASES, ROLES, ROOMS, ROOM_IDS, HINT_COIN_COST, MAX_PLAYERS, getRoom, colorHex,
  type ClientView, type Customization, type GameEvent, type ServerMessage, type CosmeticItem,
} from "@mysteryscapes/game-core";
import { h, clear, fmtTime } from "./dom";
import { puzzleWidget } from "./widgets";
import { avatarCanvas } from "../avatar";
import { Connection, createRoom, roomExists, type NetStatus } from "../net";
import { loadProfile, saveProfile, type LocalProfile } from "../profile";
import { INVITE_CODE } from "../config";
import { createGame, type RoomScene } from "../game/RoomScene";
import type { AdManager } from "../ads";

type Screen = "menu" | "lobby" | "playing" | "results";

export class App {
  private profile: LocalProfile = loadProfile();
  private conn: Connection | null = null;
  private view: ClientView | null = null;
  private clockSkew = 0; // serverNow - Date.now()
  private screen: Screen | null = null;
  private root: HTMLElement;
  private toastBox = h("div", { class: "toasts", testid: "toasts" });
  private statusBadge = h("div", { class: "net-status", testid: "net-status" });
  private chatPanel: HTMLElement;
  private chatLog = h("div", { class: "chat-log", testid: "chat-log" });
  private chatInput = h("input", { class: "chat-input", testid: "chat-input", placeholder: "Say something…", maxlength: 200 });
  private scene: RoomScene | null = null;
  private game: { destroy(removeCanvas: boolean): void } | null = null;
  private stage: HTMLElement | null = null;
  private playParts: Record<string, HTMLElement> = {};
  private currentPuzzleId: string | null = null;
  private clueSig = "";
  private hintSig = "";
  private timerHandle = 0;
  private modal: HTMLElement | null = null;

  constructor(mount: HTMLElement, private ads: AdManager) {
    this.root = h("div", { class: "app" });
    mount.append(this.root, this.toastBox, this.statusBadge);
    this.chatInput.addEventListener("keydown", (e) => e.key === "Enter" && this.sendChat());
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
    // test/debug hook (read-only state + simulated network drop)
    const getView = () => this.view;
    const drop = () => this.conn?.dropForTest();
    (window as unknown as { __mysteryscapes: unknown }).__mysteryscapes = {
      get view() {
        return getView();
      },
      drop,
      adLog: ads.log,
    };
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
      // Interstitial ONLY between rooms (results -> lobby), never mid-puzzle.
      if (prev?.phase === "results" && m.view.phase === "lobby") void this.ads.interstitial("between_rooms");
      this.render();
    }
  }

  private onEvent(e: GameEvent): void {
    const name = (id: string) => this.view?.players.find((p) => p.id === id)?.customization.name ?? "Someone";
    switch (e.e) {
      case "chat":
        if (this.view && !this.view.chat.some((c) => c.id === e.entry.id)) {
          this.view.chat = [...this.view.chat.slice(-49), e.entry];
          this.renderChat(this.view);
        }
        return;
      case "emote":
        this.scene?.showEmote(e.playerId, e.emote);
        if (this.screen !== "playing") this.toast(`${name(e.playerId)} ${e.emote}`);
        return;
      case "ping":
        this.scene?.showPing(e.playerId, e.objectId);
        return;
      case "inspect": {
        const label = this.view?.run ? getRoom(this.view.run.roomId).objects.find((o) => o.id === e.objectId)?.label : e.objectId;
        this.scene?.flashObject(e.objectId, e.found.length > 0);
        if (e.found.length) this.toast(`${label}: you found ${e.found.length === 1 ? "a clue" : e.found.length + " clues"}! (only you can see it)`, "good");
        else this.toast(`${label}: nothing for you here right now.`);
        return;
      }
      case "guess":
        this.toast(e.correct ? `${name(e.playerId)} cracked it!` : `${name(e.playerId)} tried a wrong answer`, e.correct ? "good" : "warn");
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

  /* ---------------- rendering ---------------- */

  private toast(text: string, kind: "info" | "good" | "warn" = "info"): void {
    const t = h("div", { class: `toast ${kind}` }, text);
    this.toastBox.append(t);
    while (this.toastBox.children.length > 5) this.toastBox.firstChild?.remove();
    setTimeout(() => t.remove(), kind === "info" && text.startsWith("Hint") ? 9000 : 4500);
  }

  private setScreen(s: Screen): boolean {
    if (this.screen === s) return false;
    this.screen = s;
    clear(this.root);
    this.root.className = `app screen-${s}`;
    window.scrollTo(0, 0); // new screen starts at the top (matters on phones, where the lobby scrolls)
    // force the clue/hint panels to render on the first view of a screen (an empty clue list has signature "")
    this.clueSig = this.hintSig = "\u0000";
    if (s !== "playing") {
      this.game?.destroy(true);
      this.game = null;
      this.scene = null;
      window.clearInterval(this.timerHandle);
      this.currentPuzzleId = null;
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
    this.chatLog.replaceChildren(
      ...v.chat.map((c) => h("div", { class: `chat-line${c.quick ? " quick" : ""}` }, h("b", { style: `color:${color(c.playerId)}` }, c.name + ": "), c.text)),
    );
    if (atBottom) this.chatLog.scrollTop = this.chatLog.scrollHeight;
  }

  /* menu */
  private showMenu(): void {
    this.view = null;
    this.setScreen("menu");
    const codeInput = h("input", { class: "code-input", testid: "join-code", placeholder: "CODE", maxlength: 5, value: INVITE_CODE, autocomplete: "off" });
    codeInput.addEventListener("input", () => (codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "")));
    codeInput.addEventListener("keydown", (e) => e.key === "Enter" && void this.joinRoom(codeInput.value));
    const createBtn = h("button", { class: "btn primary big", testid: "create-room" }, "Create a room");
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
        h("header", { class: "hero" }, h("h1", {}, "Mysteryscapes"), h("p", {}, "Escape mysterious rooms with 2–4 friends, anywhere in the world. Everyone sees different clues, and no room plays the same way twice.")),
        h(
          "div",
          { class: "menu-grid" },
          h("section", { class: "panel" }, h("h2", {}, "Your character"), this.customizer((c) => {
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
            h("ul", { class: "how" }, h("li", {}, "Search the room: some clues only appear on YOUR screen."), h("li", {}, "Talk it out in chat, ping objects, combine clues."), h("li", {}, "Crack every lock to escape. Faster escapes earn more stars and coins.")),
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
    const draw = () => {
      preview.replaceChildren(avatarCanvas(c, 2));
      clear(opts);
      for (const slot of ["color", "body", "hat"] as const) {
        const row = h("div", { class: "opt-row" }, h("span", { class: "opt-label" }, slot));
        for (const it of COSMETICS.filter((x) => x.slot === slot)) {
          const selected = (c as unknown as Record<string, string>)[slot] === it.value;
          const b = h(
            "button",
            { class: `opt${selected ? " sel" : ""}${owns(it) ? "" : " locked"}`, testid: `opt-${slot}-${it.value}`, title: owns(it) ? it.name : `${it.name} – unlock for ${it.cost} coins in the shop`, disabled: !owns(it) },
            slot === "color" ? h("span", { class: "swatch", style: `background:${colorHex(it.value)}` }) : it.name,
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
    const opts = h("div", { class: "opts" });
    box.append(h("div", { class: "row" }, preview, h("div", { class: "grow" }, h("label", {}, "Name"), name)), opts);
    draw();
    return box;
  }

  /* lobby */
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
          avatarCanvas(p.customization, 1),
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
          { class: `room-opt${v.selectedRoom === id ? " sel" : ""}`, testid: `room-select-${id}`, disabled: !isHost, onclick: () => this.send({ type: "select_room", roomId: id }) },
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
          h("div", {}, h("div", { class: "muted" }, "Room code"), h("div", { class: "room-code", testid: "room-code" }, v.roomCode)),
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
          `${it.name} (${it.slot})`,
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

  /* playing */
  private renderPlaying(v: ClientView): void {
    const run = v.run!;
    const room = getRoom(run.roomId);
    if (this.setScreen("playing")) {
      const stage = h("div", { class: "stage", testid: "stage" });
      this.stage = stage;
      const hud = h("div", { class: "hud" });
      const puzzle = h("section", { class: "panel puzzle", testid: "puzzle-panel" });
      const clues = h("section", { class: "panel clues" });
      const search = h("section", { class: "panel search" });
      const hints = h("section", { class: "panel hints" });
      const tools = h(
        "div",
        { class: "tools" },
        h("button", { class: "btn small", testid: "ping-mode", onclick: (e) => this.togglePing(e.currentTarget as HTMLButtonElement) }, "📍 Ping mode"),
        ...EMOTES.map((em, i) => h("button", { class: "emote", testid: `emote-${i}`, onclick: () => this.send({ type: "emote", emote: em }) }, em)),
      );
      this.playParts = { hud, puzzle, clues, search, hints };
      this.root.append(
        h("div", { class: "play" }, h("div", { class: "main" }, hud, stage, tools, h("p", { class: "muted small" }, "Click an object to search it · click the floor to walk · Shift/right-click or Ping mode to point at something")), h("aside", { class: "side" }, puzzle, clues, search, hints, this.chatPanel)),
      );
      const { game, scene } = createGame(stage);
      this.game = game;
      void scene.then((sc) => {
        this.scene = sc;
        sc.cb = {
          onFloorClick: (x, y) => this.send({ type: "move", x, y }),
          onObjectClick: (id, ping) => this.send(ping ? { type: "ping", objectId: id } : { type: "inspect", objectId: id }),
        };
        if (this.view) sc.applyView(this.view);
      });
      this.timerHandle = window.setInterval(() => this.updateTimer(), 500);
    }
    this.scene?.applyView(v);
    const p = this.playParts;
    const story = room.stories.find((s) => s.id === run.storyId);
    p.hud.replaceChildren(
      h("div", { class: "hud-room" }, h("b", {}, room.name), h("span", { class: "muted" }, story?.intro ?? "")),
      h("div", { class: "hud-stats" },
        h("span", { testid: "puzzle-progress" }, `Lock ${run.puzzleIndex + 1}/${run.puzzleCount}`),
        h("span", { class: "timer", testid: "timer" }),
        h("span", {}, `Target ${fmtTime(run.targetSeconds)}`),
        h("span", { testid: "wrong-count" }, `✗ ${run.wrongGuesses}`),
        h("span", { testid: "hint-tokens" }, `💡 ${run.hintTokens}`),
        h("span", { class: "wallet", testid: "wallet-coins" }, `🪙 ${v.wallet?.coins ?? 0}`),
      ),
    );
    this.updateTimer();
    const cur = run.current;
    if (cur && cur.id !== this.currentPuzzleId) {
      this.currentPuzzleId = cur.id;
      const device = room.objects.find((o) => o.id === cur.objectId);
      p.puzzle.replaceChildren(
        h("h3", {}, cur.title, h("small", { class: "muted" }, ` · at the ${device?.label ?? "device"}`)),
        h("p", {}, cur.prompt),
        puzzleWidget(cur, (answer) => this.send({ type: "submit", puzzleId: cur.id, answer })),
      );
    }
    const sig = v.myClues.map((c) => c.id).join();
    if (sig !== this.clueSig) {
      this.clueSig = sig;
      p.clues.replaceChildren(
        h("h3", {}, "Your private clues ", h("small", { class: "muted" }, "(only you see these, so share them!)")),
        v.myClues.length
          ? h("ul", { class: "clue-list", testid: "clue-list" }, ...v.myClues.map((c) => h("li", { "data-fact": JSON.stringify(c.fact), "data-clue": c.id, testid: "clue" }, h("span", { class: "where" }, room.objects.find((o) => o.id === c.objectId)?.label ?? ""), c.text)))
          : h("p", { class: "muted", testid: "clue-list-empty" }, "Search objects in the room to find clues meant for you."),
      );
    }
    const searched = new Map(run.searched.map((s) => [s.objectId, s.by]));
    p.search.replaceChildren(
      h("h3", {}, "Search"),
      h(
        "div",
        { class: "search-grid" },
        ...room.objects.filter((o) => o.kind === "hiding").map((o) => {
          const by = searched.get(o.id) ?? [];
          return h(
            "button",
            { class: `chip small${by.includes(v.you) ? " done" : ""}`, testid: `search-${o.id}`, title: by.length ? `Searched by ${by.map((id) => v.players.find((x) => x.id === id)?.customization.name).join(", ")}` : "Not searched yet", onclick: () => this.send({ type: "inspect", objectId: o.id }) },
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
        run.hints.length ? h("ol", { class: "hint-list", testid: "hint-list" }, ...run.hints.map((t) => h("li", {}, t))) : h("p", { class: "muted" }, "Stuck? Hints nudge you without giving the answer away."),
        h("button", { class: "btn", testid: "hint", disabled: run.hints.length >= 3, onclick: () => this.openHintModal() }, run.hints.length >= 3 ? "No more hints for this lock" : "Get a hint…"),
      );
    }
    if (this.modal && !run.current) this.closeModal();
  }

  private updateTimer(): void {
    const run = this.view?.run;
    const el = this.playParts.hud?.querySelector<HTMLElement>("[data-testid=timer]");
    if (!run || !el) return;
    const elapsed = (Date.now() + this.clockSkew - run.startedAt) / 1000 + run.penaltySeconds;
    el.textContent = `⏱ ${fmtTime(elapsed)}`;
    el.classList.toggle("over", elapsed > run.targetSeconds);
  }

  private togglePing(btn: HTMLButtonElement): void {
    if (!this.scene) return;
    this.scene.pingMode = !this.scene.pingMode;
    btn.classList.toggle("sel", this.scene.pingMode);
    btn.textContent = this.scene.pingMode ? "📍 Ping mode ON" : "📍 Ping mode";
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
    if (run.hintTokens > 0) {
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
    this.modal = h("div", { class: "modal" }, body);
    document.body.append(this.modal);
  }

  private closeModal(): void {
    this.modal?.remove();
    this.modal = null;
  }

  /* results */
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
          h("div", { class: "muted" }, room.name),
          h("h1", {}, r.escaped ? "You escaped!" : "Run over"),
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
