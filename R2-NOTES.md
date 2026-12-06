# Round 2 debugging notes

## Porthole close-up live failure (2026-12-06)
- Live 2D failure (Session A, Lighthouse lock 2) and a local classic e2e failure (Lighthouse lock 3, logbook) look the same: the host page's character is still walking when the 60 s waitCloseup runs out.
- The local reproduction (debug-lh, Study lock 3) shows the host page is responsive (evaluate takes 142 ms) with closeup=null, anim=walk, and fps ~2. Its previous spot was already registered by the server. The page is just walking very slowly under headless swiftshader (fps 2-5).
- debug-walk: the porthole/logbook paths always open with 2 and 4 players (10-17 s per spot). All approach points are walkable and findPath works for every pair.
- Audio/music is not the cause: fps is the same muted (4.9 vs 4.9).
- So far this looks like test-environment slowness (WebGL software rendering), not a player-facing bug.

## Verdict on the porthole failure
- **Not a broken porthole.** The close-up opens and players can reach it on every path. But low frame rates did hurt players: RoomScene capped each frame's walk step at 0.25 s, so at 2 fps a character walked at half speed (and slower at lower fps). That is a real slowdown on very slow devices, and with 2-4 software-rendered pages it pushed the tests past 60 s.
- Fix: click-to-walk paths now use up to 1 s per frame. They follow precomputed walkable waypoints, so they can't tunnel through walls. Keyboard steering stays capped at 0.25 s. Measured with 4 pages at 2 fps: porthole 12-13 s → 5-6 s, logbook 10-13 s → 3-4 s.

## CI 47658664223 (feat/round2 5ceff82) failure
1. "3 wrong codes jam the typewriter": the lockout element took more than 5 s to show in CI. The teammate countdown and the release both passed, so only the wait was too short; raised to 15 s.
2. Lighthouse "Press E" prompt wait: 30 s ran out on a slow CI frame; raised to 60 s, and the walking fix above also helps.
- waitCloseup default raised from 60 s to 90 s as extra headroom.
- 20:01 IST: pushed 3d9f00a; lint and unit tests pass locally; branch CI https://github.com/ctarunsai/mysteryscapes/actions/runs/47661205181 running
- branch CI 47661205181 passed
