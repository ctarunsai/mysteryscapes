# Adding content

All content and rules live in `packages/game-core`. The server and client pick up new content automatically, as long as the client knows how to draw any new **input type** (see "Client impact" below). Every change here is covered by the tests in `packages/game-core/test/`. Run them with:

```bash
npm run test:unit                    # 1000 seeds per room × player count by default
SEEDS=10000 npm run test:unit        # before merging anything that touches generation
npm run typecheck                    # TypeScript catches most "forgot to register it" mistakes
```

Two rules apply to all content:

1. **The golden rule:** no puzzle can be solved by one player alone. The solver enforces this. For every player slot, that player's own clues must leave at least `MIN_SOLO_CANDIDATES = 3` possible answers, while the pooled team clues must give exactly one answer (`solver.ts`).
2. **Bump `GENERATOR_VERSION`** in `src/types.ts` whenever a change alters what a given seed generates: new templates, new skin words, changed pools, story lists, and so on. Stored runs record `(seed, generatorVersion)` so they can be reproduced later, and future challenge leaderboards depend on that.

---

## Vocabulary

| Term | Where | What it is |
| --- | --- | --- |
| **Puzzle kind / type** | `PuzzleKind` in `src/types.ts` | A mechanic with its own logic, e.g. `combination_lock`. |
| **Puzzle template** | `src/puzzles/<kind>.ts`, implements `PuzzleTemplate` | The code for a kind: `build` (make an answer + atomic facts), `candidates` (the solver), `describe` (fact → clue text). |
| **Skin** | `RoomDef.skin[kind]` in `src/content/rooms.ts` | Per-room flavour for a kind: titles, prompts, word lists, items, symbol palettes, cipher keys. Most "new puzzle content" is a skin change. |
| **Fact** | `Fact` union in `src/types.ts` | One atomic piece of information, e.g. `{ k: "digit", pos: 2, digit: 7 }`. It becomes exactly one private clue (`Fragment`). |
| **Room** | `RoomDef` in `src/content/rooms.ts` | Objects (hiding spots, devices, door), palette, floor band, target time, puzzle pool and slot count, stories, skins. |
| **Story variant** | `RoomDef.stories` | `{ id, intro, ending }`. One is chosen per run. |
| **Fallback layout** | `CURATED` in `src/fallback.ts` | A hand-checked run per room, used if 20 generation attempts all fail validation. |

---

## Add puzzle content to an existing kind (easiest)

This is how you add new words, items, symbols, or keys without writing any logic.

1. Edit the room's `skin` in `src/content/rooms.ts`:
   - `combination_lock`: `title`, `prompt`, `noun` (e.g. "safe code").
   - `symbol_match`: `words` and a `palette` of symbols. **`palette` must have at least as many symbols as `words`**, because the codebook maps words to a random permutation of the palette. The template uses 3–4 words plus a decoy.
   - `sequence_order`: `items`. It needs at least 5, because runs use 4 or 5 items.
   - `cipher`: `words` (UPPERCASE A–Z answers) and `keys` (UPPERCASE A–Z; all-`A` keys are replaced automatically).
2. Bump `GENERATOR_VERSION`.
3. Run `SEEDS=10000 npm run test:unit`. The variety test in `generator.test.ts` and the many-seeds test check that runs still vary and stay valid, with fallback use under 1%.

To change how a clue *reads*, edit that template's `describe()`. Clue text is always produced from the fact, so the wording can't drift away from what the solver knows.

## Add a new puzzle type

Example: a `weights_balance` puzzle.

1. **Types** (`src/types.ts`):
   - Add `"weights_balance"` to `PuzzleKind`.
   - Add any new `Fact` variants it needs (e.g. `{ k: "heavier"; a: string; b: string }`). Keep facts **atomic**: one fact is one clue held by one player.
   - Reuse an existing `InputSpec` (`digits`, `symbols`, `order`, `word`) if you can. A new input type means client work (see below).
2. **Template** (`src/puzzles/weights.ts`), implementing `PuzzleTemplate` from `src/puzzles/template.ts`:
   - `build(rng, room)` returns `{ title, prompt, input, answer, facts, method }`. Use **only** the passed `rng` (never `Math.random`), so generation stays deterministic. `method` is the tier-3 hint: *how* to combine the clues, never the answer.
   - `candidates(input, facts, cap)` lists answers consistent with the facts and stops at `cap`. It **must be a faithful model of what a human holding exactly these facts could conclude**. If it's too clever, the solver accepts runs that people can't solve. If it's too weak, players can solve things alone. Return `manyCandidates(cap)` when the space is too large to enumerate and the facts clearly don't narrow it down (e.g. no facts at all).
   - `describe(fact, room)` returns the clue text for facts this template owns, and `""` for facts it doesn't own. `placeFragments` asks each template in the room's `pool` until one returns text, so **don't reuse another template's fact kinds with different meanings**.
   - Design facts so that each one narrows the answer only a little. The generator deals facts round-robin across a shuffled player order, and the solver rejects runs where any one player ends up with fewer than 3 candidates. `sequence.ts` shows a good pattern: add true statements until the answer is unique, then drop redundant ones so every clue matters.
3. **Register** it in `TEMPLATES` in `src/puzzles/index.ts`.
4. **Rooms** (`src/content/rooms.ts`):
   - Add a skin type to `RoomSkin` and a skin entry to every room.
   - Every room's `devices` is a `Record<PuzzleKind, string>`, so TypeScript will make you name a **device object** for the new kind in each room. Add that object (`kind: "device"`) to `objects`.
   - Add the kind to the `pool` of the rooms that should use it.
5. **Answer checking:** add a case for the kind to `normalizeAnswer(kind, raw)` in `src/room.ts`, so harmless formatting differences (spaces, case, separators) are accepted.
6. **Fallback (optional but recommended):** if the kind might be the one that keeps failing validation, add a curated instance to `CURATED` in `src/fallback.ts`. Its fact order must be co-op for 2, 3, and 4 players with `holder = (index + offset) % players`.
7. Bump `GENERATOR_VERSION`.
8. **Tests:**
   - `test/solver.test.ts`: add a `describe("<kind> solver")` block. Check that all facts give a unique answer, that every proper subset a single player could hold leaves ≥ 3 candidates, and an edge case or two.
   - `test/many-seeds.test.ts`: there's nothing to edit, because it loops over every room and player count. Make sure it passes with `SEEDS=10000`. If your kind raises the fallback rate above 1%, the test fails. Fix `build()`; don't loosen the threshold.
   - `test/generator.test.ts`: if the kind has values that should vary between runs (like the symbol codebook), add a variety assertion.
   - `test/leak.test.ts`: there's nothing to edit, but it must pass. It proves the answer never appears in any client view.

**Client impact:** if you reused an existing `InputSpec`, the client's device UI already handles it. A **new input type** needs a new input widget in `apps/client` and a new case in the client's device panel, plus a matching `InputSpec` variant.

## Add a themed room

1. `src/types.ts`: add the id to `RoomId` (e.g. `"museum"`).
2. `src/content/rooms.ts`: define a `RoomDef`:
   - `id`, `name`, `tagline`, `targetSeconds` (soft target; going over only lowers stars), `puzzleSlots` (how many puzzles per run), and `pool` (which kinds can appear; it needs at least `puzzleSlots` kinds).
   - `objects` on the fixed `WORLD` canvas (960 × 540): each has `id`, `label`, centre `x`/`y`, `w`/`h`, `color`, and a `kind` of `hiding` (clues can be hidden there), `device` (hosts a puzzle), or `door`. Have **plenty of hiding spots**, at least as many as the largest number of facts a template produces (the generator uses distinct spots per puzzle when it can). The Study and Lighthouse Cellar each have 8.
   - `devices`: one device object id per `PuzzleKind`.
   - `floor` (walkable y band), `palette` (`wall`, `floor`, `trim`, `accent`), `stories` (see below), and `skin` for every kind.
   - Add it to `ROOMS` and `ROOM_IDS`. `ROOM_IDS` order is also the "next room" order after the results screen.
3. `src/fallback.ts`: add a `CURATED` entry for the room (story id plus a list of puzzles with facts and hiding `spots`). `buildFallbackRun` needs one for every room.
4. Bump `GENERATOR_VERSION`.
5. Tests: `many-seeds.test.ts`, `generator.test.ts` (variety), and `leak.test.ts` all loop over `ROOM_IDS`, so the new room is tested automatically. The fallback block in `many-seeds.test.ts` checks your curated layout for 2, 3, and 4 players.
6. Client: rooms are drawn from `RoomDef` data (objects as shapes/labels, palette colours), so there's nothing to change unless you add art. Room select lists come from `ROOM_IDS` and `name`/`tagline`.

## Add story variants

Append to the room's `stories`:

```ts
{ id: "lh_mutiny", intro: "The crew swore the keeper locked himself in…", ending: "Dawn breaks over the bay as the hatch swings open." }
```

- `id` must be unique across all rooms. Use a room prefix (`study_`, `lh_`).
- Keep text family-friendly and spoiler-free. The intro is shown to everyone at run start, and the ending on escape.
- Bump `GENERATOR_VERSION`, because story choice is drawn from the run RNG and adding one changes which story a seed picks.
- The variety test checks that stories vary across seeds.

## Modifiers (planned)

Modifiers (Phase 3 in the plan: **blackout**, **time pressure**, **scrambled comms**) aren't implemented yet. The intended design keeps them inside game-core:

- A `ModifierId` union and `MODIFIERS` catalog (`name`, `description`, `rewardMultiplier`) in `src/content/`.
- The generator chooses modifiers from the run RNG (or takes them from a daily or weekly challenge definition) and records them on `GeneratedRun`. They must be part of the validated run, so `checkRun` should still pass.
- Effects are applied in `room.ts` (e.g. a tighter `targetSeconds`, quick phrases only in chat, clues only readable near a light source) and surfaced through `toClientView`.
- Scoring multiplies coins in `scoreRun` by the reward multiplier.
- Tests to add: determinism (same seed gives the same modifiers), room rules per modifier in `room.test.ts`, the many-seeds pass with each modifier forced on, and the leak test unchanged.
