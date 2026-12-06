# Character sprite pipeline (MakeHuman/MPFB → Blender → 8-direction sprite sheets)

These scripts build the four role characters and render them headless into the sprite sheets used by the 2D client.

1. **Tools** (none of them are committed):
   - Blender 4.5 LTS.
   - The MPFB 2 extension (`mpfb.zip`), installed with `blender --command extension install-file -r user_default mpfb.zip`.
   - The MakeHuman system assets (`mh_assets.zip`, CC0), unzipped into the MPFB data folder.
   - CMU mocap BVH clips `35_01.bvh` and `02_06.bvh` in a `bvh/` folder.
2. **Characters**: `characters.json` describes each role: sex, age, ethnicity mix, skin, hair, and outfit. It also names the garment that gets the player's coat colour. `mhbuild.py` builds each one with the CMU-compatible `cmu_mb` rig.
3. **Render**: `render_sprites.py <role> <out>` retargets the BVH onto the rig. It uses world-space rotation deltas from the T-pose, in place, with vertical bob only. It then renders 8 directions × walk (12 frames), idle (4), and inspect/lean (5) with Cycles. The camera is orthographic at a 14° elevation, so it matches the room photos. The output includes a garment mask pass. `render_all.sh` renders all four roles.
4. **Pack**: `pack_sprites.py <raw> apps/client/public/assets/characters` crops the frames to a shared box and aligns the feet. It writes `<role>_<anim>.webp` with rows = directions (S, SW, W, NW, N, NE, E, SE) and columns = frames. It also writes `<role>_<anim>_tint.webp`, a grey garment layer that the game multiplies by the coat colour. Finally it writes `<role>.json` plus the `characters.json` index.
