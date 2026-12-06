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
- merged to main as d68884b; main CI https://github.com/ctarunsai/mysteryscapes/actions/runs/47663377920 running (~35 min)
- main CI 47663377920 passed; Deploy https://github.com/ctarunsai/mysteryscapes/actions/runs/47666151855 passed (Worker + 2D + 3D)
- live 2D after d68884b: FAILED again at Lighthouse lock 2 (barrels/porthole close-up didn't open within 90 s), so this is NOT just slowness. Added a walk-debug hook + waitCloseup diagnostics to reproduce locally via live-test against a local server.
- local repro (live-test vs local server) reproduced: Lighthouse lock 1 crate. After the timeout the close-up IS in the DOM (1098x617), walk finished (anim inspect, at crate approach), yet waitForSelector(visible) timed out. Next: log visibility details every 10 s.
- local repro run 2 (chunked 10 s waits + visibility logging): Session A passed both rooms, with no slow close-up at all. The failure is intermittent (2/2 live, 1/2 local).
- local repro run 2 finished: every gameplay check passed in both sessions (the only failures are the 2 expected local-only ones: origin check against localhost, and no admin token).
## Root cause verdict (porthole / close-up "not visible")
- **Not player-facing.** In the failing state the close-up is in the DOM at full size (1098x617). It is shown by plain display/position with no visibility or opacity rules, nothing in style.css or the UI code sets `visibility`, and the juice layers (confetti/burst) are separate siblings that remove themselves. Live failure screenshots show the close-up drawn normally on the player's screen.
- The failure comes from the test harness: one long (60-90 s) Playwright `waitForSelector(visible)` on a page that renders at 2-5 fps under software WebGL sometimes never resolves, even though the element is there. With short re-issued 10 s waits the same flow passes (2 full local sessions, with no slow close-up recorded).
- Client change kept: click-to-walk keeps full pace on slow frames (a real gain on low-end devices). Added a read-only `__mysteryscapes.walk` diagnostic.
- Test change: waitCloseup polls in 10 s chunks, logs walk/visibility state if it is slow, and fails after 90 s with that trail.
- local play-2d (16:32 UTC): lighthouse lock 3 barrels timed out. The host page shows a stale 'Something clicks open' toast 4.5 min after it fired, with everyone mid-walk on its canvas, so timers/rAF look throttled on that page (as if it were treated as hidden). Probing visibilityState/hasFocus/rAF in the waitCloseup trail; play-2d closeupOpen now uses lib waitCloseup.
- local play-2d (16:33-16:47 UTC) **ALL PASSED**, but the host page stalled for 5.5 min after a solve: the click/screenshot (which need a rendered frame) hung. That, plus the stale toast (setTimeout not firing for 4.5 min) and the stalled rAF/Phaser loop, is Chrome's **background-page throttling**. New headless Chrome opens each browser context as a real off-screen window. The host's window (opened first) can be counted as occluded/hidden, which stops rAF and throttles timers on that page only, and it happens intermittently.
## FINAL ROOT CAUSE
- Test environment, **not a player bug**. Chrome treated the host test window as occluded and throttled it. Real players have their own visible window, and a hidden tab pausing is normal browser behaviour.
- Fix: every e2e/live script launches Chromium with --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling, and waitCloseup re-checks in 10 s chunks with a diagnostic trail. The client also gets the low-fps walking improvement (useful on real slow devices).
- merged to main 2484131; main CI https://github.com/ctarunsai/mysteryscapes/actions/runs/47675631982; 2D live test (with the new flags) started against the current deploy
- 2D live with the new flags (16:52-16:59 UTC, against deploy d68884b): every check passed up to Lighthouse lock 2, then "close-up porthole did not open". The trail is what matters: a single **10 s** waitForSelector came back after **110 s**, and at that moment the page reported visibility=visible, focus=true, rAF ok, fps 2.5, no close-up. A 10 s Playwright timeout firing at 110 s means the Node test process itself was frozen ~100 s, i.e. a box-level stall (the same kind of event that keeps interrupting this agent about every 50 min; the exec daemon restarted at 22:29 IST). The background-throttling flags are still correct (they removed the hidden-window effect), but this last failure is a test-host stall. The game client was healthy when the trail was taken.
- 3D live play (17:00-17:06 UTC, https://mysteryscapes-3d.pages.dev): 54 checks passed. Study and Lighthouse fully escaped (results, achievements, settings, tutorial). The Conservatory loaded live: arrival, clue close-up and teammate badge all OK, lock 1 pooled. 1 failure: the Lighthouse jog check over the internet (local run, remote still walk after 1.8 s; it passed in Study and in every local run). The run then aborted on a 30 s page.screenshot timeout (a frame stall on the test box) during the Conservatory device shot. The aborted run skipped its own cleanup, so I removed its 3 headless test feedback entries (2 ratings, 1 idea) via the admin API afterwards; its room expires on its own.
- main CI 47675631982 (2484131) FAILED: "3 wrong codes jam the typewriter" (word lock) on CI, same as 47658664223; the teammate countdown check passed, so the server did lock. Deploy 47677742404 was skipped, so live stays at d68884b (healthy).
  - Real latent client bug found while checking: closeup.paintLock() kept a reference to a lock banner that a re-render (replaceChildren) had removed, so a re-render during a lockout made the countdown disappear for that player (submit stayed disabled). Fixed: it rebuilds the banner when it's no longer connected.
  - Test: the jam check now polls with evaluate (banner present AND submit disabled), not an rAF-driven selector wait.
- merged to main 80ac75e; main CI https://github.com/ctarunsai/mysteryscapes/actions/runs/47678043534
