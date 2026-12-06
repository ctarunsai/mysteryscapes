import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

export const BASE = import.meta.env.BASE_URL;
export const assetUrl = (p: string) => `${BASE}assets/${p}`;

/** Loads optimised CC0 assets (meshopt + KTX2/Basis), with caching and progress reporting. */
export class Assets {
  readonly ktx2: KTX2Loader;
  readonly gltf: GLTFLoader;
  private texLoader = new THREE.TextureLoader();
  private gltfCache = new Map<string, Promise<GLTF>>();
  private texCache = new Map<string, Promise<THREE.Texture>>();
  private pending = 0;
  private done = 0;
  onProgress: (done: number, total: number) => void = () => {};

  constructor(readonly renderer: THREE.WebGLRenderer) {
    this.ktx2 = new KTX2Loader().setTranscoderPath(`${BASE}libs/basis/`).detectSupport(renderer);
    this.gltf = new GLTFLoader().setKTX2Loader(this.ktx2).setMeshoptDecoder(MeshoptDecoder);
  }

  private track<T>(p: Promise<T>): Promise<T> {
    this.pending++;
    this.onProgress(this.done, this.pending);
    return p.finally(() => {
      this.done++;
      this.onProgress(this.done, this.pending);
    });
  }

  model(path: string): Promise<GLTF> {
    let p = this.gltfCache.get(path);
    if (!p) {
      p = this.track(this.gltf.loadAsync(assetUrl(`models/${path}.glb`)));
      this.gltfCache.set(path, p);
    }
    return p;
  }

  /** A fresh, shadow-enabled copy of a static model, scaled so its largest dimension (or height) matches. */
  async prop(path: string, opts: { height?: number; width?: number; castShadow?: boolean; receiveShadow?: boolean } = {}): Promise<THREE.Group> {
    const g = await this.model(path);
    const obj = g.scene.clone(true);
    const root = new THREE.Group();
    root.add(obj);
    const box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3());
    let s = 1;
    if (opts.height) s = opts.height / Math.max(size.y, 1e-4);
    else if (opts.width) s = opts.width / Math.max(size.x, size.z, 1e-4);
    obj.scale.multiplyScalar(s);
    // sit on the floor, centred on x/z
    const c = box.getCenter(new THREE.Vector3()).multiplyScalar(s);
    obj.position.set(-c.x, -box.min.y * s, -c.z);
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = opts.castShadow ?? true;
        m.receiveShadow = opts.receiveShadow ?? true;
      }
    });
    return root;
  }

  ktx(path: string, srgb: boolean): Promise<THREE.Texture> {
    const key = `${path}|${srgb}`;
    let p = this.texCache.get(key);
    if (!p) {
      p = this.track(this.ktx2.loadAsync(assetUrl(path))).then((t) => {
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
        return t;
      });
      this.texCache.set(key, p);
    }
    return p;
  }

  image(path: string, srgb = true): Promise<THREE.Texture> {
    const key = `img:${path}`;
    let p = this.texCache.get(key);
    if (!p) {
      p = this.track(this.texLoader.loadAsync(assetUrl(path))).then((t) => {
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
        return t;
      });
      this.texCache.set(key, p);
    }
    return p;
  }

  /** Poly Haven PBR set -> MeshStandardMaterial. repeat is in texture tiles per material UV unit. */
  async pbr(id: string, opts: { repeat?: [number, number]; color?: THREE.ColorRepresentation; roughness?: number; metalness?: number; normalScale?: number; envMapIntensity?: number } = {}): Promise<THREE.MeshStandardMaterial> {
    const [map, normalMap, arm] = await Promise.all([this.ktx(`textures/${id}/diff.ktx2`, true), this.ktx(`textures/${id}/nor_gl.ktx2`, false), this.ktx(`textures/${id}/arm.ktx2`, false)]);
    const rep = opts.repeat ?? [1, 1];
    const tex = [map, normalMap, arm].map((t) => {
      const c = t.clone();
      c.repeat.set(rep[0], rep[1]);
      c.needsUpdate = true;
      return c;
    });
    const mat = new THREE.MeshStandardMaterial({
      map: tex[0],
      normalMap: tex[1],
      aoMap: tex[2],
      roughnessMap: tex[2],
      metalnessMap: tex[2],
      color: opts.color ?? 0xffffff,
      roughness: opts.roughness ?? 1,
      metalness: opts.metalness ?? 1,
      envMapIntensity: opts.envMapIntensity ?? 1,
    });
    mat.normalScale.setScalar(opts.normalScale ?? 1);
    return mat;
  }

  hdri(id: string): Promise<THREE.DataTexture> {
    return this.track(new HDRLoader().loadAsync(assetUrl(`hdri/${id}_1k.hdr`)));
  }
}
