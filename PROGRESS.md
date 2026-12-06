# Mysteryscapes – progress log

## Plan summary (from the "Brainstorm & Execution Plan" and "Game Concept" pages)
- Co-op online escape-room mystery for 2–4 players anywhere; browser, no download; share a room code / invite link.
- Golden rule: no puzzle can be solved by one player alone. One shared synced room + private clues per player.
- Roles: Detective, Engineer, Navigator, Medium. Rooms from the concept: The Study (tutorial), Lighthouse Cellar, then 6 more later.
- Replayability: every run generated from a server-side seed (story variant, puzzle selection/order, codes, clue spots, clue-to-player split), solver-validated, 20 retries then curated fallback; seed never sent to clients.
- Soft timer (going over lowers stars, does not end the run), 3-tier hints, stars 1–3, coins, cosmetics (looks only, never pay-to-win).
- Chat + quick phrases, emotes, pings. Reconnect support. Guest play, local persistence first (Supabase later).
- Stack: Phaser 3 + TypeScript (Vite) client on Cloudflare Pages; one Cloudflare Durable Object per room (free plan); portable game-core so it can move to AWS later.
- Ads after MVP core: rewarded (hint / bonus coins) and interstitials only between rooms; portal SDKs (CrazyGames, Poki) or AdSense H5.

## Recovered from the cancelled earlier attempt (cloud agent bc-fc375835…)
45 files replayed from its transcript into this repo (first git commit `cee3038`). Full list: see "Recovered files" at the bottom.
It had: game-core (types, rng, 6 puzzle templates, generator, string-match "solver", scoring, stub persistence, no-op ads, room logic),
Node ws server + Durable Object wrapper, Phaser client scenes (Boot/Menu/Lobby/Game/GameOver/Shop), 29 unit tests + 2 integration tests, CI workflow.
It had NOT written: README, lint config, Playwright e2e, screenshots, client ad UI/adapters, zip, self-review.

### Review findings on the recovered code (why much of it is being reworked)
- Seed leaked to clients via puzzle ids (`combo_0_<seed>`).
- "Solver" only string-matched clue text; not a real deduction check. Fallback layout just re-ran the generator.
- No clue placement in room objects; no wrong-guess cost; hard timer (plan says soft timer).
- Local server reconnect broken (new socket has no room code); no session token (anyone could resume as any player id).
- Client rendered chat/user text via innerHTML (XSS); create-room used a second HTTP port.
- No rewarded/interstitial ad UI or portal adapters; no between-room flow; coins only client-side (not server-authoritative).
- Layout used packages/client + packages/server; brief asks for apps/client + apps/server (moved).

## Current status (updated 2026-12-06)
- [x] Step 1: recovery + this file
- [x] game-core v2: real solver (candidate enumeration per template), seeded generator with clue placement in room objects, 20 retries then curated fallback layouts, generator version recorded
- [x] server: transport-agnostic `RoomSession`; Node host (single port HTTP + WS + static client); Cloudflare Worker with `RoomDO` (hibernation API, alarms, debounced snapshots, `deleteAll` after 30 min idle) + `ProfileDO` (SQLite); session tokens + reconnect; origin allow-list
- [x] client: DOM UI + Phaser room, character customisation, chat/emotes/pings, hint modal (free token / rewarded ad / coins), results + bonus coins, shop, ads layer (dev mock, none, CrazyGames, Poki, AdSense H5 adapters)
- [x] tests: 58 unit (game-core) + 12 server (8 WebSocket integration with 2–4 clients, 4 origin) — all green; lint + typecheck clean
- [x] Playwright: `e2e/play-through.mjs` (3→4 players, both rooms, ads flow) and `e2e/live-test.mjs` (2p both rooms, 3p incl. phone, reconnect, hints, CORS, latency, WS frame scan)
- [x] GitHub private repo + CI (`ci.yml`, green) + CD (`deploy.yml`: workers.dev subdomain bootstrap, Worker, Pages)
- [x] Deployed: client https://mysteryscapes.pages.dev, server https://mysteryscapes-server.ctarunsai.workers.dev
- [x] Live tests against the deployed URLs (screenshots in `/workspace/mysteryscapes-artifacts/live/` on the build box)
- [ ] Later: Supabase auth/persistence adapter, more rooms (6 more from the concept), daily challenge, real ad-portal IDs, analytics pipeline

### Round 2 (feat/round2, reviewed in docs/ROUND2-REVIEW.md)
- [x] R1 family-safe chat: profanity filter (English + romanised Hindi/Telugu, leetspeak, spaced letters), contact details removed, host Safe chat mode, client-side mute, report (stored privately as feedback kind "report" with the last 15 chat lines), host remove (banned from that room)
- [x] R2 juice pack: procedural music with its own volume, clue sparkle, unlock burst + glow, escape confetti, haptics; 3D client now has the same synth audio
- [x] R3 3D asset diet: props 512 px (hero devices 1024), tevy LOD bumps, lighter character LOD (lod1, 9k tris), 512x256 HDRIs, simplified dense scans; every room ≤ 8 MB checked by `npm run assets:budget -w @mysteryscapes/client-3d` (study 7.9, lighthouse 7.9, conservatory 6.6 MB; characters 2.4 MB shared). Rooms were already loaded per run (lazy).
- [x] R4 3D jog (walk clip retimed + lean/bounce, Shift or full joystick) and a phone camera further back and higher
- [x] R5 third room: The Moonlit Conservatory (2D photoreal art + 5 close-ups, 3D glasshouse built from CC0 Poly Haven models + procedural glass/iron)
- [x] R6 two new puzzle types: Seed Tray (grid_cells) and Dye Bench (color_mix); generator 2.1.0, protocol v3 (all new fields optional)
- [x] R7 achievements (11) + daily streak, server-side on the profile
- [x] R8 tutorial completion saved on the server profile (both clients honour it)
- [x] R9 lockout browser e2e (2D e2e, Lighthouse: 3 wrong codes jam the lock for everyone)
- [x] Live tests clean up after themselves: probe feedback and test rooms are deleted through the admin endpoints (`DELETE /api/feedback/:id`, `DELETE /api/rooms/:code`) when ADMIN_TOKEN is set

### Known limitations
- Guest profiles are unauthenticated (a random id in localStorage); anyone who copies the id gets the wallet. Supabase auth later.
- Rewarded-ad completion is reported by the client; the server caps it (2 ad hints per run, one bonus per player per result).
- State is broadcast as a full per-player view on every change (~1.2 KB/frame). Fine for 4 players; diff patches later if needed.
- The Phaser canvas is small on phones (358 px wide on an iPhone 13); playable via the search buttons, but a phone-first layout is future work.

## Recovered files
- package.json
- tsconfig.base.json
- .gitignore
- packages/game-core/package.json
- packages/game-core/tsconfig.json
- packages/game-core/src/rng.ts
- packages/game-core/src/types.ts
- packages/game-core/src/rooms.ts
- packages/game-core/src/puzzles.ts
- packages/game-core/src/generator.ts
- packages/game-core/src/solver.ts
- packages/game-core/src/scoring.ts
- packages/game-core/src/persistence.ts
- packages/game-core/src/ads.ts
- packages/game-core/src/room-logic.ts
- packages/game-core/src/index.ts
- packages/server/package.json
- packages/server/tsconfig.json
- packages/server/src/room-manager.ts
- packages/server/src/local-server.ts
- packages/server/src/durable-object.ts
- packages/server/src/index.ts
- packages/server/wrangler.toml
- packages/client/package.json
- packages/client/tsconfig.json
- packages/client/index.html
- packages/client/vite.config.ts
- packages/client/src/network.ts
- packages/client/src/state.ts
- packages/client/src/scenes/BootScene.ts
- packages/client/src/scenes/MenuScene.ts
- packages/client/src/scenes/LobbyScene.ts
- packages/client/src/scenes/GameScene.ts
- packages/client/src/scenes/GameOverScene.ts
- packages/client/src/scenes/ShopScene.ts
- packages/client/src/main.ts
- packages/game-core/src/__tests__/determinism.test.ts
- packages/game-core/src/__tests__/variety.test.ts
- packages/game-core/src/__tests__/solver.test.ts
- packages/game-core/src/__tests__/no-answer-leak.test.ts
- packages/game-core/src/__tests__/room-logic.test.ts
- packages/game-core/src/__tests__/scoring.test.ts
- packages/server/src/__tests__/integration.test.ts
- packages/client/src/vite-env.d.ts
- .github/workflows/ci.yml
