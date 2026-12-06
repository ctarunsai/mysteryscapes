# Playtest-1 fix notes (Karthik feedback)
- 22:50 IST worktree created from origin/main 80ac75e
- feedback store: 5 entries total, all automated tests (latest 16:32 IST). Nothing from Karthik around 21:41 IST. wrangler tail is live-only so can't see past logs.
- 22:57 probes vs LIVE: idle lobby websockets (no traffic) stayed open >5 min (no Cloudflare idle close); 2D guest page frozen 150 s via CDP: host still sees guest connected, 2 chars, resumes fine. So freeze alone doesn't evict on 2D.
- 23:00 commit: core/server changes (grace 2/5/3 min, presence away, rejoin own seat mid-run, hb auto-response, sync msg, myClueCount/glintAt/glint) + core tests pass
- 23:01 commit: client Connection rewrite (both) + away rendering 2D/3D
- 23:03 commit: 2D clue discovery UI
- 23:03 commit: 2D clue discovery UI; lint clean
- 23:04 commit: 3D clue discovery UI
- 23:06 e2e/playtest1.mjs written (MODE=2d|3d); running 2d
