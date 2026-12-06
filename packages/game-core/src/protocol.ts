import type { Customization, Fact, PuzzlePublic, RoleId, RoomId, Vec2 } from "./types";
import type { AnimState, Pose } from "./presence";

export const PROTOCOL_VERSION = 1;
export const MAX_MESSAGE_BYTES = 4096;

export type RoomChoice = RoomId | "random";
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
  /** Free-roam avatar pose (3D / realistic 2D clients). Relayed to teammates, never triggers a full state broadcast. */
  | { type: "pose"; x: number; z: number; ry: number; anim?: AnimState }
  /** The player opened (objectId) or closed (null) a close-up. Teammates see THAT you inspect, never what you find. */
  | { type: "set_inspecting"; objectId: string | null }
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
  /** Last free-roam pose (optional: absent for classic clients / before the first pose). */
  pose?: Pose | null;
  /** Public id of the object this player is looking at in close-up, if any. */
  inspecting?: string | null;
}

export interface ViewClue {
  id: string;
  puzzleId: string;
  objectId: string;
  text: string;
  fact: Fact; // the player's own private info (never the answer)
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
  myClues: ViewClue[];
  result: ViewResult | null;
  chat: ChatEntry[];
  wallet: Wallet | null;
  serverNow: number;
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
  | { e: "guess"; playerId: string; puzzleId: string; correct: boolean }
  | { e: "hint"; text: string }
  | { e: "advance"; puzzleIndex: number }
  | { e: "escaped" }
  | { e: "info"; text: string }
  | { e: "purchase"; ok: boolean; itemId: string; error?: string }
  | { e: "bonus"; coins: number }
  | { e: "pose"; playerId: string; pose: Pose; t: number }
  | { e: "inspecting"; playerId: string; objectId: string | null };

/** Server -> client */
export type ServerMessage =
  | { type: "welcome"; playerId: string; token: string; roomCode: string; protocol: number }
  | { type: "state"; view: ClientView }
  | { type: "event"; event: GameEvent }
  | { type: "error"; code: string; message: string };
