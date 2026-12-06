# Mysteryscapes round 2: proposals and independent review

Date: 2026-12-06 (IST). Trigger: owner asked "Do more improvements". Same two-hat process as round 1:
**Designer** proposes, **Reviewer** (skeptical; solo dev; Cloudflare free tier: Workers 100k req/day, DO 100k req/day + 13k GB-s, SQLite storage) approves only
high-impact items costed S/M that are safe on the free tier. Inputs: `IDEAS-REVIEWED.md` (the LATER list), the live 2D/3D builds, and the known issues.

Known issues going in: 3D assets ~34 MB total (~15 MB per room); no run animation in 3D; 3D camera too close on phones; no baked lightmaps;
2D tutorial flag is per device only; the wrong-guess lockout was never exercised by a browser e2e; guest wallets have no auth; rewarded-ad completion is trusted from the client.

## 1. Proposals, scored

Impact H/M/L. Cost S (<=1 day), M (2-4 days), L (a week+). Free-tier risk none/low/med/high.

| # | Proposal | Impact | Cost | Free-tier risk | Verdict |
| - | --- | --- | --- | --- | --- |
| R1 | Family-safe chat: server-side profanity + personal-info filter (chat and names), host "Safe chat" switch (only game words, numbers and quick phrases), host kick (kicked profile can't rejoin that room), report player (stored privately with that player's recent lines), local mute | H | M | none (pure server logic, 1 write per report) | **APPROVED** |
| R2 | Juice pack: unlock animation (lock/door burst), clue-found sparkle, escape confetti, procedural ambient music with its own volume/mute, mobile haptics (vibrate), 3D gets the same synth sound engine | M-H | S/M | none (WebAudio synth, no files) | **APPROVED** |
| R3 | 3D asset diet: re-encode props at 512 px (hero props 1024), smaller HDRIs, characters at a lighter LOD, lazy per-room loading, budget <= 8 MB per room checked by a script in CI | H | M | none (less Pages bandwidth) | **APPROVED** |
| R4 | 3D movement feel: run (hold Shift / push joystick fully) with a jog animation and lean, plus a phone camera that sits further back and higher | M-H | S | none | **APPROVED** (downscoped: the CC0 rig has no run clip, so the jog is the walk clip retimed with a forward lean and bob; a mocap run clip is LATER) |
| R5 | Third room "The Moonlit Conservatory": own realistic art (2D photo room + close-ups, 3D glasshouse), new stories, plugged into the seeded generator, solvability + co-op checks | H | M | none | **APPROVED** |
| R6 | Two new co-op puzzle types, used by the Conservatory: **Seed Tray** (grid placement: mark 4 cells on a 4x4 tray from split row/column/relation clues) and **Dye Bench** (colour mixing: one player has the mixing chart, others know which two pigments each vial needs). Both need solver enumeration + leak tests + 2D/3D input UI | H | M | none | **APPROVED** (cap at 2 types; a 3rd type is LATER) |
| R7 | Achievements (8-10, positive-only) + daily escape streak, stored server-side per guest profile (ProfileDO), toast on unlock, list on the profile/results screen | M | S/M | low (1 extra profile write per escape) | **APPROVED** |
| R8 | Tutorial-seen flag stored on the server profile (fixes "per device only") | L-M | S | none | **APPROVED** (rides on R7's profile change) |
| R9 | Browser e2e that triggers the lockout (3 wrong codes -> jammed device, countdown, unlocks) | M | S | none | **APPROVED** |
| R10 | Baked lightmaps for both 3D rooms (Blender bake, second UV set) | M | L | none | LATER: large art pipeline job; asset diet first |
| R11 | Server-verified rewarded ads (SSV callback) | M | M | low | LATER: H5 portals (CrazyGames/Poki/AdSense H5) expose no server-side verification; current server caps (2 ad hints/run, 1 bonus/player/result) bound the abuse |
| R12 | Guest wallet auth (signed profile token) | M | S | none | LATER: a token stored next to the id is copied with it, so it adds little without real accounts (Supabase/Cloudflare Access later) |
| R13 | Public quick-play matchmaking | H | L | med | LATER: R1 is a prerequisite and now exists, but abuse handling, a lobby-listing DO and moderation review are still needed |
| R14 | Room modifiers (Blackout, Hush, Speed) + daily modifier | M-H | M | none | LATER: next round, after R5/R6 settle |
| R15 | Role perks that matter | H | M | none | LATER: touches balance/solver |
| R16 | Mocap run clip retargeted onto the 3D rig | L-M | M | none | LATER (R4 ships the procedural jog) |
| R17 | Shared evidence board (synced sticky notes) | M | M | med (DO writes) | LATER |
| R18 | Leaderboards with player names | M | M | low | LATER: names are public, so it needs moderation + accounts |
| R19 | Episodic campaign, seasonal events, supporter pack, cloud accounts, spectator mode, red herrings | various | L | low | LATER (unchanged from round 1) |
| R20 | AI-written hints/clues from an LLM at runtime | M | M | high (per-call cost, unsafe text for kids) | **REJECTED** |
| R21 | Free-text chat with strangers by default | - | S | none | **REJECTED**: private-code rooms only until matchmaking moderation exists |
| R22 | In-game voice, level editor/UGC, share-my-clue button, loot boxes/pay-to-skip | - | - | - | **REJECTED** (unchanged from round 1) |

## 2. Reviewer notes and conditions

- **Scope order if time slips** (cut from the bottom): R9, R1, R3+R4, R7+R8, R2, R5+R6. R5/R6 are the biggest; they must not change the generation output of the existing two rooms (new kinds only in the new room's pool), so old Daily Cases stay valid until the generator version bump.
- **R1 rules:** filtering is server-side (clients only mirror it for instant feedback). Codes are 4 digits, so only 9+ digit runs are treated as phone numbers. Safe chat must still let players talk about clues (digits, single letters, the room's own words, colour/symbol names). Reports never include the run seed or answers. Kick is host-only, cannot target yourself, and mid-run hands the kicked player's clues to the team (same path as a leave) so the run stays solvable.
- **R2 rules:** respect mute, the new music volume and reduced motion (no confetti/shake when reduced motion is on); haptics only on devices with `navigator.vibrate`, with a settings toggle.
- **R3 rules:** keep KTX2/meshopt; measure with a script (`npm run assets:budget`) that fails above 8 MB for any room's first load; never ship non-CC0 assets; update ASSETS.md.
- **R5/R6 rules:** every new kind gets a solver enumeration, a "nobody can solve alone" check (>= 3 solo candidates) and a no-answer-leak test; 300+ seeds across 2-4 players must pass `checkRun` without falling back more than rarely; the curated fallback must cover the new room. New art is generated without any text; all readable text is drawn by the game.
- **R7 rules:** positive-only achievements; counters only move on server-confirmed events (escapes, runs), never client claims; streak days use the server's UTC date.
- **Ship gate:** unit + integration + lint + typecheck + 2D e2e + mobile e2e + 3D e2e green locally and in CI; live tests on both URLs after deploy; revert the merge if live checks fail.
