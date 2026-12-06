import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { SMAAPass } from "three/examples/jsm/postprocessing/SMAAPass.js";
import { N8AOPass } from "n8ao";

export type Quality = "low" | "medium" | "high";
const QUALITY_KEY = "mysteryscapes3d.quality";

export function defaultQuality(): Quality {
  const saved = localStorage.getItem(QUALITY_KEY) as Quality | null;
  if (saved === "low" || saved === "medium" || saved === "high") return saved;
  const q = new URLSearchParams(location.search).get("quality");
  if (q === "low" || q === "medium" || q === "high") return q;
  const mobile = matchMedia("(pointer: coarse)").matches || /Android|iPhone|iPad/i.test(navigator.userAgent);
  return mobile ? "low" : "medium";
}

/** Cinematic film finish: vignette + very light grain + slight warm lift. Runs before tone-mapping output. */
const FilmShader = {
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, vignette: { value: 0.32 }, grain: { value: 0.035 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float time; uniform float vignette; uniform float grain; varying vec2 vUv;
    float rand(vec2 co){ return fract(sin(dot(co, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 d = vUv - 0.5; float v = smoothstep(0.85, 0.2, dot(d,d) * 2.2);
      c.rgb *= mix(1.0 - vignette, 1.0, v);
      c.rgb += (rand(vUv * 731.0 + fract(time)) - 0.5) * grain * c.rgb;
      gl_FragColor = c;
    }`,
};

export interface FrameStats {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
}

/** Renderer + post stack + quality presets + frame loop + FPS meter. */
export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.05, 80);
  scene = new THREE.Scene();
  quality: Quality;
  private composer: EffectComposer | null = null;
  private ao: N8AOPass | null = null;
  private film: ShaderPass | null = null;
  private bloom: UnrealBloomPass | null = null;
  private running = false;
  private last = performance.now();
  private frames: number[] = [];
  private frameNo = 0;
  stats: FrameStats = { fps: 0, frameMs: 0, drawCalls: 0, triangles: 0 };
  onFrame: (dt: number, t: number) => void = () => {};
  /** Reliability: the GPU dropped our WebGL context (driver reset, tab in background on mobile, too many contexts). */
  onContextLost: () => void = () => {};
  onContextRestored: () => void = () => {};
  contextLost = false;

  constructor(readonly canvas: HTMLCanvasElement, quality: Quality = defaultQuality()) {
    this.quality = quality;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", stencil: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
    this.applyQuality(quality);
    window.addEventListener("resize", () => this.resize());
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault(); // tells the browser we want the context back
      this.contextLost = true;
      this.onContextLost();
    });
    canvas.addEventListener("webglcontextrestored", () => {
      this.contextLost = false;
      // three.js re-initialises its GL state itself; our post stack's render targets are rebuilt here
      this.buildComposer();
      this.resize();
      this.onContextRestored();
    });
  }

  /** Test/debug hook: simulate a GPU reset (WEBGL_lose_context), restoring after `ms`. */
  simulateContextLoss(ms = 1500): boolean {
    const ext = this.renderer.getContext().getExtension("WEBGL_lose_context");
    if (!ext) return false;
    ext.loseContext();
    setTimeout(() => ext.restoreContext(), ms);
    return true;
  }

  get shadowMapSize(): number {
    return this.quality === "high" ? 2048 : this.quality === "medium" ? 1024 : 512;
  }

  setScene(scene: THREE.Scene): void {
    this.scene = scene;
    this.buildComposer();
  }

  applyQuality(q: Quality): void {
    this.quality = q;
    try {
      localStorage.setItem(QUALITY_KEY, q);
    } catch {
      /* ignore */
    }
    const dpr = window.devicePixelRatio || 1;
    this.renderer.setPixelRatio(q === "high" ? Math.min(dpr, 2) : q === "medium" ? Math.min(dpr, 1.5) : Math.min(dpr, 1));
    this.renderer.shadowMap.enabled = q !== "low";
    // filtered PCF shadows (three r187 removed PCFSoftShadowMap; switching to it at runtime breaks the shadow
    // sampler with "texture format and sampler type mismatch" and renders black). Softness comes from shadow.radius.
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.canvas.dataset.quality = q;
    this.scene.traverse((o) => {
      const l = o as THREE.Light & { shadow?: THREE.LightShadow };
      if (l.isLight && l.shadow && l.castShadow) {
        l.shadow.mapSize.set(this.shadowMapSize, this.shadowMapSize);
        l.shadow.map?.dispose();
        l.shadow.map = null as unknown as THREE.WebGLRenderTarget;
      }
      const m = o as THREE.Mesh;
      if (m.isMesh && m.material) for (const mat of ([] as THREE.Material[]).concat(m.material)) mat.needsUpdate = true;
    });
    this.buildComposer();
    this.resize();
  }

  private buildComposer(): void {
    this.composer?.dispose();
    this.composer = null;
    this.ao = null;
    if (this.quality === "low") return;
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 0 });
    const composer = new EffectComposer(this.renderer, rt);
    // Screen-space AO approximates baked AO in the corners and under furniture: full quality on high,
    // a half-resolution, low-sample version on medium (about 1-2 ms on a laptop iGPU).
    const ao = new N8AOPass(this.scene, this.camera, size.x, size.y);
    ao.configuration.aoRadius = this.quality === "high" ? 0.6 : 0.5;
    ao.configuration.distanceFalloff = 0.6;
    ao.configuration.intensity = this.quality === "high" ? 2.2 : 1.8;
    ao.configuration.halfRes = true;
    ao.configuration.gammaCorrection = false;
    ao.setQualityMode(this.quality === "high" ? "Medium" : "Performance");
    composer.addPass(ao);
    this.ao = ao;
    // bloom only catches the brightest pixels: lamp flames, bulbs, the fire, moonlit glass
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), this.quality === "high" ? 0.45 : 0.38, 0.55, 0.88);
    composer.addPass(this.bloom);
    this.film = new ShaderPass(FilmShader);
    composer.addPass(this.film);
    composer.addPass(new OutputPass());
    composer.addPass(new SMAAPass());
    this.composer = composer;
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.fov = this.camera.aspect < 0.8 ? 62 : 50; // portrait phones see a bit more
    this.camera.updateProjectionMatrix();
    const s = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.composer?.setSize(w, h);
    this.ao?.setSize(s.x, s.y);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const loop = () => {
      if (!this.running) return;
      requestAnimationFrame(loop);
      const now = performance.now();
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      if (this.contextLost) return;
      try {
        this.onFrame(dt, now / 1000);
      } catch (err) {
        this.onFrameError(err);
      }
      const t0 = performance.now();
      this.renderer.info.reset();
      // shadow maps are the most expensive pass (point lights = 6 renders); scenes are mostly static, so
      // refresh them every other frame on medium (characters still cast moving shadows at ~30 Hz)
      this.frameNo++;
      this.renderer.shadowMap.autoUpdate = false;
      if (this.quality === "high" || this.frameNo % 2 === 0) this.renderer.shadowMap.needsUpdate = true;
      if (this.film) this.film.uniforms.time.value = now / 1000;
      try {
        if (this.composer) this.composer.render(dt);
        else this.renderer.render(this.scene, this.camera);
      } catch (err) {
        this.onFrameError(err);
      }
      const t1 = performance.now();
      this.frames.push(now);
      while (this.frames.length && this.frames[0] < now - 1000) this.frames.shift();
      this.stats = { fps: this.frames.length, frameMs: Math.round((t1 - t0) * 10) / 10, drawCalls: this.renderer.info.render.calls, triangles: this.renderer.info.render.triangles };
    };
    requestAnimationFrame(loop);
  }

  /** Reliability: a throwing frame must not kill the loop forever; reported once per message by the app. */
  onFrameError: (err: unknown) => void = (err) => console.error(err);

  stop(): void {
    this.running = false;
  }

  dispose(): void {
    this.stop();
    this.composer?.dispose();
    this.renderer.dispose();
  }
}
