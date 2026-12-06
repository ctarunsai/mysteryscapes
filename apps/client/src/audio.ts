/**
 * Procedural ambience + UI sounds with WebAudio (no audio files, nothing to license).
 * Starts only after a user gesture (browser autoplay rules) and remembers the mute choice.
 */
const MUTE_KEY = "mysteryscapes.muted.v1";

type Ambience = "study" | "lighthouse" | null;

class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private ambBus: GainNode | null = null;
  private ambNodes: AudioNode[] = [];
  private ambTimers: number[] = [];
  private noiseBuf: AudioBuffer | null = null;
  private current: Ambience = null;
  private wanted: Ambience = null;
  muted = localStorage.getItem(MUTE_KEY) === "1";
  onChange: () => void = () => {};

  constructor() {
    const unlock = () => {
      this.ensure();
      if (this.wanted !== this.current) this.setAmbience(this.wanted);
    };
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock);
  }

  private ensure(): AudioContext | null {
    if (this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume();
      return this.ctx;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.gainValue();
    this.master.connect(this.ctx.destination);
    this.ambBus = this.ctx.createGain();
    this.ambBus.gain.value = 0.55;
    this.ambBus.connect(this.master);
    const len = this.ctx.sampleRate * 2;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return this.ctx;
  }

  /** 0..1 master volume from the settings drawer. */
  volume = 0.8;
  private gainValue(): number {
    return this.muted ? 0 : this.volume;
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.gainValue(), this.ctx.currentTime, 0.05);
  }

  toggleMute(): void {
    this.muted = !this.muted;
    localStorage.setItem(MUTE_KEY, this.muted ? "1" : "0");
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.gainValue(), this.ctx.currentTime, 0.05);
    this.onChange();
  }

  private noise(loop = true): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = loop;
    return s;
  }

  setAmbience(a: Ambience): void {
    this.wanted = a;
    if (!this.ctx || this.ctx.state !== "running") return; // will start on first gesture
    if (a === this.current) return;
    this.stopAmbience();
    this.current = a;
    if (a === "study") this.study();
    else if (a === "lighthouse") this.lighthouse();
  }

  private stopAmbience(): void {
    for (const n of this.ambNodes) {
      try {
        (n as AudioScheduledSourceNode).stop?.();
      } catch {
        /* already stopped */
      }
      n.disconnect();
    }
    this.ambNodes = [];
    this.ambTimers.forEach((t) => window.clearTimeout(t));
    this.ambTimers = [];
    this.current = null;
  }

  private loopTimer(fn: () => void, minMs: number, maxMs: number): void {
    const tick = () => {
      fn();
      this.ambTimers.push(window.setTimeout(tick, minMs + Math.random() * (maxMs - minMs)));
    };
    this.ambTimers.push(window.setTimeout(tick, minMs));
  }

  /** Cosy study: fire bed, soft crackles, a slow clock tick. */
  private study(): void {
    const ctx = this.ctx!;
    const bed = this.noise();
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 420;
    const g = ctx.createGain();
    g.gain.value = 0.16;
    bed.connect(lp).connect(g).connect(this.ambBus!);
    bed.start();
    this.ambNodes.push(bed, lp, g);
    this.loopTimer(() => this.crackle(), 90, 650);
    this.loopTimer(() => this.tick(1800), 1000, 1000);
  }

  private crackle(): void {
    const ctx = this.ctx!;
    const s = this.noise(false);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 1500 + Math.random() * 3500;
    bp.Q.value = 2;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    const v = 0.05 + Math.random() * 0.12;
    g.gain.setValueAtTime(v, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03 + Math.random() * 0.05);
    s.connect(bp).connect(g).connect(this.ambBus!);
    s.start(t, Math.random());
    s.stop(t + 0.12);
  }

  private tick(freq: number, vol = 0.05): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = "square";
    o.frequency.value = freq;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.025);
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 900;
    o.connect(hp).connect(g).connect(this.ambBus!);
    o.start(t);
    o.stop(t + 0.04);
  }

  /** Storm cellar: rain hiss, gusting wind, distant waves. */
  private lighthouse(): void {
    const ctx = this.ctx!;
    const rain = this.noise();
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 2500;
    const rg = ctx.createGain();
    rg.gain.value = 0.07;
    rain.connect(hp).connect(rg).connect(this.ambBus!);
    rain.start();
    const wind = this.noise();
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 380;
    bp.Q.value = 0.8;
    const wg = ctx.createGain();
    wg.gain.value = 0.12;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.09;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.08;
    lfo.connect(lfoGain).connect(wg.gain);
    const lfo2 = ctx.createOscillator();
    lfo2.frequency.value = 0.05;
    const lfo2g = ctx.createGain();
    lfo2g.gain.value = 180;
    lfo2.connect(lfo2g).connect(bp.frequency);
    wind.connect(bp).connect(wg).connect(this.ambBus!);
    wind.start();
    lfo.start();
    lfo2.start();
    this.ambNodes.push(rain, hp, rg, wind, bp, wg, lfo, lfoGain, lfo2, lfo2g);
    this.loopTimer(() => this.wave(), 5000, 9000);
  }

  private wave(): void {
    const ctx = this.ctx!;
    const s = this.noise(false);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 300;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22, t + 1.4);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 4);
    s.connect(lp).connect(g).connect(this.ambBus!);
    s.start(t, Math.random());
    s.stop(t + 4.2);
  }

  thunder(): void {
    const ctx = this.ensure();
    if (!ctx || !this.current) return;
    const s = this.noise(false);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 160;
    const g = ctx.createGain();
    const t = ctx.currentTime + 0.25;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.15);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 3.2);
    s.connect(lp).connect(g).connect(this.ambBus!);
    s.start(t, Math.random());
    s.stop(t + 3.4);
  }

  /* ---- UI sounds ---- */
  private blip(freq: number, dur: number, type: OscillatorType, vol: number, slide = 0): void {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const o = ctx.createOscillator();
    o.type = type;
    const t = ctx.currentTime;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private thud(freq: number, vol: number, dur = 0.08): void {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const s = this.noise(false);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = freq;
    bp.Q.value = 3;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(bp).connect(g).connect(this.master);
    s.start(t, Math.random());
    s.stop(t + dur + 0.02);
  }

  click(): void {
    this.thud(2600, 0.25, 0.03);
  }
  dial(): void {
    this.thud(3800, 0.18, 0.02);
    this.blip(1900, 0.02, "square", 0.02);
  }
  key(): void {
    this.thud(1800 + Math.random() * 600, 0.35, 0.05);
    this.thud(400, 0.2, 0.06);
  }
  paper(): void {
    this.thud(5200, 0.12, 0.25);
  }
  unlock(): void {
    this.thud(300, 0.5, 0.2);
    window.setTimeout(() => this.blip(660, 0.25, "triangle", 0.12), 120);
    window.setTimeout(() => this.blip(990, 0.4, "triangle", 0.1), 260);
  }
  wrong(): void {
    this.thud(220, 0.4, 0.18);
    this.blip(150, 0.25, "sawtooth", 0.04, 0.8);
  }
  chime(): void {
    this.blip(880, 0.5, "sine", 0.08);
    window.setTimeout(() => this.blip(1320, 0.6, "sine", 0.06), 110);
  }
}

export const audio = new AudioEngine();
