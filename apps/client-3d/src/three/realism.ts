import * as THREE from "three";
import type { Bounds, BuiltRoom, Collider } from "./rooms/types";
import type { Quality } from "./engine";

/**
 * Cheap "baked" realism that works on every quality tier (including phones on low, which have no shadow maps and
 * no post stack): contact shadows under furniture and characters, ambient-occlusion darkening where walls meet the
 * floor and ceiling, drifting dust motes in the lamplight, and soft light shafts. All of it is a handful of
 * transparent quads/points sharing two tiny canvas textures (no downloads).
 */

let blobTex: THREE.Texture | null = null;
/** Soft radial falloff (white = opaque) used as an alpha map for contact shadows and dust. */
export function blobTexture(): THREE.Texture {
  if (blobTex) return blobTex;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.45, "rgba(255,255,255,0.65)");
  grd.addColorStop(0.75, "rgba(255,255,255,0.2)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  blobTex = new THREE.CanvasTexture(c);
  return blobTex;
}

let rampTex: THREE.Texture | null = null;
/** Vertical 0..1 ramp (opaque at v=0) for AO skirts along walls. */
function rampTexture(): THREE.Texture {
  if (rampTex) return rampTex;
  const c = document.createElement("canvas");
  c.width = 4;
  c.height = 64;
  const g = c.getContext("2d")!;
  const grd = g.createLinearGradient(0, 64, 0, 0);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.35, "rgba(255,255,255,0.45)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 4, 64);
  rampTex = new THREE.CanvasTexture(c);
  return rampTex;
}

const shadowMat = (opacity: number, map: THREE.Texture) =>
  new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: map, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });

/** A soft dark ellipse on the floor (contact shadow). */
export function contactShadow(w: number, d: number, opacity = 0.5): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), shadowMat(opacity, blobTexture()));
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.006;
  m.renderOrder = -1;
  m.name = "contact-shadow";
  m.userData.noRaycast = true;
  m.raycast = () => {};
  return m;
}

/** Contact-shadow geometry for every floor collider (pure; unit-tested). */
export function contactShadowSpecs(colliders: Collider[]): { x: number; z: number; w: number; d: number; opacity: number }[] {
  return colliders.map((c) => {
    if (c.kind === "circle") return { x: c.x, z: c.z, w: c.r * 2.6, d: c.r * 2.6, opacity: 0.45 };
    const w = c.maxX - c.minX, d = c.maxZ - c.minZ;
    // big footprints get a relatively tighter, lighter blob so a bookcase does not sit in a puddle
    const k = Math.max(w, d) > 1.6 ? 1.15 : 1.35;
    return { x: (c.minX + c.maxX) / 2, z: (c.minZ + c.maxZ) / 2, w: w * k + 0.12, d: d * k + 0.12, opacity: Math.max(w, d) > 1.6 ? 0.42 : 0.5 };
  });
}

/** Darken the joins where walls meet the floor and the ceiling (what a lightmap bake would give you). */
export function wallAO(bounds: Bounds, ceiling: number): THREE.Object3D {
  const g = new THREE.Group();
  g.name = "wall-ao";
  const mat = shadowMat(0.55, rampTexture());
  mat.side = THREE.DoubleSide;
  const ceilMat = shadowMat(0.4, rampTexture());
  ceilMat.side = THREE.DoubleSide;
  const floorBand = 0.55, wallBand = 0.45, ceilBand = 0.35;
  if (bounds.kind === "rect") {
    const { minX, maxX, minZ, maxZ } = bounds;
    const W = maxX - minX, D = maxZ - minZ, cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    const sides: [number, number, number, number][] = [
      [cx, minZ, 0, W], // north wall, faces +z
      [cx, maxZ, Math.PI, W],
      [minX, cz, Math.PI / 2, D],
      [maxX, cz, -Math.PI / 2, D],
    ];
    for (const [x, z, ry, len] of sides) {
      const wallStrip = new THREE.Mesh(new THREE.PlaneGeometry(len, wallBand), mat);
      wallStrip.position.set(0, wallBand / 2, 0.012);
      const floorStrip = new THREE.Mesh(new THREE.PlaneGeometry(len, floorBand), mat);
      floorStrip.rotation.x = -Math.PI / 2;
      floorStrip.position.set(0, 0.008, floorBand / 2);
      // the ramp texture is opaque at v=0: flip the floor strip so the dark edge touches the wall
      floorStrip.rotation.z = Math.PI;
      const ceilStrip = new THREE.Mesh(new THREE.PlaneGeometry(len, ceilBand), ceilMat);
      ceilStrip.rotation.x = Math.PI; // upside down: dark edge at the ceiling
      ceilStrip.position.set(0, ceiling - ceilBand / 2, 0.012);
      const side = new THREE.Group();
      side.add(wallStrip, floorStrip, ceilStrip);
      side.position.set(x, 0, z);
      side.rotation.y = ry;
      side.userData.wallSide = true;
      g.add(side);
    }
  } else {
    const { x, z, r } = bounds;
    const ringTex = rampTexture();
    const wallBandMesh = new THREE.Mesh(new THREE.CylinderGeometry(r - 0.012, r - 0.012, wallBand, 64, 1, true), shadowMat(0.55, ringTex));
    (wallBandMesh.material as THREE.MeshBasicMaterial).side = THREE.BackSide;
    wallBandMesh.position.set(x, wallBand / 2, z);
    const floorRing = new THREE.Mesh(new THREE.RingGeometry(r - floorBand, r, 64, 1), new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: 0.5, depthWrite: false, alphaMap: radialRingTexture(), polygonOffset: true, polygonOffsetFactor: -2 }));
    floorRing.rotation.x = -Math.PI / 2;
    floorRing.position.set(x, 0.008, z);
    g.add(wallBandMesh, floorRing);
  }
  g.traverse((o) => {
    o.userData.noRaycast = true;
    o.raycast = () => {};
    (o as THREE.Mesh).renderOrder = -1;
  });
  return g;
}

let ringTex: THREE.Texture | null = null;
/** RingGeometry UVs run 0..1 across the ring's bounding square; draw a radial ramp dark at the outer edge. */
function radialRingTexture(): THREE.Texture {
  if (ringTex) return ringTex;
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grd.addColorStop(0, "rgba(255,255,255,0)");
  grd.addColorStop(0.86, "rgba(255,255,255,0.05)");
  grd.addColorStop(0.95, "rgba(255,255,255,0.45)");
  grd.addColorStop(1, "rgba(255,255,255,1)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 256, 256);
  ringTex = new THREE.CanvasTexture(c);
  return ringTex;
}

/** How many dust motes per tier (phones on low still get a few; they are one draw call). */
export function dustCount(q: Quality): number {
  return q === "high" ? 420 : q === "medium" ? 260 : 110;
}

/** Slowly drifting, softly lit dust motes filling the room volume. One Points draw call; animated in a shader. */
export function dustMotes(bounds: Bounds, ceiling: number, count: number, seed = 1): THREE.Points {
  let s = seed >>> 0 || 1;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const pos = new Float32Array(count * 3);
  const phase = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let x: number, z: number;
    if (bounds.kind === "rect") {
      x = bounds.minX + rnd() * (bounds.maxX - bounds.minX);
      z = bounds.minZ + rnd() * (bounds.maxZ - bounds.minZ);
    } else {
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * bounds.r * 0.95;
      x = bounds.x + Math.cos(a) * r;
      z = bounds.z + Math.sin(a) * r;
    }
    pos.set([x, 0.3 + rnd() * (ceiling - 0.5), z], i * 3);
    phase[i] = rnd() * 100;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("phase", new THREE.BufferAttribute(phase, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, map: { value: blobTexture() }, color: { value: new THREE.Color(1.0, 0.86, 0.62) }, size: { value: 0.016 }, scale: { value: 600 } },
    vertexShader: `
      attribute float phase; uniform float time; uniform float size; uniform float scale; varying float vA;
      void main(){
        vec3 p = position;
        float t = time * 0.06 + phase;
        p.x += sin(t * 1.3) * 0.18 + sin(t * 0.37) * 0.3;
        p.y += sin(t * 0.9 + phase) * 0.12;
        p.z += cos(t * 1.1) * 0.18 + cos(t * 0.29) * 0.3;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = min(5.0, size * scale / -mv.z);
        // twinkle as motes turn through the light; fade very close to the camera
        vA = (0.35 + 0.65 * pow(0.5 + 0.5 * sin(t * 7.0 + phase * 3.0), 3.0)) * smoothstep(0.8, 2.4, -mv.z);
      }`,
    fragmentShader: `
      uniform sampler2D map; uniform vec3 color; varying float vA;
      void main(){ float a = texture2D(map, gl_PointCoord).r * vA * 0.32; if (a < 0.01) discard; gl_FragColor = vec4(color * a, a); }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(geo, mat);
  pts.name = "dust";
  pts.frustumCulled = false;
  pts.userData.noRaycast = true;
  pts.raycast = () => {};
  return pts;
}

/** A soft additive beam of light (moonlight through a window, lamp cone). */
export function lightShaft(opts: { from: THREE.Vector3; to: THREE.Vector3; radiusTop: number; radiusBottom: number; color: THREE.ColorRepresentation; opacity?: number }): THREE.Mesh {
  const len = opts.from.distanceTo(opts.to);
  const geo = new THREE.CylinderGeometry(opts.radiusTop, opts.radiusBottom, len, 24, 1, true);
  geo.translate(0, -len / 2, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(opts.color) }, opacity: { value: opts.opacity ?? 0.12 } },
    vertexShader: `varying float vY; varying vec3 vN; varying vec3 vV;
      void main(){ vY = uv.y; vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 color; uniform float opacity; varying float vY; varying vec3 vN; varying vec3 vV;
      void main(){ float edge = pow(abs(dot(vN, vV)), 1.6); float a = opacity * edge * smoothstep(0.0, 0.5, vY) * (0.35 + 0.65 * vY); gl_FragColor = vec4(color * a, a); }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const m = new THREE.Mesh(geo, mat);
  m.position.copy(opts.from);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), opts.to.clone().sub(opts.from).normalize());
  m.name = "light-shaft";
  m.userData.noRaycast = true;
  m.raycast = () => {};
  return m;
}

/** Add the generic realism layer to a freshly built room. Returns a per-frame updater. */
export function enhanceRoom(room: BuiltRoom, quality: Quality, seed: number): (t: number, pxScale: number) => void {
  const scene = room.scene;
  for (const s of contactShadowSpecs(room.colliders)) {
    const m = contactShadow(s.w, s.d, s.opacity);
    m.position.x = s.x;
    m.position.z = s.z;
    scene.add(m);
  }
  // low = weak phones / software GL: only the contact shadows (they replace the shadow maps low turns off);
  // the wall AO strips and dust are extra transparent overdraw that costs frames there
  if (quality === "low") return () => {};
  scene.add(wallAO(room.shell ?? room.bounds, room.ceiling));
  const dust = dustMotes(room.bounds, room.ceiling, dustCount(quality), seed);
  scene.add(dust);
  const u = (dust.material as THREE.ShaderMaterial).uniforms;
  for (const sh of room.shafts ?? []) scene.add(lightShaft(sh));
  return (t, pxScale) => {
    u.time.value = t;
    u.scale.value = pxScale;
  };
}
