import type { Customization, Fragment, GeneratedRun, RoleId, RoomId, Vec2 } from "./types";
import { MAX_PLAYERS, MIN_PLAYERS } from "./types";
import type { ChatEntry, ClientMessage, GameEvent, Phase, RoomChoice } from "./protocol";
import type { RunRecord } from "./persistence";
import { POSE3D_MAX_SPEED, POSE_MIN_INTERVAL_MS, sanitizePose, type Pose } from "./presence";
import { getRoom, ROOM_IDS, WORLD } from "./content/rooms";
import { getFloorPlan } from "./content/floorplans";
import { MOVE_LIMITS, constrainStep, isAnim, isFacing, nearestWalkable, type Anim, type Facing } from "./movement";
import { EMOTES, ROLES } from "./content/catalog";
import { generateValidRun } from "./generator";
import { HINT_COIN_COST, MAX_AD_HINTS, START_HINT_TOKENS, WRONG_GUESS_PENALTY_SECONDS, bonusCoins, lockoutMs, scoreRun } from "./scoring";
import { dailyKey, dailyRoomId, dailySeed } from "./daily";
import { computeAwards, type Award } from "./awards";
import { normalizeGrid } from "./puzzles/grid";
import { filterText } from "./safety";
import { CHAT_MODES, isSafeChatText, type ChatMode } from "./safechat";
import type { EscapeInfo } from "./achievements";
import { normalizeColors } from "./puzzles/colormix";

/**
 * How long a seat is kept for a player whose socket dropped (phone app switch, backgrounded/frozen tab,
 * laptop sleep, flaky network). Generous on purpose: playtest 1 showed teammates vanishing for good after 90 s.
 */
export const RECONNECT_GRACE_MS = { lobby: 120_000, playing: 300_000, results: 180_000 } as const;
/** A player's own clue spots start to glint this long after a lock appears (sooner once a hint was taken). */
export const GLINT_DELAY_MS = 75_000;
const CHAT_LIMIT = { count: 6, windowMs: 5_000 };
const SUBMIT_COOLDOWN_MS = 800;

export interface PlayerState {
  id: string;
  token: string; // secret for resume; never broadcast
  profileId: string; // never broadcast
  slot: number; // clue-holder index during a run
  customization: Customization;
  role: RoleId;
  ready: boolean;
  connected: boolean;
  disconnectedAt: number | null;
  left: boolean; // gone for good mid-run (kept for history)
  pos: Vec2;
  /** Walking-character presentation state (optional so snapshots from older versions still load). */
  facing?: Facing;
  anim?: Anim;
  inspecting?: string | null;
  lastPoseAt?: number;
  discovered: string[]; // fragment ids this player has found
  chatTimes: number[];
  lastSubmitAt: number;
  lastPingAt: number;
  /** Playtest 1: the tab/app is hidden or frozen (client-reported). Shown to teammates as "away", never removed for it. */
  away?: boolean;
  /** 3D client presence (optional so snapshots from older builds still restore). */
  pose3d?: Pose | null;
  lastPose3dAt?: number;
  /** v2: counters for team awards (optional so older snapshots still load). */
  stats?: { searches: number; clues: number; correctGuesses: number; messages: number; pings: number; emotes: number };
}

export interface RunProgress {
  runId: string;
  run: GeneratedRun; // contains seed + answers: SERVER ONLY
  generationAttempts: number;
  puzzleIndex: number;
  solved: string[];
  startedAt: number;
  wrongGuesses: number;
  hintsUsed: number;
  hintTokens: number;
  adHintsUsed: number;
  revealed: Record<string, string[]>; // puzzleId -> hint texts
  searched: Record<string, string[]>; // objectId -> player ids (current puzzle)
  /** Playtest 1 (optional for old snapshots): when the current lock appeared (drives the clue glint). */
  puzzleStartedAt?: number;
  /** v2 (optional for old snapshots): wrong codes per puzzle, lockout end per puzzle, Daily Case key. */
  strikes?: Record<string, number>;
  lockUntil?: Record<string, number>;
  dailyKey?: string;
}

export interface RunResult {
  escaped: boolean;
  roomId: RoomId;
  storyId: string;
  elapsedSeconds: number;
  stars: number;
  score: number;
  coins: number;
  wrongGuesses: number;
  hintsUsed: number;
  bonusClaimedBy: string[];
  puzzles?: { wrong: number; hinted: boolean }[];
  awards?: Award[];
  epilogue?: string[];
  dailyKey?: string;
  players?: number;
}

export interface RoomState {
  code: string;
  phase: Phase;
  players: PlayerState[];
  hostId: string | null;
  selectedRoom: RoomChoice;
  progress: RunProgress | null;
  result: RunResult | null;
  chat: ChatEntry[];
  chatSeq: number;
  roomsCompleted: number;
  createdAt: number;
  /** v3 (optional for old snapshots): chat mode, removed profiles, reports already filed (reporter:target). */
  chatMode?: ChatMode;
  banned?: string[];
  reports?: string[];
}

/** A player report for the developers (never contains seeds, answers or tokens). */
export interface PlayerReport {
  roomCode: string;
  reporterName: string;
  targetName: string;
  targetProfileHash: string;
  reason: string;
  lines: string[]; // the reported player's recent chat lines (already filtered)
  at: number;
}

/** Side effects the hosting server must perform (persistence). Keeps the rules pure and portable. */
export type Effect =
  | { fx: "award"; profileId: string; amount: number; reason: string }
  | { fx: "record_run"; record: RunRecord }
  /** v3: achievements + streak for one escape (per player). */
  | { fx: "progress"; profileId: string; playerId: string; info: EscapeInfo }
  /** v3: store a player report privately. */
  | { fx: "report"; report: PlayerReport }
  /** v3: close this player's socket (host kick). */
  | { fx: "disconnect"; playerId: string };

export interface Outgoing {
  to: "all" | string; // player id
  event: GameEvent;
}

export interface Ctx {
  now: number;
  random: () => number; // server entropy (crypto-backed in production)
}

export interface Reply {
  ok: boolean;
  error?: string;
  events: Outgoing[];
  effects: Effect[];
  changed: boolean;
}

const ok = (events: Outgoing[] = [], effects: Effect[] = [], changed = true): Reply => ({ ok: true, events, effects, changed });
const fail = (error: string): Reply => ({ ok: false, error, events: [], effects: [], changed: false });

export function createRoom(code: string, now: number): RoomState {
  return {
    code,
    phase: "lobby",
    players: [],
    hostId: null,
    selectedRoom: "study",
    progress: null,
    result: null,
    chat: [],
    chatSeq: 0,
    roomsCompleted: 0,
    createdAt: now,
  };
}

function spawnPos(index: number, roomId: RoomId = "study"): Vec2 {
  const room = getRoom(roomId);
  const plan = getFloorPlan(roomId);
  if (plan) {
    const s = plan.spawn[index % plan.spawn.length];
    return { x: s.x + Math.floor(index / plan.spawn.length) * 24, y: s.y };
  }
  return { x: 380 + index * 70, y: Math.round((room.floor.top + room.floor.bottom) / 2) };
}

function resetPresence(p: PlayerState): void {
  p.pose3d = null;
  p.inspecting = null;
  p.lastPose3dAt = 0;
}

export function activePlayers(s: RoomState): PlayerState[] {
  return s.players.filter((p) => !p.left);
}

export function addPlayer(
  s: RoomState,
  p: { id: string; token: string; profileId: string; customization: Customization },
  _now: number,
): Reply {
  if (s.banned?.includes(p.profileId)) return fail("The host removed you from this room");
  if (s.phase !== "lobby") {
    // Playtest 1: someone whose seat expired (e.g. phone was in the background too long) can take it back.
    const old = s.players.find((x) => x.left && x.profileId === p.profileId);
    if (!old || activePlayers(s).length >= MAX_PLAYERS) return fail("A run is already in progress in this room");
    old.id = p.id;
    old.token = p.token;
    old.left = false;
    old.connected = true;
    old.disconnectedAt = null;
    old.away = false;
    old.inspecting = null;
    return ok([{ to: "all", event: { e: "info", text: `${old.customization.name} is back` } }]);
  }
  if (activePlayers(s).length >= MAX_PLAYERS) return fail("Room is full (max 4 players)");
  if (s.players.some((x) => x.id === p.id)) return fail("Already in room");
  const used = new Set(s.players.map((x) => x.role));
  const role = ROLES.find((r) => !used.has(r.id))?.id ?? "detective";
  s.players.push({
    ...p,
    slot: s.players.length,
    role,
    ready: false,
    connected: true,
    disconnectedAt: null,
    left: false,
    pos: spawnPos(s.players.length),
    discovered: [],
    chatTimes: [],
    lastSubmitAt: 0,
    lastPingAt: 0,
  });
  if (!s.hostId) s.hostId = p.id;
  return ok([{ to: "all", event: { e: "info", text: `${p.customization.name} joined` } }]);
}

export function findByToken(s: RoomState, playerId: string, token: string): PlayerState | undefined {
  return s.players.find((p) => p.id === playerId && p.token === token && !p.left);
}

export function setConnected(s: RoomState, playerId: string, connected: boolean, now: number): Reply {
  const p = s.players.find((x) => x.id === playerId);
  if (!p) return fail("Unknown player");
  p.connected = connected;
  p.disconnectedAt = connected ? null : now;
  if (connected) p.away = false;
  if (!connected) p.inspecting = null;
  const text = connected ? `${p.customization.name} is back` : `${p.customization.name} lost connection…`;
  return ok([{ to: "all", event: { e: "info", text } }]);
}

/** Reliability: a host whose connection has been gone this long hands the host role to a connected teammate. */
export const HOST_HANDOFF_MS = 20_000;

/** Host migration: if the host has been disconnected for HOST_HANDOFF_MS, the longest-seated connected player becomes host. */
export function migrateHost(s: RoomState, now: number): Reply {
  const host = s.players.find((p) => p.id === s.hostId);
  const hostGone = !host || host.left || (!host.connected && host.disconnectedAt !== null && now - host.disconnectedAt >= HOST_HANDOFF_MS);
  if (!hostGone) return ok([], [], false);
  const next = activePlayers(s).find((p) => p.connected && p.id !== s.hostId);
  if (!next) return ok([], [], false);
  s.hostId = next.id;
  return ok([{ to: "all", event: { e: "info", text: `${next.customization.name} is now the host` } }], [], true);
}

/** Called periodically. Removes players whose reconnect grace expired; mid-run their clues are handed to teammates. */
export function expireDisconnected(s: RoomState, now: number): Reply {
  const events: Outgoing[] = [];
  let changed = false;
  const mig = migrateHost(s, now);
  if (mig.changed) {
    changed = true;
    events.push(...mig.events);
  }
  for (const p of [...s.players]) {
    if (p.connected || p.left || p.disconnectedAt === null) continue;
    if (now - p.disconnectedAt < RECONNECT_GRACE_MS[s.phase]) continue;
    changed = true;
    events.push(...removePlayer(s, p.id).events);
  }
  return ok(events, [], changed);
}

export function removePlayer(s: RoomState, playerId: string): Reply {
  const p = s.players.find((x) => x.id === playerId);
  if (!p) return fail("Unknown player");
  const events: Outgoing[] = [{ to: "all", event: { e: "info", text: `${p.customization.name} left the room` } }];
  if (s.phase === "playing" && s.progress) {
    p.left = true;
    p.connected = false;
    p.inspecting = null;
    // Hand this player's clues to remaining teammates so the run stays solvable.
    const remaining = activePlayers(s);
    if (remaining.length > 0) {
      let i = 0;
      for (const puzzle of s.progress.run.puzzles) {
        for (const f of puzzle.fragments) {
          if (f.holder !== p.slot) continue;
          const to = remaining[i++ % remaining.length];
          f.holder = to.slot;
          if (!to.discovered.includes(f.id)) to.discovered.push(f.id);
        }
      }
      events.push({ to: "all", event: { e: "info", text: `${p.customization.name}'s clues were handed to the team` } });
    }
  } else {
    s.players = s.players.filter((x) => x.id !== playerId);
    s.players.forEach((x, i) => (x.slot = i));
  }
  if (s.hostId === playerId) s.hostId = activePlayers(s).find((x) => x.connected)?.id ?? activePlayers(s)[0]?.id ?? null;
  return ok(events);
}

function currentPuzzle(s: RoomState) {
  const pr = s.progress;
  if (!pr) return null;
  return pr.run.puzzles[pr.puzzleIndex] ?? null;
}

function elapsedSeconds(pr: RunProgress, now: number): number {
  return Math.max(0, (now - pr.startedAt) / 1000) + pr.wrongGuesses * WRONG_GUESS_PENALTY_SECONDS;
}

export function normalizeAnswer(kind: string, raw: string): string {
  const s = String(raw ?? "").slice(0, 200);
  switch (kind) {
    case "combination_lock":
      return s.replace(/\D/g, "");
    case "cipher":
      return s.toUpperCase().replace(/[^A-Z]/g, "");
    case "grid_cells":
      return normalizeGrid(s);
    case "color_mix":
      return normalizeColors(s);
    case "sequence_order":
      return s
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean)
        .join(",");
    default:
      return s.replace(/\s/g, "");
  }
}

function renderHint(s: RoomState, puzzleFragments: Fragment[], spec: GeneratedRun["puzzles"][number]["hints"][number]): string {
  const room = getRoom(s.progress!.run.roomId);
  if (spec.t === "holders") {
    const list = [...new Set(puzzleFragments.map((f) => f.holder))]
      .map((slot) => s.players.find((p) => p.slot === slot)?.customization.name ?? "someone");
    const names = list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : list.join("");
    return `Clues for this puzzle are held by ${names}. Ask them what they found.`;
  }
  if (spec.t === "places") {
    const labels = [...new Set(puzzleFragments.map((f) => room.objects.find((o) => o.id === f.objectId)?.label ?? f.objectId))];
    return `Search these spots: ${labels.join(", ")}.`;
  }
  return spec.text;
}

export function handleMessage(s: RoomState, playerId: string, msg: ClientMessage, ctx: Ctx): Reply {
  const me = s.players.find((p) => p.id === playerId && !p.left);
  if (!me) return fail("Not in this room");
  const isHost = s.hostId === playerId;

  switch (msg.type) {
    case "set_customization": {
      if (s.phase !== "lobby") return fail("You can only change looks in the lobby");
      me.customization = msg.customization; // already sanitised by the host server against the wallet
      return ok();
    }
    case "select_role": {
      if (s.phase !== "lobby") return fail("Roles are locked during a run");
      if (!ROLES.some((r) => r.id === msg.role)) return fail("Unknown role");
      if (s.players.some((p) => p.id !== me.id && p.role === msg.role)) return fail("Another player already has that role");
      me.role = msg.role;
      me.ready = false;
      return ok();
    }
    case "set_ready": {
      if (s.phase !== "lobby") return fail("Not in lobby");
      me.ready = !!msg.ready;
      return ok();
    }
    case "select_room": {
      if (s.phase !== "lobby") return fail("Not in lobby");
      if (!isHost) return fail("Only the host picks the room");
      if (msg.roomId !== "random" && msg.roomId !== "daily" && !ROOM_IDS.includes(msg.roomId)) return fail("Unknown room");
      s.selectedRoom = msg.roomId;
      return ok();
    }
    case "start":
      return startRun(s, playerId, ctx);
    case "move": {
      if (s.phase !== "playing" || !s.progress) return fail("Not playing");
      const room = getRoom(s.progress.run.roomId);
      const x = Number(msg.x), y = Number(msg.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return fail("Bad position");
      const plan = getFloorPlan(room.id);
      me.pos = plan
        ? roundPos(nearestWalkable(plan, { x, y }))
        : { x: Math.round(Math.min(WORLD.width - 20, Math.max(20, x))), y: Math.round(Math.min(room.floor.bottom, Math.max(room.floor.top, y))) };
      me.anim = "idle";
      return ok();
    }
    case "pose":
      return pose(s, me, msg, ctx);
    case "pose3d": {
      if (s.phase !== "playing" || !s.progress) return ok([], [], false); // stale packets after a phase change: drop quietly
      if (ctx.now - (me.lastPose3dAt ?? 0) < POSE_MIN_INTERVAL_MS) return ok([], [], false);
      const pose = sanitizePose(msg);
      if (!pose) return fail("Bad pose");
      // speed cap (teleport guard): clamp the step from the last accepted pose
      if (me.pose3d && me.lastPose3dAt) {
        const maxStep = POSE3D_MAX_SPEED * MOVE_LIMITS.speedSlack * Math.max(0.1, (ctx.now - me.lastPose3dAt) / 1000);
        const dx = pose.x - me.pose3d.x, dz = pose.z - me.pose3d.z;
        const d = Math.hypot(dx, dz);
        if (d > maxStep) {
          pose.x = Math.round((me.pose3d.x + (dx / d) * maxStep) * 1000) / 1000;
          pose.z = Math.round((me.pose3d.z + (dz / d) * maxStep) * 1000) / 1000;
        }
      }
      me.lastPose3dAt = ctx.now;
      me.pose3d = pose;
      // Event only: no full state broadcast, no snapshot write.
      return ok([{ to: "all", event: { e: "pose3d", playerId: me.id, pose, t: ctx.now } }], [], false);
    }
    case "inspecting": {
      if (s.phase !== "playing" || !s.progress) return fail("Not playing");
      const id = msg.objectId === null ? null : String(msg.objectId);
      if (id !== null && !getRoom(s.progress.run.roomId).objects.some((o) => o.id === id)) return fail("Unknown object");
      if ((me.inspecting ?? null) === id) return ok([], [], false);
      me.inspecting = id;
      me.anim = id ? "inspect" : "idle";
      return ok([{ to: "all", event: { e: "inspecting", playerId: me.id, objectId: id } }]);
    }
    case "presence": {
      const away = msg.away === true;
      if ((me.away ?? false) === away) return ok([], [], false);
      me.away = away;
      if (away) me.inspecting = null;
      return ok();
    }
    case "inspect":
      return inspect(s, me, msg.objectId);
    case "submit":
      return submit(s, me, msg.puzzleId, msg.answer, ctx);
    case "hint":
      return hint(s, me, msg.viaCoins ? "coins" : msg.viaAd ? "ad" : "token");
    case "chat": {
      const raw = String(msg.text ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 200);
      if (!raw) return fail("Empty message");
      me.chatTimes = me.chatTimes.filter((t) => ctx.now - t < CHAT_LIMIT.windowMs);
      if (me.chatTimes.length >= CHAT_LIMIT.count) return fail("Slow down a little");
      const roomId = s.progress?.run.roomId ?? (s.selectedRoom !== "random" && s.selectedRoom !== "daily" ? s.selectedRoom : null);
      if ((s.chatMode ?? "filtered") === "safe" && !isSafeChatText(raw, roomId))
        return fail("Safe chat is on: use game words, numbers, codes and quick phrases.");
      const text = filterText(raw).text;
      me.chatTimes.push(ctx.now);
      if (s.phase === "playing") bump(me, "messages");
      const entry: ChatEntry = { id: ++s.chatSeq, playerId, name: me.customization.name, text, quick: !!msg.quick, at: ctx.now };
      s.chat = [...s.chat.slice(-49), entry];
      return ok([{ to: "all", event: { e: "chat", entry } }], [], false);
    }
    case "set_chat_mode": {
      if (!isHost) return fail("Only the host can change the chat mode");
      if (!CHAT_MODES.includes(msg.mode)) return fail("Unknown chat mode");
      if ((s.chatMode ?? "filtered") === msg.mode) return ok([], [], false);
      s.chatMode = msg.mode;
      const text = msg.mode === "safe" ? "The host turned on Safe chat: game words, numbers and quick phrases only." : "The host turned Safe chat off (chat is still filtered).";
      return ok([{ to: "all", event: { e: "chat_mode", mode: msg.mode } }, { to: "all", event: { e: "info", text } }]);
    }
    case "kick": {
      if (!isHost) return fail("Only the host can remove players");
      const target = s.players.find((p) => p.id === msg.playerId && !p.left);
      if (!target) return fail("Unknown player");
      if (target.id === me.id) return fail("You can't remove yourself");
      s.banned = [...new Set([...(s.banned ?? []), target.profileId])];
      const r = removePlayer(s, target.id);
      const events: Outgoing[] = [{ to: target.id, event: { e: "kicked" } }, ...r.events.map((e) => (e.event.e === "info" && e.event.text.endsWith("left the room") ? { ...e, event: { e: "info" as const, text: `The host removed ${target.customization.name}.` } } : e))];
      return ok(events, [{ fx: "disconnect", playerId: target.id }]);
    }
    case "report": {
      const target = s.players.find((p) => p.id === msg.playerId);
      if (!target || target.id === me.id) return fail("Unknown player");
      const key = `${me.id}:${target.id}`;
      if (s.reports?.includes(key)) return ok([{ to: me.id, event: { e: "reported", playerId: target.id } }], [], false);
      s.reports = [...(s.reports ?? []).slice(-50), key];
      const reason = filterText(String(msg.reason ?? "").replace(/[\u0000-\u001f\u007f<>]/g, " ").trim().slice(0, 300)).text;
      const lines = s.chat.filter((c) => c.playerId === target.id).slice(-15).map((c) => c.text);
      const report: PlayerReport = { roomCode: s.code, reporterName: me.customization.name, targetName: target.customization.name, targetProfileHash: hashId(target.profileId), reason, lines, at: ctx.now };
      return ok([{ to: me.id, event: { e: "reported", playerId: target.id } }], [{ fx: "report", report }], false);
    }
    case "emote": {
      if (!(EMOTES as readonly string[]).includes(msg.emote)) return fail("Unknown emote");
      if (s.phase === "playing") bump(me, "emotes");
      return ok([{ to: "all", event: { e: "emote", playerId, emote: msg.emote } }], [], false);
    }
    case "ping": {
      if (s.phase !== "playing" || !s.progress) return fail("Not playing");
      const room = getRoom(s.progress.run.roomId);
      if (!room.objects.some((o) => o.id === msg.objectId)) return fail("Unknown object");
      if (ctx.now - me.lastPingAt < 500) return fail("Slow down a little");
      me.lastPingAt = ctx.now;
      bump(me, "pings");
      return ok([{ to: "all", event: { e: "ping", playerId, objectId: msg.objectId } }], [], false);
    }
    case "claim_bonus": {
      if (s.phase !== "results" || !s.result || !s.result.escaped) return fail("No reward to boost");
      if (s.result.bonusClaimedBy.includes(playerId)) return fail("Bonus already claimed");
      s.result.bonusClaimedBy.push(playerId);
      const amount = bonusCoins(s.result.coins);
      return ok([{ to: playerId, event: { e: "bonus", coins: amount } }], [{ fx: "award", profileId: me.profileId, amount, reason: "rewarded_ad_bonus" }]);
    }
    case "next_room": {
      if (s.phase !== "results") return fail("Not on the results screen");
      if (!isHost) return fail("Only the host can continue");
      const last = s.result?.roomId;
      s.phase = "lobby";
      s.progress = null;
      s.result = null;
      if (last) s.selectedRoom = ROOM_IDS[(ROOM_IDS.indexOf(last) + 1) % ROOM_IDS.length];
      s.players = activePlayers(s);
      s.players.forEach((p, i) => {
        p.ready = false;
        p.slot = i;
        p.discovered = [];
        p.pos = spawnPos(i);
        resetPresence(p);
      });
      return ok([{ to: "all", event: { e: "info", text: "Back in the lobby. Pick the next room!" } }]);
    }
    case "abandon": {
      if (s.phase !== "playing") return fail("Not playing");
      if (!isHost) return fail("Only the host can end the run");
      s.phase = "lobby";
      s.progress = null;
      s.players = activePlayers(s);
      s.players.forEach((p, i) => {
        p.ready = false;
        p.slot = i;
        p.discovered = [];
        resetPresence(p);
      });
      return ok([{ to: "all", event: { e: "info", text: "The host ended the run." } }]);
    }
    default:
      return fail("Unsupported message");
  }
}

function startRun(s: RoomState, playerId: string, ctx: Ctx): Reply {
  if (s.phase !== "lobby") return fail("Not in lobby");
  if (s.hostId !== playerId) return fail("Only the host can start");
  const team = activePlayers(s);
  if (team.length < MIN_PLAYERS) return fail("Need at least 2 players");
  if (team.some((p) => !p.connected)) return fail("Wait for everyone to reconnect");
  if (!team.every((p) => p.ready)) return fail("Everyone must be ready");

  // Daily Case: room + seed come from the server's UTC date and the team size, never from the client.
  const day = s.selectedRoom === "daily" ? dailyKey(ctx.now) : undefined;
  const roomId: RoomId = day
    ? dailyRoomId(day)
    : s.selectedRoom === "random" || s.selectedRoom === "daily"
      ? ROOM_IDS[Math.floor(ctx.random() * ROOM_IDS.length)]
      : s.selectedRoom;
  const seed = day ? dailySeed(day, team.length) : Math.floor(ctx.random() * 2 ** 32) >>> 0;
  const { run, attempts } = generateValidRun(seed, team.length, roomId);
  const runId = Array.from({ length: 12 }, () => Math.floor(ctx.random() * 16).toString(16)).join("");
  s.players = team;
  team.forEach((p, i) => {
    p.slot = i;
    p.discovered = [];
    p.pos = spawnPos(i, roomId);
    resetPresence(p);
    p.facing = "N";
    p.anim = "idle";
    p.inspecting = null;
    p.lastPoseAt = ctx.now; // first pose is speed-checked from the spawn point
    p.stats = { searches: 0, clues: 0, correctGuesses: 0, messages: 0, pings: 0, emotes: 0 };
  });
  s.phase = "playing";
  s.result = null;
  s.progress = {
    runId,
    run,
    generationAttempts: attempts,
    puzzleIndex: 0,
    solved: [],
    startedAt: ctx.now,
    puzzleStartedAt: ctx.now,
    wrongGuesses: 0,
    hintsUsed: 0,
    hintTokens: START_HINT_TOKENS,
    adHintsUsed: 0,
    revealed: {},
    searched: {},
    strikes: {},
    lockUntil: {},
    ...(day ? { dailyKey: day } : {}),
  };
  return ok([{ to: "all", event: { e: "info", text: `${getRoom(roomId).name}: the door locks behind you…` } }]);
}

function inspect(s: RoomState, me: PlayerState, objectId: string): Reply {
  if (s.phase !== "playing" || !s.progress) return fail("Not playing");
  const room = getRoom(s.progress.run.roomId);
  const obj = room.objects.find((o) => o.id === objectId);
  if (!obj) return fail("Unknown object");
  const puzzle = currentPuzzle(s);
  // Walk to the object (shared state: everyone sees you go there).
  const plan = getFloorPlan(room.id);
  const spot = plan?.approach[objectId];
  if (spot) {
    me.pos = { x: spot.x, y: spot.y };
    me.facing = spot.facing;
  } else me.pos = { x: Math.round(Math.min(WORLD.width - 20, Math.max(20, obj.x))), y: Math.round(Math.min(room.floor.bottom, Math.max(room.floor.top, obj.y + obj.h / 2 + 10))) };
  const found: string[] = [];
  if (puzzle && obj.kind === "hiding") {
    for (const f of puzzle.fragments) {
      if (f.objectId === objectId && f.holder === me.slot) {
        if (!me.discovered.includes(f.id)) {
          me.discovered.push(f.id);
          bump(me, "clues");
        }
        found.push(f.text);
      }
    }
    bump(me, "searches");
    const by = s.progress.searched[objectId] ?? [];
    if (!by.includes(me.id)) s.progress.searched[objectId] = [...by, me.id];
  }
  return ok([
    { to: me.id, event: { e: "inspect", playerId: me.id, objectId, found } },
    // Teammates only learn that you searched, never what you found.
  ]);
}

function submit(s: RoomState, me: PlayerState, puzzleId: string, answer: string, ctx: Ctx): Reply {
  const pr = s.progress;
  const puzzle = currentPuzzle(s);
  if (s.phase !== "playing" || !pr || !puzzle) return fail("Not playing");
  if (puzzle.pub.id !== puzzleId) return fail("That puzzle is not active");
  if (ctx.now - me.lastSubmitAt < SUBMIT_COOLDOWN_MS) return fail("Too fast, take a breath");
  pr.strikes ??= {};
  pr.lockUntil ??= {};
  const lockedFor = (pr.lockUntil[puzzleId] ?? 0) - ctx.now;
  if (lockedFor > 0) return fail(`Locked for ${Math.ceil(lockedFor / 1000)} s`);
  const guess = normalizeAnswer(puzzle.pub.kind, answer);
  if (guess !== puzzle.answer) {
    me.lastSubmitAt = ctx.now; // brief cooldown after a wrong guess (anti brute-force)
    pr.wrongGuesses++;
    const strikes = (pr.strikes[puzzleId] ?? 0) + 1;
    pr.strikes[puzzleId] = strikes;
    const events: Outgoing[] = [
      { to: "all", event: { e: "guess", playerId: me.id, puzzleId, correct: false } },
      { to: "all", event: { e: "info", text: `Not quite. That code was wrong: +${WRONG_GUESS_PENALTY_SECONDS} s penalty on the team clock.` } },
    ];
    const lock = lockoutMs(strikes);
    if (lock > 0) {
      pr.lockUntil[puzzleId] = ctx.now + lock;
      events.push({ to: "all", event: { e: "lockout", puzzleId, until: ctx.now + lock, seconds: lock / 1000 } });
      events.push({ to: "all", event: { e: "info", text: `Too many wrong codes: the lock jams for ${lock / 1000} s. Compare clues first!` } });
    }
    return ok(events);
  }
  bump(me, "correctGuesses");
  pr.solved.push(puzzleId);
  const events: Outgoing[] = [{ to: "all", event: { e: "guess", playerId: me.id, puzzleId, correct: true } }];
  if (pr.puzzleIndex + 1 < pr.run.puzzles.length) {
    pr.puzzleIndex++;
    pr.searched = {};
    pr.puzzleStartedAt = ctx.now;
    events.push({ to: "all", event: { e: "advance", puzzleIndex: pr.puzzleIndex } });
    events.push({ to: "all", event: { e: "info", text: "Something clicks open. New clues are hidden around the room!" } });
    return ok(events);
  }
  // Escaped!
  const room = getRoom(pr.run.roomId);
  const elapsed = elapsedSeconds(pr, ctx.now);
  const sc = scoreRun({ elapsedSeconds: elapsed, targetSeconds: room.targetSeconds, wrongGuesses: pr.wrongGuesses, hintsUsed: pr.hintsUsed, puzzles: pr.run.puzzles.length });
  s.phase = "results";
  s.roomsCompleted++;
  s.result = {
    escaped: true,
    roomId: room.id,
    storyId: pr.run.storyId,
    elapsedSeconds: Math.round(elapsed),
    stars: sc.stars,
    score: sc.score,
    coins: sc.coins,
    wrongGuesses: pr.wrongGuesses,
    hintsUsed: pr.hintsUsed,
    bonusClaimedBy: [],
    puzzles: pr.run.puzzles.map((p) => ({ wrong: pr.strikes?.[p.pub.id] ?? 0, hinted: (pr.revealed[p.pub.id]?.length ?? 0) > 0 })),
    awards: computeAwards(activePlayers(s).map((p) => ({ playerId: p.id, slot: p.slot, ...(p.stats ?? { searches: 0, clues: 0, correctGuesses: 0, messages: 0, pings: 0, emotes: 0 }) }))),
    epilogue: [...(room.stories.find((st) => st.id === pr.run.storyId)?.epilogue ?? [])],
    players: activePlayers(s).length,
    ...(pr.dailyKey ? { dailyKey: pr.dailyKey } : {}),
  };
  const effects: Effect[] = activePlayers(s).map((p) => ({ fx: "award" as const, profileId: p.profileId, amount: sc.coins, reason: "escape" }));
  const team = activePlayers(s).length;
  for (const p of activePlayers(s))
    effects.push({
      fx: "progress",
      profileId: p.profileId,
      playerId: p.id,
      info: { roomId: room.id, stars: sc.stars, hintsUsed: pr.hintsUsed, wrongGuesses: pr.wrongGuesses, elapsedSeconds: Math.round(elapsed), targetSeconds: room.targetSeconds, players: team, daily: !!pr.dailyKey },
    });
  effects.push({
    fx: "record_run",
    record: {
      runId: pr.runId,
      roomCode: s.code,
      roomId: room.id,
      seed: pr.run.seed,
      generatorVersion: pr.run.generatorVersion,
      attempt: pr.run.attempt,
      fallback: pr.run.fallback,
      playerCount: pr.run.playerCount,
      startedAt: pr.startedAt,
      finishedAt: ctx.now,
      escaped: true,
      stars: sc.stars,
      score: sc.score,
    },
  });
  events.push({ to: "all", event: { e: "escaped" } });
  return ok(events, effects);
}

/**
 * Hints: 2 free tokens per run; when out, the hint modal offers a rewarded ad (max 2/run) OR buying a token with coins.
 * For "coins" the host server must check the wallet balance before calling (the effect deducts it).
 */
function hint(s: RoomState, me: PlayerState, via: "token" | "ad" | "coins"): Reply {
  const pr = s.progress;
  const puzzle = currentPuzzle(s);
  if (s.phase !== "playing" || !pr || !puzzle) return fail("Not playing");
  const revealed = pr.revealed[puzzle.pub.id] ?? [];
  if (revealed.length >= puzzle.hints.length) return fail("No more hints for this puzzle");
  const effects: Effect[] = [];
  if (via === "ad") {
    if (pr.adHintsUsed >= MAX_AD_HINTS) return fail("No more ad hints this run");
    pr.adHintsUsed++;
    pr.hintTokens++;
  } else if (via === "coins") {
    pr.hintTokens++;
    effects.push({ fx: "award", profileId: me.profileId, amount: -HINT_COIN_COST, reason: "hint_purchase" });
  }
  if (pr.hintTokens <= 0) return fail("No hint tokens left. Watch an ad for one more?");
  pr.hintTokens--;
  pr.hintsUsed++;
  const text = renderHint(s, puzzle.fragments, puzzle.hints[revealed.length]);
  pr.revealed[puzzle.pub.id] = [...revealed, text];
  return ok([{ to: "all", event: { e: "hint", text } }], effects);
}

function roundPos(p: Vec2): Vec2 {
  return { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };
}

/**
 * Walking characters: accept a throttled pose stream, validate it against the room's floor plan and a speed cap,
 * then relay it to everyone as a lightweight event (no full-state broadcast, no snapshot churn).
 */
function pose(s: RoomState, me: PlayerState, msg: Extract<ClientMessage, { type: "pose" }>, ctx: Ctx): Reply {
  if (s.phase !== "playing" || !s.progress) return fail("Not playing");
  const x = Number(msg.x), y = Number(msg.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return fail("Bad position");
  const last = me.lastPoseAt ?? 0;
  const dt = ctx.now - last;
  if (last && dt < MOVE_LIMITS.minPoseIntervalMs) return ok([], [], false); // silently drop floods
  const room = getRoom(s.progress.run.roomId);
  const plan = getFloorPlan(room.id);
  const next = plan
    ? constrainStep(plan, me.pos, { x, y }, last ? dt : 1000)
    : { x: Math.round(Math.min(WORLD.width - 20, Math.max(20, x))), y: Math.round(Math.min(room.floor.bottom, Math.max(room.floor.top, y))) };
  me.pos = next;
  me.lastPoseAt = ctx.now;
  if (isFacing(msg.facing)) me.facing = msg.facing;
  me.anim = isAnim(msg.anim) ? msg.anim : "idle";
  if (me.anim === "walk" && me.inspecting) me.inspecting = null; // walking away closes the close-up for others
  return ok(
    [{ to: "all", event: { e: "pose", playerId: me.id, x: next.x, y: next.y, facing: me.facing ?? "S", anim: me.anim, at: ctx.now } }],
    [],
    false,
  );
}

function bump(p: PlayerState, key: keyof NonNullable<PlayerState["stats"]>, n = 1): void {
  p.stats ??= { searches: 0, clues: 0, correctGuesses: 0, messages: 0, pings: 0, emotes: 0 };
  p.stats[key] += n;
}

/** FNV-1a: a short one-way tag so reports about the same guest can be grouped without storing the raw id. */
function hashId(id: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
