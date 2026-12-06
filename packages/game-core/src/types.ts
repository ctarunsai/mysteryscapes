/** Generator version — bump when generation logic changes */
export const GENERATOR_VERSION = "0.1.0";

export interface PlayerCustomization {
  name: string;
  color: string;
  body: "default" | "round" | "tall" | "small";
  hat: "none" | "tophat" | "beanie" | "crown" | "detective" | "wizard";
}

export type PlayerRole = "investigator" | "decoder" | "scout" | "analyst";

export interface Player {
  id: string;
  customization: PlayerCustomization;
  role: PlayerRole;
  ready: boolean;
  connected: boolean;
  privateClues: PrivateClue[];
  coins: number;
}

export interface PrivateClue {
  puzzleId: string;
  clueText: string;
  clueIndex: number;
}

export type PuzzleType =
  | "combination_lock"
  | "symbol_matching"
  | "ordering_sequence"
  | "cipher"
  | "jigsaw_code"
  | "color_mix";

export interface PuzzleDefinition {
  id: string;
  type: PuzzleType;
  name: string;
  description: string;
  answer: string;
  clues: ClueDefinition[];
  minPlayersNeeded: number;
  difficulty: 1 | 2 | 3;
  roomTheme: string;
}

export interface ClueDefinition {
  text: string;
  assignedToPlayer: number; // player index (0-based)
}

export interface RoomTheme {
  id: string;
  name: string;
  description: string;
  storyVariants: string[];
  puzzleSlots: number;
  timerMinutes: number;
  background: string;
}

export interface GeneratedRun {
  seed: number;
  generatorVersion: string;
  roomThemeId: string;
  storyVariant: string;
  puzzles: PuzzleDefinition[];
  playerCount: number;
}

export type RoomPhase = "lobby" | "playing" | "paused" | "escaped" | "failed";

export interface RoomState {
  roomCode: string;
  phase: RoomPhase;
  players: Player[];
  run: GeneratedRun | null;
  solvedPuzzleIds: string[];
  currentPuzzleIndex: number;
  timerStartedAt: number | null;
  timerDurationMs: number;
  hintsUsed: number;
  maxHints: number;
  chatMessages: ChatMessage[];
  emotes: EmoteEvent[];
  pings: PingEvent[];
  score: number;
  coinsRewarded: number;
}

export interface ChatMessage {
  playerId: string;
  text: string;
  timestamp: number;
}

export interface EmoteEvent {
  playerId: string;
  emote: string;
  timestamp: number;
}

export interface PingEvent {
  playerId: string;
  objectId: string;
  x: number;
  y: number;
  timestamp: number;
}

export interface PuzzleAttempt {
  puzzleId: string;
  answer: string;
  playerId: string;
}

export interface HintRequest {
  puzzleId: string;
  playerId: string;
  watchedAd: boolean;
}

/** Client-safe view of room state — answers stripped */
export interface ClientRoomState {
  roomCode: string;
  phase: RoomPhase;
  players: ClientPlayer[];
  roomThemeId: string | null;
  storyVariant: string | null;
  puzzleCount: number;
  currentPuzzleIndex: number;
  currentPuzzle: ClientPuzzle | null;
  solvedPuzzleIds: string[];
  timerStartedAt: number | null;
  timerDurationMs: number;
  hintsUsed: number;
  maxHints: number;
  chatMessages: ChatMessage[];
  score: number;
  coinsRewarded: number;
}

export interface ClientPlayer {
  id: string;
  customization: PlayerCustomization;
  role: PlayerRole;
  ready: boolean;
  connected: boolean;
  coins: number;
}

export interface ClientPuzzle {
  id: string;
  type: PuzzleType;
  name: string;
  description: string;
  difficulty: 1 | 2 | 3;
  solved: boolean;
}

/** Messages from client to server */
export type ClientMessage =
  | { type: "join"; roomCode: string; customization: PlayerCustomization }
  | { type: "ready"; ready: boolean }
  | { type: "select_role"; role: PlayerRole }
  | { type: "start_game" }
  | { type: "attempt_puzzle"; puzzleId: string; answer: string }
  | { type: "request_hint"; puzzleId: string; watchedAd: boolean }
  | { type: "chat"; text: string }
  | { type: "emote"; emote: string }
  | { type: "ping"; objectId: string; x: number; y: number }
  | { type: "reconnect"; playerId: string };

/** Messages from server to client */
export type ServerMessage =
  | { type: "room_state"; state: ClientRoomState }
  | { type: "private_clues"; clues: PrivateClue[] }
  | { type: "player_joined"; player: ClientPlayer }
  | { type: "player_left"; playerId: string }
  | { type: "player_reconnected"; playerId: string }
  | { type: "puzzle_result"; puzzleId: string; correct: boolean; message: string }
  | { type: "puzzle_advanced"; puzzleIndex: number }
  | { type: "hint"; puzzleId: string; hint: string }
  | { type: "chat"; message: ChatMessage }
  | { type: "emote"; event: EmoteEvent }
  | { type: "ping"; event: PingEvent }
  | { type: "game_over"; escaped: boolean; score: number; coins: number }
  | { type: "error"; message: string }
  | { type: "assigned_id"; playerId: string };

/** Persistence interface — stubbed locally, Supabase later */
export interface PersistenceProvider {
  getPlayerCoins(playerId: string): Promise<number>;
  addCoins(playerId: string, amount: number): Promise<number>;
  getUnlockedCosmetics(playerId: string): Promise<string[]>;
  unlockCosmetic(playerId: string, cosmeticId: string, cost: number): Promise<boolean>;
}

/** Ad provider interface */
export interface AdProvider {
  showRewarded(placement: string): Promise<boolean>;
  showInterstitial(placement: string): Promise<void>;
  isAvailable(): boolean;
}
