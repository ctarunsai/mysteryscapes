import * as THREE from "three";
import { getRoom } from "@mysteryscapes/game-core";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { Placer, withRepeat, type BuildCtx, type BuiltRoom } from "./types";
import { brass, darkBrass, mesh } from "../props";

const W = 10, D = 8, H = 3.6, KNEE = 0.55;

/** The six Dye Bench colours (match game-core DYE_COLORS) for the vials on the rack. */
const VIAL_COLORS = [0xb3263a, 0xe39b2d, 0xd8c04a, 0x2a9d8f, 0x3d4ba8, 0x8e5bc4];

/**
 * The Moonlit Conservatory: a Victorian glasshouse at night. Cold moonlight through glass walls and roof,
 * warm lantern pools on the benches, green iron, terracotta and brick pavers. Distinct palette from the
 * Study (wood/amber) and the Lighthouse (slate/teal): moon blue + leaf green + terracotta.
 */
export async function buildConservatory(ctx: BuildCtx): Promise<BuiltRoom> {
  const { assets, rng } = ctx;
  const def = getRoom("conservatory");
  const label = (id: string) => def.objects.find((o) => o.id === id)?.label ?? id;
  const scene = new THREE.Scene();
  const P = new Placer(scene);

  const moonlight = rng.range(0.8, 1.2);
  const lanternWarmth = rng.range(0.85, 1.15);

  const [pavers, env] = await Promise.all([assets.pbr("floor_klinkers_01", { color: 0xc7a58e }), assets.hdri("moonlit_golf")]);

  // ---- shell: paver floor, painted knee walls, green iron frame, glass walls + roof ----
  const floor = mesh(new THREE.PlaneGeometry(W, D), withRepeat(pavers, 5, 4), false, true);
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const iron = new THREE.MeshStandardMaterial({ color: 0x1f3a2e, metalness: 0.6, roughness: 0.45 });
  const knee = new THREE.MeshStandardMaterial({ color: 0x3c4a3f, roughness: 0.85 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x9fc4d6, transparent: true, opacity: 0.1, roughness: 0.05, metalness: 0.1, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 2.5 });
  const walls: THREE.Group[] = [];
  const runs: [number, number, number, number][] = [[0, -D / 2, 0, W], [0, D / 2, Math.PI, W], [-W / 2, 0, Math.PI / 2, D], [W / 2, 0, -Math.PI / 2, D]];
  for (const [x, z, ry, len] of runs) {
    const g = new THREE.Group();
    const k = mesh(new THREE.BoxGeometry(len, KNEE, 0.18), knee, false, true);
    k.position.set(0, KNEE / 2, 0);
    g.add(k);
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(len, H - KNEE), glass);
    pane.position.set(0, KNEE + (H - KNEE) / 2, 0);
    pane.renderOrder = 2;
    g.add(pane);
    const n = Math.round(len / 0.9);
    for (let i = 0; i <= n; i++) {
      const m = mesh(new THREE.BoxGeometry(0.05, H - KNEE, 0.06), iron, false, false);
      m.position.set(-len / 2 + (i * len) / n, KNEE + (H - KNEE) / 2, 0);
      g.add(m);
    }
    for (const y of [KNEE, KNEE + 1.15, H - 0.05]) {
      const r = mesh(new THREE.BoxGeometry(len, 0.06, 0.08), iron, false, false);
      r.position.set(0, y, 0);
      g.add(r);
    }
    g.position.set(x, 0, z);
    g.rotation.y = ry;
    scene.add(g);
    walls.push(g);
  }
  // glass roof with iron ribs
  const roof = new THREE.Mesh(new THREE.PlaneGeometry(W, D), glass);
  roof.rotation.x = Math.PI / 2;
  roof.position.y = H;
  roof.renderOrder = 2;
  scene.add(roof);
  for (let i = 0; i <= 10; i++) {
    const rib = mesh(new THREE.BoxGeometry(0.06, 0.1, D), iron, false, false);
    rib.position.set(-W / 2 + i, H - 0.05, 0);
    scene.add(rib);
  }
  for (const z of [-D / 4, 0, D / 4]) {
    const r = mesh(new THREE.BoxGeometry(W, 0.12, 0.08), iron, false, false);
    r.position.set(0, H - 0.06, z);
    scene.add(r);
  }

  const [seedTray, pottingTable, dyeTable, locker, lectern, palm, orchid, bust, chair, clayPot, fern, openBook] = await Promise.all([
    assets.prop("conservatory/seed_tray", { width: 0.62 }),
    assets.prop("conservatory/potting_table", { width: 1.5 }),
    assets.prop("conservatory/dye_table", { width: 1.1 }),
    assets.prop("conservatory/tool_locker", { height: 1.9 }),
    assets.prop("conservatory/lectern", { height: 1.0 }),
    assets.prop("conservatory/palm", { height: 1.9 }),
    assets.prop("conservatory/orchid", { height: 0.5 }),
    assets.prop("conservatory/bust", { height: 0.6 }),
    assets.prop("conservatory/chair", { height: 1.05 }),
    assets.prop("conservatory/clay_pot", { height: 0.3 }),
    assets.prop("conservatory/fern", { height: 0.8 }),
    assets.prop("common/open_book", { width: 0.42 }),
  ]);
  const top = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o).max.y;

  // ---- door: glazed garden door in the north wall ----
  const door = new THREE.Group();
  {
    const fw = 0.08;
    for (const [x, y, w, h] of [[-0.56, 1.15, fw, 2.3], [0.56, 1.15, fw, 2.3], [0, 2.3, 1.2, fw], [0, 0.04, 1.2, fw], [0, 1.0, 1.1, 0.06], [0, 1.65, 1.1, 0.04], [0, 1.15, 0.04, 2.3]] as const) {
      const f = mesh(new THREE.BoxGeometry(w, h, 0.08), iron);
      f.position.set(x, y, 0.02);
      door.add(f);
    }
    const lower = mesh(new THREE.BoxGeometry(1.1, 0.95, 0.04), knee);
    lower.position.set(0, 0.5, 0.02);
    door.add(lower);
    const dg = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.25), glass);
    dg.position.set(0, 1.65, 0.03);
    door.add(dg);
    const handle = mesh(new THREE.SphereGeometry(0.035, 16, 12), brass());
    handle.position.set(0.42, 1.05, 0.09);
    door.add(handle);
  }
  P.interact("door", label("door"), "door", door, { x: 0, z: -D / 2 + 0.06, footprint: null, reach: 0.9, focus: { dist: 2.0, height: 1.6, targetY: 1.2 } });

  // ---- devices ----
  // Seed Tray on the potting table (left of the door)
  const st = new THREE.Group();
  st.add(pottingTable);
  const ptTop = top(pottingTable);
  seedTray.position.set(0, ptTop, 0.05);
  st.add(seedTray);
  const trowel = mesh(new THREE.BoxGeometry(0.06, 0.01, 0.22), new THREE.MeshStandardMaterial({ color: 0x6d6a62, metalness: 0.9, roughness: 0.4 }));
  trowel.position.set(0.55, ptTop + 0.01, 0.1);
  trowel.rotation.y = 0.5;
  st.add(trowel);
  P.interact("seed_tray", label("seed_tray"), "device", st, { x: -2.3, z: -D / 2 + 0.6, footprint: { w: 1.5, d: 0.75 }, reach: 0.4, focus: { dist: 0.55, height: ptTop + 0.75, targetY: ptTop } });

  // Dye Bench: table + vial rack + oil lamp (right of the door)
  const dyeG = new THREE.Group();
  dyeG.add(dyeTable);
  const dtTop = top(dyeTable);
  const rackWood = new THREE.MeshStandardMaterial({ color: 0x4a2f1e, roughness: 0.7 });
  const rack = new THREE.Group();
  for (const y of [0.02, 0.16]) {
    const plank = mesh(new THREE.BoxGeometry(0.62, 0.025, 0.1), rackWood);
    plank.position.y = y;
    rack.add(plank);
  }
  for (const x of [-0.3, 0.3]) {
    const post = mesh(new THREE.BoxGeometry(0.025, 0.2, 0.1), rackWood);
    post.position.set(x, 0.1, 0);
    rack.add(post);
  }
  const vialGlass = new THREE.MeshStandardMaterial({ color: 0xdfeef2, transparent: true, opacity: 0.25, roughness: 0.05, depthWrite: false });
  const order = [...VIAL_COLORS].sort(() => rng.range(-1, 1));
  for (let i = 0; i < 6; i++) {
    const x = -0.25 + i * 0.1;
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.2, 16, 1, true), vialGlass);
    tube.position.set(x, 0.12, 0);
    tube.renderOrder = 3;
    const liquid = mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.11, 16), new THREE.MeshStandardMaterial({ color: order[i], roughness: 0.15, emissive: order[i], emissiveIntensity: 0.12 }), false, false);
    liquid.position.set(x, 0.075, 0);
    const cork = mesh(new THREE.CylinderGeometry(0.02, 0.018, 0.03, 12), new THREE.MeshStandardMaterial({ color: 0x9c7a52, roughness: 0.9 }), false, false);
    cork.position.set(x, 0.235, 0);
    rack.add(tube, liquid, cork);
  }
  rack.position.set(0, dtTop, -0.05);
  dyeG.add(rack);
  const lampG = new THREE.Group();
  const lampBase = mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.1, 20), brass());
  lampBase.position.y = 0.05;
  const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.16, 16, 1, true), vialGlass);
  chimney.position.y = 0.18;
  const flame = new THREE.Mesh(new THREE.SphereGeometry(0.015, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffc070 }));
  flame.scale.y = 1.8;
  flame.position.y = 0.15;
  lampG.add(lampBase, chimney, flame);
  lampG.position.set(0.42, dtTop, 0.0);
  dyeG.add(lampG);
  P.interact("dye_bench", label("dye_bench"), "device", dyeG, { x: 2.0, z: -D / 2 + 0.55, footprint: { w: 1.1, d: 0.6 }, reach: 0.45, focus: { dist: 0.6, height: dtTop + 0.45, targetY: dtTop + 0.12 } });

  // Tool locker: painted cabinet with a brass combination padlock
  const lockG = new THREE.Group();
  lockG.add(locker);
  const lb = new THREE.Box3().setFromObject(locker);
  const padlock = new THREE.Group();
  const body = mesh(new RoundedBoxGeometry(0.11, 0.12, 0.04, 3, 0.012), brass());
  const shackle = mesh(new THREE.TorusGeometry(0.035, 0.008, 8, 20, Math.PI), new THREE.MeshStandardMaterial({ color: 0xb8b8b0, metalness: 1, roughness: 0.3 }));
  shackle.position.y = 0.06;
  padlock.add(body, shackle);
  for (let i = 0; i < 4; i++) {
    const wheel = mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.08, 16), darkBrass(), false, false);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(0, 0.035 - i * 0.022, 0.022);
    padlock.add(wheel);
  }
  padlock.position.set(0, (lb.max.y - lb.min.y) * 0.55, lb.max.z + 0.03);
  lockG.add(padlock);
  P.interact("tool_locker", label("tool_locker"), "device", lockG, { x: 3.7, z: -D / 2 + 0.45, footprint: { w: 0.9, d: 0.55 }, focus: { dist: 0.8, height: padlock.position.y + 0.15, targetY: padlock.position.y } });

  // Herbarium: open book on a tall stand (east side)
  const herb = new THREE.Group();
  herb.add(lectern);
  const lt = top(lectern);
  openBook.position.set(0, lt, 0);
  openBook.rotation.x = -0.12;
  herb.add(openBook);
  P.interact("herbarium", label("herbarium"), "device", herb, { x: W / 2 - 0.65, z: 0.9, ry: -Math.PI / 2, footprint: { w: 0.6, d: 0.5 }, focus: { dist: 0.55, height: lt + 0.55, targetY: lt } });

  // Orchid shelf: two-tier plank shelf against the east wall with potted orchids
  const shelf = new THREE.Group();
  const plankM = new THREE.MeshStandardMaterial({ color: 0x5a3d28, roughness: 0.8 });
  for (const y of [0.55, 1.1]) {
    const pl = mesh(new THREE.BoxGeometry(1.5, 0.04, 0.4), plankM);
    pl.position.y = y;
    shelf.add(pl);
  }
  for (const x of [-0.72, 0.72]) for (const z of [-0.17, 0.17]) {
    const leg = mesh(new THREE.BoxGeometry(0.04, 1.12, 0.04), plankM);
    leg.position.set(x, 0.56, z);
    shelf.add(leg);
  }
  for (let i = 0; i < 4; i++) {
    const o = orchid.clone(true);
    o.position.set(-0.55 + i * 0.37, 1.12, 0);
    o.rotation.y = rng.range(0, 6.28);
    shelf.add(o);
  }
  for (let i = 0; i < 3; i++) {
    const p = clayPot.clone(true);
    p.scale.setScalar(0.7);
    p.position.set(-0.45 + i * 0.45, 0.57, 0);
    shelf.add(p);
  }
  P.interact("orchid_shelf", label("orchid_shelf"), "device", shelf, { x: W / 2 - 0.35, z: -1.6, ry: -Math.PI / 2, footprint: { w: 1.5, d: 0.4 }, focus: { dist: 1.0, height: 1.45, targetY: 1.0 } });

  // ---- hiding spots ----
  P.interact("palm", label("palm"), "hiding", palm, { x: -W / 2 + 0.7, z: -1.7, ry: rng.range(0, 6.28), footprint: { r: 0.4 }, focus: { dist: 1.1, height: 1.5, targetY: 0.9 } });
  // statue: marble bust on a plinth
  const statue = new THREE.Group();
  const plinthM = new THREE.MeshStandardMaterial({ color: 0xd8d4cb, roughness: 0.6 });
  const plinth = mesh(new THREE.CylinderGeometry(0.2, 0.24, 1.0, 24), plinthM);
  plinth.position.y = 0.5;
  bust.position.y = 1.0;
  statue.add(plinth, bust);
  P.interact("statue", label("statue"), "hiding", statue, { x: -W / 2 + 0.6, z: 0.6, ry: Math.PI / 2, footprint: { r: 0.3 }, focus: { dist: 0.9, height: 1.5, targetY: 1.1 } });
  // birdcage on a stand
  const cage = new THREE.Group();
  const cageM = new THREE.MeshStandardMaterial({ color: 0xc2a15a, metalness: 1, roughness: 0.35 });
  const pole = mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.2, 10), cageM);
  pole.position.y = 0.6;
  const foot = mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.04, 20), cageM);
  foot.position.y = 0.02;
  cage.add(pole, foot);
  const bars = 16;
  for (let i = 0; i < bars; i++) {
    const a = (i / bars) * Math.PI * 2;
    const b = mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.42, 4), cageM, false, false);
    b.position.set(Math.cos(a) * 0.17, 1.42, Math.sin(a) * 0.17);
    cage.add(b);
  }
  for (const y of [1.21, 1.63]) {
    const ring = mesh(new THREE.TorusGeometry(0.17, 0.006, 6, 32), cageM, false, false);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = y;
    cage.add(ring);
  }
  const dome = mesh(new THREE.SphereGeometry(0.17, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xc2a15a, metalness: 1, roughness: 0.35, wireframe: true }), false, false);
  dome.position.y = 1.63;
  const perch = mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.3, 6), new THREE.MeshStandardMaterial({ color: 0x5b3b22 }), false, false);
  perch.rotation.z = Math.PI / 2;
  perch.position.y = 1.35;
  const candle = mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.08, 10), new THREE.MeshStandardMaterial({ color: 0xf2e6cc, emissive: 0x442200 }), false, false);
  candle.position.y = 1.25;
  cage.add(dome, perch, candle);
  P.interact("birdcage", label("birdcage"), "hiding", cage, { x: -3.9, z: -D / 2 + 0.6, footprint: { r: 0.25 }, focus: { dist: 0.8, height: 1.6, targetY: 1.35 } });
  // fountain: stone basin with a column and water surface
  const fountain = new THREE.Group();
  const stoneM = new THREE.MeshStandardMaterial({ color: 0x9a9a8e, roughness: 0.85 });
  const pts = [new THREE.Vector2(0, 0), new THREE.Vector2(0.85, 0), new THREE.Vector2(0.9, 0.08), new THREE.Vector2(0.9, 0.45), new THREE.Vector2(0.82, 0.48), new THREE.Vector2(0.8, 0.12), new THREE.Vector2(0, 0.12)];
  const basin = mesh(new THREE.LatheGeometry(pts, 48), stoneM);
  const column = mesh(new THREE.CylinderGeometry(0.09, 0.14, 0.9, 20), stoneM);
  column.position.y = 0.5;
  const bowl = mesh(new THREE.LatheGeometry([new THREE.Vector2(0, 0), new THREE.Vector2(0.32, 0.02), new THREE.Vector2(0.34, 0.12), new THREE.Vector2(0.3, 0.12), new THREE.Vector2(0, 0.06)], 32), stoneM);
  bowl.position.y = 0.92;
  const waterM = new THREE.MeshStandardMaterial({ color: 0x1d3a44, roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.85, envMapIntensity: 3 });
  const water = mesh(new THREE.CircleGeometry(0.8, 48), waterM, false, false);
  water.rotation.x = -Math.PI / 2;
  water.position.y = 0.38;
  fountain.add(basin, column, bowl, water);
  const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.03, 0.55, 8, 1, true), new THREE.MeshStandardMaterial({ color: 0xbfe4ef, transparent: true, opacity: 0.35, roughness: 0.05, depthWrite: false }));
  spout.position.y = 0.72;
  fountain.add(spout);
  P.interact("fountain", label("fountain"), "hiding", fountain, { x: -1.6, z: 1.0, footprint: { r: 0.92 }, reach: 0.3, focus: { dist: 1.1, height: 1.5, targetY: 0.45 } });
  // wicker / rocking chair
  P.interact("wicker_chair", label("wicker_chair"), "hiding", chair, { x: 2.0, z: 1.1, ry: -2.4, footprint: { r: 0.45 }, focus: { dist: 1.0, height: 1.3, targetY: 0.5 } });
  // stacked clay pots
  const pots = new THREE.Group();
  for (const [x, y, z, s] of [[0, 0, 0, 1.2], [0.28, 0, 0.08, 1], [0.12, 0, -0.26, 1], [0.14, 0.27, -0.06, 0.9]] as const) {
    const p = clayPot.clone(true);
    p.scale.multiplyScalar(s);
    p.position.set(x, y, z);
    pots.add(p);
  }
  P.interact("flower_pots", label("flower_pots"), "hiding", pots, { x: 3.9, z: 2.6, footprint: { r: 0.4 }, focus: { dist: 0.85, height: 1.1, targetY: 0.25 } });
  // watering can (galvanised)
  const can = new THREE.Group();
  const zinc = new THREE.MeshStandardMaterial({ color: 0x9aa3a6, metalness: 0.85, roughness: 0.42 });
  const cb = mesh(new THREE.CylinderGeometry(0.13, 0.15, 0.3, 24), zinc);
  cb.position.y = 0.15;
  const spoutTube = mesh(new THREE.CylinderGeometry(0.015, 0.025, 0.42, 10), zinc);
  spoutTube.position.set(0.22, 0.25, 0);
  spoutTube.rotation.z = -0.9;
  const rose = mesh(new THREE.CylinderGeometry(0.04, 0.02, 0.04, 12), zinc);
  rose.position.set(0.39, 0.38, 0);
  rose.rotation.z = -0.9;
  const handleT = mesh(new THREE.TorusGeometry(0.12, 0.012, 8, 20, Math.PI), zinc);
  handleT.position.set(-0.02, 0.3, 0);
  can.add(cb, spoutTube, rose, handleT);
  P.interact("watering_can", label("watering_can"), "hiding", can, { x: 2.7, z: 3.2, ry: rng.range(-1, 1), footprint: { r: 0.3 }, focus: { dist: 0.8, height: 0.95, targetY: 0.2 } });
  // ferns in a corner bed
  const ferns = new THREE.Group();
  const bed = mesh(new THREE.BoxGeometry(1.3, 0.25, 1.0), new THREE.MeshStandardMaterial({ color: 0x5a3f2c, roughness: 0.9 }));
  bed.position.y = 0.125;
  const soil = mesh(new THREE.BoxGeometry(1.2, 0.02, 0.9), new THREE.MeshStandardMaterial({ color: 0x2a1d14, roughness: 1 }), false, true);
  soil.position.y = 0.25;
  ferns.add(bed, soil);
  for (const [x, z] of [[-0.35, -0.2], [0.3, -0.15], [0, 0.25]] as const) {
    const f = fern.clone(true);
    f.position.set(x, 0.25, z);
    f.rotation.y = rng.range(0, 6.28);
    ferns.add(f);
  }
  P.interact("ferns", label("ferns"), "hiding", ferns, { x: -W / 2 + 0.9, z: 2.9, ry: Math.PI / 2, footprint: { w: 1.3, d: 1.0 }, focus: { dist: 1.0, height: 1.4, targetY: 0.4 } });

  // ---- decor: hanging lanterns ----
  const lanterns: THREE.PointLight[] = [];
  for (const [x, z] of [[-2.0, -1.0], [2.2, -0.8]] as const) {
    const l = new THREE.Group();
    const cageL = mesh(new THREE.BoxGeometry(0.16, 0.24, 0.16), new THREE.MeshStandardMaterial({ color: 0x1b1b18, metalness: 0.8, roughness: 0.4, wireframe: true }), false, false);
    const glow = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffbf6b }));
    const chain = mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.9, 6), iron, false, false);
    chain.position.y = 0.57;
    l.add(cageL, glow, chain);
    l.position.set(x, H - 1.05, z);
    scene.add(l);
    const pl = new THREE.PointLight(0xffb15e, 3.2 * lanternWarmth, 6, 1.6);
    pl.position.set(x, H - 1.1, z);
    scene.add(pl);
    lanterns.push(pl);
  }

  // ---- lighting: cold moon through glass vs warm lanterns ----
  scene.add(new THREE.HemisphereLight(0x5b7899, 0x10160f, 0.45));
  const moon = new THREE.DirectionalLight(0xa8c4ff, 1.2 * moonlight);
  moon.position.set(-5, 9, -3);
  moon.target.position.set(0, 0, 0.5);
  moon.castShadow = ctx.shadows;
  moon.shadow.mapSize.set(ctx.shadowSize, ctx.shadowSize);
  moon.shadow.camera.left = -6;
  moon.shadow.camera.right = 6;
  moon.shadow.camera.top = 6;
  moon.shadow.camera.bottom = -6;
  moon.shadow.bias = -0.0015;
  scene.add(moon, moon.target);
  const benchLight = new THREE.PointLight(0xffa64d, 2.0 * lanternWarmth, 3.5, 2);
  benchLight.position.copy(lampG.getWorldPosition(new THREE.Vector3())).add(new THREE.Vector3(0, 0.25, 0));
  scene.add(benchLight);
  const cageLight = new THREE.PointLight(0xffb870, 0.8, 2.5, 2);
  cageLight.position.set(-3.9, 1.4, -D / 2 + 0.6);
  scene.add(cageLight);

  scene.fog = new THREE.FogExp2(0x0b1620, 0.03);
  env.mapping = THREE.EquirectangularReflectionMapping;
  scene.environment = env;
  scene.environmentIntensity = 0.35;
  scene.background = env;
  scene.backgroundBlurriness = 0.25;
  scene.backgroundIntensity = 0.55;

  const waterBase = water.position.y;
  return {
    id: "conservatory",
    scene,
    interactables: P.interactables,
    colliders: P.colliders,
    bounds: { kind: "rect", minX: -W / 2 + 0.2, maxX: W / 2 - 0.2, minZ: -D / 2 + 0.2, maxZ: D / 2 - 0.2 },
    shell: { kind: "rect", minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 },
    cameraBounds: { kind: "rect", minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 + 2.6 },
    cutaways: [{ plane: new THREE.Plane(new THREE.Vector3(0, 0, -1), D / 2 - 0.05), objects: [walls[1]] }],
    ceiling: H,
    spawn: [new THREE.Vector3(-0.4, 0, 2.6), new THREE.Vector3(0.6, 0, 2.7), new THREE.Vector3(1.4, 0, 2.3), new THREE.Vector3(0.1, 0, 3.3)],
    devices: {},
    exposure: 1.1,
    update(dt, t) {
      for (const [i, l] of lanterns.entries()) l.intensity = 3.2 * lanternWarmth * (0.9 + 0.06 * Math.sin(t * 4.3 + i) + 0.04 * Math.sin(t * 12.1 + i * 2));
      benchLight.intensity = 2.0 * lanternWarmth * (0.88 + 0.12 * Math.sin(t * 9.0));
      flame.scale.y = 1.8 + 0.25 * Math.sin(t * 13);
      water.position.y = waterBase + 0.003 * Math.sin(t * 2.2);
      spout.scale.x = spout.scale.z = 1 + 0.08 * Math.sin(t * 17);
      void dt;
    },
  };
}
