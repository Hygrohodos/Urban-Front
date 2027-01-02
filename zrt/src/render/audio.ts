/** Procedural positional audio (no asset files, fully offline). Screams are 3D so you can hear where attacks happen. */
import type { SimEvent } from "../sim/crowd";

export class ZrtAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private active = 0;
  private lastScream = 0;
  private lastBash = 0;
  private heliGain: GainNode | null = null;
  private heliPanner: PannerNode | null = null;
  private hrtf = false;
  private heliStop: (() => void) | null = null;
  muted = false;

  /** Must be called from a user gesture. */
  resume(hrtf: boolean): void {
    this.hrtf = hrtf;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.7;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
  }

  setListener(x: number, y: number, z: number, yaw: number): void {
    const c = this.ctx;
    if (!c) return;
    const l = c.listener;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    if (l.positionX) {
      l.positionX.value = x;
      l.positionY.value = y;
      l.positionZ.value = z;
      l.forwardX.value = fx;
      l.forwardY.value = 0;
      l.forwardZ.value = fz;
      l.upX.value = 0;
      l.upY.value = 1;
      l.upZ.value = 0;
    }
  }

  private panner(x: number, y: number, z: number): PannerNode {
    const p = this.ctx!.createPanner();
    p.panningModel = this.hrtf ? "HRTF" : "equalpower";
    p.distanceModel = "inverse";
    p.refDistance = 7;
    p.rolloffFactor = 1.3;
    p.maxDistance = 220;
    p.positionX.value = x;
    p.positionY.value = y;
    p.positionZ.value = z;
    p.connect(this.master!);
    return p;
  }

  private scream(x: number, y: number, z: number): void {
    const c = this.ctx;
    if (!c || this.muted) return;
    const now = c.currentTime;
    if (now - this.lastScream < 0.08 || this.active >= 6) return;
    this.lastScream = now;
    this.active++;
    const pan = this.panner(x, y + 1.5, z);
    const o = c.createOscillator();
    o.type = "sawtooth";
    const base = 520 + Math.random() * 380;
    o.frequency.setValueAtTime(base, now);
    o.frequency.linearRampToValueAtTime(base * 1.7, now + 0.25);
    o.frequency.linearRampToValueAtTime(base * 1.35, now + 0.9);
    const lfo = c.createOscillator();
    const lg = c.createGain();
    lfo.frequency.value = 9 + Math.random() * 4;
    lg.gain.value = 40;
    lfo.connect(lg).connect(o.frequency);
    const f = c.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = 1400;
    f.Q.value = 0.9;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.5, now + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 1.0);
    o.connect(f).connect(g).connect(pan);
    o.start(now);
    lfo.start(now);
    o.stop(now + 1.05);
    lfo.stop(now + 1.05);
    o.onended = () => {
      this.active--;
      pan.disconnect();
    };
  }

  /** Urban Front's explosion: crack, blast body, debris, and a low sub rumble (positional). */
  private explosion(x: number, y: number, z: number, vol: number): void {
    const c = this.ctx;
    if (!c || this.muted || vol <= 0.02) return;
    this.burst(x, y, z, 3000, 0.05, 0.6 * vol, 0.5);
    this.burst(x, y, z, 300, 0.55, 0.9 * vol, 0.4);
    this.burst(x, y, z, 1500, 0.25, 0.2 * vol, 0.5);
    this.burst(x, y, z, 100, 0.9, 0.5 * vol, 0.5);
    const now = c.currentTime;
    const pan = this.panner(x, y, z);
    const o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(58, now);
    o.frequency.exponentialRampToValueAtTime(30, now + 0.5);
    const g = c.createGain();
    g.gain.setValueAtTime(0.35 * vol, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.6);
    o.connect(g).connect(pan);
    o.start(now);
    o.stop(now + 0.65);
    o.onended = () => pan.disconnect();
  }

  private burst(x: number, y: number, z: number, freq: number, dur: number, gain: number, q = 1): void {
    const c = this.ctx;
    if (!c || !this.noise || this.muted) return;
    const now = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = freq;
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    const pan = this.panner(x, y, z);
    src.connect(f).connect(g).connect(pan);
    src.start(now);
    src.stop(now + dur + 0.05);
    src.onended = () => pan.disconnect();
  }

  /** A building's power going out: a heavy clunk, then a falling electrical whine (positional). */
  private powerDown(x: number, y: number, z: number, vol: number): void {
    const c = this.ctx;
    if (!c || this.muted) return;
    this.burst(x, y, z, 160, 0.3, 0.8 * vol, 0.7);
    const now = c.currentTime;
    const pan = this.panner(x, y, z);
    const o = c.createOscillator();
    o.type = "square";
    o.frequency.setValueAtTime(420, now);
    o.frequency.exponentialRampToValueAtTime(40, now + 0.9);
    const g = c.createGain();
    g.gain.setValueAtTime(0.16 * vol, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);
    o.connect(g).connect(pan);
    o.start(now);
    o.stop(now + 1);
    o.onended = () => pan.disconnect();
  }

  private growl(x: number, y: number, z: number): void {
    const c = this.ctx;
    if (!c || this.muted) return;
    const now = c.currentTime;
    const o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(110, now);
    o.frequency.exponentialRampToValueAtTime(55, now + 0.5);
    const g = c.createGain();
    g.gain.setValueAtTime(0.35, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
    const pan = this.panner(x, y + 1.4, z);
    o.connect(g).connect(pan);
    o.start(now);
    o.stop(now + 0.6);
    o.onended = () => pan.disconnect();
  }

  /** A flat (non-positional) tone: the device countdown beeps and the arming chirp. */
  private beep(freq: number, dur: number, gain: number, endFreq = freq): void {
    const c = this.ctx;
    if (!c || !this.master || this.muted) return;
    const now = c.currentTime;
    const o = c.createOscillator();
    o.type = "square";
    o.frequency.setValueAtTime(freq, now);
    if (endFreq !== freq) o.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    o.connect(g).connect(this.master);
    o.start(now);
    o.stop(now + dur + 0.02);
  }

  /** The nuclear blast: a huge explosion, a rising shockwave whoosh and a long sub rumble. */
  private nukeBlast(): void {
    const c = this.ctx;
    if (!c || !this.master || this.muted) return;
    const now = c.currentTime;
    this.explosion(0, 0, 0, 1);
    const o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(70, now);
    o.frequency.exponentialRampToValueAtTime(22, now + 2.5);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.7, now + 0.15);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 2.6);
    o.connect(g).connect(this.master);
    o.start(now);
    o.stop(now + 2.7);
    if (this.noise) {
      const src = c.createBufferSource();
      src.buffer = this.noise;
      const f = c.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.setValueAtTime(200, now);
      f.frequency.exponentialRampToValueAtTime(3500, now + 0.6);
      f.frequency.exponentialRampToValueAtTime(120, now + 2.4);
      const ng = c.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.exponentialRampToValueAtTime(0.9, now + 0.3);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 2.5);
      src.connect(f).connect(ng).connect(this.master);
      src.start(now);
      src.stop(now + 2.6);
    }
  }

  handle(events: SimEvent[], px: number, py: number, pz: number): void {
    for (const e of events) {
      const d = Math.hypot(e.x - px, e.z - pz);
      switch (e.type) {
        case "nuke-drop":
          this.beep(600, 0.25, 0.18, 300);
          break;
        case "nuke-armed":
          this.beep(400, 0.5, 0.25, 1600);
          break;
        case "nuke-beep":
          this.beep(1150, 0.08, 0.22);
          break;
        case "nuke-detonate":
          this.nukeBlast();
          break;
        case "scream":
          if (d < 160) this.scream(e.x, e.y, e.z);
          break;
        case "shot":
          if (d > 0.5) this.burst(e.x, e.y, e.z, 1800, 0.18, 0.55, 0.6);
          else this.burst(px, py + 1.5, pz, 1800, 0.16, 0.45, 0.6);
          break;
        case "minigun-drop":
          this.burst(e.x, e.y + 1, e.z, 700, 0.5, 0.5, 0.8);
          break;
        case "powercut":
          if (d < 140) this.powerDown(e.x, e.y + 3, e.z, Math.max(0.3, 1 - d / 140));
          break;
        case "minigun-pickup":
          this.burst(px, py + 1.5, pz, 340, 0.3, 0.5, 0.8);
          break;
        case "turn":
        case "bite":
          if (d < 90) this.growl(e.x, e.y, e.z);
          break;
        case "bash":
        case "smash": {
          const now = this.ctx?.currentTime ?? 0;
          if (d < 80 && now - this.lastBash > 0.25) {
            this.lastBash = now;
            this.burst(e.x, e.y + 1, e.z, e.type === "smash" ? 220 : 340, e.type === "smash" ? 0.5 : 0.18, 0.8, 0.8);
          }
          break;
        }
        case "kill":
          if (d < 60) this.burst(e.x, e.y + 1, e.z, 500, 0.12, 0.3);
          break;
        case "reload":
          this.burst(px, py + 1.4, pz, 900, 0.08, 0.25, 4);
          break;
        case "dry":
          this.burst(px, py + 1.4, pz, 2400, 0.04, 0.3, 6);
          break;
        case "throw":
          this.burst(px, py + 1.4, pz, 600, 0.1, 0.2, 2);
          break;
        case "blast":
          this.explosion(e.x, e.y, e.z, Math.max(0.25, 1 - d / 160));
          break;
        case "ammo":
        case "resupply":
          this.burst(px, py + 1.4, pz, 1300, 0.15, 0.3, 5);
          break;
        default:
          break;
      }
    }
  }

  /** Rotor thump while a helicopter is on the scene. */
  heli(active: boolean, x: number, y: number, z: number): void {
    const c = this.ctx;
    if (!c || !this.noise) return;
    if (active && !this.heliGain && !this.muted) {
      const src = c.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const f = c.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = 260;
      const am = c.createGain();
      am.gain.value = 0.5;
      const lfo = c.createOscillator();
      lfo.frequency.value = 14;
      const lg = c.createGain();
      lg.gain.value = 0.5;
      lfo.connect(lg).connect(am.gain);
      this.heliGain = c.createGain();
      this.heliGain.gain.value = 1.2;
      this.heliPanner = this.panner(x, y, z);
      src.connect(f).connect(am).connect(this.heliGain).connect(this.heliPanner);
      src.start();
      lfo.start();
      this.heliStop = () => {
        src.stop();
        lfo.stop();
      };
    }
    if (this.heliPanner) {
      this.heliPanner.positionX.value = x;
      this.heliPanner.positionY.value = y;
      this.heliPanner.positionZ.value = z;
    }
    if (!active && this.heliGain) {
      this.heliStop?.();
      this.heliStop = null;
      this.heliGain.disconnect();
      this.heliPanner?.disconnect();
      this.heliGain = null;
      this.heliPanner = null;
    }
  }
}
