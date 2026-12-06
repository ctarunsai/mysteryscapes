# Mysteryscapes

*Created by Shivani, Karteek & Tarun.*

> Four friends, one locked room. Everyone sees a different piece of the mystery, so nobody escapes alone, and the room is never the same twice.

Mysteryscapes is a **co-op online escape-room game for 2–4 players** that runs in the browser. You don't download anything. One player creates a room and shares the 5-character room code, and friends anywhere in the world join it. Everyone sees the **same synced room**, and each player also gets **private clues** that only they can read. The team has to talk, combine clues, and crack the locks to get out.

Every run is **generated from a server-side seed**: a different story, puzzles, codes, clue wording, hiding spots, and split of clues between players. Before play starts, a built-in solver checks that the team can solve the run and that no single player can solve a puzzle alone.

> **Status: work in progress (MVP).** The game rules package (`packages/game-core`) has been rewritten and has unit tests: generator, solver, room state machine, and the leak check. The server hosts (`apps/server`: Node and Cloudflare) and the client (`apps/client`) are being rebuilt on top of it right now, so some features below are still landing. [`PROGRESS.md`](PROGRESS.md) has the live checklist. In this README and in `docs/`, anything marked **(planned)** doesn't exist in the code yet.

## The realistic 2D version

The client shows each room as a photographic scene. Your character walks around in it, and so do your teammates' characters, live:

- **Move** with WASD or the arrow keys, or click/tap the floor. A* pathfinding keeps you inside the floor plan and routes you around furniture. Characters get smaller as they walk deeper into the room, and they pass behind or in front of desks, chairs and chests.
- **Inspect**: walk up to anything and press **E** (or tap the prompt). A close-up opens with real, readable writing that the game renders: handwriting, typewriter, or print. Locks are worked right on the device: turn the safe dial, roll the padlock wheels, type on the typewriter, set the clock, place the artefacts. **Esc** goes back. Teammates see a 🔍 on your name tag while you look, but never what you found.
- **Atmosphere**: each run picks a lighting mood (late evening, midnight, storm, sea fog, gale, moonlight) with flickering firelight, dust motes, rain, mist and lightning. The ambient sound is generated in the browser and has a mute toggle.
- **Characters**: four role characters (Detective, Engineer, Navigator, Medium), built from CC0 MakeHuman models with CMU motion capture and rendered as 8-direction sprites. Your coat colour dyes your outfit. See [ASSETS.md](ASSETS.md).

## Features

| Feature | State |
| --- | --- |
| Room codes; 2–4 players per room, host, roles, ready-up, room select | Rules done in `packages/game-core/src/room.ts`; server host being reworked |
| One shared synced room plus private clues: each player searches objects and finds only their own clues | Done in `room.ts` (`inspect`) and `view.ts` (`toClientView`); client being reworked |
| Seeded generation: story variant, puzzle pick and order, answers, clue split, hiding spots | Done in `packages/game-core/src/generator.ts` |
| Real solver: team can uniquely solve, every single player is left with ≥ 3 candidate answers | Done in `packages/game-core/src/solver.ts` |
| Hand-checked fallback layout after 20 failed generation attempts | Done in `packages/game-core/src/fallback.ts` |
| 6 puzzle types: combination lock, symbol match, sequence order, Vigenère cipher, Seed Tray (one-per-row/column grid), Dye Bench (colour mixing) | Done in `packages/game-core/src/puzzles/` |
| 3 themed rooms: **The Study** (tutorial, 8 min target), **Lighthouse Cellar** (10 min) and **The Moonlit Conservatory** (9 min), 3 story variants each | Done in `packages/game-core/src/content/rooms.ts` (2D art + 3D room for all three) |
| Family-safe chat: filter (incl. romanised Hindi/Telugu, contact details removed), host "Safe chat" mode (game words only), mute, report, host remove | Done (`safety.ts`, `safechat.ts`, `room.ts`, both clients) |
| Achievements + daily streak, saved on the server profile; tutorial flag saved on the server | Done (`achievements.ts`, `ProfileDO`, both clients) |
| Juice: procedural music, clue sparkle, unlock burst, escape confetti, haptics (all respect Reduce motion / settings) | Done (both clients) |
| Roles: Detective, Engineer, Navigator, Medium | Catalog done (`content/catalog.ts`) |
| Character customization (name, colour, body, hat), coins, cosmetic shop (looks only, never pay-to-win) | Catalog, `sanitizeCustomization`, the `buy` message, `award` effects, and the `ProfileStore` purchase rule are done. The persistent store on each host is being reworked |
| Soft timer (going over lowers stars but never ends the run), 15 s wrong-guess penalty, 2 free hint tokens plus up to 2 ad hints, 1–3 stars | Done (`scoring.ts`, `room.ts`) |
| Chat (sanitised, rate-limited), quick phrases, emotes, pings | Done in `room.ts`; client being reworked |
| Reconnect with session token (`resume`), grace period 20 s lobby / 90 s playing / 60 s results; a dropped player's clues pass to teammates | Rules done (`RECONNECT_GRACE_MS`); hosts being reworked |
| Ads: rewarded (hint / bonus coins) and interstitial **only between rooms** | Server side done (`hint` with `viaAd`, `claim_bonus`, cap `MAX_AD_HINTS`); client config in `apps/client/src/config.ts`, adapters being written; see [docs/ADS.md](docs/ADS.md) |
| Daily Case seed | Done |
| Modifiers, more rooms, accounts, public matchmaking | (planned) later phases; see [docs/ROUND2-REVIEW.md](docs/ROUND2-REVIEW.md) |

## Monorepo layout

```
mysteryscapes/
├── package.json            # npm workspaces (packages/*, apps/*) + shared scripts
├── package-lock.json       # commit this; CI uses `npm ci`
├── tsconfig.base.json      # shared strict TS settings (ES2022, bundler resolution)
├── PROGRESS.md             # build log and current status checklist
├── packages/
│   └── game-core/          # @mysteryscapes/game-core: pure TypeScript, no platform deps,
│       │                   #   consumed as source (exports ./src/index.ts, no build step)
│       ├── src/
│       │   ├── types.ts        # Fact, Fragment, PuzzleInstance, GeneratedRun, GENERATOR_VERSION …
│       │   ├── rng.ts          # mulberry32 PRNG, deriveSeed, shuffle/pick helpers
│       │   ├── generator.ts    # generateRun / generateValidRun (20 retries → fallback)
│       │   ├── solver.ts       # checkPuzzle / checkRun / deduceAnswer
│       │   ├── fallback.ts     # curated, hand-checked layouts per room
│       │   ├── placement.ts    # placeFragments: who holds each clue, where it is hidden
│       │   ├── room.ts         # authoritative room state machine: handleMessage → Reply {events, effects}
│       │   ├── view.ts         # toClientView: the ONLY server→client state serializer
│       │   ├── protocol.ts     # ClientMessage / ServerMessage / ClientView / GameEvent
│       │   ├── scoring.ts      # soft timer stars, score, coins, hint/ad constants
│       │   ├── persistence.ts  # ProfileStore interface + MemoryProfileStore
│       │   ├── puzzles/        # one PuzzleTemplate per puzzle kind + registry
│       │   └── content/        # rooms.ts (rooms, stories, skins), catalog.ts (roles, cosmetics, emotes)
│       └── test/           # vitest: generator, solver, many-seeds, room, leak
├── apps/
│   ├── server/             # @mysteryscapes/server: hosts game-core rooms
│   │   ├── src/session.ts         # RoomSession: sockets ↔ game-core, shared by both hosts
│   │   ├── src/node/              # Node + ws host (main.ts, server.ts, file-store.ts): dev, tests, self-hosting
│   │   ├── src/worker/index.ts    # Cloudflare Worker + Durable Objects (RoomDO, ProfileDO)
│   │   └── wrangler.toml
│   └── client/             # @mysteryscapes/client: Phaser 3 + Vite (config.ts, net.ts, profile.ts, ads/, game/, ui/)
├── docs/                   # ARCHITECTURE, DEPLOY, ADDING_CONTENT, ADS
└── .github/workflows/      # ci.yml (checks), deploy.yml (Cloudflare deploy, added by the build)
```

## Prerequisites

- **Node.js LTS** (20 or newer per `engines`; 22/24 recommended) and npm (comes with Node). Check with `node -v`.
- Git.
- A modern browser. To test multiplayer on your own, you'll open several tabs or windows.
- To deploy (later): a free Cloudflare account. See [docs/DEPLOY.md](docs/DEPLOY.md).

## Run locally

```bash
npm install          # once; installs every workspace
npm run dev          # room server (tsx watch, port 8787) + Vite client (port 5173) together
```

Open **http://localhost:5173**. In dev, Vite proxies `/api` and `/ws` to the room server (`apps/client/vite.config.ts`; override the target with `MYSTERYSCAPES_SERVER=http://host:port`). You can also run the two halves separately with `npm run dev -w @mysteryscapes/server` and `npm run dev -w @mysteryscapes/client`.

To play as several players on one computer:

1. Open http://localhost:5173 in tab 1, enter a name, and **create a room**. Note the 5-character room code. Invite links look like `http://localhost:5173/?room=ABCDE`.
2. Open the same URL in a **private/incognito window** or another browser, so each player gets their own saved profile. Enter a different name and **join with the code**.
3. Repeat for up to 4 players. Pick roles, ready up, and the host starts. Each window shows the same room, but searching an object reveals only that player's own clues.

**Single-port production mode** (as you'd self-host it): `npm run build` and then `npm start`. The Node host (`apps/server/dist/server.mjs`) serves the built client, the API, and WebSockets on one port: http://localhost:8787.

Configuration:

| Variable | Where | Default | Meaning |
| --- | --- | --- | --- |
| `PORT` | Node host | `8787` | HTTP + WebSocket port |
| `DATA_DIR` | Node host | `apps/server/.data` | Where the JSON profile store writes |
| `CLIENT_DIST` | Node host | `apps/client/dist` | Built client to serve in single-port mode |
| `VITE_SERVER_URL` | client, build time | empty (same origin) | Room server base URL, e.g. `https://mysteryscapes-server.<sub>.workers.dev`. The client derives `wss://…/ws/<CODE>` from it. |
| `VITE_AD_PROVIDER` | client, build time | `dev` | `dev`, `none`, `crazygames`, `poki`, or `adsense`. See [docs/ADS.md](docs/ADS.md). |
| `VITE_ADSENSE_CLIENT` | client, build time | empty | AdSense publisher id for `adsense` |

Server endpoints (both hosts): `POST /api/rooms` → `{ roomCode }`, `GET /api/rooms/:code`, `GET /api/health`, and WebSocket `/ws/:code`.

## Tests and checks

```bash
npm run check              # lint + typecheck + test (what CI runs, minus e2e)
npm run lint               # eslint .
npm run typecheck          # tsc --noEmit in every workspace (server checks Node and Worker configs)
npm test                   # vitest in every workspace that has tests
npm run test:unit          # game-core: generator, solver, many-seeds, room, leak
SEEDS=10000 npm run test:unit   # stress the generator with more seeds (default 1000)
npm run test:integration   # server: real WebSocket clients against the Node host
npm run test:e2e           # Playwright 3-player realistic-2D play-through, both rooms (e2e/play-2d.mjs; E2E_RES=2 for full-res screenshots)
npm run test:e2e:classic   # the older full-feature play-through (4 players, hints, ads, reconnect, shop)
```

GitHub Actions runs these on every push and pull request ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)). Pushes to `main` deploy to Cloudflare when the deploy secrets are set ([docs/DEPLOY.md](docs/DEPLOY.md)).

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): components, network protocol, authoritative room state, seeded generation and the solver, and the data model.
- [docs/DEPLOY.md](docs/DEPLOY.md): free deployment on Cloudflare (Workers + Durable Objects + Pages), free-tier limits, and moving to AWS later.
- [docs/ADDING_CONTENT.md](docs/ADDING_CONTENT.md): how to add puzzle types, puzzle content, rooms, story variants, and modifiers.
- [docs/ADS.md](docs/ADS.md): the ad provider interface, placement rules, and how to set up CrazyGames, Poki, and AdSense H5.
- [docs/3D.md](docs/3D.md): the realistic third-person 3D client (`apps/client-3d`): running it, architecture, performance budget and its Cloudflare Pages deploy.
- [ASSETS.md](ASSETS.md): where every image, model, motion clip, font and sound comes from, and its licence.
- [tools/characters/README.md](tools/characters/README.md): the character sprite pipeline.
- [PROGRESS.md](PROGRESS.md): build log and status.


## Credits

**Created by Shivani, Karteek & Tarun.**

Asset sources and licences are in [ASSETS.md](ASSETS.md) (MakeHuman/MPFB CC0 characters, CMU motion capture, SIL OFL fonts, project-made room art and synthesised audio); the in-game Credits panel shows the same list.

## Player feedback

Players can rate the game, report bugs and share ideas from the menu and the results screen. The API, storage and how to read feedback with an `ADMIN_TOKEN` are in [docs/FEEDBACK.md](docs/FEEDBACK.md).
