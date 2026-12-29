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

  private tone(freq: number, dur: number, type: OscillatorType, gain: number, slide = 0, delay = 0): void {
    if (this.muted || gain <= 0.0005) return;
    this.unlock();
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  private noise(dur: number, gain: number, hp = 400, lp = 2400, delay = 0): void {
    if (this.muted || gain <= 0.0005) return;
    this.unlock();
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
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

  /** Dry-fire click when the magazine is empty. */
  dry(): void {
    this.noise(0.02, 0.1, 2400, 6000);
    this.tone(1500, 0.025, "square", 0.04, -600);
    this.tone(260, 0.04, "square", 0.03, -80, 0.025);
  }

  /** Distinct firing profile per weapon. `vol` (0..1) scales loudness for distance. */
  gun(kind: string, vol = 1): void {
    const v = Math.max(0, Math.min(1, vol));
    if (v <= 0.02) return;
    // Every profile layers a bright crack (transient), a body (noise band) and a low thump for punch.
    switch (kind) {
      case "shotgun":
        this.noise(0.03, 0.2 * v, 2000, 6000); // crack
        this.noise(0.22, 0.3 * v, 140, 1500);
        this.tone(70, 0.2, "sawtooth", 0.1 * v, -35);
        this.tone(48, 0.25, "sine", 0.12 * v, -14); // chest thump
        this.noise(0.08, 0.12 * v, 1200, 3600, 0.2); // pump tail
        this.tone(320, 0.04, "square", 0.04 * v, -120, 0.24);
        break;
      case "sniper":
        this.noise(0.025, 0.28 * v, 2500, 8000);
        this.noise(0.1, 0.22 * v, 900, 4200);
        this.tone(200, 0.22, "square", 0.05 * v, -130);
        this.tone(54, 0.3, "sine", 0.12 * v, -16);
        this.noise(0.7, 0.07 * v, 100, 650, 0.07); // long crack echo
        break;
      case "turret":
        this.noise(0.03, 0.14 * v, 1600, 5000);
        this.noise(0.08, 0.16 * v, 300, 1800);
        this.tone(88, 0.09, "sawtooth", 0.07 * v, -30);
        this.tone(55, 0.1, "sine", 0.09 * v, -10);
        this.tone(120, 0.05, "square", 0.03 * v, -40, 0.045); // double-barrel stagger
        break;
      case "minigun":
        this.noise(0.03, 0.1 * v, 1400, 5000);
        this.noise(0.05, 0.12 * v, 350, 2000);
        this.tone(95, 0.05, "sawtooth", 0.05 * v, -20);
        this.tone(52, 0.06, "sine", 0.07 * v, -8);
        break;
      case "lmg":
        this.noise(0.03, 0.1 * v, 1400, 4500);
        this.noise(0.06, 0.13 * v, 400, 2200);
        this.tone(110, 0.06, "square", 0.04 * v, -30);
        this.tone(60, 0.08, "sine", 0.07 * v, -10);
        break;
      case "rocket":
        this.noise(0.3, 0.18 * v, 120, 800);
        this.tone(64, 0.28, "sawtooth", 0.06 * v, 50);
        break;
      case "sidearm":
        this.noise(0.02, 0.14 * v, 2200, 7000);
        this.noise(0.06, 0.12 * v, 900, 3200);
        this.tone(260, 0.05, "square", 0.035 * v, -90);
        this.tone(95, 0.07, "sine", 0.05 * v, -20);
        break;
      case "burst":
        this.noise(0.02, 0.14 * v, 1800, 6000);
        this.noise(0.05, 0.13 * v, 700, 3000);
        this.tone(190, 0.05, "triangle", 0.045 * v, -60);
        this.tone(75, 0.06, "sine", 0.06 * v, -15);
        break;
      case "carbine":
        this.noise(0.02, 0.13 * v, 1800, 6000);
        this.noise(0.07, 0.13 * v, 600, 2800);
        this.tone(175, 0.06, "square", 0.04 * v, -55);
        this.tone(70, 0.07, "sine", 0.06 * v, -15);
        break;
      default: // assault rifle
        this.noise(0.025, 0.16 * v, 1600, 5500);
        this.noise(0.09, 0.16 * v, 380, 2200);
        this.tone(140, 0.08, "square", 0.045 * v, -45);
        this.tone(62, 0.09, "sine", 0.08 * v, -12);
    }
  }

  /** Minigun barrel spin-up (rising) or spin-down (falling) whine. */
  minigunSpin(up: boolean): void {
    if (up) {
      this.tone(90, 0.3, "sawtooth", 0.05, 260);
      this.noise(0.3, 0.04, 500, 2600);
    } else {
      this.tone(340, 0.6, "sawtooth", 0.05, -280);
      this.noise(0.5, 0.035, 300, 1800);
    }
  }

  /** Short tactical radio beeps: squad orders, captures and lost bases. */
  radio(kind: "order" | "capture" | "lost"): void {
    this.noise(0.05, 0.03, 1800, 3400); // squelch
    if (kind === "order") {
      this.tone(1850, 0.05, "square", 0.025, 0, 0.04);
      this.tone(1850, 0.05, "square", 0.025, 0, 0.12);
    } else if (kind === "capture") {
      this.tone(1500, 0.06, "square", 0.025, 0, 0.04);
      this.tone(2000, 0.08, "square", 0.025, 0, 0.12);
    } else {
      this.tone(1500, 0.07, "square", 0.025, 0, 0.04);
      this.tone(1100, 0.1, "square", 0.025, 0, 0.13);
    }
    this.noise(0.04, 0.025, 1800, 3400, 0.22); // tail squelch
  }

  /** Heavy explosion with a low rumble tail. `vol` (0..1) scales with distance, `size` with blast radius. */
  explosion(vol = 1, size = 1): void {
    const v = Math.max(0, Math.min(1, vol));
    if (v <= 0.02) return;
    const tail = Math.min(1.6, Math.max(0.6, size));
    this.noise(0.04, 0.3 * v, 1500, 6000); // initial crack
    this.noise(0.55, 0.38 * v, 70, 900); // body of the blast
    this.tone(58, 0.45, "sawtooth", 0.11 * v, -20);
    this.tone(95, 0.18, "square", 0.04 * v, -50, 0.03); // debris / metal clank
    this.noise(0.25, 0.08 * v, 900, 3000, 0.12); // falling debris
    this.tone(40, 0.9 * tail, "sine", 0.16 * v, -8); // sub rumble
    this.noise(0.9 * tail, 0.12 * v, 30, 220, 0.08); // rolling tail
  }

  /** Incoming shell whistle: a falling tone lasting `duration` seconds. */
  mortarWhistle(duration: number, vol = 1): void {
    const v = Math.max(0, Math.min(1, vol));
    if (v <= 0.02 || duration <= 0.1) return;
    this.tone(1500, duration, "sine", 0.05 * v, -1000);
    this.tone(1520, duration, "triangle", 0.02 * v, -1020, 0.02);
  }

  footstep(sprint = false, crouch = false, surface: "concrete" | "metal" | "dirt" = "concrete"): void {
    const g = crouch ? 0.025 : sprint ? 0.07 : 0.05;
    if (surface === "metal") {
      // Hollow ring over a short click.
      this.noise(0.04, g * 0.8, 900, 4200);
      this.tone(sprint ? 330 : 280, 0.09, "triangle", g * 0.55, -60);
      return;
    }
    if (surface === "dirt") {
      // Soft, low, longer scuff.
      this.noise(0.09, g * 1.1, 80, 380);
      this.tone(sprint ? 70 : 60, 0.06, "sine", g * 0.5, -15);
      return;
    }
    this.noise(0.05, g, 120, 520);
    this.tone(sprint ? 95 : 80, 0.05, "sine", g * 0.7, -25);
  }

  hit(): void {
    this.tone(880, 0.05, "square", 0.04);
  }

  headshot(): void {
    this.tone(1560, 0.07, "triangle", 0.07);
    this.tone(2100, 0.1, "sine", 0.05, 0, 0.035);
  }

  killConfirm(): void {
    this.tone(660, 0.07, "square", 0.04);
    this.tone(990, 0.1, "square", 0.04, 0, 0.06);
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

  baseLost(): void {
    this.tone(523, 0.16, "sawtooth", 0.05);
    this.tone(392, 0.2, "sawtooth", 0.05, 0, 0.14);
    this.tone(294, 0.3, "sawtooth", 0.05, 0, 0.3);
  }

  streak(): void {
    this.tone(440, 0.09, "triangle", 0.05);
    this.tone(660, 0.09, "triangle", 0.05, 0, 0.09);
    this.tone(880, 0.18, "triangle", 0.05, 0, 0.18);
  }

  uavPing(): void {
    this.tone(1200, 0.5, "sine", 0.04, -700);
    this.tone(900, 0.5, "sine", 0.03, -500, 0.25);
  }

  ui(): void {
    this.tone(480, 0.05, "triangle", 0.03);
  }

  hurt(): void {
    this.tone(140, 0.1, "sawtooth", 0.04, -40);
  }
}
