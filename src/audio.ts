export class GameAudio {
  private ctx: AudioContext | null = null;
  muted = false;

  unlock(): void {
    if (!this.ctx) this.ctx = new AudioContext();
    if (this.ctx.state === "suspended") void this.ctx.resume();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  private tone(freq: number, dur: number, type: OscillatorType, gain: number, slide = 0): void {
    if (this.muted) return;
    this.unlock();
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  private noise(dur: number, gain: number, hp = 400, lp = 2400): void {
    if (this.muted) return;
    this.unlock();
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const buffer = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * dur), this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = (hp + lp) / 2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter).connect(g).connect(this.ctx.destination);
    src.start(t);
  }

  gun(kind: string): void {
    if (kind === "shotgun") {
      this.noise(0.16, 0.22, 200, 1800);
      this.tone(90, 0.12, "sawtooth", 0.05, -40);
    } else if (kind === "sniper") {
      this.noise(0.12, 0.18, 600, 3200);
      this.tone(180, 0.16, "square", 0.04, -80);
    } else if (kind === "lmg") {
      this.noise(0.06, 0.12, 500, 2600);
      this.tone(140, 0.05, "square", 0.03);
    } else if (kind === "rocket") {
      this.noise(0.22, 0.16, 150, 900);
      this.tone(70, 0.2, "sawtooth", 0.05, 40);
    } else if (kind === "sidearm") {
      this.noise(0.07, 0.12, 700, 2800);
      this.tone(220, 0.06, "square", 0.03, -60);
    } else {
      this.noise(0.08, 0.14, 450, 2400);
      this.tone(160, 0.07, "square", 0.035, -50);
    }
  }

  explosion(): void {
    this.noise(0.4, 0.28, 80, 700);
    this.tone(60, 0.35, "sawtooth", 0.08, -20);
  }

  hit(): void {
    this.tone(880, 0.05, "square", 0.04);
  }

  pickup(kind: string): void {
    if (kind === "shield") {
      this.tone(520, 0.08, "sine", 0.05);
      this.tone(780, 0.12, "sine", 0.04);
    } else if (kind === "medkit") {
      this.tone(420, 0.1, "triangle", 0.05);
      this.tone(640, 0.12, "triangle", 0.04);
    } else {
      this.tone(300, 0.08, "square", 0.04);
      this.tone(460, 0.1, "square", 0.035);
    }
  }

  capture(): void {
    this.tone(392, 0.12, "triangle", 0.05);
    this.tone(523, 0.16, "triangle", 0.05);
    this.tone(659, 0.22, "triangle", 0.045);
  }

  alarm(): void {
    this.tone(740, 0.18, "square", 0.04);
    this.tone(560, 0.18, "square", 0.035);
  }

  ui(): void {
    this.tone(480, 0.05, "triangle", 0.03);
  }

  hurt(): void {
    this.tone(140, 0.1, "sawtooth", 0.04, -40);
  }
}
