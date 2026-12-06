# Assets and licenses

Everything shipped with Mysteryscapes is free to use. Nothing here needs a paid licence or attribution beyond what is listed.

| Asset | Where | Source | Licence |
| --- | --- | --- | --- |
| Room backgrounds (The Study, Lighthouse Cellar, Moonlit Conservatory) | `apps/client/public/assets/rooms/*.webp` | Generated for this project with an AI image tool (Grok Bot GenerateImage), upscaled to 1920×1080 | Made for this project; no third-party rights |
| Close-up photos (desk letter, typewriter, wall safe, astronomical clock, display case, ship's log, sea chest, telegraph, tide gears, signal lamp; round 2: seed tray, dye bench, tool locker padlock, herbarium book, orchid shelf) | `apps/client/public/assets/closeups/*.webp` | Same as above. They are blank on purpose: all readable text and puzzle state is drawn by the game | Made for this project |
| Character bodies, skins, hair, eyes, clothes | `apps/client/public/assets/characters/*` | [MakeHuman](http://www.makehumancommunity.org/) system assets via the MPFB 2 Blender add-on | **CC0 1.0**. MakeHuman's assets and MPFB output carry no restrictions. MPFB itself is GPL-3, but the GPL does not cover what it outputs. |
| Walk / idle / lean motion | baked into the sprite sheets | Carnegie Mellon University Motion Capture Database (BVH conversion by cgspeed, mirrored at github.com/una-dinosauria/cmu-mocap), clips 35_01 (walk) and 02_06 (idle/lean) | Free for any use. Requested credit: *"The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217."* |
| Sprite rendering | `tools/characters/*` | Our scripts, run headless in Blender 4.5 LTS (GPL; the renders are ours) | Project licence |
| Fonts: Cinzel, Cormorant Garamond, Source Sans 3, Caveat, Special Elite | bundled through `@fontsource/*` | Google Fonts | SIL Open Font License 1.1 (Special Elite: Apache 2.0) |
| Ambient sound, background music and UI sounds | `apps/client/src/audio.ts`, `apps/client-3d/src/audio.ts` | Synthesised at runtime with WebAudio (noise, oscillators and a procedural chord/music-box score), with no audio files | Project code |
| Confetti, unlock burst, haptics | `apps/client/src/juice.ts`, `apps/client-3d/src/juice.ts` | CSS animations and the Vibration API | Project code |

## Regenerating the characters

See [`tools/characters/README.md`](tools/characters/README.md). In short: install Blender 4.5 LTS, the MPFB 2 extension, and the MakeHuman system assets. Download the CMU BVH clips, then run `tools/characters/render_all.sh` and `pack_sprites.py`.
