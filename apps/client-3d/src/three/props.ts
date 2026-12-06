/**
 * Procedural props for objects that have no suitable CC0 model (typewriter, wall safe, globe, fireplace, door,
 * window, porthole, tide gears, signal lamp, tide chart, hanging net, telegraph key). Built from real PBR texture
 * sets (Poly Haven) + physically based materials so they sit naturally next to the scanned models.
 */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

export const mesh = (g: THREE.BufferGeometry, m: THREE.Material, cast = true, receive = true) => {
  const x = new THREE.Mesh(g, m);
  x.castShadow = cast;
  x.receiveShadow = receive;
  return x;
};

export const brass = () => new THREE.MeshStandardMaterial({ color: 0xc9a25a, metalness: 1, roughness: 0.32 });
export const darkBrass = () => new THREE.MeshStandardMaterial({ color: 0x8a6a35, metalness: 1, roughness: 0.45 });
export const blackLacquer = () => new THREE.MeshPhysicalMaterial({ color: 0x0d0d0f, metalness: 0.1, roughness: 0.28, clearcoat: 0.8, clearcoatRoughness: 0.15 });
export const chrome = () => new THREE.MeshStandardMaterial({ color: 0xdddddd, metalness: 1, roughness: 0.15 });

export function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Aged paper background used by notes/charts. */
export function paper(ctx: CanvasRenderingContext2D, w: number, h: number, tint = "#efe2c4") {
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, w, h);
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.75);
  g.addColorStop(0, "rgba(255,250,235,0.0)");
  g.addColorStop(1, "rgba(120,80,30,0.35)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 1400; i++) {
    ctx.fillStyle = `rgba(90,60,20,${Math.random() * 0.05})`;
    ctx.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
}

/* ------------------------------------------------------------------ typewriter */
export interface TypewriterHandle {
  group: THREE.Group;
  setText(lines: string[]): void;
}
export function typewriter(): TypewriterHandle {
  const g = new THREE.Group();
  const body = mesh(new RoundedBoxGeometry(0.36, 0.11, 0.3, 4, 0.03), blackLacquer());
  body.position.y = 0.07;
  g.add(body);
  const top = mesh(new RoundedBoxGeometry(0.34, 0.06, 0.12, 4, 0.025), blackLacquer());
  top.position.set(0, 0.14, -0.08);
  g.add(top);
  // platen
  const platen = mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.42, 24), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.7 }));
  platen.rotation.z = Math.PI / 2;
  platen.position.set(0, 0.19, -0.1);
  g.add(platen);
  const knobM = chrome();
  for (const s of [-1, 1]) {
    const k = mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.025, 20), knobM);
    k.rotation.z = Math.PI / 2;
    k.position.set(s * 0.225, 0.19, -0.1);
    g.add(k);
  }
  const lever = mesh(new THREE.TorusGeometry(0.05, 0.005, 8, 20, Math.PI * 0.8), knobM);
  lever.position.set(-0.24, 0.22, -0.08);
  lever.rotation.set(0, Math.PI / 2, 0.6);
  g.add(lever);
  // keys: 4 slanted rows of round chrome-rimmed keys
  const capGeo = new THREE.CylinderGeometry(0.0115, 0.0115, 0.008, 20);
  const rimM = chrome();
  const capCanvas = canvasTexture(64, 64, (c) => {
    c.fillStyle = "#151515";
    c.fillRect(0, 0, 64, 64);
    c.strokeStyle = "#e9e3d3";
    c.lineWidth = 3;
    c.beginPath();
    c.arc(32, 32, 20, 0, Math.PI * 2);
    c.stroke();
  });
  const capM = new THREE.MeshStandardMaterial({ map: capCanvas, roughness: 0.35 });
  const rows = [10, 10, 9, 7];
  rows.forEach((n, r) => {
    for (let i = 0; i < n; i++) {
      const key = new THREE.Group();
      const cap = mesh(capGeo, [rimM, capM, rimM] as unknown as THREE.Material, true, false);
      (cap as THREE.Mesh).material = [rimM, capM, rimM];
      key.add(cap);
      const stem = mesh(new THREE.CylinderGeometry(0.002, 0.002, 0.04, 6), rimM, false, false);
      stem.position.y = -0.02;
      key.add(stem);
      key.position.set((i - (n - 1) / 2) * 0.03 + r * 0.006, 0.13 - r * 0.012, 0.05 + r * 0.028);
      key.rotation.x = 0.35;
      g.add(key);
    }
  });
  const space = mesh(new RoundedBoxGeometry(0.16, 0.008, 0.018, 2, 0.004), chrome());
  space.position.set(0.01, 0.075, 0.17);
  g.add(space);
  // paper with live text
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 640;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const paperMesh = mesh(new THREE.PlaneGeometry(0.21, 0.27), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, side: THREE.DoubleSide }), false, true);
  paperMesh.position.set(0, 0.3, -0.135);
  paperMesh.rotation.x = -0.25;
  g.add(paperMesh);
  const setText = (lines: string[]) => {
    const ctx = c.getContext("2d")!;
    paper(ctx, 512, 640, "#f3ead6");
    ctx.fillStyle = "#1f1a14";
    ctx.font = "30px 'Special Elite', 'Courier New', monospace";
    lines.forEach((l, i) => ctx.fillText(l, 40, 80 + i * 42));
    tex.needsUpdate = true;
  };
  setText(["", "  ~ TRANSCRIPT ~", "", "  ................"]);
  return { group: g, setText };
}

/* ------------------------------------------------------------------ wall safe */
export interface SafeHandle {
  group: THREE.Group;
  dial: THREE.Object3D;
  door: THREE.Object3D;
}
export function wallSafe(steel: THREE.Material): SafeHandle {
  const g = new THREE.Group();
  const frame = mesh(new RoundedBoxGeometry(0.62, 0.62, 0.08, 3, 0.015), steel);
  g.add(frame);
  const door = new THREE.Group();
  const doorMesh = mesh(new RoundedBoxGeometry(0.52, 0.52, 0.06, 3, 0.02), steel);
  door.add(doorMesh);
  door.position.z = 0.04;
  g.add(door);
  const dialTex = canvasTexture(512, 512, (c) => {
    const grd = c.createRadialGradient(256, 256, 40, 256, 256, 256);
    grd.addColorStop(0, "#e2c27a");
    grd.addColorStop(1, "#8d6a2c");
    c.fillStyle = grd;
    c.beginPath();
    c.arc(256, 256, 256, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#1c140a";
    c.textAlign = "center";
    c.textBaseline = "middle";
    for (let i = 0; i < 100; i++) {
      const a = (i / 100) * Math.PI * 2 - Math.PI / 2;
      const long = i % 10 === 0;
      c.lineWidth = long ? 5 : 2;
      c.beginPath();
      c.moveTo(256 + Math.cos(a) * 240, 256 + Math.sin(a) * 240);
      c.lineTo(256 + Math.cos(a) * (long ? 200 : 220), 256 + Math.sin(a) * (long ? 200 : 220));
      c.strokeStyle = "#1c140a";
      c.stroke();
      if (long) {
        c.font = "bold 34px Georgia, serif";
        c.fillText(String(i), 256 + Math.cos(a) * 172, 256 + Math.sin(a) * 172);
      }
    }
  });
  const dial = new THREE.Group();
  const face = mesh(new THREE.CylinderGeometry(0.09, 0.095, 0.03, 48), [brass(), new THREE.MeshStandardMaterial({ map: dialTex, metalness: 0.9, roughness: 0.35 }), brass()] as unknown as THREE.Material);
  face.rotation.x = Math.PI / 2;
  dial.add(face);
  const knob = mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.04, 24), darkBrass());
  knob.rotation.x = Math.PI / 2;
  knob.position.z = 0.03;
  dial.add(knob);
  dial.position.set(-0.05, 0.05, 0.085);
  door.add(dial);
  const handle = mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.16, 12), chrome());
  handle.position.set(0.15, -0.12, 0.1);
  door.add(handle);
  const hub = mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.03, 20), chrome());
  hub.rotation.x = Math.PI / 2;
  hub.position.set(0.15, -0.12, 0.08);
  door.add(hub);
  const plate = mesh(new THREE.PlaneGeometry(0.16, 0.035), new THREE.MeshStandardMaterial({ map: canvasTexture(256, 56, (c) => {
    c.fillStyle = "#b8944c";
    c.fillRect(0, 0, 256, 56);
    c.fillStyle = "#2a1c0c";
    c.font = "bold 26px Georgia, serif";
    c.textAlign = "center";
    c.fillText("ASHDOWN & CO.", 128, 37);
  }), metalness: 0.8, roughness: 0.4 }), false, false);
  plate.position.set(-0.05, 0.2, 0.031);
  door.add(plate);
  return { group: g, dial, door };
}

/* ------------------------------------------------------------------ globe */
export function globe(map: THREE.Texture, wood: THREE.Material): { group: THREE.Group; sphere: THREE.Object3D } {
  const g = new THREE.Group();
  const pts: THREE.Vector2[] = [];
  const prof: [number, number][] = [[0.0, 0], [0.22, 0], [0.22, 0.03], [0.08, 0.06], [0.05, 0.12], [0.07, 0.2], [0.035, 0.32], [0.05, 0.5], [0.07, 0.56], [0.0, 0.58]];
  for (const [x, y] of prof) pts.push(new THREE.Vector2(x, y));
  const stand = mesh(new THREE.LatheGeometry(pts, 32), wood);
  g.add(stand);
  // tripod-ish legs
  for (let i = 0; i < 3; i++) {
    const leg = mesh(new THREE.CylinderGeometry(0.018, 0.024, 0.5, 10), wood);
    const a = (i / 3) * Math.PI * 2;
    leg.position.set(Math.cos(a) * 0.16, 0.25, Math.sin(a) * 0.16);
    leg.rotation.set(Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35);
    g.add(leg);
  }
  const tilt = new THREE.Group();
  tilt.position.y = 0.93;
  tilt.rotation.z = THREE.MathUtils.degToRad(23.5);
  g.add(tilt);
  const sphere = mesh(new THREE.SphereGeometry(0.3, 64, 48), new THREE.MeshPhysicalMaterial({ map, roughness: 0.45, clearcoat: 0.6, clearcoatRoughness: 0.25 }));
  tilt.add(sphere);
  const meridian = mesh(new THREE.TorusGeometry(0.325, 0.009, 10, 80), brass());
  meridian.rotation.y = Math.PI / 2;
  tilt.add(meridian);
  const horizon = mesh(new THREE.TorusGeometry(0.34, 0.014, 10, 80), wood);
  horizon.rotation.x = Math.PI / 2;
  horizon.position.y = 0.93;
  g.add(horizon);
  const post = mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.36, 8), brass());
  post.position.y = 0.6 + 0.18 - 0.02;
  g.add(post);
  return { group: g, sphere };
}

/* ------------------------------------------------------------------ fireplace */
export interface FireHandle {
  group: THREE.Group;
  light: THREE.PointLight;
  update(t: number): void;
}
export function fireplace(stone: THREE.Material, brick: THREE.Material, wood: THREE.Material, mantel: THREE.Material, shadowSize: number, castShadow: boolean): FireHandle {
  const g = new THREE.Group();
  // surround (outer stone), opening 1.0 x 0.85
  const W = 1.7, H = 1.25, D = 0.45;
  const left = mesh(new THREE.BoxGeometry(0.35, H, D), stone);
  left.position.set(-(W / 2 - 0.175), H / 2, 0);
  const right = left.clone();
  right.position.x *= -1;
  const lintel = mesh(new THREE.BoxGeometry(W, H - 0.85, D), stone);
  lintel.position.set(0, 0.85 + (H - 0.85) / 2, 0);
  g.add(left, right, lintel);
  const shelf = mesh(new RoundedBoxGeometry(W + 0.24, 0.08, D + 0.14, 2, 0.02), mantel);
  shelf.position.set(0, H + 0.04, 0.02);
  g.add(shelf);
  const hearth = mesh(new THREE.BoxGeometry(W + 0.3, 0.05, D + 0.45), stone);
  hearth.position.set(0, 0.025, 0.2);
  g.add(hearth);
  // firebox
  const back = mesh(new THREE.BoxGeometry(1.0, 0.85, 0.05), brick);
  back.position.set(0, 0.425, -D / 2 + 0.03);
  const sideGeo = new THREE.BoxGeometry(0.05, 0.85, D);
  const s1 = mesh(sideGeo, brick);
  s1.position.set(-0.5, 0.425, 0);
  const s2 = s1.clone();
  s2.position.x = 0.5;
  g.add(back, s1, s2);
  // logs + grate
  const bark = wood;
  for (let i = 0; i < 3; i++) {
    const log = mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.7, 12), bark);
    log.rotation.z = Math.PI / 2;
    log.rotation.y = (i - 1) * 0.35;
    log.position.set(0, 0.12 + (i === 1 ? 0.1 : 0), -0.02 + (i - 1) * 0.05);
    g.add(log);
  }
  const grate = mesh(new THREE.BoxGeometry(0.8, 0.02, 0.3), new THREE.MeshStandardMaterial({ color: 0x1a1a1a, metalness: 0.8, roughness: 0.6 }));
  grate.position.set(0, 0.06, 0);
  g.add(grate);
  // embers glow
  const ember = mesh(new THREE.PlaneGeometry(0.7, 0.25), new THREE.MeshBasicMaterial({ color: 0xff5a14, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }), false, false);
  ember.rotation.x = -Math.PI / 2;
  ember.position.set(0, 0.075, 0);
  g.add(ember);
  // flames: a few crossed planes with an animated shader
  const flameMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { time: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      uniform float time; varying vec2 vUv;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
      void main(){
        vec2 uv = vUv; float n = noise(vec2(uv.x*4.0, uv.y*3.0 - time*2.2)) * 0.6 + noise(vec2(uv.x*9.0, uv.y*7.0 - time*4.0))*0.4;
        float shape = smoothstep(0.5, 0.0, abs(uv.x-0.5) * (1.6 - uv.y)) * smoothstep(1.0, 0.1, uv.y + n*0.45);
        vec3 col = mix(vec3(1.0,0.35,0.05), vec3(1.0,0.85,0.45), smoothstep(0.2,0.0,uv.y + n*0.2));
        gl_FragColor = vec4(col * shape * 1.6, shape);
      }`,
  });
  for (let i = 0; i < 3; i++) {
    const f = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.55), flameMat);
    f.position.set((i - 1) * 0.18, 0.38, 0.02);
    f.rotation.y = (i - 1) * 0.6;
    f.renderOrder = 2;
    g.add(f);
  }
  const light = new THREE.PointLight(0xff8a3c, 6, 7, 1.6);
  light.position.set(0, 0.5, 0.35);
  light.castShadow = castShadow;
  light.shadow.mapSize.set(shadowSize, shadowSize);
  light.shadow.bias = -0.002;
  light.shadow.radius = 4;
  g.add(light);
  const base = light.intensity;
  return {
    group: g,
    light,
    update(t: number) {
      flameMat.uniforms.time.value = t;
      const flicker = 0.82 + 0.1 * Math.sin(t * 7.3) + 0.06 * Math.sin(t * 13.1 + 1.3) + 0.05 * Math.sin(t * 23.7);
      light.intensity = base * flicker;
      (ember.material as THREE.MeshBasicMaterial).opacity = 0.7 + 0.15 * flicker;
    },
  };
}

/* ------------------------------------------------------------------ panelled door */
export function panelDoor(wood: THREE.Material, frameMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const W = 1.0, H = 2.2;
  const slab = mesh(new THREE.BoxGeometry(W, H, 0.05), wood);
  slab.position.y = H / 2;
  g.add(slab);
  for (const [px, py, pw, ph] of [[-0.22, 1.55, 0.36, 0.9], [0.22, 1.55, 0.36, 0.9], [-0.22, 0.5, 0.36, 0.7], [0.22, 0.5, 0.36, 0.7]] as const) {
    const p = mesh(new RoundedBoxGeometry(pw, ph, 0.03, 2, 0.01), wood);
    p.position.set(px, py, 0.03);
    g.add(p);
  }
  const fw = 0.09;
  for (const [x, y, w, h] of [[-(W / 2 + fw / 2), H / 2 + fw / 2, fw, H + fw], [W / 2 + fw / 2, H / 2 + fw / 2, fw, H + fw], [0, H + fw / 2, W + fw * 2, fw]] as const) {
    const f = mesh(new THREE.BoxGeometry(w, h, 0.12), frameMat);
    f.position.set(x, y, 0.02);
    g.add(f);
  }
  const knob = mesh(new THREE.SphereGeometry(0.035, 20, 16), brass());
  knob.position.set(0.38, 1.0, 0.08);
  g.add(knob);
  const plate = mesh(new RoundedBoxGeometry(0.06, 0.2, 0.01, 2, 0.004), brass());
  plate.position.set(0.38, 0.95, 0.03);
  g.add(plate);
  const keyhole = mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.012, 12), new THREE.MeshBasicMaterial({ color: 0x000000 }));
  keyhole.rotation.x = Math.PI / 2;
  keyhole.position.set(0.38, 0.9, 0.037);
  g.add(keyhole);
  return g;
}

/* ------------------------------------------------------------------ window with a moonlit night */
export function moonWindow(frameMat: THREE.Material, curtainColor: number, nightTint: string): THREE.Group {
  const g = new THREE.Group();
  const W = 1.3, H = 1.9;
  const night = canvasTexture(512, 768, (c, w, h) => {
    const grd = c.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0, "#050a18");
    grd.addColorStop(0.65, nightTint);
    grd.addColorStop(1, "#0b1426");
    c.fillStyle = grd;
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 220; i++) {
      c.fillStyle = `rgba(255,255,255,${Math.random() * 0.8})`;
      c.fillRect(Math.random() * w, Math.random() * h * 0.6, 1.4, 1.4);
    }
    const moon = c.createRadialGradient(360, 170, 10, 360, 170, 120);
    moon.addColorStop(0, "rgba(255,250,230,1)");
    moon.addColorStop(0.25, "rgba(240,236,214,0.95)");
    moon.addColorStop(0.3, "rgba(180,200,255,0.25)");
    moon.addColorStop(1, "rgba(120,150,255,0)");
    c.fillStyle = moon;
    c.fillRect(0, 0, w, h);
    // treeline silhouette
    c.fillStyle = "#03060c";
    c.beginPath();
    c.moveTo(0, h);
    for (let x = 0; x <= w; x += 8) c.lineTo(x, h * 0.78 - Math.abs(Math.sin(x * 0.05)) * 40 - Math.random() * 18);
    c.lineTo(w, h);
    c.fill();
  });
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshBasicMaterial({ map: night, toneMapped: false, color: 0x9aa6c0 }));
  glass.position.y = H / 2;
  g.add(glass);
  const bar = (w: number, h: number, x: number, y: number) => {
    const b = mesh(new THREE.BoxGeometry(w, h, 0.08), frameMat);
    b.position.set(x, y, 0.03);
    g.add(b);
  };
  bar(W + 0.16, 0.1, 0, 0); bar(W + 0.16, 0.1, 0, H); bar(0.1, H, -W / 2, H / 2); bar(0.1, H, W / 2, H / 2);
  bar(0.04, H, 0, H / 2); bar(W, 0.04, 0, H * 0.55); bar(W, 0.04, 0, H * 0.25); bar(W, 0.04, 0, H * 0.8);
  const sill = mesh(new RoundedBoxGeometry(W + 0.3, 0.05, 0.22, 2, 0.01), frameMat);
  sill.position.set(0, -0.03, 0.1);
  g.add(sill);
  // velvet curtains (wavy planes)
  const cm = new THREE.MeshPhysicalMaterial({ color: curtainColor, roughness: 0.85, sheen: 1, sheenRoughness: 0.5, sheenColor: new THREE.Color(curtainColor).lerp(new THREE.Color(0xffffff), 0.3), side: THREE.DoubleSide });
  for (const s of [-1, 1]) {
    const geo = new THREE.PlaneGeometry(0.55, H + 0.7, 24, 1);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) pos.setZ(i, Math.sin(pos.getX(i) * 34) * 0.04);
    geo.computeVertexNormals();
    const cur = mesh(geo, cm);
    cur.position.set(s * (W / 2 + 0.12), (H + 0.7) / 2 - 0.25, 0.12);
    g.add(cur);
  }
  const rod = mesh(new THREE.CylinderGeometry(0.015, 0.015, W + 1.0, 10), brass());
  rod.rotation.z = Math.PI / 2;
  rod.position.set(0, H + 0.42, 0.14);
  g.add(rod);
  return g;
}

/* ------------------------------------------------------------------ lighthouse: porthole with storm */
export interface PortholeHandle {
  group: THREE.Group;
  update(t: number, flash: number): void;
}
export function porthole(ringMat: THREE.Material): PortholeHandle {
  const g = new THREE.Group();
  const ring = mesh(new THREE.TorusGeometry(0.34, 0.07, 16, 48), ringMat);
  g.add(ring);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const bolt = mesh(new THREE.SphereGeometry(0.018, 10, 8), darkBrass());
    bolt.position.set(Math.cos(a) * 0.34, Math.sin(a) * 0.34, 0.065);
    g.add(bolt);
  }
  const storm = new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, flash: { value: 0 } },
    toneMapped: false,
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader: `uniform float time; uniform float flash; varying vec2 vUv;
      float h(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}
      void main(){ vec2 uv=vUv; vec3 sky=mix(vec3(0.03,0.06,0.1), vec3(0.12,0.2,0.28), uv.y);
        float wave = 0.42 + 0.04*sin(uv.x*14.0+time*1.7) + 0.02*sin(uv.x*31.0-time*2.3);
        vec3 col = uv.y < wave ? mix(vec3(0.02,0.05,0.07), vec3(0.08,0.16,0.2), uv.y/wave) : sky;
        float rain = step(0.985, h(floor(vec2(uv.x*80.0, uv.y*20.0 + time*30.0))));
        col += rain*0.25; col += flash*vec3(0.7,0.8,1.0);
        gl_FragColor = vec4(col,1.0);} `,
  });
  const glass = new THREE.Mesh(new THREE.CircleGeometry(0.33, 40), storm);
  glass.position.z = -0.01;
  g.add(glass);
  const glaze = new THREE.Mesh(new THREE.CircleGeometry(0.33, 40), new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.05, transmission: 0, transparent: true, opacity: 0.12, metalness: 0 }));
  glaze.position.z = 0.02;
  g.add(glaze);
  return { group: g, update: (t, flash) => { storm.uniforms.time.value = t; storm.uniforms.flash.value = flash; } };
}

/* ------------------------------------------------------------------ lighthouse: tide gears */
function gearShape(r: number, teeth: number, depth = 0.04): THREE.Shape {
  const s = new THREE.Shape();
  const steps = teeth * 4;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const rr = i % 4 === 0 || i % 4 === 1 ? r : r - depth;
    if (i === 0) s.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
    else s.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  const hole = new THREE.Path();
  hole.absarc(0, 0, r * 0.2, 0, Math.PI * 2, true);
  s.holes.push(hole);
  return s;
}
export interface GearsHandle {
  group: THREE.Group;
  gears: THREE.Object3D[];
  update(dt: number): void;
}
export function tideGears(back: THREE.Material): GearsHandle {
  const g = new THREE.Group();
  const plate = mesh(new RoundedBoxGeometry(1.4, 1.1, 0.06, 2, 0.02), back);
  plate.position.y = 1.15;
  g.add(plate);
  const mats = [brass(), new THREE.MeshStandardMaterial({ color: 0x6b6f75, metalness: 1, roughness: 0.4 }), new THREE.MeshStandardMaterial({ color: 0xb87333, metalness: 1, roughness: 0.35 }), new THREE.MeshStandardMaterial({ color: 0xc0c4c8, metalness: 1, roughness: 0.25 }), new THREE.MeshStandardMaterial({ color: 0x7a5530, roughness: 0.6 })];
  const spec: [number, number, number, number][] = [[-0.38, 1.35, 0.26, 16], [0.02, 1.08, 0.18, 11], [0.35, 1.38, 0.2, 12], [0.4, 0.88, 0.13, 8], [-0.3, 0.84, 0.16, 10]];
  const gears: THREE.Object3D[] = [];
  spec.forEach(([x, y, r, t], i) => {
    const geo = new THREE.ExtrudeGeometry(gearShape(r, t), { depth: 0.035, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 1 });
    const m = mesh(geo, mats[i % mats.length]);
    m.position.set(x, y, 0.04);
    g.add(m);
    const axle = mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.1, 12), darkBrass());
    axle.rotation.x = Math.PI / 2;
    axle.position.set(x, y, 0.06);
    g.add(axle);
    gears.push(m);
  });
  const lever = mesh(new THREE.BoxGeometry(0.05, 0.4, 0.05), darkBrass());
  lever.position.set(0.62, 0.7, 0.08);
  lever.rotation.z = 0.4;
  g.add(lever);
  return { group: g, gears, update: (dt) => gears.forEach((gr, i) => (gr.rotation.z += dt * (i % 2 ? -0.25 : 0.25) * (0.3 / spec[i][2]) * 0.4)) };
}

/* ------------------------------------------------------------------ lighthouse: signal lamp */
export function signalLamp(): { group: THREE.Group; lens: THREE.Mesh; light: THREE.PointLight } {
  const g = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const leg = mesh(new THREE.CylinderGeometry(0.015, 0.02, 1.15, 8), darkBrass());
    const a = (i / 3) * Math.PI * 2;
    leg.position.set(Math.cos(a) * 0.2, 0.55, Math.sin(a) * 0.2);
    leg.rotation.set(Math.sin(a) * 0.3, 0, -Math.cos(a) * 0.3);
    g.add(leg);
  }
  const yoke = mesh(new THREE.TorusGeometry(0.2, 0.015, 8, 24, Math.PI), darkBrass());
  yoke.position.y = 1.15;
  g.add(yoke);
  const body = mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.42, 32, 1, true), brass());
  body.rotation.x = Math.PI / 2;
  body.position.set(0, 1.2, 0);
  (body.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  g.add(body);
  const backCap = mesh(new THREE.SphereGeometry(0.2, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), brass());
  backCap.rotation.x = -Math.PI / 2;
  backCap.position.set(0, 1.2, -0.21);
  g.add(backCap);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.17, 40), new THREE.MeshStandardMaterial({ color: 0xffe9b0, emissive: 0xffc46b, emissiveIntensity: 2.5, roughness: 0.1 }));
  lens.position.set(0, 1.2, 0.211);
  g.add(lens);
  const rim = mesh(new THREE.TorusGeometry(0.175, 0.016, 10, 40), darkBrass());
  rim.position.set(0, 1.2, 0.212);
  g.add(rim);
  // shutters
  for (let i = 0; i < 5; i++) {
    const sh = mesh(new THREE.BoxGeometry(0.34, 0.012, 0.01), darkBrass(), false, false);
    sh.position.set(0, 1.2 - 0.12 + i * 0.06, 0.22);
    sh.rotation.x = 1.1;
    g.add(sh);
  }
  const light = new THREE.PointLight(0xffc46b, 1.6, 4, 2);
  light.position.set(0, 1.2, 0.45);
  g.add(light);
  return { group: g, lens, light };
}

/* ------------------------------------------------------------------ lighthouse: tide chart */
export function tideChart(frameMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const tex = canvasTexture(1024, 768, (c, w, h) => {
    paper(c, w, h, "#e8dcb8");
    c.strokeStyle = "rgba(60,40,20,0.8)";
    c.lineWidth = 2;
    c.strokeRect(30, 30, w - 60, h - 60);
    c.fillStyle = "#3a2a18";
    c.font = "bold 46px 'EB Garamond', Georgia, serif";
    c.textAlign = "center";
    c.fillText("TIDE TABLE · GULL POINT", w / 2, 95);
    c.font = "26px 'EB Garamond', Georgia, serif";
    c.fillText("High & low water, spring tides", w / 2, 135);
    c.strokeStyle = "#1f4e6b";
    c.lineWidth = 4;
    c.beginPath();
    for (let x = 80; x < w - 80; x += 4) c.lineTo(x, 430 + Math.sin(x / 70) * 150 * (0.8 + 0.2 * Math.sin(x / 300)));
    c.stroke();
    c.strokeStyle = "rgba(60,40,20,0.35)";
    c.lineWidth = 1;
    for (let y = 230; y <= 640; y += 41) { c.beginPath(); c.moveTo(80, y); c.lineTo(w - 80, y); c.stroke(); }
    for (let x = 80; x <= w - 80; x += 72) { c.beginPath(); c.moveTo(x, 230); c.lineTo(x, 640); c.stroke(); }
    c.fillStyle = "#3a2a18";
    c.font = "22px 'EB Garamond', Georgia, serif";
    ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN", "MON", "TUE", "WED", "THU", "FRI"].forEach((d, i) => c.fillText(d, 116 + i * 72, 680));
  });
  const sheet = mesh(new THREE.PlaneGeometry(0.9, 0.675), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 }), false, true);
  sheet.position.z = 0.012;
  g.add(sheet);
  const frame = mesh(new RoundedBoxGeometry(0.98, 0.755, 0.025, 2, 0.008), frameMat);
  g.add(frame);
  return g;
}

/* ------------------------------------------------------------------ lighthouse: hanging fishing net */
export function hangingNet(): THREE.Group {
  const g = new THREE.Group();
  const tex = canvasTexture(512, 512, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    c.strokeStyle = "rgba(150,140,100,1)";
    c.lineWidth = 4;
    for (let i = -h; i < w + h; i += 36) {
      c.beginPath(); c.moveTo(i, 0); c.lineTo(i + h, h); c.stroke();
      c.beginPath(); c.moveTo(i + h, 0); c.lineTo(i, h); c.stroke();
    }
  });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 1, color: 0x8a8460 });
  const geo = new THREE.PlaneGeometry(1.4, 1.5, 30, 30);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i);
    const sag = (1 - Math.abs(x) / 0.7) * 0.15 * (1 - (y + 0.75) / 1.5);
    pos.setZ(i, Math.sin(x * 9 + y * 3) * 0.04 + sag);
    pos.setY(i, y - Math.cos(x * 2.2) * 0.12 * (1 - (y + 0.75) / 1.5));
  }
  geo.computeVertexNormals();
  const net = mesh(geo, mat);
  net.position.y = 1.55;
  g.add(net);
  const corks = new THREE.MeshStandardMaterial({ color: 0xb8794a, roughness: 0.9 });
  for (let i = 0; i < 6; i++) {
    const cork = mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.06, 10), corks);
    cork.rotation.z = Math.PI / 2;
    cork.position.set(-0.6 + i * 0.24, 2.27, 0.03);
    g.add(cork);
  }
  return g;
}

/* ------------------------------------------------------------------ morse key */
export function morseKey(): THREE.Group {
  const g = new THREE.Group();
  const base = mesh(new RoundedBoxGeometry(0.18, 0.025, 0.09, 2, 0.006), new THREE.MeshStandardMaterial({ color: 0x3b2414, roughness: 0.5 }));
  base.position.y = 0.012;
  g.add(base);
  const arm = mesh(new THREE.BoxGeometry(0.15, 0.008, 0.012), brass());
  arm.position.set(0, 0.045, 0);
  arm.rotation.z = -0.06;
  g.add(arm);
  const knob = mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.012, 20), blackLacquer());
  knob.position.set(0.07, 0.05, 0);
  g.add(knob);
  return g;
}

/** Painted astronomical dial (stars, zodiac ring, sun and moon) for the Study clock's hood. Its hand turns slowly. */
export function astroDial(radius: number): { group: THREE.Group; hand: THREE.Object3D } {
  const tex = canvasTexture(512, 512, (c, w) => {
    const r = w / 2;
    c.translate(r, r);
    const g = c.createRadialGradient(0, 0, r * 0.1, 0, 0, r);
    g.addColorStop(0, "#1f2b57");
    g.addColorStop(0.75, "#141c3c");
    g.addColorStop(1, "#0b1026");
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, r, 0, Math.PI * 2);
    c.fill();
    for (let i = 0; i < 90; i++) {
      const a = (i * 2.399) % (Math.PI * 2), d = r * 0.15 + (((i * 37) % 100) / 100) * r * 0.55;
      c.fillStyle = `rgba(255,240,200,${0.35 + ((i * 13) % 10) / 20})`;
      c.fillRect(Math.cos(a) * d, Math.sin(a) * d, 2, 2);
    }
    c.strokeStyle = "#d8b36a";
    c.lineWidth = 6;
    for (const rr of [0.98, 0.78, 0.74]) {
      c.beginPath();
      c.arc(0, 0, r * rr, 0, Math.PI * 2);
      c.stroke();
    }
    c.fillStyle = "#e8c97e";
    c.font = `${Math.round(r * 0.13)}px serif`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    const sym = ["♈", "♉", "♊", "♋", "♌", "♍", "♎", "♏", "♐", "♑", "♒", "♓"];
    sym.forEach((s, i) => {
      const a = (i / sym.length) * Math.PI * 2 - Math.PI / 2;
      c.fillText(s, Math.cos(a) * r * 0.87, Math.sin(a) * r * 0.87);
    });
    c.fillStyle = "#f2c94c";
    c.beginPath();
    c.arc(-r * 0.3, -r * 0.18, r * 0.11, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#efe6cf";
    c.beginPath();
    c.arc(r * 0.3, r * 0.2, r * 0.1, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#1a2348";
    c.beginPath();
    c.arc(r * 0.34, r * 0.17, r * 0.09, 0, Math.PI * 2);
    c.fill();
  });
  const group = new THREE.Group();
  const face = new THREE.Mesh(new THREE.CircleGeometry(radius, 48), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45, metalness: 0.1, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.12 }));
  const bezel = new THREE.Mesh(new THREE.TorusGeometry(radius, radius * 0.06, 12, 48), brass());
  const hand = new THREE.Group();
  const blade = new THREE.Mesh(new THREE.BoxGeometry(radius * 0.06, radius * 0.85, 0.004), brass());
  blade.position.y = radius * 0.38;
  hand.add(blade);
  hand.position.z = 0.006;
  group.add(face, bezel, hand);
  return { group, hand };
}
