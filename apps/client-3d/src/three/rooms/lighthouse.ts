import * as THREE from "three";
import { getRoom } from "@mysteryscapes/game-core";
import { Placer, withRepeat, type BuildCtx, type BuiltRoom } from "./types";
import { hangingNet, mesh, morseKey, porthole, signalLamp, tideChart, tideGears } from "../props";

const R = 5.2, H = 3.3;
/** polar placement: angle 0 = north (-Z), clockwise; returns position + yaw that faces the centre */
const polar = (a: number, r: number) => ({ x: r * Math.sin(a), z: -r * Math.cos(a), ry: -a });

/**
 * Lighthouse Cellar: a round stone cellar under the tower during a storm. Cold blue moon/storm light through the
 * porthole, warm hurricane lanterns, brass and rope. Distinct palette from the Study (teal/slate + amber).
 */
export async function buildLighthouse(ctx: BuildCtx): Promise<BuiltRoom> {
  const { assets, rng } = ctx;
  const def = getRoom("lighthouse");
  const label = (id: string) => def.objects.find((o) => o.id === id)?.label ?? id;
  const scene = new THREE.Scene();
  const P = new Placer(scene);

  const storminess = rng.range(0.6, 1.0);
  const lanternWarmth = rng.range(0.8, 1.2);
  const nextFlashIn = () => rng.range(5, 13);

  const [stone, tiles, planks, rust] = await Promise.all([
    assets.pbr("seaworn_sandstone_brick", { color: 0xb9c2c4 }),
    assets.pbr("seaworn_stone_tiles", { color: 0xaab4b6 }),
    assets.pbr("weathered_planks", { color: 0x9a8f80 }),
    assets.pbr("rusty_metal_02"),
  ]);

  // shell: cylinder wall (inside), round floor, plank ceiling with radial beams, central stone pillar
  const wallMat = withRepeat(stone, 9, 1.2);
  wallMat.side = THREE.BackSide;
  const wall = mesh(new THREE.CylinderGeometry(R, R, H, 64, 1, true), wallMat, false, true);
  wall.position.y = H / 2;
  scene.add(wall);
  const floor = mesh(new THREE.CircleGeometry(R + 0.05, 64), withRepeat(tiles, 4, 4), false, true);
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const ceil = mesh(new THREE.CircleGeometry(R + 0.05, 64), withRepeat(planks, 4, 4), false, false);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = H;
  scene.add(ceil);
  const beamMat = withRepeat(planks, 4, 0.3);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const beam = mesh(new THREE.BoxGeometry(0.22, 0.22, R), beamMat, true, true);
    beam.position.set(Math.sin(a) * R / 2, H - 0.11, -Math.cos(a) * R / 2);
    beam.rotation.y = -a;
    scene.add(beam);
  }
  const pillarMat = withRepeat(stone, 2, 1.2);
  const pillar = mesh(new THREE.CylinderGeometry(0.42, 0.5, H, 32), pillarMat);
  pillar.position.y = H / 2;
  scene.add(pillar);
  P.colliders.push({ kind: "circle", x: 0, z: 0, r: 0.55, h: H }); // the central stair column blocks the camera too
  // iron bands on the pillar
  for (const y of [0.4, 2.6]) {
    const band = mesh(new THREE.TorusGeometry(0.46, 0.03, 8, 40), rust);
    band.rotation.x = Math.PI / 2;
    band.position.y = y;
    scene.add(band);
  }

  const [hatch, barrel, rope, anchor, crate, shelf, logbook, chest, buoy, radio, lantern, ladder, table, storm, landingNet] = await Promise.all([
    assets.prop("lighthouse/hatch", { height: 2.3 }),
    assets.prop("lighthouse/barrel", { height: 0.9 }),
    assets.prop("lighthouse/rope", { width: 0.5 }),
    assets.prop("lighthouse/anchor", { width: 1.9 }),
    assets.prop("lighthouse/crate", { width: 0.7 }),
    assets.prop("lighthouse/logbook_shelf", { height: 1.9 }),
    assets.prop("lighthouse/logbook", { width: 0.28 }),
    assets.prop("lighthouse/sea_chest", { width: 0.95 }),
    assets.prop("lighthouse/lifebuoy", { width: 0.75 }),
    assets.prop("lighthouse/telegraph", { width: 0.42 }),
    assets.prop("lighthouse/lantern", { height: 0.45 }),
    assets.prop("lighthouse/ladder", { height: 2.6 }),
    assets.prop("lighthouse/table", { width: 1.2 }),
    assets.prop("lighthouse/storm_lantern", { height: 0.34 }),
    assets.prop("lighthouse/landing_net", { width: 1.0 }),
  ]);

  // storm hatch (north)
  { const p = polar(0, R - 0.08); P.interact("door", label("door"), "door", hatch, { ...p, footprint: null, reach: 0.9, focus: { dist: 2.0, height: 1.6, targetY: 1.2 } }); }
  // signal lamp
  const lamp = signalLamp();
  { const p = polar(-0.55, R - 0.75); P.interact("signal_lamp", label("signal_lamp"), "device", lamp.group, { ...p, footprint: { r: 0.32 }, focus: { dist: 0.9, height: 1.35, targetY: 1.2 } }); }
  // nets on the wall + landing net on the floor
  const nets = new THREE.Group();
  nets.add(hangingNet());
  landingNet.position.set(0.1, 0, 0.35);
  landingNet.rotation.y = 0.4;
  nets.add(landingNet);
  { const p = polar(-1.02, R - 0.12); P.interact("nets", label("nets"), "hiding", nets, { ...p, footprint: { w: 1.2, d: 0.4 }, reach: 0.4, focus: { dist: 1.3, height: 1.55, targetY: 1.4 } }); }
  // tide gears (wall panel)
  const gears = tideGears(withRepeat(rust, 1, 1));
  { const p = polar(-1.55, R - 0.06); P.interact("tide_gears", label("tide_gears"), "device", gears.group, { ...p, footprint: { w: 1.4, d: 0.2 }, reach: 0.55, focus: { dist: 1.15, height: 1.3, targetY: 1.12 } }); }
  // barrels cluster
  const barrels = new THREE.Group();
  const bOff: [number, number, number][] = [[-0.4, 0, 0], [0.38, 0, 0.05], [0, 0, -0.45]];
  for (const [x, y, z] of bOff) {
    const b = barrel.clone(true);
    b.position.set(x, y, z);
    b.rotation.y = rng.range(0, 6.28);
    barrels.add(b);
  }
  if (rng.chance(0.6)) {
    const top = barrel.clone(true);
    top.rotation.z = Math.PI / 2;
    top.position.set(0, 0.92, -0.2);
    top.scale.setScalar(0.8);
    barrels.add(top);
  }
  { const p = polar(-2.05, R - 0.85); P.interact("barrels", label("barrels"), "hiding", barrels, { ...p, footprint: { w: 1.5, d: 1.1 }, reach: 0.35, focus: { dist: 1.2, height: 1.5, targetY: 0.8 } }); }
  // sea chest
  { const p = polar(-2.5, R - 0.8); P.interact("sea_chest", label("sea_chest"), "device", chest, { ...p, footprint: { w: 1.0, d: 0.65 }, focus: { dist: 0.9, height: 1.25, targetY: 0.45 } }); }
  // ropes
  const ropes = new THREE.Group();
  ropes.add(rope);
  const r2 = rope.clone(true);
  r2.position.set(0.45, 0, 0.1);
  r2.scale.setScalar(0.8);
  ropes.add(r2);
  if (rng.chance(0.5)) {
    const r3 = rope.clone(true);
    r3.position.set(0.15, 0.16, 0.0);
    r3.scale.setScalar(0.85);
    ropes.add(r3);
  }
  { const p = polar(-2.9, R - 0.7); P.interact("ropes", label("ropes"), "hiding", ropes, { ...p, footprint: { r: 0.45 }, focus: { dist: 0.85, height: 1.25, targetY: 0.2 } }); }
  // crate
  { const p = polar(2.9, R - 0.75); P.interact("crate", label("crate"), "hiding", crate, { ...p, ry: p.ry + rng.range(-0.3, 0.3), footprint: { w: 0.75, d: 0.75 }, focus: { dist: 0.95, height: 1.35, targetY: 0.5 } }); }
  // anchor lying on the floor
  { const p = polar(2.4, R - 1.1); P.interact("anchor", label("anchor"), "hiding", anchor, { ...p, ry: p.ry + Math.PI / 2, footprint: { r: 0.75 }, reach: 0.15, focus: { dist: 1.0, height: 1.5, targetY: 0.2 } }); }
  // tide chart on the wall
  const chart = tideChart(withRepeat(planks, 1, 1));
  { const p = polar(1.95, R - 0.05); chart.position.y = 1.55; const g = new THREE.Group(); g.add(chart); P.interact("tide_chart", label("tide_chart"), "hiding", g, { ...p, footprint: null, reach: 0.75, focus: { dist: 1.05, height: 1.6, targetY: 1.55 } }); }
  // telegraph: chart table with the radio set + morse key
  const tg = new THREE.Group();
  tg.add(table);
  const tableTop = new THREE.Box3().setFromObject(table).max.y;
  radio.position.set(-0.2, tableTop, -0.05);
  tg.add(radio);
  const key = morseKey();
  key.position.set(0.3, tableTop, 0.12);
  tg.add(key);
  storm.position.set(0.45, tableTop, -0.2);
  tg.add(storm);
  { const p = polar(1.45, R - 0.8); P.interact("telegraph", label("telegraph"), "device", tg, { ...p, footprint: { w: 1.25, d: 0.75 }, reach: 0.4, focus: { dist: 0.75, height: tableTop + 0.55, targetY: tableTop + 0.15 } }); }
  // logbook shelf
  const lb = new THREE.Group();
  lb.add(shelf);
  logbook.position.set(0.1, 1.9, 0);
  lb.add(logbook);
  { const p = polar(0.95, R - 0.3); P.interact("logbook", label("logbook"), "hiding", lb, { ...p, footprint: { w: 0.95, d: 0.38 }, focus: { dist: 1.15, height: 1.6, targetY: 1.3 } }); }
  // porthole
  const ph = porthole(rust);
  { const p = polar(0.45, R - 0.03); ph.group.position.y = 1.6; const g = new THREE.Group(); g.add(ph.group); P.interact("porthole", label("porthole"), "hiding", g, { ...p, footprint: null, reach: 0.75, focus: { dist: 0.85, height: 1.6, targetY: 1.6 } }); }

  // decor: lifebuoy, ladder, hanging lantern, extra storm lantern on barrels
  { const p = polar(-0.3, R - 0.06); buoy.rotation.x = Math.PI / 2; buoy.position.set(p.x, 1.7, p.z); buoy.rotation.set(Math.PI / 2, 0, 0); const g = new THREE.Group(); g.add(buoy); buoy.position.set(0, 1.75, 0); buoy.rotation.set(Math.PI / 2, 0, 0); g.position.set(p.x, 0, p.z); g.rotation.y = p.ry; scene.add(g); }
  { const p = polar(0.22, R - 0.35); ladder.position.set(p.x, 0, p.z); ladder.rotation.set(-0.18, p.ry, 0); scene.add(ladder); }
  lantern.position.set(0.0, H - 0.9, 1.0);
  scene.add(lantern);
  const storm2 = storm.clone(true);
  { const p = polar(-2.05, R - 0.85); storm2.position.set(p.x, 0.9, p.z); scene.add(storm2); }

  // ---- lighting: cold storm vs warm lanterns ----
  scene.add(new THREE.HemisphereLight(0x2a3a4a, 0x0c1012, 0.3));
  const hang = new THREE.PointLight(0xffb05a, 6 * lanternWarmth, 8, 1.5);
  hang.position.set(0, H - 1.0, 1.0);
  hang.castShadow = ctx.shadows;
  hang.shadow.mapSize.set(ctx.shadowSize, ctx.shadowSize);
  hang.shadow.bias = -0.002;
  hang.shadow.radius = 4;
  scene.add(hang);
  const deskLight = new THREE.PointLight(0xffa64d, 2.2 * lanternWarmth, 4, 2);
  deskLight.position.copy(storm.getWorldPosition(new THREE.Vector3())).add(new THREE.Vector3(0, 0.25, 0));
  scene.add(deskLight);
  const barrelLight = new THREE.PointLight(0xffa64d, 1.6 * lanternWarmth, 3.5, 2);
  barrelLight.position.copy(storm2.position).add(new THREE.Vector3(0, 0.25, 0));
  scene.add(barrelLight);
  const phPos = polar(0.45, R - 0.4);
  const stormLight = new THREE.PointLight(0x7fb2ff, 1.5, 9, 1.2);
  stormLight.position.set(phPos.x, 1.7, phPos.z);
  scene.add(stormLight);
  const moon = new THREE.DirectionalLight(0x6f93c8, 0.45 * storminess);
  moon.position.set(6, 6, -4);
  scene.add(moon);

  scene.fog = new THREE.FogExp2(0x0a1418, 0.05);
  scene.background = new THREE.Color(0x05090b);
  const env = await assets.hdri("storeroom");
  env.mapping = THREE.EquirectangularReflectionMapping;
  scene.environment = env;
  scene.environmentIntensity = 0.18;

  let flashT = nextFlashIn();
  let flash = 0;
  const lampBase = lamp.light.intensity;
  return {
    id: "lighthouse",
    scene,
    interactables: P.interactables,
    colliders: P.colliders,
    bounds: { kind: "circle", x: 0, z: 0, r: R },
    // the round wall is one-sided (BackSide), so seen from outside it disappears: like the study's "fourth wall" the
    // camera may pull back through it instead of pinning against it when you walk backwards
    cameraBounds: { kind: "circle", x: 0, z: 0, r: R + 2.4 },
    ceiling: H,
    spawn: [new THREE.Vector3(-0.8, 0, 2.2), new THREE.Vector3(0.5, 0, 2.4), new THREE.Vector3(1.5, 0, 1.9), new THREE.Vector3(-1.6, 0, 1.7)],
    devices: {},
    exposure: 1.1,
    update(dt, t) {
      gears.update(dt);
      flashT -= dt;
      if (flashT <= 0) {
        flash = 1;
        flashT = nextFlashIn();
      }
      flash = Math.max(0, flash - dt * 3.5);
      const f = flash > 0.5 ? flash : flash * (0.5 + 0.5 * Math.sin(t * 60));
      ph.update(t, f * storminess);
      stormLight.intensity = 1.5 + f * 30 * storminess;
      hang.intensity = 6 * lanternWarmth * (0.9 + 0.06 * Math.sin(t * 5.1) + 0.04 * Math.sin(t * 13.3));
      lamp.light.intensity = lampBase * (0.85 + 0.15 * Math.sin(t * 2.0));
      (lamp.lens.material as THREE.MeshStandardMaterial).emissiveIntensity = 2.2 + 0.6 * Math.sin(t * 2.0);
    },
  };
}
