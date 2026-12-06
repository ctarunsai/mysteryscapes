import * as THREE from "three";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { colorHex, lookHex, type AnimState, type Customization } from "@mysteryscapes/game-core";
import type { Assets } from "./assets";
import { brass, mesh } from "./props";
import { contactShadow } from "./realism";

/** Customisation body -> CC0 rigged human (tevy.dev, shared 56-bone rig with idle/walk/wave/look_around clips). */
export const BODY_MODELS: Record<string, { path: string; scale: number; look: LookRef }> = {
  classic: { path: "characters/casual_walker", scale: 1, look: { skin: 0.3, hair: 0.03, outfit: 0.33 } },
  round: { path: "characters/hiker", scale: 1, look: { skin: 0.3, hair: 0.03, outfit: 0.1 } },
  tall: { path: "characters/dog_walker", scale: 1.03, look: { skin: 0.28, hair: 0.03, outfit: 0.07 } },
  tiny: { path: "characters/cyclist", scale: 0.92, look: { skin: 0.09, hair: 0.03, outfit: 0.18 } },
};

/** Typical linear luminance of each body's own skin / hair / top texels, so a recolour keeps the shading detail. */
interface LookRef {
  skin: number;
  hair: number;
  outfit: number;
}

/**
 * Character customisation on the CC0 models without extra downloads: the texture atlas is recoloured in the
 * fragment shader. Regions come from the bind-pose height of each vertex (head / torso) plus a skin-tone test on
 * the texel, so faces and hands take the skin tone, hair the hair colour, and the top garment the outfit colour.
 */
function lookMaterial(src: THREE.Material, geo: THREE.BufferGeometry, ref: LookRef): { mat: THREE.MeshStandardMaterial; set(c: Customization): void } {
  const mat = (src as THREE.MeshStandardMaterial).clone();
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  // the rigs may be authored Y-up or Z-up in mesh space: use the longest axis as "height"
  const size = bb.getSize(new THREE.Vector3());
  const axis = size.y >= size.z ? "y" : "z";
  const u = {
    uMin: { value: axis === "y" ? bb.min.y : bb.min.z },
    uMax: { value: axis === "y" ? bb.max.y : bb.max.z },
    uSkin: { value: new THREE.Color() },
    uHair: { value: new THREE.Color() },
    uOutfit: { value: new THREE.Color() },
    uOn: { value: new THREE.Vector3(0, 0, 0) }, // skin, hair, outfit enabled
    uRef: { value: new THREE.Vector3(ref.skin, ref.hair, ref.outfit) },
  };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vLookH;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>\nvLookH = position.${axis};`);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vLookH; uniform float uMin; uniform float uMax; uniform vec3 uSkin; uniform vec3 uHair; uniform vec3 uOutfit; uniform vec3 uOn; uniform vec3 uRef;")
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        {
          vec3 c = diffuseColor.rgb;
          float h = clamp((vLookH - uMin) / max(1e-4, uMax - uMin), 0.0, 1.0);
          float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
          float sat = mx > 1e-4 ? (mx - mn) / mx : 0.0;
          float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
          bool skin = c.r > c.g * 1.12 && c.g >= c.b * 0.95 && sat > 0.22 && sat < 0.92 && lum > uRef.x * 0.25;
          if (skin && uOn.x > 0.5) {
            diffuseColor.rgb = clamp(uSkin * (lum / uRef.x), 0.0, 1.0);
          } else if (h > 0.875 && lum < 0.16 && uOn.y > 0.5) {
            diffuseColor.rgb = clamp(uHair * clamp(lum / uRef.y, 0.35, 2.2), 0.0, 1.0);
          } else if (h > 0.5 && h < 0.83 && uOn.z > 0.5) {
            diffuseColor.rgb = clamp(uOutfit * clamp(lum / uRef.z, 0.25, 1.9), 0.0, 1.0);
          }
        }`,
      );
  };
  mat.customProgramCacheKey = () => `look-${axis}`;
  return {
    mat,
    set(c: Customization) {
      const sk = lookHex("skin", c.skin), hr = lookHex("hair", c.hair), of = lookHex("outfit", c.outfit);
      if (sk) u.uSkin.value.set(sk);
      if (hr) u.uHair.value.set(hr);
      if (of) u.uOutfit.value.set(of);
      u.uOn.value.set(sk ? 1 : 0, hr ? 1 : 0, of ? 1 : 0);
    },
  };
}

const WALK_STRIDE = 1.35; // metres covered per walk-clip cycle at timeScale 1

function hatMesh(hat: string): THREE.Object3D | null {
  const felt = (c: number) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9 });
  const g = new THREE.Group();
  switch (hat) {
    case "cap": {
      g.add(mesh(new THREE.SphereGeometry(0.105, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), felt(0x2b4a7a)));
      const brim = mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.01, 20, 1, false, -Math.PI / 2, Math.PI), felt(0x2b4a7a));
      brim.position.set(0, 0, 0.07);
      g.add(brim);
      return g;
    }
    case "beanie":
      g.add(mesh(new THREE.SphereGeometry(0.11, 20, 12, 0, Math.PI * 2, 0, Math.PI / 1.9), felt(0x8a2b2b)));
      return g;
    case "tophat": {
      const crown = mesh(new THREE.CylinderGeometry(0.085, 0.09, 0.18, 24), felt(0x141414));
      crown.position.y = 0.09;
      const brim = mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.012, 28), felt(0x141414));
      const band = mesh(new THREE.CylinderGeometry(0.091, 0.091, 0.03, 24), felt(0x5a1010));
      band.position.y = 0.025;
      g.add(crown, brim, band);
      return g;
    }
    case "detective": {
      const crown = mesh(new THREE.SphereGeometry(0.11, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), felt(0x6b5a3a));
      const brim = mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.01, 28), felt(0x6b5a3a));
      g.add(crown, brim);
      return g;
    }
    case "crown": {
      const c = mesh(new THREE.CylinderGeometry(0.09, 0.085, 0.07, 10, 1, true), brass());
      c.position.y = 0.035;
      g.add(c);
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const p = mesh(new THREE.ConeGeometry(0.014, 0.05, 6), brass());
        p.position.set(Math.cos(a) * 0.088, 0.09, Math.sin(a) * 0.088);
        g.add(p);
      }
      return g;
    }
    case "wizard": {
      const cone = mesh(new THREE.ConeGeometry(0.11, 0.32, 24), felt(0x2a2a6a));
      cone.position.y = 0.16;
      const brim = mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.01, 28), felt(0x2a2a6a));
      g.add(cone, brim);
      return g;
    }
    default:
      return null;
  }
}

export class Character {
  readonly root = new THREE.Group();
  private mixer: THREE.AnimationMixer;
  private actions = new Map<string, THREE.AnimationAction>();
  private current: THREE.AnimationAction | null = null;
  private currentName = "";
  private head: THREE.Object3D | null = null;
  private hat: THREE.Object3D | null = null;
  private ring: THREE.Mesh;
  readonly label: CSS2DObject;
  private labelEl: HTMLDivElement;
  private badgeEl: HTMLDivElement;
  private bubbleEl: HTMLDivElement;
  private bubbleTimer = 0;
  anim: AnimState = "idle";
  speed = 0;
  private body: THREE.Object3D;
  /** Procedural jog (round 2): forward lean + bounce layered on the retimed walk clip, eased in/out. */
  private jog = 0;
  private jogPhase = 0;

  private looks: { set(c: Customization): void }[] = [];

  constructor(model: THREE.Object3D, clips: THREE.AnimationClip[], readonly playerId: string, public customization: Customization, scale: number, isLocal: boolean, lookRef: LookRef = BODY_MODELS.classic.look) {
    const body = SkeletonUtils.clone(model);
    body.scale.setScalar(scale);
    body.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
        m.frustumCulled = false;
        if (!Array.isArray(m.material)) {
          const lk = lookMaterial(m.material, m.geometry, lookRef);
          m.material = lk.mat;
          m.userData.ownMats = true; // already a private copy (away-dimming may change it freely)
          this.looks.push(lk);
        }
      }
      if (o.name === "head") this.head = o;
    });
    this.root.add(body);
    this.body = body;
    this.mixer = new THREE.AnimationMixer(body);
    for (const c of clips) this.actions.set(c.name, this.mixer.clipAction(c));
    // soft coloured ring under the feet (player colour, also helps kids find themselves)
    const color = new THREE.Color(colorHex(customization.color));
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.32, 0.4, 40),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: isLocal ? 0.55 : 0.4, depthWrite: false, toneMapped: false }),
    );
    // realism: a soft contact shadow under the feet on every tier (low has no shadow maps at all)
    const blob = contactShadow(0.75, 0.75, 0.5);
    blob.position.y = 0.008;
    this.root.add(blob);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.012;
    this.root.add(this.ring);
    // name tag + inspecting badge (crisp DOM text via CSS2DRenderer)
    const el = document.createElement("div");
    el.className = "nametag";
    this.labelEl = document.createElement("div");
    this.labelEl.className = "nametag-name";
    this.labelEl.style.setProperty("--pc", colorHex(customization.color));
    this.badgeEl = document.createElement("div");
    this.badgeEl.className = "nametag-badge";
    this.bubbleEl = document.createElement("div");
    this.bubbleEl.className = "nametag-bubble";
    el.append(this.bubbleEl, this.badgeEl, this.labelEl);
    el.dataset.testid = `nametag-${playerId}`;
    this.label = new CSS2DObject(el);
    this.label.position.set(0, 1.9 * scale, 0);
    this.root.add(this.label);
    this.setCustomization(customization, isLocal);
    this.play("idle", 0);
  }

  setCustomization(c: Customization, isLocal = false): void {
    this.customization = c;
    for (const l of this.looks) l.set(c);
    this.labelEl.textContent = isLocal ? `${c.name} (you)` : c.name;
    this.labelEl.style.setProperty("--pc", colorHex(c.color));
    (this.ring.material as THREE.MeshBasicMaterial).color.set(colorHex(c.color));
    if (this.hat) this.root.remove(this.hat);
    this.hat = hatMesh(c.hat);
    if (this.hat) this.root.add(this.hat);
  }

  /** Playtest 1: teammate is away (tab hidden / connection dropped): ghosted body + zzz badge, never hidden. */
  away = false;
  setAway(away: boolean): void {
    if (away === this.away) return;
    this.away = away;
    const el = this.label.element as HTMLElement;
    el.classList.toggle("away", away);
    el.dataset.away = away ? "1" : "0";
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || m === this.ring) return;
      if (!m.userData.ownMats) {
        // clone once so dimming one character never touches shared materials
        m.material = Array.isArray(m.material) ? m.material.map((x) => x.clone()) : m.material.clone();
        m.userData.ownMats = true;
      }
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        if (mat.userData.baseOpacity === undefined) {
          mat.userData.baseOpacity = mat.opacity;
          mat.userData.baseTransparent = mat.transparent;
        }
        mat.transparent = away || mat.userData.baseTransparent === true;
        mat.opacity = away ? 0.4 : mat.userData.baseOpacity;
        mat.needsUpdate = true;
      }
    });
  }

  setInspecting(label: string | null): void {
    this.badgeEl.textContent = label ? `🔍 ${label}` : "";
    this.badgeEl.classList.toggle("on", !!label);
  }

  say(text: string): void {
    this.bubbleEl.textContent = text;
    this.bubbleEl.classList.add("on");
    this.bubbleTimer = 3.5;
  }

  private play(name: string, fade = 0.25, timeScale = 1): void {
    const a = this.actions.get(name) ?? this.actions.get("idle");
    if (!a) return;
    a.timeScale = timeScale;
    if (this.currentName === name) return;
    a.reset().fadeIn(fade).play();
    this.current?.fadeOut(fade);
    this.current = a;
    this.currentName = name;
  }

  setAnim(anim: AnimState, speed: number): void {
    this.anim = anim;
    this.speed = speed;
    // run = the walk clip retimed faster (a little extra cadence on top of the speed ratio) + lean/bounce in update()
    if (anim === "walk") this.play("walk", 0.2, Math.max(0.6, speed / WALK_STRIDE));
    else if (anim === "run") this.play("walk", 0.2, Math.max(0.9, (speed / WALK_STRIDE) * 1.15));
    else if (anim === "inspect") this.play("look_around", 0.35);
    else if (anim === "wave") this.play("wave", 0.25);
    else this.play("idle", 0.3);
  }

  update(dt: number): void {
    this.mixer.update(dt);
    const jogging = this.anim === "run" ? 1 : 0;
    this.jog += (jogging - this.jog) * Math.min(1, dt * 8);
    if (this.jog > 0.001) {
      // two footfalls per walk cycle: bounce at twice the stride frequency, lean into the run
      this.jogPhase += dt * (Math.max(this.speed, 1) / WALK_STRIDE) * Math.PI * 2;
      this.body.rotation.x = 0.16 * this.jog;
      this.body.position.y = Math.abs(Math.sin(this.jogPhase)) * 0.045 * this.jog;
    } else if (this.body.rotation.x !== 0 || this.body.position.y !== 0) {
      this.body.rotation.x = 0;
      this.body.position.y = 0;
    }
    if (this.hat && this.head) {
      // follow the head bone in world space (independent of bone axis conventions)
      const p = this.head.getWorldPosition(new THREE.Vector3());
      this.root.worldToLocal(p);
      this.hat.position.copy(p).add(new THREE.Vector3(0, 0.1, 0.01));
    }
    if (this.bubbleTimer > 0) {
      this.bubbleTimer -= dt;
      if (this.bubbleTimer <= 0) this.bubbleEl.classList.remove("on");
    }
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.label.element.remove();
    this.root.removeFromParent();
  }
}

export async function createCharacter(assets: Assets, playerId: string, c: Customization, isLocal: boolean): Promise<Character> {
  const spec = BODY_MODELS[c.body] ?? BODY_MODELS.classic;
  const gltf = await assets.model(spec.path);
  return new Character(gltf.scene, gltf.animations, playerId, c, spec.scale, isLocal, spec.look);
}

export { PoseBuffer } from "./pose-buffer";
