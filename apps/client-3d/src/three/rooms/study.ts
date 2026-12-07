import * as THREE from "three";
import { getRoom } from "@mysteryscapes/game-core";
import { boxShell, Placer, withRepeat, type BuildCtx, type BuiltRoom } from "./types";
import { astroDial, fireplace, globe, mesh, moonWindow, panelDoor, typewriter, wallSafe } from "../props";

const W = 10, D = 8, H = 3.4;

/**
 * The Study: a professor's library at night. Warm firelight + lamplight against cool moonlight from the window.
 * Object ids match packages/game-core/src/content/rooms.ts so server-side clue placement maps 1:1.
 */
export async function buildStudy(ctx: BuildCtx): Promise<BuiltRoom> {
  const { assets, rng } = ctx;
  const def = getRoom("study");
  const label = (id: string) => def.objects.find((o) => o.id === id)?.label ?? id;
  const scene = new THREE.Scene();
  const P = new Placer(scene);

  // ---- per-run variation (public runId seed): mood, portrait, decor ----
  const mood = rng.pick(["fire", "lamp", "moon"] as const);
  const warmth = rng.range(0.85, 1.15);
  const portraitImg = rng.pick(["images/portrait_ashdown.jpg", "images/portrait_explorer.jpg"]);

  const [parquet, darkWood, plaster, brick, sandstone, steelBase, ceilingPl] = await Promise.all([
    assets.pbr("herringbone_parquet"),
    assets.pbr("dark_wood"),
    assets.pbr("painted_plaster_wall", { color: 0x5d7566 }),
    assets.pbr("red_brick"),
    assets.pbr("large_sandstone_blocks", { color: 0xd9cbb4 }),
    assets.pbr("metal_plate", { color: 0x2f4a3c }),
    assets.pbr("white_plaster_02", { color: 0xd8cfc0 }),
  ]);
  const floorMat = withRepeat(parquet, 5, 4);
  const wallMat = withRepeat(plaster, 5, 1.7);
  const wallMeshes = boxShell(scene, W, D, H, { floor: floorMat, ceiling: withRepeat(ceilingPl, 4, 3), wall: wallMat });

  // wainscot panelling, chair rail, skirting and crown moulding around all 4 walls
  const panel = withRepeat(darkWood, 4, 0.6);
  const trim = withRepeat(darkWood, 6, 0.1);
  const runs: [number, number, number, number][] = [[0, -D / 2, 0, W], [0, D / 2, Math.PI, W], [-W / 2, 0, Math.PI / 2, D], [W / 2, 0, -Math.PI / 2, D]];
  const wallGroups: THREE.Group[] = [];
  for (const [x, z, ry, len] of runs) {
    const g = new THREE.Group();
    wallGroups.push(g);
    const wain = mesh(new THREE.BoxGeometry(len, 1.05, 0.03), panel, false, true);
    wain.position.set(0, 0.525, 0.015);
    const rail = mesh(new THREE.BoxGeometry(len, 0.07, 0.06), trim, false, true);
    rail.position.set(0, 1.08, 0.03);
    const skirt = mesh(new THREE.BoxGeometry(len, 0.16, 0.05), trim, false, true);
    skirt.position.set(0, 0.08, 0.035);
    const crown = mesh(new THREE.BoxGeometry(len, 0.14, 0.09), trim, false, true);
    crown.position.set(0, H - 0.07, 0.045);
    g.add(wain, rail, skirt, crown);
    // raised panel rhythm
    for (let i = -len / 2 + 0.45; i < len / 2 - 0.3; i += 0.75) {
      const p = mesh(new THREE.BoxGeometry(0.6, 0.7, 0.02), panel, false, true);
      p.position.set(i + 0.3, 0.55, 0.035);
      g.add(p);
    }
    g.position.set(x, 0, z);
    g.rotation.y = ry;
    scene.add(g);
  }
  // ceiling beams
  for (const x of [-3, 0, 3]) {
    const beam = mesh(new THREE.BoxGeometry(0.28, 0.24, D), trim, true, true);
    beam.position.set(x, H - 0.12, 0);
    scene.add(beam);
  }

  // ---- props mapped to room object ids ----
  const [bookcase, clock, cabinet, chair, frame, chandelier, mantelClock, oilLamp, candelabra, bookRow, bookStack, openBook, desk, rug, fern, pot, portraitTex, globeTex] = await Promise.all([
    assets.prop("study/bookshelf", { height: 3.0 }),
    assets.prop("study/astro_clock", { height: 2.15 }),
    assets.prop("study/display_case", { height: 1.95 }),
    assets.prop("study/armchair", { height: 1.05 }),
    assets.model("study/portrait_frame"),
    assets.prop("study/chandelier", { height: 0.85, castShadow: false }),
    assets.prop("study/mantel_clock", { height: 0.32 }),
    assets.prop("study/oil_lamp", { height: 0.5 }),
    assets.prop("study/candelabra", { height: 0.55 }),
    assets.prop("common/book_row", { width: 0.4 }),
    assets.prop("common/book_stack", { width: 0.26 }),
    assets.prop("common/open_book", { width: 0.34 }),
    assets.prop("study/desk", { width: 1.3 }),
    assets.prop("study/rug", { width: 3.0, castShadow: false }),
    assets.prop("study/fern", { height: 0.85 }),
    assets.prop("study/fern_pot", { height: 0.38 }),
    assets.image(portraitImg),
    assets.image("images/globe_antique.jpg"),
  ]);

  P.interact("bookshelf", label("bookshelf"), "hiding", bookcase, { x: -3.45, z: -D / 2 + 0.22, footprint: { w: 1.55, d: 0.44 }, focus: { dist: 1.25, height: 1.6, targetY: 1.45 } });

  // portrait: Poly Haven gilded frame with our own painted portrait on the canvas
  const portrait = new THREE.Group();
  const fr = frame.scene.clone(true);
  fr.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && (m.material as THREE.Material).name?.includes("canvas")) {
      const mat = (m.material as THREE.MeshStandardMaterial).clone();
      portraitTex.flipY = false;
      mat.map = portraitTex;
      mat.roughness = 0.55;
      m.material = mat;
    }
  });
  const fb = new THREE.Box3().setFromObject(fr);
  const fs = fb.getSize(new THREE.Vector3());
  const thin = fs.z < fs.x ? "z" : "x";
  const sc = 1.05 / Math.max(fs.y, 1e-3);
  fr.scale.setScalar(sc);
  if (thin === "x") fr.rotation.y = -Math.PI / 2;
  const fc = new THREE.Box3().setFromObject(fr).getCenter(new THREE.Vector3());
  fr.position.sub(fc);
  portrait.add(fr);
  P.interact("portrait", label("portrait"), "hiding", portrait, { x: -1.55, z: -D / 2 + 0.06, y: 1.85, footprint: null, reach: 0.75, focus: { dist: 1.15, height: 1.8, targetY: 0 } , anchorY: 0 });
  // fix focus for wall-hung objects (placed at y): recompute in world
  const pi = P.interactables.get("portrait")!;
  pi.focus.target.set(-1.55, 1.85, -D / 2 + 0.06);
  pi.focus.pos.set(-1.55, 1.8, -D / 2 + 1.25);
  pi.anchor.set(-1.55, 1.85, -D / 2 + 0.1);
  const pictureLight = new THREE.SpotLight(0xffd7a0, 6, 3, 0.5, 0.6, 1.5);
  pictureLight.position.set(-1.55, 2.75, -D / 2 + 0.5);
  pictureLight.target.position.set(-1.55, 1.8, -D / 2);
  scene.add(pictureLight, pictureLight.target);

  // painted astronomical dial on the clock hood (the Poly Haven clock has a plain face)
  const cb = new THREE.Box3().setFromObject(clock);
  const dial = astroDial(Math.min(0.16, (cb.max.x - cb.min.x) * 0.3));
  dial.group.position.set(0, cb.max.y * 0.81, cb.max.z + 0.012);
  clock.add(dial.group);
  P.interact("astro_clock", label("astro_clock"), "device", clock, { x: -0.3, z: -D / 2 + 0.26, footprint: { w: 0.62, d: 0.46 }, focus: { dist: 0.75, height: 1.8, targetY: 1.72 } });

  const door = panelDoor(withRepeat(darkWood, 1, 2), trim);
  P.interact("door", label("door"), "door", door, { x: 1.35, z: -D / 2 + 0.02, footprint: null, reach: 0.8, focus: { dist: 2.0, height: 1.55, targetY: 1.15 } });

  // fireplace on the east wall
  const fire = fireplace(withRepeat(sandstone, 1.2, 1), withRepeat(brick, 1.5, 1), new THREE.MeshStandardMaterial({ color: 0x3a2617, roughness: 0.95 }), trim, ctx.shadowSize, ctx.shadows && (mood === "fire" || ctx.richShadows));
  fire.light.intensity *= mood === "fire" ? 1.35 : 1;
  P.interact("fireplace", label("fireplace"), "hiding", fire.group, { x: W / 2 - 0.23, z: -0.5, ry: -Math.PI / 2, footprint: { w: 2.0, d: 0.5 }, focus: { dist: 1.3, height: 1.25, targetY: 0.7 } });
  // mantel decor (varies per run)
  const mantelY = 1.33;
  const candleLeft = rng.chance(0.5);
  mantelClock.position.set(W / 2 - 0.2, mantelY, -0.5);
  mantelClock.rotation.y = -Math.PI / 2;
  candelabra.position.set(W / 2 - 0.2, mantelY, -0.5 + (candleLeft ? 0.6 : -0.6));
  bookRow.position.set(W / 2 - 0.2, mantelY, -0.5 + (candleLeft ? -0.62 : 0.62));
  bookRow.rotation.y = -Math.PI / 2;
  scene.add(mantelClock, candelabra, bookRow);
  const candleLight = new THREE.PointLight(0xffb36b, 0.8, 2.5, 2);
  candleLight.position.copy(candelabra.position).add(new THREE.Vector3(-0.15, 0.6, 0));
  scene.add(candleLight);

  // wall safe (east wall, by the window side) - dial is turned in the close-up
  const safe = wallSafe(steelBase);
  P.interact("safe", label("safe"), "device", safe.group, { x: W / 2 - 0.04, z: 2.3, y: 1.35, ry: -Math.PI / 2, footprint: null, reach: 0.75, focus: { dist: 0.9, height: 1.42, targetY: 0 } });
  const si = P.interactables.get("safe")!;
  si.focus.target.set(W / 2, 1.38, 2.3);
  si.focus.pos.set(W / 2 - 0.95, 1.45, 2.3);
  si.anchor.set(W / 2 - 0.1, 1.35, 2.3);

  const gl = globe(globeTex, withRepeat(darkWood, 0.5, 0.5));
  gl.sphere.rotation.y = rng.range(0, Math.PI * 2);
  P.interact("globe", label("globe"), "hiding", gl.group, { x: 3.35, z: -3.05, ry: -0.6, footprint: { r: 0.38 }, focus: { dist: 0.85, height: 1.25, targetY: 0.95 } });

  // desk with typewriter, open book, oil lamp
  P.interact("desk", label("desk"), "hiding", desk, { x: -1.7, z: 0.9, footprint: { w: 1.3, d: 0.68 }, reach: 0.5, focus: { dist: 0.55, height: 1.55, targetY: 0.78, side: -0.25 } });
  const deskTop = new THREE.Box3().setFromObject(desk).max.y;
  const tw = typewriter();
  tw.group.scale.setScalar(1.15);
  const twIt = P.interact("typewriter", label("typewriter"), "device", tw.group, { x: -1.45, z: 0.95, y: deskTop - 0.01, footprint: null, reach: 0.95, focus: { dist: 0.55, height: deskTop + 0.42, targetY: deskTop + 0.18 } });
  twIt.reach.set(-1.25, 0, 1.8);
  openBook.position.set(-2.05, deskTop, 0.95);
  openBook.rotation.y = rng.range(-0.3, 0.3);
  oilLamp.position.set(-2.2, deskTop, 0.75);
  bookStack.position.set(rng.chance(0.5) ? -1.0 : -2.1, deskTop, rng.chance(0.5) ? 0.75 : 1.1);
  scene.add(openBook, oilLamp, bookStack);
  const lampLight = new THREE.PointLight(0xffb46b, (mood === "lamp" ? 4.5 : 2.8) * warmth, 5, 1.8);
  lampLight.position.set(-2.2, deskTop + 0.4, 0.75);
  lampLight.castShadow = ctx.shadows && mood === "lamp";
  lampLight.shadow.mapSize.set(ctx.shadowSize / 2, ctx.shadowSize / 2);
  lampLight.shadow.bias = -0.003;
  scene.add(lampLight);

  P.interact("display_case", label("display_case"), "device", cabinet, { x: -W / 2 + 0.27, z: -1.5, ry: Math.PI / 2, footprint: { w: 1.25, d: 0.54 }, focus: { dist: 1.0, height: 1.45, targetY: 1.2 } });

  P.interact("rug", label("rug"), "hiding", rug, { x: 2.35, z: -0.45, ry: Math.PI / 2 + (rng.chance(0.5) ? Math.PI : 0), footprint: null, reach: -0.9, focus: { dist: -0.2, height: 2.3, targetY: 0 } });
  const ri = P.interactables.get("rug")!;
  ri.reach.set(1.45, 0, 0.5);
  ri.focus.pos.set(1.2, 2.2, 1.0);
  ri.focus.target.set(2.35, 0, -0.45);
  ri.anchor.set(2.35, 0.05, -0.45);

  chair.rotation.y = 0;
  P.interact("armchair", label("armchair"), "hiding", chair, { x: 3.0, z: 0.85, ry: Math.PI / 2 + 0.35 + rng.range(-0.15, 0.15), footprint: { r: 0.5 }, reach: 0.2, focus: { dist: 0.9, height: 1.3, targetY: 0.55 } });

  const plant = new THREE.Group();
  pot.position.set(0, 0, 0);
  fern.position.set(0, 0.34, 0);
  plant.add(pot, fern);
  const fernCorner = rng.chance(0.5);
  P.interact("plant", label("plant"), "hiding", plant, { x: -W / 2 + 0.55, z: fernCorner ? D / 2 - 0.6 : 2.9, ry: Math.PI / 2, footprint: { r: 0.32 }, focus: { dist: 0.9, height: 1.25, targetY: 0.6 } });

  // window on the west wall, cool moonlight
  const win = moonWindow(trim, rng.pick([0x5b1a1e, 0x1f3a2c, 0x3a2350]), mood === "moon" ? "#24345a" : "#1a2440");
  win.position.set(-W / 2 + 0.03, 0.85, 1.1);
  win.rotation.y = Math.PI / 2;
  scene.add(win);

  // chandelier
  chandelier.position.set(0, H - 0.9, 0.3);
  scene.add(chandelier);
  const chainM = new THREE.MeshStandardMaterial({ color: 0x6b5330, metalness: 1, roughness: 0.4 });
  const chain = mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.1, 6), chainM, false, false);
  chain.position.set(0, H - 0.05, 0.3);
  scene.add(chain);

  // ---- lighting ----
  scene.add(new THREE.HemisphereLight(0x3a3040, 0x1a120c, 0.25));
  const chand = new THREE.PointLight(0xffc996, (mood === "lamp" ? 7 : 5) * warmth, 9, 1.4);
  chand.position.set(0, H - 1.1, 0.3);
  chand.castShadow = ctx.shadows && (mood === "moon" || ctx.richShadows);
  chand.shadow.mapSize.set(ctx.shadowSize, ctx.shadowSize);
  chand.shadow.bias = -0.002;
  chand.shadow.radius = 5;
  scene.add(chand);
  const moon = new THREE.DirectionalLight(0x8ea6ff, mood === "moon" ? 1.1 : 0.55);
  moon.position.set(-9, 5, 2.5);
  moon.target.position.set(0, 0, 0.5);
  scene.add(moon, moon.target);
  const fill = new THREE.PointLight(0xffa86b, 1.2, 8, 2);
  fill.position.set(0, 1.6, 3.4);
  scene.add(fill);

  scene.fog = new THREE.FogExp2(0x1a120c, 0.035);
  scene.background = new THREE.Color(0x0e0a07);

  const ent = await assets.hdri("reading_room");
  ent.mapping = THREE.EquirectangularReflectionMapping;
  scene.environment = ent;
  scene.environmentIntensity = 0.22;

  return {
    id: "study",
    scene,
    interactables: P.interactables,
    colliders: P.colliders,
    bounds: { kind: "rect", minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 },
    // the south wall is a "fourth wall": the camera may pull back through it, and it hides while it does
    cameraBounds: { kind: "rect", minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 + 3.8 },
    cutaways: [{ plane: new THREE.Plane(new THREE.Vector3(0, 0, -1), D / 2 - 0.05), objects: [wallMeshes[1], wallGroups[1]] }],
    ceiling: H,
    spawn: [new THREE.Vector3(-0.7, 0, 2.6), new THREE.Vector3(0.5, 0, 2.7), new THREE.Vector3(1.6, 0, 2.5), new THREE.Vector3(-0.1, 0, 3.3)],
    devices: {
      typewriterText: tw.setText,
      spinDial: (turns) => (safe.dial.rotation.z = turns * Math.PI * 2),
    },
    exposure: 1.05,
    update(dt, t) {
      fire.update(t);
      candleLight.intensity = 0.8 * (0.85 + 0.15 * Math.sin(t * 11 + 2));
      dial.hand.rotation.z = -t * 0.05;
      void dt;
    },
  };
}
