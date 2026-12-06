import type { Customization, Fact, PuzzlePublic, RoleId, RoomId, Vec2 } from "./types";
import type { AnimState, Pose } from "./presence";
import type { Anim, Facing } from "./movement";
import type { Award } from "./awards";

/** v2: Daily Case, lockout, awards, epilogue, share summary, notebook labels. Every v2 field is optional. */
export const PROTOCOL_VERSION = 2;
export const MAX_MESSAGE_BYTES = 4096;

export type RoomChoice = RoomId | "random" | "daily";
export type Phase = "lobby" | "playing" | "results";

/** Client -> server */
export type ClientMessage =
  | { type: "hello"; profileId: string; customization: Customization }
  | { type: "resume"; playerId: string; token: string }
  | { type: "set_customization"; customization: Customization }
  | { type: "select_role"; role: RoleId }
  | { type: "set_ready"; ready: boolean }
  | { type: "select_room"; roomId: RoomChoice }
  | { type: "start" }
  | { type: "move"; x: number; y: number }
  /** High-frequency position stream for walking characters (~10 Hz). Relayed to everyone as a "pose" event; no full state broadcast. */
  | { type: "pose"; x: number; y: number; facing: Facing; anim: Anim }
  /** The player opened (objectId) or closed (null) a close-up view. Teammates see that, never the private content. */
  | { type: "inspecting"; objectId: string | null }
  /** 3D client: free-roam pose in metres on the room floor (x right, z towards the camera side), yaw ry. Relayed as "pose3d", no full state broadcast. */
  | { type: "pose3d"; x: number; z: number; ry: number; anim?: AnimState }
  | { type: "inspect"; objectId: string }
  | { type: "submit"; puzzleId: string; answer: string }
  | { type: "hint"; viaAd?: boolean; viaCoins?: boolean }
  | { type: "chat"; text: string; quick?: boolean }
  | { type: "emote"; emote: string }
  | { type: "ping"; objectId: string }
  | { type: "claim_bonus" }
  | { type: "next_room" }
  | { type: "abandon" }
  | { type: "buy"; itemId: string }
  | { type: "leave" };

export interface ViewPlayer {
  id: string;
  customization: Customization;
  role: RoleId;
  ready: boolean;
  connected: boolean;
  left: boolean;
  isHost: boolean;
  pos: Vec2;
  /** Optional (added for walking characters); older servers omit them. */
  facing?: Facing;
  anim?: Anim;
  /** Last 3D pose (optional: only 3D clients send it). */
  pose3d?: Pose | null;
  inspecting?: string | null;
}

export interface ViewClue {
  id: string;
  puzzleId: string;
  objectId: string;
  text: string;
  fact: Fact; // the player's own private info (never the answer)
  /** v2: device label for the notebook, e.g. "Safe" (from the device mapping, never the answer). */
  puzzleLabel?: string;
  /** v2: index of the puzzle this clue belongs to (notebook grouping). */
  puzzleIndex?: number;
}

export interface ViewRun {
  runId: string;
  roomId: RoomId;
  storyId: string;
  puzzleIndex: number;
  puzzleCount: number;
  current: PuzzlePublic | null;
  solved: string[];
  startedAt: number;
  targetSeconds: number;
  penaltySeconds: number;
  wrongGuesses: number;
  hintsUsed: number;
  hintTokens: number;
  adHintsLeft: number;
  hints: string[]; // revealed hints for the current puzzle
  searched: { objectId: string; by: string[] }[];
  /** v2: server time until which the current device is locked after repeated wrong codes (team-wide). */
  lockedUntil?: number;
  /** v2: wrong codes on the current puzzle (drives the lockout warning). */
  strikes?: number;
  /** v2: present when this run is the Daily Case. */
  daily?: { key: string };
}

export interface ViewResult {
  escaped: boolean;
  roomId: RoomId;
  storyId: string;
  elapsedSeconds: number;
  stars: number;
  score: number;
  coins: number;
  bonusClaimed: boolean;
  wrongGuesses: number;
  hintsUsed: number;
  /** v2: spoiler-free per-lock summary for the share card. */
  puzzles?: { wrong: number; hinted: boolean }[];
  /** v2: positive-only team awards. */
  awards?: Award[];
  /** v2: "Case closed" reveal; only ever sent in the results phase. */
  epilogue?: string[];
  /** v2: present when the run was the Daily Case. */
  daily?: { key: string };
  /** v2: team size, for the share card. */
  players?: number;
}

export interface Wallet {
  coins: number;
  unlocked: string[];
}

/** Everything one specific player is allowed to know. Built by toClientView(). */
export interface ClientView {
  roomCode: string;
  phase: Phase;
  you: string;
  hostId: string | null;
  selectedRoom: RoomChoice;
  roomsCompleted: number;
  players: ViewPlayer[];
  run: ViewRun | null;
  myClues: ViewClue[]; // current puzzle only
  /** v2: the player's OWN clues from already-solved puzzles, newest puzzle first (personal notebook). */
  notebook?: ViewClue[];
  result: ViewResult | null;
  chat: ChatEntry[];
  wallet: Wallet | null;
  serverNow: number;
  /** v2: today's Daily Case (server clock) so the lobby can label it. */
  daily?: { key: string; roomId: RoomId };
}

export interface ChatEntry {
  id: number;
  playerId: string;
  name: string;
  text: string;
  quick: boolean;
  at: number;
}

export type GameEvent =
  | { e: "chat"; entry: ChatEntry }
  | { e: "emote"; playerId: string; emote: string }
  | { e: "ping"; playerId: string; objectId: string }
  | { e: "inspect"; playerId: string; objectId: string; found: string[] } // found only populated for the inspector
  | { e: "pose"; playerId: string; x: number; y: number; facing: Facing; anim: Anim; at: number }
  | { e: "inspecting"; playerId: string; objectId: string | null }
  | { e: "guess"; playerId: string; puzzleId: string; correct: boolean }
  | { e: "hint"; text: string }
  | { e: "advance"; puzzleIndex: number }
  | { e: "escaped" }
  | { e: "info"; text: string }
  /** v2: the current device is locked for everyone until `until` (server time). */
  | { e: "lockout"; puzzleId: string; until: number; seconds: number }
  | { e: "purchase"; ok: boolean; itemId: string; error?: string }
  | { e: "bonus"; coins: number }
  | { e: "pose3d"; playerId: string; pose: Pose; t: number };

/** Server -> client */
export type ServerMessage =
  | { type: "welcome"; playerId: string; token: string; roomCode: string; protocol: number }
  | { type: "state"; view: ClientView }
  | { type: "event"; event: GameEvent }
  | { type: "error"; code: string; message: string };
