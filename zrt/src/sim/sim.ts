/**
 * The mission simulation: player, squad bots, helicopters, doors/barricades, shooting, scoring.
 * Pure TypeScript (no three.js) so the rules can be unit tested in node.
 */
import {
  BARRICADE_HOLD_SECONDS,
  CIV_SPEED,
  DEFAULT_POPULATION,
  MAX_ACTORS,
  PLAYER_MAX_HP,
  PLAYER_SPEED,
  RULES,
  ZOMBIE_REACH,
  infectedPercent,
  markerVisible,
  missionResult,
  reinforcementsFor,
  type Difficulty,
  type MissionResult,
} from "../config";
import { generateMap } from "../map/gen";
import type { MapData } from "../map/types";
import { World } from "../map/world";
import { mulberry32 } from "../rng";
import { Crowd, KIND_CIV, KIND_ZOMBIE, type Human, type SimEvent } from "./crowd";
import { Nav } from "./nav";

export interface Controls {
  /** Stick: +x right, +z forward, each -1..1. */
  mx: number;
  mz: number;
  jump: boolean;
  fire: boolean;
  barricade: boolean;
}

export interface PlayerState extends Human {
  yaw: number;
  pitch: number;
  vy: number;
  hp: number;
  grounded: boolean;
  fireCd: number;
  speed: number;
  phase: number;
}

export interface Bot extends Human {
  slot: number;
  hp: number;
  yaw: number;
  speed: number;
  phase: number;
  fireCd: number;
  thinkT: number;
  goalT: number;
  /** Rope stage: bot slides down from the helicopter before it can act. */
  roping: boolean;
}

export interface Heli {
  x: number;
  y: number;
  z: number;
  yaw: number;
  stage: "in" | "drop" | "out";
  tx: number;
  ty: number;
  tz: number;
  ox: number;
  oz: number;
  timer: number;
  bot: Bot;
  groundY: number;
}

export interface SimOptions {
  difficulty: Difficulty;
  population?: number;
  seed?: number;
  /** Pass a prebuilt map to skip regeneration (the map is shared, doors are reset). */
  map?: MapData;
}

export type Phase = "playing" | "won" | "lost";

export const EYE = 1.6;
const PLAYER_R = 0.4;
const PATIENT_ZERO_DELAY = 2.5;
const RIFLE_DAMAGE = 34;

export class Sim {
  readonly map: MapData;
  readonly world: World;
  readonly nav: Nav;
  readonly crowd: Crowd;
  readonly difficulty: Difficulty;
  readonly population: number;
  player: PlayerState;
  bots: Bot[] = [];
  helis: Heli[] = [];
  time = 0;
  phase: Phase = "playing";
  result: MissionResult | null = null;
  patientZeroSpawned = false;
  reinforcementsCalled = 0;
  barricadeDoor = -1;
  barricadeProgress = 0;
  lossReason = "";
  events: SimEvent[] = [];
  private rnd: () => number;
  private out = { x: 0, z: 0 };

  constructor(opts: SimOptions) {
    this.difficulty = opts.difficulty;
    this.population = Math.max(0, Math.min(MAX_ACTORS - 8, opts.population ?? DEFAULT_POPULATION));
    const seed = opts.seed ?? 1;
    this.rnd = mulberry32(seed * 7919 + 13);
    this.map = opts.map ?? generateMap();
    for (const d of this.map.doors) {
      d.openT = 0;
      d.openTarget = 0;
      d.barricadeHp = 0;
      d.barricadeProgress = 0;
      d.shutHp = 0;
      d.lastUse = -99;
    }
    this.world = new World(this.map);
    this.nav = new Nav(this.world);
    this.crowd = new Crowd(this.world, this.nav, this.difficulty, MAX_ACTORS, seed);
    this.crowd.hooks.bite = (target, zombie) => this.onBite(target, zombie);
    const sp = this.map.playerSpawn;
    this.player = {
      x: sp.x,
      y: 0,
      z: sp.z,
      yaw: 0,
      pitch: 0,
      vy: 0,
      hp: PLAYER_MAX_HP,
      alive: true,
      grounded: true,
      fireCd: 0,
      speed: 0,
      phase: 0,
    };
    this.crowd.spawnCivilians(this.population);
  }

  // ------------------------------------------------------------ derived stats

  get infectedPct(): number {
    return infectedPercent(this.crowd.everInfected, this.population);
  }
  get zombies(): number {
    return this.crowd.zombies;
  }
  get civilians(): number {
    return this.crowd.civAlive;
  }
  get squadAlive(): number {
    return this.bots.filter((b) => b.alive || b.roping).length;
  }

  drainEvents(): SimEvent[] {
    const e = this.crowd.events.concat(this.events);
    this.crowd.events = [];
    this.events = [];
    return e;
  }

  /** Zombies that should currently carry a red ping, given the difficulty. */
  pingedZombies(): number[] {
    const out: number[] = [];
    const c = this.crowd;
    if (RULES[this.difficulty].markers === "none") return out;
    for (let i = 0; i < c.count; i++) {
      if (c.kind[i] !== KIND_ZOMBIE) continue;
      const d = Math.hypot(c.x[i] - this.player.x, c.z[i] - this.player.z);
      if (markerVisible(this.difficulty, d, this.map.size)) out.push(i);
    }
    return out;
  }

  // ------------------------------------------------------------ main update

  update(dt: number, ctl: Controls): void {
    if (this.phase !== "playing") return;
    dt = Math.min(dt, 0.05);
    this.time += dt;
    this.updatePlayer(dt, ctl);
    this.world.updateDoors(dt, this.time);
    if (!this.patientZeroSpawned && this.time >= PATIENT_ZERO_DELAY) {
      this.patientZeroSpawned = this.crowd.spawnPatientZero(this.player.x, this.player.z) >= 0 || this.population === 0;
    }
    this.crowd.update(dt, this.time, this.player, this.bots);
    this.updateBots(dt);
    this.updateReinforcements();
    this.updateHelis(dt);
    if (this.player.hp <= 0 || !this.player.alive) this.finish(false);
    else if (this.patientZeroSpawned && this.crowd.zombies === 0) this.finish(true);
  }

  private finish(survived: boolean): void {
    this.phase = survived ? "won" : "lost";
    this.result = missionResult(survived, this.population, this.crowd.everInfected, this.crowd.civKilled, this.time);
  }

  /** Test/debug helper: end the mission with the current numbers. */
  forceFinish(survived: boolean): MissionResult {
    this.finish(survived);
    return this.result!;
  }

  // ------------------------------------------------------------ player

  private updatePlayer(dt: number, ctl: Controls): void {
    const p = this.player;
    if (!p.alive) return;
    const sy = Math.sin(p.yaw);
    const cy = Math.cos(p.yaw);
    // yaw 0 faces -z; forward = (-sin, -cos).
    const len = Math.min(1, Math.hypot(ctl.mx, ctl.mz));
    let wx = 0;
    let wz = 0;
    if (len > 0.01) {
      const nx = ctl.mx / Math.hypot(ctl.mx, ctl.mz);
      const nz = ctl.mz / Math.hypot(ctl.mx, ctl.mz);
      wx = (nx * cy - nz * sy) * PLAYER_SPEED * len;
      wz = (-nx * sy - nz * cy) * PLAYER_SPEED * len;
    }
    this.world.moveCircle(p.x, p.z, p.y, wx * dt, wz * dt, PLAYER_R, this.out);
    p.x = Math.max(-199, Math.min(199, this.out.x));
    p.z = Math.max(-199, Math.min(199, this.out.z));
    p.speed = Math.hypot(wx, wz);
    p.phase += p.speed * dt * 1.6;
    const gy = this.world.groundY(p.x, p.z, p.y, 0.6);
    if (p.grounded) {
      if (gy >= p.y - 0.5) {
        p.y = gy;
        if (ctl.jump) {
          p.vy = 6.2;
          p.grounded = false;
        }
      } else p.grounded = false;
    }
    if (!p.grounded) {
      p.vy -= 20 * dt;
      p.y += p.vy * dt;
      if (p.y <= gy && p.vy <= 0) {
        p.y = gy;
        p.vy = 0;
        p.grounded = true;
      }
    }
    // Doors open for the player.
    let nearest = -1;
    let nd = 2.4;
    for (const di of this.world.doorsNear(p.x, p.z)) {
      const d = this.map.doors[di];
      if (Math.abs(d.y - p.y) > 1.4) continue;
      const dist = Math.hypot(d.x - p.x, d.z - p.z);
      if (dist < 1.7 && d.barricadeHp <= 0) {
        d.openTarget = 1;
        d.lastUse = this.time;
        d.shutHp = 0;
      }
      if (dist < nd && d.barricadeHp <= 0) {
        nd = dist;
        nearest = di;
      }
    }
    // Barricade: hold to build.
    if (ctl.barricade && nearest >= 0) {
      if (this.barricadeDoor !== nearest) {
        this.barricadeDoor = nearest;
        this.barricadeProgress = 0;
      }
      this.barricadeProgress += dt / BARRICADE_HOLD_SECONDS;
      const d = this.map.doors[nearest];
      d.openTarget = 0;
      d.lastUse = this.time;
      d.barricadeProgress = this.barricadeProgress;
      if (this.barricadeProgress >= 1) {
        this.crowd.setBarricade(nearest);
        this.barricadeProgress = 0;
        this.barricadeDoor = -1;
      }
    } else {
      if (this.barricadeDoor >= 0) this.map.doors[this.barricadeDoor].barricadeProgress = 0;
      this.barricadeDoor = nearest >= 0 && !ctl.barricade ? nearest : -1;
      this.barricadeProgress = 0;
    }
    // Rifle.
    p.fireCd -= dt;
    if (ctl.fire && p.fireCd <= 0) {
      p.fireCd = 0.14;
      this.firePlayer();
    }
  }

  /** A door the player could barricade right now (for the HUD button), or -1. */
  get barricadeCandidate(): number {
    return this.barricadeDoor;
  }

  private firePlayer(): void {
    const p = this.player;
    const cp = Math.cos(p.pitch);
    const dx = -Math.sin(p.yaw) * cp;
    const dy = Math.sin(p.pitch);
    const dz = -Math.cos(p.yaw) * cp;
    this.shoot(p.x, p.y + EYE, p.z, dx, dy, dz, 0.012, true);
    this.events.push({ type: "shot", x: p.x, y: p.y + EYE, z: p.z });
    this.crowd.hearNoise(p.x, p.y, p.z, 38);
  }

  /** Fire one hitscan round. Returns the actor index hit (or -1). */
  shoot(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, spread: number, byPlayer: boolean): number {
    void byPlayer;
    const sx = dx + (this.rnd() - 0.5) * spread * 2;
    const sy = dy + (this.rnd() - 0.5) * spread * 2;
    const sz = dz + (this.rnd() - 0.5) * spread * 2;
    const l = Math.hypot(sx, sy, sz);
    const hit = this.crowd.raycast(ox, oy, oz, sx / l, sy / l, sz / l, 70);
    if (hit) {
      this.crowd.damage(hit.index, RIFLE_DAMAGE);
      return hit.index;
    }
    return -1;
  }

  private onBite(target: number, zombie: number): void {
    const dmg = RULES[this.difficulty].zombieDamage;
    void zombie;
    if (target === -1) {
      if (!this.player.alive) return;
      if (dmg === Infinity) {
        this.player.hp = 0;
        this.player.alive = false;
        this.lossReason = "You were bitten and turned.";
      } else {
        this.player.hp -= dmg;
        if (this.player.hp <= 0) {
          this.player.alive = false;
          this.lossReason = "You were overwhelmed.";
        }
      }
      return;
    }
    const bot = this.bots[-2 - target];
    if (!bot || !bot.alive) return;
    if (dmg === Infinity) {
      bot.alive = false;
      this.crowd.removeBot(bot.slot);
      // The bitten bot turns on the spot.
      const zi = this.crowd.spawnZombieAt(bot.x, bot.y, bot.z);
      void zi;
    } else {
      bot.hp -= dmg;
      if (bot.hp <= 0) {
        bot.alive = false;
        this.crowd.removeBot(bot.slot);
      }
    }
  }

  // ------------------------------------------------------------ reinforcements

  /** Bots called so far (one per 20% of the population infected, max 4). */
  get reinforcementsDue(): number {
    return reinforcementsFor(this.infectedPct);
  }

  private updateReinforcements(): void {
    while (this.reinforcementsCalled < this.reinforcementsDue) {
      this.reinforcementsCalled++;
      this.callHelicopter();
    }
  }

  /** Where a bot should be dropped: beside the player outside, or on the roof of the building the player is in. */
  dropPoint(): { x: number; y: number; z: number; roof: boolean } {
    const p = this.player;
    const b = this.world.buildingAt(p.x, p.z);
    if (b && p.y < b.floors * b.levelHeight - 0.5) {
      return { x: b.ropePoint.x, y: b.floors * b.levelHeight, z: b.ropePoint.z, roof: true };
    }
    for (let t = 0; t < 40; t++) {
      const a = this.rnd() * Math.PI * 2;
      const r = 7 + this.rnd() * 8;
      const x = p.x + Math.cos(a) * r;
      const z = p.z + Math.sin(a) * r;
      if (!this.world.inBounds(x, z) || this.world.buildingAt(x, z) || this.world.hits(x, z, p.y, 0.6)) continue;
      return { x, y: this.world.groundY(x, z, p.y, 0.6), z, roof: false };
    }
    return { x: p.x + 3, y: p.y, z: p.z, roof: false };
  }

  private callHelicopter(): void {
    const d = this.dropPoint();
    const edge = Math.floor(this.rnd() * 4);
    const ox = edge === 0 ? -260 : edge === 1 ? 260 : (this.rnd() - 0.5) * 400;
    const oz = edge === 2 ? -260 : edge === 3 ? 260 : (this.rnd() - 0.5) * 400;
    const hover = d.y + 14;
    const slot = this.crowd.addBot(d.x, d.y, d.z);
    const bot: Bot = {
      slot,
      x: d.x,
      y: hover,
      z: d.z,
      alive: false,
      hp: 100,
      yaw: 0,
      speed: 0,
      phase: 0,
      fireCd: 0,
      thinkT: 0,
      goalT: 0,
      roping: true,
    };
    this.bots.push(bot);
    this.helis.push({
      x: ox,
      y: hover + 10,
      z: oz,
      yaw: 0,
      stage: "in",
      tx: d.x,
      ty: hover,
      tz: d.z,
      ox: -ox,
      oz: -oz,
      timer: 0,
      bot,
      groundY: d.y,
    });
  }

  private updateHelis(dt: number): void {
    for (const h of this.helis) {
      if (h.stage === "in") {
        const dx = h.tx - h.x;
        const dz = h.tz - h.z;
        const dy = h.ty - h.y;
        const d = Math.hypot(dx, dz);
        const s = Math.min(d, 45 * dt);
        if (d > 0.01) {
          h.x += (dx / d) * s;
          h.z += (dz / d) * s;
          h.yaw = Math.atan2(dx, dz);
        }
        h.y += Math.max(-8 * dt, Math.min(8 * dt, dy));
        if (d < 1.5) {
          h.stage = "drop";
          h.timer = 0;
        }
      } else if (h.stage === "drop") {
        h.timer += dt;
        // Fast-rope: the bot slides down in ~2.2 s.
        const t = Math.min(1, h.timer / 2.2);
        h.bot.x = h.tx;
        h.bot.z = h.tz;
        h.bot.y = h.ty + (h.groundY - h.ty) * t;
        if (t >= 1) {
          h.bot.y = h.groundY;
          h.bot.roping = false;
          h.bot.alive = true;
          const c = this.crowd;
          c.x[h.bot.slot] = h.bot.x;
          c.y[h.bot.slot] = h.bot.y;
          c.z[h.bot.slot] = h.bot.z;
          c.lastNode[h.bot.slot] = this.nav.nearestNode(h.bot.x, h.bot.y, h.bot.z);
          h.stage = "out";
          h.timer = 0;
        }
      } else {
        h.timer += dt;
        const dx = h.ox - h.x;
        const dz = h.oz - h.z;
        const d = Math.hypot(dx, dz) || 1;
        h.x += (dx / d) * 50 * dt;
        h.z += (dz / d) * 50 * dt;
        h.y += 4 * dt;
        h.yaw = Math.atan2(dx, dz);
      }
    }
    this.helis = this.helis.filter((h) => !(h.stage === "out" && h.timer > 8));
  }

  // ------------------------------------------------------------ squad AI

  private updateBots(dt: number): void {
    const c = this.crowd;
    for (const b of this.bots) {
      if (!b.alive) continue;
      const i = b.slot;
      b.fireCd -= dt;
      b.thinkT -= dt;
      b.goalT -= dt;
      this.botAct(b, dt);
      b.x = c.x[i];
      b.y = c.y[i];
      b.z = c.z[i];
      b.yaw = c.yaw[i];
      b.speed = c.speed[i];
      b.phase = c.phase[i];
    }
  }

  private botAct(b: Bot, dt: number): void {
    const c = this.crowd;
    const i = b.slot;
    const mode = RULES[this.difficulty].squad;
    const p = this.player;
    const bx = c.x[i];
    const by = c.y[i];
    const bz = c.z[i];
    const dPlayer = Math.hypot(p.x - bx, p.z - bz);
    // Pick a target: nearest visible zombie, ranked by the squad's doctrine.
    let tgt = -1;
    let best = Infinity;
    for (let j = 0; j < c.count; j++) {
      if (c.kind[j] !== KIND_ZOMBIE) continue;
      const d = Math.hypot(c.x[j] - bx, c.z[j] - bz);
      if (d > 28 || Math.abs(c.y[j] - by) > 2.5) continue;
      let score = d;
      if (mode === "tactical") {
        const civ = c.nearest(KIND_CIV, c.x[j], c.y[j], c.z[j], 12);
        score = (civ >= 0 ? Math.hypot(c.x[civ] - c.x[j], c.z[civ] - c.z[j]) : 20) + d * 0.1;
      } else if (mode === "elite") {
        // Cover: whoever is closest to a teammate (or a civilian) is the priority.
        let threat = Math.hypot(c.x[j] - p.x, c.z[j] - p.z);
        for (const o of this.bots) if (o !== b && o.alive) threat = Math.min(threat, Math.hypot(c.x[j] - o.x, c.z[j] - o.z));
        const civ = c.nearest(KIND_CIV, c.x[j], c.y[j], c.z[j], 8);
        score = threat + d * 0.2 - (civ >= 0 ? 6 : 0);
      }
      if (score < best && this.world.los(bx, by + 1.5, bz, c.x[j], c.y[j] + 1.5, c.z[j])) {
        best = score;
        tgt = j;
      }
    }
    const aimed = tgt >= 0;
    if (aimed) {
      const tx = c.x[tgt];
      const ty = c.y[tgt] + 1.1;
      const tz = c.z[tgt];
      c.yaw[i] = Math.atan2(tx - bx, tz - bz);
      const dx = tx - bx;
      const dy = ty - (by + 1.5);
      const dz = tz - bz;
      const l = Math.hypot(dx, dy, dz);
      if (b.fireCd <= 0) {
        let ok = true;
        if (mode !== "follow") {
          // Never fire through a civilian.
          const hit = c.raycast(bx, by + 1.5, bz, dx / l, dy / l, dz / l, l + 0.5);
          ok = !!hit && hit.index === tgt;
        }
        if (ok) {
          b.fireCd = 0.4;
          const spread = mode === "follow" ? 0.05 : mode === "tactical" ? 0.03 : 0.015;
          this.shoot(bx, by + 1.5, bz, dx / l, dy / l, dz / l, spread, false);
          this.events.push({ type: "shot", x: bx, y: by + 1.5, z: bz });
          this.crowd.hearNoise(bx, by, bz, 30);
        }
      }
    }
    // Movement.
    const speed = CIV_SPEED * 2.0;
    let gx = p.x;
    let gz = p.z;
    let hold = false;
    const nearZ = c.nearest(KIND_ZOMBIE, bx, by, bz, 8);
    if (mode === "follow") {
      hold = dPlayer < 4;
    } else {
      if (nearZ >= 0) {
        // Keep distance: back off away from the closest zombie, preferring open ground (never cornered on Hard).
        let ax = bx - c.x[nearZ];
        let az = bz - c.z[nearZ];
        const al = Math.hypot(ax, az) || 1;
        ax /= al;
        az /= al;
        if (mode === "elite") {
          let bestDir = 0;
          let bestScore = -Infinity;
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2;
            const dx = Math.cos(a);
            const dz = Math.sin(a);
            const open = this.world.rayDistance(bx, by + 0.8, bz, dx, 0, dz, 10);
            const away = dx * ax + dz * az;
            const sc = open * 0.5 + away * 8;
            if (sc > bestScore) {
              bestScore = sc;
              bestDir = a;
            }
          }
          ax = Math.cos(bestDir);
          az = Math.sin(bestDir);
        }
        gx = bx + ax * 6;
        gz = bz + az * 6;
        c.moveDirect(i, dt, speed, gx, gz, false);
        return;
      }
      hold = dPlayer < 7;
      if (mode === "elite") {
        // Spacing from the player and other bots.
        let sx = 0;
        let sz = 0;
        const others: Human[] = [p, ...this.bots.filter((o) => o !== b && o.alive)];
        for (const o of others) {
          const dx = bx - o.x;
          const dz = bz - o.z;
          const d = Math.hypot(dx, dz);
          if (d < 4.5 && d > 0.01) {
            sx += (dx / d) * (4.5 - d);
            sz += (dz / d) * (4.5 - d);
          }
        }
        if (sx || sz) {
          c.moveDirect(i, dt, speed * 0.6, bx + sx, bz + sz, false);
          return;
        }
        // Escort: stay near survivors close to the player when there are any.
        const civ = c.nearest(KIND_CIV, p.x, p.y, p.z, 25);
        if (civ >= 0 && !aimed) {
          gx = c.x[civ];
          gz = c.z[civ];
          hold = Math.hypot(gx - bx, gz - bz) < 5;
        }
      }
    }
    if (hold) {
      c.speed[i] = 0;
      return;
    }
    // Walk to the goal: directly when in line of sight on the same level, otherwise via the nav graph.
    const dGoal = Math.hypot(gx - bx, gz - bz);
    const sameLevel = Math.abs(p.y - by) < 1.8;
    if (sameLevel && dGoal < 30 && this.world.los(bx, by + 1, bz, gx, by + 1, gz)) {
      c.clearPath(i);
      c.moveDirect(i, dt, speed, gx, gz, false);
      if (c.stuck[i] > 0.5) this.botRepath(b, gx, p.y, gz);
    } else {
      if (!c.path[i] && c.reqDest[i] < 0 && b.goalT <= 0) {
        b.goalT = 1.2;
        this.botRepath(b, gx, p.y, gz);
      }
      if (c.path[i]) {
        const r = c.moveAlongPath(i, dt, speed, true, false);
        if (r === "arrived" || r === "blocked") c.clearPath(i);
      } else c.speed[i] = 0;
    }
  }

  private botRepath(b: Bot, x: number, y: number, z: number): void {
    this.crowd.requestPath(b.slot, this.nav.nearestNode(x, y, z));
    b.goalT = 1.2;
  }

  // ------------------------------------------------------------ debug helpers

  /** Nearest zombie to the player (for HUD hints / tests). */
  nearestZombieDistance(): number {
    const c = this.crowd;
    let best = Infinity;
    for (let i = 0; i < c.count; i++) {
      if (c.kind[i] !== KIND_ZOMBIE) continue;
      best = Math.min(best, Math.hypot(c.x[i] - this.player.x, c.z[i] - this.player.z));
    }
    return best;
  }

  /** Max bite reach, exported for the renderer's attack animation. */
  static readonly REACH = ZOMBIE_REACH;
}
