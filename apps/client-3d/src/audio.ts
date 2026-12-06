/**
 * Procedural ambience, music + UI sounds with WebAudio (no audio files, nothing to license).
 * Same engine as the 2D client (apps/client/src/audio.ts), ported for the 3D client in round 2.
 * Starts only after a user gesture (browser autoplay rules) and remembers the mute choice.
 */
const MUTE_KEY = "mysteryscapes.muted.v1";

type Ambience = "study" | "lighthouse" | "conservatory" | null;

/** Per-room chord progressions for the procedural score (MIDI note numbers). */
const SCORES: Record<Exclude<Ambience, null>, { chords: number[][]; bell: number[] }> = {
  study: { chords: [[50, 57, 62, 65], [46, 53, 58, 62], [48, 55, 60, 64], [45, 52, 57, 60]], bell: [74, 77, 81, 79, 76, 72] },
  lighthouse: { chords: [[45, 52, 57, 60], [41, 48, 53, 57], [43, 50, 55, 59], [40, 47, 52, 55]], bell: [69, 72, 76, 74, 71, 67] },
  conservatory: { chords: [[53, 60, 64, 69], [50, 57, 62, 65], [55, 62, 67, 71], [52, 59, 64, 67]], bell: [76, 79, 84, 81, 77, 72] },
};
const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private ambBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private musicTimer = 0;
  private musicStep = 0;
  /** 0..1 background music level (settings). */
  music = 0.45;
  private ambNodes: AudioNode[] = [];
  private ambTimers: number[] = [];
  private noiseBuf: AudioBuffer | null = null;
  private current: Ambience = null;
  private wanted: Ambience = null;
  muted = localStorage.getItem(MUTE_KEY) === "1";
  onChange: () => void = () => {};

  constructor() {
    // Reliability (mobile Safari): audio may only start inside a real user gesture. iOS counts touchend/click (not
    // always pointerdown), needs a sound actually played in that gesture, and can leave the context "interrupted"
    // after a call, Siri or the app switcher. Keep listening for gestures until the context is really running.
    const unlock = () => {
      const ctx = this.ensure();
      if (ctx && !this.primed) {
        try {
          const src = ctx.createBufferSource();
          src.buffer = ctx.createBuffer(1, 1, 22050);
          src.connect(ctx.destination);
          src.start(0);
          this.primed = true;
        } catch {
          /* ignore */
        }
      }
      if (this.wanted !== this.current) this.setAmbience(this.wanted);
    };
    for (const ev of ["pointerdown", "touchend", "click", "keydown"]) window.addEventListener(ev, unlock, { passive: true, capture: true });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && this.ctx && this.ctx.state !== "running") void this.ctx.resume().catch(() => {});
    });
  }
  private primed = false;
  /** Is sound actually playing (context running)? Used by the e2e/reliability checks. */
  get running(): boolean {
    return this.ctx?.state === "running";
  }

  private ensure(): AudioContext | null {
    if (this.ctx) {
      // "interrupted" is Safari's state after a phone call / background; both need resume() from a gesture
      if (this.ctx.state !== "running" && this.ctx.state !== "closed") void this.ctx.resume().catch(() => {});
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
    this.musicBus = this.ctx.createGain();
    this.musicBus.gain.value = this.music * 0.5;
    this.musicBus.connect(this.master);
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

  setMusic(v: number): void {
    this.music = Math.max(0, Math.min(1, v));
    if (this.musicBus && this.ctx) this.musicBus.gain.setTargetAtTime(this.music * 0.5, this.ctx.currentTime, 0.2);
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
    else if (a === "conservatory") this.conservatory();
    if (a) this.startMusic(a);
  }

  /* ---- procedural score: a slow pad progression with sparse music-box notes (no files, nothing to license) ---- */
  private startMusic(a: Exclude<Ambience, null>): void {
    this.stopMusic();
    const score = SCORES[a];
    this.musicStep = 0;
    const bar = () => {
      if (!this.ctx || !this.musicBus || this.current !== a) return;
      const chord = score.chords[this.musicStep % score.chords.length];
      const t = this.ctx.currentTime;
      for (const n of chord) this.padVoice(mtof(n), t, 7.6);
      // two or three gentle bell notes per bar
      const notes = 2 + (this.musicStep % 2);
      for (let i = 0; i < notes; i++) {
        const m = score.bell[(this.musicStep * 3 + i * 2) % score.bell.length];
        this.bellVoice(mtof(m), t + 1.2 + i * 2.1 + Math.random() * 0.3);
      }
      this.musicStep++;
      this.musicTimer = window.setTimeout(bar, 8000);
    };
    this.musicTimer = window.setTimeout(bar, 600);
  }

  private stopMusic(): void {
    window.clearTimeout(this.musicTimer);
    this.musicTimer = 0;
  }

  private padVoice(freq: number, t: number, dur: number): void {
    const ctx = this.ctx!;
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    o1.type = "sine";
    o2.type = "triangle";
    o1.frequency.value = freq;
    o2.frequency.value = freq * 1.003;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 900;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.035, t + 2.4);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o1.connect(lp);
    o2.connect(lp);
    lp.connect(g).connect(this.musicBus!);
    o1.start(t);
    o2.start(t);
    o1.stop(t + dur + 0.1);
    o2.stop(t + dur + 0.1);
  }

  private bellVoice(freq: number, t: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    o.type = "sine";
    o2.type = "sine";
    o.frequency.value = freq;
    o2.frequency.value = freq * 2.76; // inharmonic partial: music-box / celesta colour
    const g = ctx.createGain();
    const g2 = ctx.createGain();
    g.gain.setValueAtTime(0.05, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 2.2);
    g2.gain.setValueAtTime(0.012, t);
    g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    o.connect(g).connect(this.musicBus!);
    o2.connect(g2).connect(this.musicBus!);
    o.start(t);
    o2.start(t);
    o.stop(t + 2.3);
    o2.stop(t + 0.7);
  }

  /** Glasshouse at night: soft rain on glass, a trickling fountain, distant crickets. */
  private conservatory(): void {
    const ctx = this.ctx!;
    const rain = this.noise();
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 5200;
    bp.Q.value = 0.6;
    const rg = ctx.createGain();
    rg.gain.value = 0.035;
    rain.connect(bp).connect(rg).connect(this.ambBus!);
    rain.start();
    const water = this.noise();
    const wl = ctx.createBiquadFilter();
    wl.type = "bandpass";
    wl.frequency.value = 900;
    wl.Q.value = 1.4;
    const wg = ctx.createGain();
    wg.gain.value = 0.05;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.7;
    const lg = ctx.createGain();
    lg.gain.value = 300;
    lfo.connect(lg).connect(wl.frequency);
    water.connect(wl).connect(wg).connect(this.ambBus!);
    water.start();
    lfo.start();
    this.ambNodes.push(rain, bp, rg, water, wl, wg, lfo, lg);
    this.loopTimer(() => this.cricket(), 1400, 4200);
  }

  private cricket(): void {
    const ctx = this.ctx!;
    const t0 = ctx.currentTime;
    const f = 4200 + Math.random() * 600;
    for (let i = 0; i < 3; i++) {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = f;
      const g = ctx.createGain();
      const t = t0 + i * 0.07;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.012, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      o.connect(g).connect(this.ambBus!);
      o.start(t);
      o.stop(t + 0.06);
    }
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
    this.stopMusic();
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
  /** Clue found: a short rising sparkle. */
  sparkle(): void {
    [1320, 1760, 2340].forEach((f, i) => window.setTimeout(() => this.blip(f, 0.25, "sine", 0.05), i * 70));
  }
  /** Escaped: a little major fanfare. */
  fanfare(): void {
    [523, 659, 784, 1047].forEach((f, i) => window.setTimeout(() => this.blip(f, 0.5, "triangle", 0.11), i * 140));
    window.setTimeout(() => this.blip(1568, 0.9, "sine", 0.07), 620);
  }
  chime(): void {
    this.blip(880, 0.5, "sine", 0.08);
    window.setTimeout(() => this.blip(1320, 0.6, "sine", 0.06), 110);
  }
}

export const audio = new AudioEngine();
