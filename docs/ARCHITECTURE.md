# Architecture

This document describes how Mysteryscapes is put together. It reflects the code at the time of writing. **game-core** (rules, generator, solver, room state machine, protocol) is the rewritten version and has tests. The hosts in `apps/server` and the client in `apps/client` are being reworked onto it (see [`PROGRESS.md`](../PROGRESS.md)). Anything marked **(planned)** doesn't exist yet.

## Components

| Component | Path | Tech | Responsibility |
| --- | --- | --- | --- |
| **game-core** | `packages/game-core` | Pure TypeScript, no DOM/Node/Cloudflare imports; consumed as source (`exports: ./src/index.ts`) | All game rules: seeded RNG, puzzle templates, run generator, solver/validator, curated fallback, clue placement, scoring, cosmetics catalog, wire protocol, **the room state machine** (`room.ts`), and the client view serializer (`view.ts`). Runs anywhere JavaScript runs. |
| **Room state machine** | `packages/game-core/src/room.ts` | Pure functions | `handleMessage(state, playerId, msg, ctx)` mutates one `RoomState` and returns a `Reply { ok, error?, events, effects, changed }`. `ctx` supplies `now` and `random`, so the rules never read the clock or entropy themselves. That makes them deterministic in tests and portable between hosts. |
| **Hosts** | `apps/server` | `src/session.ts` (`RoomSession`, shared); Node + `ws` (`src/node/`: `main.ts`, `server.ts`, `file-store.ts` = `JsonFileProfileStore`); Cloudflare (`src/worker/index.ts`: Worker + Durable Objects `RoomDO` (binding `ROOMS`) and `ProfileDO` (binding `PROFILES`), SQLite-backed) | A thin "room session" layer: it owns the sockets, issues `playerId` and `token`, calls `handleMessage`, sends each player their own `toClientView(...)`, delivers `events`, and carries out `effects` (award coins, record run) against a `ProfileStore`. On Cloudflare, the Worker routes a room code to the `RoomDO` named `idFromName(code)`. Each player profile (coins, unlocked cosmetics) lives in its own `ProfileDO`. The room snapshot is written to Durable Object storage on every change, so a room survives eviction. **One Durable Object = one room**, single-threaded, so updates never race. |
| **Client** | `apps/client` | Phaser 3 + Vite | Renders the `ClientView` it is sent and sends intents. It never computes outcomes. Being reworked (DOM UI for menus/chat + Phaser room scene + ad layer). |
| **Persistence** | `packages/game-core/src/persistence.ts` | Interface | `ProfileStore` (`get`, `addCoins`, `purchase`, `recordRun`). Implementations: `MemoryProfileStore` (tests), `JsonFileProfileStore` (Node host, `DATA_DIR`), and a `ProfileDO`-backed store (Cloudflare; run records currently go to logs, visible in `wrangler tail`). **(planned)** Supabase Postgres. |
| **Ads** | `apps/client/src/ads/` (being written) | — | Provider adapters (dev placeholder, none, CrazyGames, Poki, AdSense H5) chosen by `VITE_AD_PROVIDER`. See [ADS.md](ADS.md). |

```mermaid
flowchart LR
  subgraph Browser["Each player's browser"]
    C["Phaser client<br/>apps/client"]
    AD["Ad provider adapter<br/>(planned)"]
    LS[("localStorage<br/>profile id / settings")]
    C --- AD
    C --- LS
  end

  subgraph CF["Cloudflare (free plan)"]
    PG["Pages<br/>static client build"]
    W["Worker<br/>routes room code → Durable Object"]
    DO1["RoomDO<br/>room ABCDE"]
    DO2["RoomDO<br/>room XYZ23"]
    PDO["ProfileDO<br/>one per player profile"]
    DO1 --> PDO
    W -->|"idFromName(code)"| DO1
    W -->|"idFromName(code)"| DO2
  end

  subgraph Core["packages/game-core (imported by server)"]
    GEN["generator + solver + fallback"]
    SC["scoring"]
    CAT["content: rooms, catalog"]
  end

  C -->|HTTPS| PG
  C <-->|WebSocket JSON| W
  DO1 --> Core
  DO2 --> Core
  C -. "imports types + catalog only" .-> CAT
  DO1 -. "(planned)" .-> DB[("Supabase Postgres<br/>profiles, wallet, runs")]
```

For local development and tests, the Cloudflare box is replaced by the Node host (`apps/server/src/node/`). It runs the same `RoomSession` and game-core logic on one port (`PORT`, default 8787) and, with `npm start`, also serves the built client.

## Authoritative room state

The server is the only source of truth. Clients send **intents** (join, attempt an answer, ask for a hint, chat). The server checks each one against game-core and broadcasts the result. Clients never decide whether an answer is right, how many coins someone earned, or which cosmetics a player owns.

What lives in `RoomState` (`room.ts`, in server memory or the Durable Object):

- `code`, `phase` (`lobby` → `playing` → `results`), `hostId`, `selectedRoom` (`study`, `lighthouse`, or `random`), `roomsCompleted`, and `chat` (last 50 entries).
- `players: PlayerState[]` with `id`, **`token`** (resume secret), **`profileId`**, `slot` (clue-holder index), `customization`, `role`, `ready`, `connected`/`disconnectedAt`, `left`, `pos`, `discovered` (fragment ids this player has found), and rate-limit timestamps.
- `progress: RunProgress` while playing: the full `GeneratedRun` (**seed + answers**), `puzzleIndex`, `solved`, `startedAt`, `wrongGuesses`, `hintsUsed`, `hintTokens` (starts at `START_HINT_TOKENS = 2`), `adHintsUsed` (capped at `MAX_AD_HINTS = 2`), revealed hint texts, and who searched which object.
- `result: RunResult` on the results screen: stars, score, coins, and `bonusClaimedBy`.

Gameplay rules enforced here: max 4 players and min 2 to start; only the host starts, abandons, or moves on to the next room; roles are unique; there's a submit cooldown (800 ms) and a chat rate limit (6 messages per 5 s); a wrong guess adds `WRONG_GUESS_PENALTY_SECONDS = 15`; and reconnect grace is `RECONNECT_GRACE_MS` (lobby 20 s, playing 90 s, results 60 s). After the grace period expires, a player who dropped mid-run is marked `left` and their clues are handed to teammates, so the run stays solvable.

What each client receives comes only from **`toClientView(state, playerId, wallet, now)`** (`view.ts`), the single serializer for anything that goes over the wire:

| Data | Who gets it |
| --- | --- |
| Players (id, customization, role, ready, connected, host flag, position), phase, chat | Everyone |
| `run`: current `PuzzlePublic` (`id` like `p0`, `kind`, `title`, `prompt`, `objectId`, `input` spec), progress counters, timer inputs, revealed hints, searched objects | Everyone |
| `myClues`: fragments where `holder === mySlot` **and** that player has found them by inspecting the object | That player only |
| `wallet` (coins, unlocked cosmetics) | That player only |
| `seed`, `answer`, other players' fragments, undiscovered fragments, tokens, profile ids | **Nobody** |

`test/leak.test.ts` plays full runs for every room and 2–4 players and checks that no view ever contains the seed, an answer, or someone else's clue.

### Why secrets stay on the server

- **The generator is deterministic and the code is open.** Anyone who has the `seed` (plus `GENERATOR_VERSION`) can re-run `generateRun` and read off every answer. So the seed is never sent, and puzzle ids are plain indexes (`p0`, `p1` …). The recovered code had leaked the seed through ids like `combo_0_<seed>`, and the rewrite fixed that.
- **Co-op only works if clues are actually private.** If the client got every fragment and just hid some, a player could open dev tools and solve alone. The server sends each player only their own slice.
- **Answers are checked server-side** (with forgiving formatting via `normalizeAnswer`), so a modified client can't fake a solve. Coins and purchases are applied on the server for the same reason, as `award` effects and `buy` messages through `ProfileStore` and `applyPurchase`.
- **User text is untrusted.** Names are cleaned by `sanitizeCustomization` (control characters and `<`/`>` stripped, max 16 chars), chat by `room.ts` (control characters stripped, max 200 chars), and cosmetics are clamped to what the profile owns. The client must render chat and names as text, never `innerHTML` (the recovered client did, and that's being fixed in the rework).

## Network protocol

The transport is JSON over one WebSocket per player. Types are in `packages/game-core/src/protocol.ts` (`PROTOCOL_VERSION = 1`, `MAX_MESSAGE_BYTES = 4096`; hosts should drop anything larger).

**Client → server (`ClientMessage`):**

| `type` | Fields | Notes |
| --- | --- | --- |
| `hello` | `profileId`, `customization` | First message on a new socket. The host replies `welcome { playerId, token, roomCode, protocol }` and then `state`. |
| `resume` | `playerId`, `token` | Reconnect within the grace period (`findByToken`). Without the right token you can't take over a player. |
| `set_customization` | `customization` | Sanitised and clamped to owned cosmetics. |
| `select_role` | `role` | `detective`, `engineer`, `navigator`, or `medium`; must be unique. |
| `set_ready` | `ready` | Lobby. |
| `select_room` | `roomId` | Host only: `study`, `lighthouse`, or `random`. |
| `start` | — | Host only; 2–4 players, all ready. The server draws a seed from `ctx.random` and generates the run. |
| `move` | `x`, `y` | Avatar position (validated, clamped). |
| `inspect` | `objectId` | Search a room object; reveals only your own clues hidden there. |
| `submit` | `puzzleId`, `answer` | Try the current puzzle's device. |
| `hint` | `viaAd` | Spend a hint token; `viaAd: true` first grants a token from a rewarded ad (max 2 per run). |
| `chat` | `text`, `quick?` | Team chat or quick phrase. |
| `emote` | `emote` | One of `EMOTES`. |
| `ping` | `objectId` | Point teammates at an object. |
| `claim_bonus` | — | After escaping: rewarded-ad bonus coins (`ceil(coins × 0.5)`), once per player per run. |
| `next_room` | — | Host only, from results: back to the lobby with the next room preselected. |
| `abandon` | — | Host only: end the run. |
| `buy` | `itemId` | Buy a cosmetic with coins. |
| `leave` | — | Leave the room for good. |

**Server → client (`ServerMessage`):**

| `type` | Payload |
| --- | --- |
| `welcome` | `playerId`, `token` (keep it in sessionStorage for `resume`), `roomCode`, `protocol` |
| `state` | `view: ClientView`, a complete per-player snapshot that is re-sent whenever `Reply.changed` is true |
| `event` | `event: GameEvent`, one of `chat`, `emote`, `ping`, `inspect` (with `found` only for the inspector), `guess`, `hint`, `advance`, `escaped`, `info`, `purchase`, `bonus` |
| `error` | `code`, `message` (from `Reply.error`) |

**HTTP and WebSocket endpoints (same on both hosts):**

| Endpoint | Purpose |
| --- | --- |
| `POST /api/rooms` | Create a room → `201 { roomCode }`. On Cloudflare, the Worker picks a random code and initialises that `RoomDO` (`/init`), retrying on collision. |
| `GET /api/rooms/:code` | `{ exists, phase, players }` or 404 |
| `GET /api/health` | Liveness |
| `GET /ws/:code` (Upgrade: websocket) | Join the room's socket; then send `hello` or `resume` |

Room codes are 5 characters from `ROOM_CODE_ALPHABET = ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no 0/O/1/I; `apps/server/src/session.ts`). The client builds its URLs in `apps/client/src/config.ts`: same origin by default, or `VITE_SERVER_URL` when the server lives elsewhere (Workers). The Worker sends CORS headers using the `ALLOWED_ORIGIN` var.

## Seeded generation and the solver

All of it is in `packages/game-core`. Same inputs, same output, on any platform.

```mermaid
flowchart TD
  S["start: server draws a random 32-bit seed from ctx.random"] --> G["generateRun(seed, playerCount, roomId, attempt)"]
  G --> ST["pick story variant (room.stories)"]
  G --> PK["pickN(room.pool, room.puzzleSlots): which puzzles + order"]
  PK --> B["template.build(prng, room): answer + atomic Facts + input spec"]
  B --> H["shuffle facts; deal holders round-robin over a shuffled player order"]
  H --> P["placeFragments: hiding spot (room objects of kind 'hiding') + clue text via describe()"]
  P --> CK{"checkRun(run)"}
  CK -- ok --> OK["store run in RoomState.progress; each player gets toClientView()"]
  CK -- "fail (attempt < 20)" --> G2["attempt + 1"] --> G
  CK -- "20 failures" --> FB["buildFallbackRun(roomId, playerCount, seed): curated layout"] --> OK
```

Details:

- **RNG:** `createRng` is mulberry32. `deriveSeed(seed, ...labels)` (FNV-1a plus an avalanche step) gives each stage and each puzzle its own sub-stream, so changing one puzzle's logic doesn't reshuffle the others.
- **Facts, not strings:** templates emit structured `Fact`s (`digit`, `digit_rel`, `glyph_map`, `word_order`, `before`, `position`, `not_position`, `adjacent`, `ciphertext`, `cipher_key`). The clue text is produced from the fact by `describe()`, so the solver reasons about the same information the player reads.
- **Solver (`solver.ts`):** for each puzzle:
  1. **Team-solvable:** `template.candidates(input, allFacts, 2)` must return exactly one answer, and it must equal `answer`.
  2. **Needs the team:** for every player slot, the facts that player holds must leave at least `MIN_SOLO_CANDIDATES = 3` possible answers, and the clues must be spread over at least 2 holders.
  3. **Sanity checks:** every fragment holder is a valid slot, every hiding object exists in the room, there's no empty clue text, and there are no duplicate puzzle ids.
- **Retries and fallback:** `generateValidRun` tries `MAX_GENERATION_ATTEMPTS = 20` attempts and records the rejection reasons. If all of them fail, `buildFallbackRun` uses the hand-checked `CURATED` layout for the room, with holders rotated so it's still co-op for 2, 3, or 4 players.
- **Versioning:** `GENERATOR_VERSION` (currently `"2.0.0"`) is stored with every run. Bump it whenever the output for a given seed changes, so a stored `(seed, version)` still reproduces a run for bug reports and future challenge leaderboards.
- **(planned)** Daily and weekly challenge seeds (HMAC of a server secret plus the date), modular layouts, and modifiers. See [ADDING_CONTENT.md](ADDING_CONTENT.md#modifiers-planned).

## Scoring and rewards

`scoreRun` (`scoring.ts`) works like this:

- **Stars:** 3 if escaped within `targetSeconds`, 2 within 1.5× the target, 1 otherwise. Using 3 or more hints costs a star, and so do 8 or more wrong guesses (minimum 1 star).
- **Score:** the base is 1000, plus a time bonus and a no-hint bonus, minus penalties (minimum 100).
- **Coins:** `stars × 10 + puzzles × 5 + 10` if no hints were used.
- **Bonus coins:** a rewarded ad gives `ceil(coins × 0.5)` (`bonusCoins`).
- The timer is soft. Running past the target never ends the run.

## Data model

**Today (MVP):**

| Entity | Where | Fields |
| --- | --- | --- |
| `Profile` | `ProfileStore` (JSON file on Node, `ProfileDO` on Cloudflare) | `profileId` (8–64 chars `[A-Za-z0-9_-]`, generated by the client and kept in localStorage), `coins`, `unlocked` (cosmetic ids like `hat:crown`) |
| `RunRecord` | `record_run` effect → `ProfileStore.recordRun` | `runId`, `roomCode`, `roomId`, `seed` (audit only), `generatorVersion`, `attempt`, `fallback`, `playerCount`, `startedAt`, `finishedAt`, `escaped`, `stars`, `score` |
| `Customization` | per player in the room | `name`, `color`, `body`, `hat` (validated against `COSMETICS`) |
| Content | code (`content/rooms.ts`, `content/catalog.ts`) | rooms, objects, stories, skins, roles, cosmetics, emotes, quick phrases |

**Later (Supabase Postgres, from the plan):** `players`, `profiles`, an append-only `wallet_ledger` with a unique `idempotency_key` (balance is the sum of deltas, written only by the server), `items`, `inventory`, `runs` (seed, generator_version, duration, hints, wrong guesses, stars), `progress`, `challenge_seeds`, and `events` (analytics). A Supabase store will implement the same `ProfileStore` interface, so the room code doesn't change.

## Presence, away and reconnects (playtest 1)

- A player's seat is kept for `RECONNECT_GRACE_MS` after their socket drops: 2 min in the lobby, **5 min mid-run**, 3 min on results. Teammates see them dimmed with a 💤 "away" badge (`ViewPlayer.away = !connected || away`). Avatars are never hidden or removed just because poses stopped arriving.
- Clients send `{type:"presence", away}` on `visibilitychange`, a plain-text `hb` heartbeat every 20 s (answered as `hb-ack`; on Cloudflare by `setWebSocketAutoResponse`, so a hibernated room is not woken), and `{type:"sync"}` to get a fresh personal view. On `visibilitychange`/`focus`/`pageshow`/`online`/`resume` the client reconnects at once if the socket is gone, or probes it with `hb` and reconnects if there is no reply within 4 s (phones can kill sockets silently). Reconnects never give up while the page is visible.
- If the grace still runs out mid-run, the same profile can take its seat back with `hello` (its clues were already handed to teammates).

## Clue discovery (playtest 1)

- `ViewRun.myClueCount` = how many clues for the current lock are yours and how many you found (your own info only).
- `ViewRun.glintAt` / `glint`: your own unfound clue spots for the current lock, sent only after `GLINT_DELAY_MS` (75 s) from when the lock appeared, or straight away once a hint was taken for it. The client asks for a `sync` at `glintAt`. Teammates' spots are never sent.
