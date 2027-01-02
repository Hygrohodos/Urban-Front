/**
 * The mission simulation: player, squad bots, helicopters, doors/barricades, shooting, scoring.
 * Pure TypeScript (no three.js) so the rules can be unit tested in node.
 */
import {
  BARRICADE_HOLD_SECONDS,
  UNBARRICADE_HOLD_SECONDS,
  CIV_SPEED,
  DEFAULT_POPULATION,
  MAX_ACTORS,
  PLAYER_MAX_HP,
  PLAYER_SPEED,
  MINIGUN_DROP_PCT,
  NUKE_ARM_RANGE,
  NUKE_ARM_SECONDS,
  NUKE_COUNTDOWN,
  NUKE_DROP_PCT,
  NUKE_DENSITY_RADIUS,
  NUKE_TARGET_PCT,
  NUKE_TOLERANCE_PCT,
  HEAD_HEIGHT,
  RULES,
  ZOMBIE_REACH,
  infectedPercent,
  markerVisible,
  missionResult,
  reinforcementsFor,
  type Difficulty,
  type MissionResult,
  POWER_CUT_ZOMBIES,
} from "../config";
import { generateMap } from "../map/gen";
import type { MapData } from "../map/types";
import { World } from "../map/world";
import { mulberry32 } from "../rng";
import { WEAPONS } from "../../../src/data";
import type { WeaponId } from "../../../src/types";
import { Crowd, KIND_CIV, KIND_ZOMBIE, type Human, type SimEvent } from "./crowd";
import {
  GRAVITY,
  NADE_BLAST,
  NADE_CENTER_DAMAGE,
  NADE_EDGE_DAMAGE,
  NADE_KILL_RADIUS,
  NADE_DAMAGE,
  NADE_FUSE_MIN,
  NADE_FUSE_SPAN,
  NADE_LIFT,
  NADE_PITCH_LIFT,
  NADE_THROW,
  MINIGUN_SPEED_MULT,
  crateRefill,
  endMinigun,
  equipMinigun,
  hasMinigun,
  currentWeapon,
  makeGear,
  resupply,
  startReload,
  switchWeapon,
  tickGear,
  type Gear,
} from "./gear";
import { Nav } from "./nav";

export interface Controls {
  /** Stick: +x right, +z forward, each -1..1. */
  mx: number;
  mz: number;
  jump: boolean;
  fire: boolean;
  /** Auto-fire (Urban Front): shoot by itself while the crosshair is on a zombie in range with a clear line. */
  autoFire?: boolean;
  barricade: boolean;
  /** Held: arm the nuclear device (within NUKE_ARM_RANGE of it for NUKE_ARM_SECONDS). */
  arm?: boolean;
  /** Edge-triggered (true for one update): reload, cycle weapon, throw a grenade. */
  reload?: boolean;
  swap?: boolean;
  grenade?: boolean;
  /** Held: aim down sights, crouch (Urban Front's 0.55x crouch multiplier). */
  ads?: boolean;
  crouch?: boolean;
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
  crouch: boolean;
  /** Smoothed stick vector (Urban Front eases velocity instead of snapping it). */
  mvx: number;
  mvz: number;
}

export interface MinigunDrop {
  x: number;
  /** Current height (parachute descent); `groundY` is where it lands. */
  y: number;
  z: number;
  groundY: number;
  landed: boolean;
  taken: boolean;
  roof: boolean;
}

/** The 70%-infected nuclear device, lowered by helicopter onto a tall roof. */
export interface NukeDevice {
  x: number;
  /** Current height (hangs under the helicopter until it is set down on the roof). */
  y: number;
  z: number;
  roofY: number;
  building: number;
  landed: boolean;
  /** 0..1 progress of the ARM hold. */
  armProgress: number;
  armed: boolean;
  /** Seconds left once armed. */
  countdown: number;
  detonated: boolean;
}

/** Seconds the helicopter takes to lower the device to the roof. */
const NUKE_LOWER_S = 4;

/** Parachute descent speed (m/s) and start height above the landing spot. */
const DROP_FALL = 7;
const DROP_HEIGHT = 40;

export interface LiveGrenade {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  fuse: number;
}

/** Urban Front's ground/air acceleration constants (src/game.ts). */
const ACCEL_GROUND = 13;
const DECEL_GROUND = 17;
const ACCEL_AIR = 3.2;
const CROUCH_MULT = 0.55;
const JUMP_SPEED = Math.sqrt(2 * 24 * 2);
const CRATE_RESPAWN = 60;
const CRATE_REACH = 1.6;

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
  /** "nuke": the nuclear-device helicopter (carries no squad bot). */
  cargo?: "nuke";
  tx: number;
  ty: number;
  tz: number;
  ox: number;
  oz: number;
  timer: number;
  bot: Bot | null;
  groundY: number;
}

export interface SimOptions {
  difficulty: Difficulty;
  population?: number;
  seed?: number;
  /** Pass a prebuilt map to skip regeneration (the map is shared, doors are reset). */
  map?: MapData;
  /** Test hook: zombies cannot see or bite the player, so a passive-player run measures the outbreak alone. */
  ghostPlayer?: boolean;
  /** Weapons the player spawns with (Armory loadout). Defaults to rifle, shotgun, sidearm. */
  loadout?: WeaponId[];
  /** Night mission (Downtown): most civilians start indoors, zombies search buildings, power can be cut. */
  night?: boolean;
}

/** Stand-in for the player when `ghostPlayer` is set: never a valid target. */
const GHOST: Human = { x: 0, y: -100, z: 0, alive: false };

export type Phase = "playing" | "won" | "lost";

export const EYE = 1.6;
export const EYE_CROUCH = 1.15;
const PLAYER_R = 0.4;
const PATIENT_ZERO_DELAY = 2.5;
/** Squad bots shoot the service rifle, same damage as the player's. */
const BOT_DAMAGE = WEAPONS.rifle.damage;

export class Sim {
  readonly map: MapData;
  readonly world: World;
  readonly nav: Nav;
  readonly crowd: Crowd;
  readonly difficulty: Difficulty;
  readonly population: number;
  readonly ghostPlayer: boolean;
  readonly night: boolean;
  /** Per building id: true once 10+ zombies were inside it at once (its lights stay off for the mission). */
  powerOut: boolean[] = [];
  private powerT = 0;
  private perBuilding: number[] = [];
  player: PlayerState;
  gear: Gear = makeGear();
  grenades: LiveGrenade[] = [];
  /** 0..1 aim-down-sights blend. */
  ads = 0;
  /** Sim time each ammo crate was last emptied (-Infinity = full). */
  crateTaken: number[] = [];
  bots: Bot[] = [];
  helis: Heli[] = [];
  time = 0;
  phase: Phase = "playing";
  result: MissionResult | null = null;
  patientZeroSpawned = false;
  reinforcementsCalled = 0;
  /** The 50%-infected minigun supply crate: set once per mission, null until then; `taken` once picked up. */
  minigunDrop: MinigunDrop | null = null;
  /** The nuke finale device: set once per mission when infection first reaches NUKE_DROP_PCT. */
  nuke: NukeDevice | null = null;
  /** Zombies killed by the player (guns and grenades) and by squad bots. */
  killsPlayer = 0;
  killsSquad = 0;
  /** True when the mission ended because the armed device went off. */
  detonated = false;
  /** Nearest door in reach (-1 = none) and whether holding BAR there would build or remove a barricade. */
  barricadeDoor = -1;
  barricadeMode: "build" | "remove" | null = null;
  /** 0..1 progress of the current hold (build takes 2.2 s, removal 1 s). */
  barricadeProgress = 0;
  private barricadeLatch = false;
  lossReason = "";
  events: SimEvent[] = [];
  private rnd: () => number;
  /** Separate stream so the drop never disturbs the shared combat/reinforcement random sequence. */
  private dropRnd: () => number;
  private out = { x: 0, z: 0 };

  constructor(opts: SimOptions) {
    this.difficulty = opts.difficulty;
    this.ghostPlayer = !!opts.ghostPlayer;
    this.night = !!opts.night;
    if (opts.loadout?.length) this.gear = makeGear(opts.loadout);
    this.population = Math.max(0, Math.min(MAX_ACTORS - 8, opts.population ?? DEFAULT_POPULATION));
    const seed = opts.seed ?? 1;
    this.rnd = mulberry32(seed * 7919 + 13);
    this.dropRnd = mulberry32(seed * 104729 + 7);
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
    this.crowd.night = this.night;
    this.powerOut = this.map.buildings.map(() => false);
    this.perBuilding = this.map.buildings.map(() => 0);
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
      crouch: false,
      mvx: 0,
      mvz: 0,
    };
    this.crateTaken = this.map.ammoCrates.map(() => -Infinity);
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
    this.crowd.update(dt, this.time, this.ghostPlayer ? GHOST : this.player, this.bots);
    this.updateBots(dt);
    this.updateReinforcements();
    this.updateMinigunDrop(dt);
    this.updateHelis(dt);
    this.updateNuke(dt, ctl);
    this.updatePower(dt);
    if (this.player.hp <= 0 || !this.player.alive) this.finish(false);
    else if (this.detonated) this.finish(true);
    else if (this.patientZeroSpawned && this.crowd.zombies === 0) this.finish(true);
  }

  /**
   * Power cuts: a building with POWER_CUT_ZOMBIES or more zombies inside at once loses power for the rest of the
   * mission. Civilians inside scream and flee or hide. Checked twice a second, O(zombies).
   */
  private updatePower(dt: number): void {
    this.powerT -= dt;
    if (this.powerT > 0 || this.crowd.zombies < POWER_CUT_ZOMBIES) return;
    this.powerT = 0.5;
    const counts = this.crowd.zombiesPerBuilding(this.perBuilding);
    for (let id = 0; id < counts.length; id++) {
      if (this.powerOut[id] || counts[id] < POWER_CUT_ZOMBIES) continue;
      this.powerOut[id] = true;
      this.cutPower(id);
    }
  }

  /** Cut a building's power now (also the test hook). */
  cutPower(id: number): void {
    this.powerOut[id] = true;
    const b = this.map.buildings[id];
    this.events.push({ type: "powercut", x: (b.x0 + b.x1) / 2, y: 0, z: (b.z0 + b.z1) / 2 });
    this.crowd.panicBuilding(id);
  }

  private finish(survived: boolean): void {
    this.phase = survived ? "won" : "lost";
    endMinigun(this.gear);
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
    const mini = hasMinigun(this.gear);
    p.crouch = !!ctl.crouch && !mini; // Urban Front: no crouching with the minigun
    this.ads += ((ctl.ads ? 1 : 0) - this.ads) * Math.min(1, 12 * dt);
    // Urban Front eases the input vector instead of snapping velocity.
    const inLen = Math.hypot(ctl.mx, ctl.mz);
    const tx = inLen > 1 ? ctl.mx / inLen : ctl.mx;
    const tz = inLen > 1 ? ctl.mz / inLen : ctl.mz;
    const want = Math.hypot(tx, tz);
    const have = Math.hypot(p.mvx, p.mvz);
    const rate = !p.grounded ? ACCEL_AIR : want > have ? ACCEL_GROUND : DECEL_GROUND;
    const k = Math.min(1, rate * dt);
    p.mvx += (tx - p.mvx) * k;
    p.mvz += (tz - p.mvz) * k;
    if (Math.hypot(p.mvx, p.mvz) < 0.01 && want < 0.01) p.mvx = p.mvz = 0;
    const pace = PLAYER_SPEED *(p.crouch ? CROUCH_MULT : 1) * (p.grounded ? 1 : 0.92) * (mini ? MINIGUN_SPEED_MULT : 1);
    // yaw 0 faces -z; forward = (-sin, -cos).
    const wx = (p.mvx * cy - p.mvz * sy) * pace;
    const wz = (-p.mvx * sy - p.mvz * cy) * pace;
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
          p.vy = JUMP_SPEED;
          p.grounded = false;
        }
      } else p.grounded = false;
    }
    if (!p.grounded) {
      p.vy -= GRAVITY * dt;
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
      if (dist < nd) {
        nd = dist;
        nearest = di;
      }
    }
    // Barricade: hold BAR to build one on the nearest door, or (if it is already barricaded) to take it down again.
    if (!ctl.barricade) this.barricadeLatch = false;
    const mode: "build" | "remove" | null = nearest < 0 ? null : this.map.doors[nearest].barricadeHp > 0 ? "remove" : "build";
    if (this.barricadeDoor >= 0 && (this.barricadeDoor !== nearest || this.barricadeMode !== mode)) {
      // Walked away or the door changed state: drop unfinished build progress.
      const old = this.map.doors[this.barricadeDoor];
      if (old.barricadeHp <= 0) old.barricadeProgress = 0;
      this.barricadeProgress = 0;
    }
    this.barricadeDoor = nearest;
    this.barricadeMode = mode;
    if (ctl.barricade && mode && !this.barricadeLatch) {
      const d = this.map.doors[nearest];
      this.barricadeProgress += dt / (mode === "build" ? BARRICADE_HOLD_SECONDS : UNBARRICADE_HOLD_SECONDS);
      if (mode === "build") {
        d.openTarget = 0;
        d.lastUse = this.time;
        d.barricadeProgress = this.barricadeProgress;
      }
      if (this.barricadeProgress >= 1) {
        if (mode === "build") this.crowd.setBarricade(nearest);
        else {
          d.barricadeHp = 0;
          d.barricadeProgress = 0;
          d.lastUse = this.time;
        }
        this.barricadeProgress = 0;
        // Make the player release BAR before the next press does the opposite.
        this.barricadeLatch = true;
      }
    } else {
      this.barricadeProgress = 0;
    }
    this.updateWeapons(dt, ctl);
    this.updateCrates();
  }

  /** Urban Front's weapon rules: magazines, reloads, rate of fire, burst, damage, spread, switching and grenades. */
  private updateWeapons(dt: number, ctl: Controls): void {
    const g = this.gear;
    const p = this.player;
    if (ctl.swap && !hasMinigun(g)) switchWeapon(g);
    if (ctl.reload && startReload(g)) this.events.push({ type: "reload", x: p.x, y: p.y, z: p.z });
    const t = tickGear(g, dt, !!ctl.fire || (!!ctl.autoFire && this.autoFireTarget()));
    p.fireCd = g.cooldown;
    if (t.dry) this.events.push({ type: "dry", x: p.x, y: p.y, z: p.z });
    if (t.reloaded) this.events.push({ type: "reload", x: p.x, y: p.y, z: p.z });
    if (t.shots > 0) this.firePlayer();
    // Belt spent (or the dry-fire click on an empty belt): the Armory loadout comes back.
    if (hasMinigun(g) && currentWeapon(g).mag <= 0) {
      endMinigun(g);
      this.events.push({ type: "minigun-empty", x: p.x, y: p.y, z: p.z });
    }
    if (ctl.grenade) this.throwGrenade();
    this.updateGrenades(dt);
  }

  /** True when a zombie (never a civilian or squad bot) is under the crosshair, in range, in line of sight, and the gun can fire. */
  autoFireTarget(): boolean {
    const p = this.player;
    if (!p.alive || this.gear.reload > 0) return false;
    const w = currentWeapon(this.gear);
    if (w.mag <= 0) return false;
    const def = WEAPONS[w.id];
    if (w.id === "sniper" && this.ads > 0.5) return false;
    const cp = Math.cos(p.pitch);
    const hit = this.crowd.raycast(p.x, p.y + this.eyeHeight(), p.z, -Math.sin(p.yaw) * cp, Math.sin(p.pitch), -Math.cos(p.yaw) * cp, def.range);
    return !!hit && this.crowd.kind[hit.index] === KIND_ZOMBIE;
  }

  private eyeHeight(): number {
    return this.player.crouch ? EYE_CROUCH : EYE;
  }

  throwGrenade(): boolean {
    const p = this.player;
    const g = this.gear;
    if (!p.alive || g.grenades <= 0) return false;
    g.grenades -= 1;
    const cp = Math.cos(p.pitch);
    const dx = -Math.sin(p.yaw) * cp;
    const dy = Math.sin(p.pitch);
    const dz = -Math.cos(p.yaw) * cp;
    this.grenades.push({
      x: p.x + dx * 0.7,
      y: p.y + 1.35,
      z: p.z + dz * 0.7,
      vx: dx * NADE_THROW,
      vy: dy * NADE_PITCH_LIFT + NADE_LIFT,
      vz: dz * NADE_THROW,
      fuse: NADE_FUSE_MIN + this.rnd() * NADE_FUSE_SPAN,
    });
    this.events.push({ type: "throw", x: p.x, y: p.y, z: p.z });
    return true;
  }

  private updateGrenades(dt: number): void {
    const out = this.out;
    for (const n of this.grenades) {
      n.fuse -= dt;
      n.vy -= 18 * dt;
      // Horizontal: slide along walls, bounce off them.
      this.world.moveCircle(n.x, n.z, n.y, n.vx * dt, n.vz * dt, 0.19, out);
      if (Math.abs(out.x - n.x - n.vx * dt) > 1e-4) n.vx *= -0.4;
      if (Math.abs(out.z - n.z - n.vz * dt) > 1e-4) n.vz *= -0.4;
      n.x = out.x;
      n.z = out.z;
      n.y += n.vy * dt;
      const gy = this.world.groundY(n.x, n.z, n.y, 0.6) + 0.19;
      if (n.y <= gy) {
        n.y = gy;
        // Urban Front's ground bounce: vy flips at 0.42, horizontal speed x0.72 per bounce.
        n.vy = Math.abs(n.vy) * 0.42;
        if (n.vy < 0.8) n.vy = 0;
        n.vx *= 0.72;
        n.vz *= 0.72;
      }
    }
    for (const n of this.grenades) if (n.fuse <= 0) this.blast(n.x, n.y, n.z);
    this.grenades = this.grenades.filter((n) => n.fuse > 0);
  }

  /** Grenade blast: kills zombies (and any civilian caught in it, which counts as friendly fire). */
  blast(x: number, y: number, z: number): void {
    const c = this.crowd;
    this.events.push({ type: "blast", x, y, z });
    c.hearNoise(x, y, z, 45);
    const killedBefore = c.zombiesKilled;
    for (let i = 0; i < c.count; i++) {
      const k = c.kind[i];
      if (k !== KIND_ZOMBIE && k !== KIND_CIV) continue;
      const d = Math.hypot(c.x[i] - x, c.z[i] - z);
      if (d > NADE_BLAST || Math.abs(c.y[i] + 1 - y) > 3) continue;
      if (!this.world.los(x, y + 0.4, z, c.x[i], c.y[i] + 1, c.z[i])) continue;
      if (k === KIND_ZOMBIE) {
        if (d <= NADE_KILL_RADIUS) c.damage(i, 1e9);
        else {
          const t = (d - NADE_KILL_RADIUS) / (NADE_BLAST - NADE_KILL_RADIUS);
          c.damage(i, NADE_CENTER_DAMAGE + (NADE_EDGE_DAMAGE - NADE_CENTER_DAMAGE) * t);
        }
      } else c.damage(i, NADE_DAMAGE * (1 - 0.6 * (d / NADE_BLAST)));
    }
    this.creditKills(c.zombiesKilled - killedBefore, true);
    const p = this.player;
    const dp = Math.hypot(p.x - x, p.z - z);
    if (p.alive && dp < NADE_BLAST && Math.abs(p.y + 1 - y) < 3 && this.world.los(x, y + 0.4, z, p.x, p.y + 1, p.z)) {
      p.hp -= 60 * (1 - dp / NADE_BLAST);
      if (p.hp <= 0) {
        p.alive = false;
        this.lossReason = "You were caught in your own blast.";
      }
    }
  }

  /** Walk over an ammo crate to refill every weapon (crates respawn after a while). */
  private updateCrates(): void {
    const p = this.player;
    const crates = this.map.ammoCrates;
    for (let i = 0; i < crates.length; i++) {
      const cr = crates[i];
      if (this.time - this.crateTaken[i] < CRATE_RESPAWN) continue;
      if (Math.abs(cr.y - p.y) > 1.5 || Math.hypot(cr.x - p.x, cr.z - p.z) > CRATE_REACH) continue;
      this.crateTaken[i] = this.time;
      crateRefill(this.gear);
      this.events.push({ type: "ammo", x: cr.x, y: cr.y, z: cr.z });
    }
  }

  /** True while crate `i` is available to pick up. */
  crateReady(i: number): boolean {
    return this.time - this.crateTaken[i] >= CRATE_RESPAWN;
  }

  /** A door the player could barricade right now (for the HUD button), or -1. */
  get barricadeCandidate(): number {
    return this.barricadeDoor;
  }

  /** Set by shoot() when a round hit a zombie's head (read by firePlayer for the hit marker). */
  headHit = false;

  private firePlayer(): void {
    const p = this.player;
    const w = currentWeapon(this.gear);
    const def = WEAPONS[w.id];
    const cp = Math.cos(p.pitch);
    const dx = -Math.sin(p.yaw) * cp;
    const dy = Math.sin(p.pitch);
    const dz = -Math.cos(p.yaw) * cp;
    // Aim down sights tightens the spread by 55%, as in Urban Front.
    const spread = def.spread * (1 - 0.55 * this.ads) * (p.crouch ? 0.8 : 1);
    const eye = p.y + this.eyeHeight();
    let hitZombie = false;
    this.headHit = false;
    const killedBefore = this.crowd.zombiesKilled;
    for (let i = 0; i < def.pellets; i++) {
      const h = this.shoot(p.x, eye, p.z, dx, dy, dz, spread, true, def.damage, def.range);
      if (h >= 0 && this.crowd.kind[h] === KIND_ZOMBIE) hitZombie = true;
    }
    if (this.crowd.zombiesKilled > killedBefore) hitZombie = true;
    if (hitZombie) this.events.push({ type: "hit", x: p.x, y: eye, z: p.z, head: this.headHit });
    this.events.push({ type: "shot", x: p.x, y: eye, z: p.z, weapon: w.id });
    this.crowd.hearNoise(p.x, p.y, p.z, 38);
  }

  /** Fire one hitscan round. Returns the actor index hit (or -1). */
  shoot(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, spread: number, byPlayer: boolean, damage = BOT_DAMAGE, range = 70): number {
    const killedBefore = this.crowd.zombiesKilled;
    const sx = dx + (this.rnd() - 0.5) * spread * 2;
    const sy = dy + (this.rnd() - 0.5) * spread * 2;
    const sz = dz + (this.rnd() - 0.5) * spread * 2;
    const l = Math.hypot(sx, sy, sz);
    const hit = this.crowd.raycast(ox, oy, oz, sx / l, sy / l, sz / l, range);
    if (hit) {
      // Any head hit (each pellet, player or bot) kills a zombie outright, whatever its HP.
      const head = this.crowd.kind[hit.index] === KIND_ZOMBIE && hit.y > this.crowd.y[hit.index] + HEAD_HEIGHT;
      if (head) this.headHit = true;
      this.crowd.damage(hit.index, head ? Math.max(damage, this.crowd.hp[hit.index]) : damage);
      this.creditKills(this.crowd.zombiesKilled - killedBefore, byPlayer);
      return hit.index;
    }
    return -1;
  }

  /** Zombie kills go to the player (guns, grenades) or to the squad, counted separately. */
  private creditKills(n: number, byPlayer: boolean): void {
    if (n <= 0) return;
    if (byPlayer) this.killsPlayer += n;
    else this.killsSquad += n;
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
  dropPoint(rnd: () => number = this.rnd): { x: number; y: number; z: number; roof: boolean } {
    const p = this.player;
    const b = this.world.buildingAt(p.x, p.z);
    if (b && p.y < b.floors * b.levelHeight - 0.5) {
      return { x: b.ropePoint.x, y: b.floors * b.levelHeight, z: b.ropePoint.z, roof: true };
    }
    for (let t = 0; t < 40; t++) {
      const a = rnd() * Math.PI * 2;
      const r = 7 + rnd() * 8;
      const x = p.x + Math.cos(a) * r;
      const z = p.z + Math.sin(a) * r;
      if (!this.world.inBounds(x, z) || this.world.buildingAt(x, z) || this.world.hits(x, z, p.y, 0.6)) continue;
      return { x, y: this.world.groundY(x, z, p.y, 0.6), z, roof: false };
    }
    return { x: p.x + 3, y: p.y, z: p.z, roof: false };
  }

  // ------------------------------------------------------------ minigun drop

  /**
   * The first time the population infected reaches MINIGUN_DROP_PCT, a supply crate parachutes in near the player (on the
   * roof if the player is inside a building). Once per mission. Only the player can pick it up; walking over it equips
   * Urban Front's 300-round streak minigun until the belt runs out.
   */
  private updateMinigunDrop(dt: number): void {
    if (!this.minigunDrop) {
      if (this.infectedPct < MINIGUN_DROP_PCT || !this.player.alive) return;
      const d = this.dropPoint(this.dropRnd);
      this.minigunDrop = { x: d.x, y: d.y + DROP_HEIGHT, z: d.z, groundY: d.y, landed: false, taken: false, roof: d.roof };
      this.events.push({ type: "minigun-drop", x: d.x, y: d.y, z: d.z });
      return;
    }
    const m = this.minigunDrop;
    if (m.taken) return;
    if (!m.landed) {
      m.y = Math.max(m.groundY, m.y - DROP_FALL * dt);
      if (m.y <= m.groundY) m.landed = true;
      return;
    }
    const p = this.player;
    if (!p.alive || hasMinigun(this.gear)) return;
    if (Math.abs(m.groundY - p.y) > 1.5 || Math.hypot(m.x - p.x, m.z - p.z) > CRATE_REACH) return;
    if (equipMinigun(this.gear)) {
      m.taken = true;
      this.events.push({ type: "minigun-pickup", x: m.x, y: m.groundY, z: m.z });
    }
  }

  // ------------------------------------------------------------ nuke finale

  /**
   * Rooftop for the device: about NUKE_TARGET_PCT of the map's largest dimension from the player (+-NUKE_TOLERANCE_PCT).
   * Inside that window it prefers tall buildings, dense zombie areas and buildings ahead of the player rather than behind.
   * If none fits, it falls back to the reachable building closest to the target distance.
   * Every building has a roof-to-ground stairwell, so roofNode >= 0 marks a reachable roof.
   */
  private pickNukeBuilding(): number {
    const p = this.player;
    const bs = this.map.buildings;
    const big = this.map.size;
    const target = big * NUKE_TARGET_PCT;
    const tol = big * NUKE_TOLERANCE_PCT;
    const dist = (i: number): number => Math.hypot(bs[i].ropePoint.x - p.x, bs[i].ropePoint.z - p.z);
    const pool: number[] = [];
    for (let i = 0; i < bs.length; i++) if (bs[i].roofNode >= 0 && Math.abs(dist(i) - target) <= tol) pool.push(i);
    if (pool.length === 0) {
      let best = 0;
      let bd = Infinity;
      for (let i = 0; i < bs.length; i++) {
        if (bs[i].roofNode < 0) continue;
        const d = Math.abs(dist(i) - target);
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
      return best;
    }
    // Zombie density around each candidate, O(zombies x candidates).
    const c = this.crowd;
    const near = new Array<number>(pool.length).fill(0);
    for (let k = 0; k < c.count; k++) {
      if (c.kind[k] !== KIND_ZOMBIE) continue;
      for (let j = 0; j < pool.length; j++) {
        const r = bs[pool[j]].ropePoint;
        if (Math.hypot(c.x[k] - r.x, c.z[k] - r.z) <= NUKE_DENSITY_RADIUS) near[j]++;
      }
    }
    // yaw 0 faces -z, forward = (-sin, -cos). +1 straight ahead, -1 directly behind.
    const fx = -Math.sin(p.yaw);
    const fz = -Math.cos(p.yaw);
    let bestScore = -Infinity;
    const best: number[] = [];
    for (let j = 0; j < pool.length; j++) {
      const i = pool[j];
      const r = bs[i].ropePoint;
      const d = Math.max(0.001, dist(i));
      const ahead = ((r.x - p.x) * fx + (r.z - p.z) * fz) / d;
      const score = bs[i].floors * 2 + Math.min(near[j], 20) * 0.5 + ahead * 2 - Math.abs(d - target) / tol;
      if (score > bestScore + 1e-6) {
        bestScore = score;
        best.length = 0;
        best.push(i);
      } else if (Math.abs(score - bestScore) <= 1e-6) best.push(i);
    }
    return best[Math.floor(this.dropRnd() * best.length)];
  }

  /** First time infection reaches NUKE_DROP_PCT: a helicopter lowers the device onto a tall roof. */
  private callNukeHelicopter(): void {
    const id = this.pickNukeBuilding();
    const b = this.map.buildings[id];
    const roofY = b.floors * b.levelHeight;
    const hover = roofY + 16;
    const edge = Math.floor(this.dropRnd() * 4);
    const ox = edge === 0 ? -260 : edge === 1 ? 260 : (this.dropRnd() - 0.5) * 400;
    const oz = edge === 2 ? -260 : edge === 3 ? 260 : (this.dropRnd() - 0.5) * 400;
    this.nuke = {
      x: b.ropePoint.x,
      y: hover + 10 - 3,
      z: b.ropePoint.z,
      roofY,
      building: id,
      landed: false,
      armProgress: 0,
      armed: false,
      countdown: NUKE_COUNTDOWN,
      detonated: false,
    };
    this.helis.push({
      x: ox,
      y: hover + 10,
      z: oz,
      yaw: 0,
      stage: "in",
      cargo: "nuke",
      tx: b.ropePoint.x,
      ty: hover,
      tz: b.ropePoint.z,
      ox: -ox,
      oz: -oz,
      timer: 0,
      bot: null,
      groundY: roofY,
    });
    this.events.push({ type: "nuke-drop", x: b.ropePoint.x, y: roofY, z: b.ropePoint.z });
  }

  private nukeBeepT = 0;

  private updateNuke(dt: number, ctl: Controls): void {
    if (!this.nuke) {
      if (this.infectedPct >= NUKE_DROP_PCT && this.player.alive) this.callNukeHelicopter();
      return;
    }
    const n = this.nuke;
    const p = this.player;
    if (!n.landed || n.detonated) return;
    if (!n.armed) {
      const inReach = p.alive && Math.abs(n.roofY - p.y) < 1.5 && Math.hypot(n.x - p.x, n.z - p.z) <= NUKE_ARM_RANGE;
      // Like un-barricading: hold to arm. Moving away (or letting go) resets the hold; taking damage does not.
      if (inReach && ctl.arm) n.armProgress = Math.min(1, n.armProgress + dt / NUKE_ARM_SECONDS);
      else n.armProgress = 0;
      if (n.armProgress >= 1) {
        n.armed = true;
        n.countdown = NUKE_COUNTDOWN;
        this.nukeBeepT = 0;
        this.crowd.beginSwarm(p);
        this.events.push({ type: "nuke-armed", x: n.x, y: n.roofY, z: n.z });
      }
      return;
    }
    n.countdown -= dt;
    this.nukeBeepT -= dt;
    if (this.nukeBeepT <= 0 && n.countdown > 0) {
      this.nukeBeepT = n.countdown > 30 ? 2 : n.countdown > 10 ? 1 : 0.4;
      this.events.push({ type: "nuke-beep", x: n.x, y: n.roofY, z: n.z });
    }
    if (n.countdown <= 0) {
      n.countdown = 0;
      n.detonated = true;
      this.detonated = true;
      this.events.push({ type: "nuke-detonate", x: n.x, y: n.roofY, z: n.z });
    }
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
        if (h.cargo && this.nuke) this.nuke.y = h.y - 3;
        if (d < 1.5) {
          h.stage = "drop";
          h.timer = 0;
        }
      } else if (h.stage === "drop" && h.cargo) {
        // Lower the device onto the roof on a cable, then fly off.
        h.timer += dt;
        const n = this.nuke!;
        const t = Math.min(1, h.timer / NUKE_LOWER_S);
        n.y = h.ty - 3 + (n.roofY - (h.ty - 3)) * t;
        if (t >= 1) {
          n.y = n.roofY;
          n.landed = true;
          h.stage = "out";
          h.timer = 0;
        }
      } else if (h.stage === "drop" && h.bot) {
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
          // The squad brings ammo: a full refill for the player as each team lands.
          resupply(this.gear);
          this.events.push({ type: "resupply", x: h.bot.x, y: h.bot.y, z: h.bot.z });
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
          this.shoot(bx, by + 1.5, bz, dx / l, dy / l, dz / l, spread, false, BOT_DAMAGE, WEAPONS.rifle.range);
          this.events.push({ type: "shot", x: bx, y: by + 1.5, z: bz, slot: b.slot });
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
