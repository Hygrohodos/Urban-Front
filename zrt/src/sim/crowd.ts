/**
 * The crowd: civilians and zombies in struct-of-arrays form.
 *
 * - One shared actor array; infection just flips `kind` (so a civilian turns the instant a zombie touches them).
 * - Spatial grids (6 m cells) for neighbour lookups.
 * - Level-of-detail AI: actors near the player get full AI every frame (line-of-sight sensing, wall collision,
 *   separation, door handling). Far actors run cheap rules on a 1-in-4 frame schedule: they follow nav-graph
 *   paths (which are wall-safe by construction), sense by simple proximity, and still infect on touch.
 */
import {
  CIV_SPEED,
  CIV_WALK,
  RULES,
  BARRICADE_HP,
  TOUCH_RADIUS,
  ZOMBIE_BASH_DPS,
  ZOMBIE_BITE_COOLDOWN,
  ZOMBIE_BODY_CLEAR,
  ZOMBIE_FAN,
  ZOMBIE_SPACING,
  ZOMBIE_HP,
  ZOMBIE_REACH,
  ZOMBIE_SMELL,
  INDOOR_START,
  NIGHT_INDOOR_START,
  NIGHT_SMELL_BOOST,
  NIGHT_NOISE_BOOST,
  NIGHT_LURK,
  SMELL_CHANCE,
  ZOMBIE_SPEED,
  ZOMBIE_WANDER,
  type Difficulty,
} from "../config";
import { mulberry32 } from "../rng";
import { FOOT_WOBBLE } from "../map/footpath";
import type { World } from "../map/world";
import type { Nav } from "./nav";

export const KIND_NONE = 0;
export const KIND_CIV = 1;
export const KIND_ZOMBIE = 2;
/** Squad bots reuse an actor slot (path arrays, movement) but are driven by Sim, not by the crowd update. */
export const KIND_BOT = 3;

export const C_WALK = 0;
export const C_WAIT = 1;
export const C_FLEE = 2;
export const C_HIDE = 3;
export const Z_WANDER = 0;
export const Z_CHASE = 1;
export const Z_LURK = 2;
export const Z_SEEK = 3;

const NO_TARGET = -1000;
const TARGET_PLAYER = -1;
const CELL = 6;
const GRID_W = 70;

export interface Human {
  x: number;
  y: number;
  z: number;
  alive: boolean;
}

export interface SimEvent {
  type: "scream" | "infect" | "bash" | "smash" | "bite" | "kill" | "shot" | "turn" | "reload" | "dry" | "throw" | "blast" | "ammo" | "resupply" | "hit" | "minigun-drop" | "minigun-pickup" | "minigun-empty" | "powercut" | "nuke-drop" | "nuke-armed" | "nuke-beep" | "nuke-detonate";
  x: number;
  y: number;
  z: number;
  /** Weapon id for "shot" events (picks the gunshot sound). */
  weapon?: string;
  /** "hit" events: the shot was a zombie headshot. */
  head?: boolean;
  /** "shot" events fired by a squad bot: its crowd slot (lets the renderer flash that soldier's muzzle). */
  slot?: number;
}

export interface CrowdHooks {
  /** target: -1 = player, <= -2 = squad bot (-2 - index). */
  bite(target: number, zombie: number): void;
}

class Grid {
  head = new Int32Array(GRID_W * GRID_W).fill(-1);
  next: Int32Array;
  constructor(cap: number) {
    this.next = new Int32Array(cap);
  }
  static cell(v: number): number {
    return Math.max(0, Math.min(GRID_W - 1, Math.floor((v + 200) / CELL)));
  }
  clear(): void {
    this.head.fill(-1);
  }
  add(i: number, x: number, z: number): void {
    const c = Grid.cell(z) * GRID_W + Grid.cell(x);
    this.next[i] = this.head[c];
    this.head[c] = i;
  }
}

export class Crowd {
  readonly cap: number;
  count = 0;
  kind: Uint8Array;
  state: Uint8Array;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  yaw: Float32Array;
  phase: Float32Array;
  speed: Float32Array;
  tint: Uint8Array;
  hp: Float32Array;
  timer: Float32Array;
  senseT: Float32Array;
  lastScream: Float32Array;
  biteCd: Float32Array;
  stuck: Float32Array;
  /** Zombie progress watchdog: checkpoint position/time, escalation level, last bash time, cached LOS. */
  progX: Float32Array;
  progZ: Float32Array;
  progT: Float32Array;
  stuckLvl: Uint8Array;
  bashT: Float32Array;
  losT: Float32Array;
  losOk: Uint8Array;
  /** Next time this zombie may smell for people indoors. */
  smellT: Float32Array;
  /** Door a stuck zombie avoids when re-pathing (so it takes the next-nearest door), or -1. */
  avoidDoor: Int16Array;
  target: Int32Array;
  lastSeenX: Float32Array;
  lastSeenZ: Float32Array;
  lastNode: Int32Array;
  prevNode: Int32Array;
  pathI: Int16Array;
  edgeDoor: Int16Array;
  passedDoor: Int16Array;
  reqDest: Int32Array;
  lastT: Float32Array;
  /** Per-walker footpath wobble (m, sideways of the node line) and calm walking speed multiplier. */
  lat: Float32Array;
  spd: Float32Array;
  /** Seconds left in a short stroll-stop (the walker keeps its route). */
  pause: Float32Array;
  path: (Int32Array | null)[];
  private queue: number[] = [];
  private free: number[] = [];
  private civGrid: Grid;
  private zomGrid: Grid;
  private rnd: () => number;
  private frame = 0;
  private out = { x: 0, z: 0 };

  readonly world: World;
  readonly nav: Nav;
  difficulty: Difficulty;
  /** Night mission: most civilians start indoors, zombies search buildings floor by floor. */
  night = false;
  hooks: CrowdHooks = { bite: () => {} };
  events: SimEvent[] = [];
  nearRadius = 55;
  pathBudget = 10;

  civAlive = 0;
  zombies = 0;
  everInfected = 0;
  civKilled = 0;
  zombiesKilled = 0;
  /** Nuke finale: once set, every zombie hunts the player (door and stair pathing) from anywhere on the map. */
  swarm = false;
  private swarmNode = -1;
  private swarmNodeT = 0;
  /** Watchdog escalations (diagnostics / tests). */
  stuckEvents = 0;

  private px = 0;
  private py = 0;
  private pz = 0;
  private time = 0;

  constructor(world: World, nav: Nav, difficulty: Difficulty, capacity: number, seed = 1) {
    this.world = world;
    this.nav = nav;
    this.difficulty = difficulty;
    this.cap = capacity;
    this.rnd = mulberry32(seed);
    const n = capacity;
    this.kind = new Uint8Array(n);
    this.state = new Uint8Array(n);
    this.x = new Float32Array(n);
    this.y = new Float32Array(n);
    this.z = new Float32Array(n);
    this.yaw = new Float32Array(n);
    this.phase = new Float32Array(n);
    this.speed = new Float32Array(n);
    this.tint = new Uint8Array(n);
    this.hp = new Float32Array(n);
    this.timer = new Float32Array(n);
    this.senseT = new Float32Array(n);
    this.lastScream = new Float32Array(n).fill(-99);
    this.biteCd = new Float32Array(n);
    this.stuck = new Float32Array(n);
    this.progX = new Float32Array(n);
    this.progZ = new Float32Array(n);
    this.progT = new Float32Array(n);
    this.stuckLvl = new Uint8Array(n);
    this.bashT = new Float32Array(n).fill(-99);
    this.losT = new Float32Array(n);
    this.losOk = new Uint8Array(n);
    this.smellT = new Float32Array(n);
    this.avoidDoor = new Int16Array(n).fill(-1);
    this.target = new Int32Array(n).fill(NO_TARGET);
    this.lastSeenX = new Float32Array(n);
    this.lastSeenZ = new Float32Array(n);
    this.lastNode = new Int32Array(n).fill(-1);
    this.prevNode = new Int32Array(n).fill(-1);
    this.pathI = new Int16Array(n);
    this.edgeDoor = new Int16Array(n).fill(-1);
    this.passedDoor = new Int16Array(n).fill(-1);
    this.reqDest = new Int32Array(n).fill(-1);
    this.lastT = new Float32Array(n);
    this.lat = new Float32Array(n);
    this.spd = new Float32Array(n).fill(1);
    this.pause = new Float32Array(n);
    this.path = new Array(n).fill(null);
    this.civGrid = new Grid(n);
    this.zomGrid = new Grid(n);
  }

  // ---------------------------------------------------------------- spawning

  private alloc(): number {
    const i = this.free.length ? this.free.pop()! : this.count < this.cap ? this.count++ : -1;
    return i;
  }

  private place(i: number, node: number, jitter: number): void {
    const nav = this.nav.map.nav;
    this.x[i] = nav.x[node] + (this.rnd() - 0.5) * jitter;
    this.z[i] = nav.z[node] + (this.rnd() - 0.5) * jitter;
    this.y[i] = nav.y[node];
    this.lastNode[i] = node;
    this.prevNode[i] = node;
    this.yaw[i] = this.rnd() * Math.PI * 2;
    this.path[i] = null;
    this.reqDest[i] = -1;
    this.edgeDoor[i] = -1;
    this.passedDoor[i] = -1;
    this.stuck[i] = 0;
    this.progX[i] = this.x[i];
    this.progZ[i] = this.z[i];
    this.progT[i] = 0;
    this.stuckLvl[i] = 0;
    this.bashT[i] = -99;
    this.losT[i] = 0;
    this.losOk[i] = 0;
    this.avoidDoor[i] = -1;
    this.target[i] = NO_TARGET;
    this.senseT[i] = this.rnd() * 0.4;
    this.lastT[i] = this.time;
    this.speed[i] = 0;
    this.biteCd[i] = 0;
    this.stroll(i);
  }

  /** Give a walker its own sideways wobble and pace so the crowd never moves in perfect single file. */
  private stroll(i: number): void {
    this.lat[i] = (this.rnd() * 2 - 1) * FOOT_WOBBLE;
    this.spd[i] = 0.85 + this.rnd() * 0.3;
    this.pause[i] = 0;
  }

  /** Spawn a civilian at an explicit position (tests / scripted). Returns the actor index or -1. */
  spawnCivilianAt(x: number, y: number, z: number): number {
    const i = this.alloc();
    if (i < 0) return -1;
    this.kind[i] = KIND_CIV;
    this.state[i] = C_WAIT;
    this.x[i] = x;
    this.y[i] = y;
    this.z[i] = z;
    this.yaw[i] = this.rnd() * Math.PI * 2;
    this.path[i] = null;
    this.reqDest[i] = -1;
    this.edgeDoor[i] = -1;
    this.passedDoor[i] = -1;
    this.target[i] = NO_TARGET;
    this.timer[i] = 1 + this.rnd() * 3;
    this.senseT[i] = this.rnd() * 0.4;
    this.tint[i] = Math.floor(this.rnd() * 8);
    this.lastNode[i] = this.nav.nearestNode(x, y, z);
    this.prevNode[i] = this.lastNode[i];
    this.speed[i] = 0;
    this.stroll(i);
    this.civAlive++;
    return i;
  }

  /** Reserve an actor slot for a squad bot. */
  addBot(x: number, y: number, z: number): number {
    const i = this.alloc();
    if (i < 0) return -1;
    this.kind[i] = KIND_BOT;
    this.x[i] = x;
    this.y[i] = y;
    this.z[i] = z;
    this.path[i] = null;
    this.reqDest[i] = -1;
    this.edgeDoor[i] = -1;
    this.passedDoor[i] = -1;
    this.stuck[i] = 0;
    this.speed[i] = 0;
    this.lat[i] = 0;
    this.lastNode[i] = this.nav.nearestNode(x, y, z);
    this.prevNode[i] = this.lastNode[i];
    return i;
  }

  removeBot(i: number): void {
    if (this.kind[i] === KIND_BOT) this.remove(i);
  }

  clearPath(i: number): void {
    this.path[i] = null;
    this.reqDest[i] = -1;
  }

  spawnZombieAt(x: number, y: number, z: number): number {
    const i = this.spawnCivilianAt(x, y, z);
    if (i < 0) return -1;
    this.civAlive--;
    this.makeZombie(i, false);
    return i;
  }

  spawnCivilians(n: number): void {
    const nav = this.nav;
    for (let k = 0; k < n; k++) {
      const i = this.alloc();
      if (i < 0) return;
      const outdoor = this.rnd() >= (this.night ? NIGHT_INDOOR_START : INDOOR_START);
      // Indoor starters are spread over the ground floor and the upper floors / basements (at night every floor has sleepers).
      const arr = outdoor ? nav.walkOutdoor : this.rnd() < (this.night ? 0.3 : 0.4) ? nav.indoorGround : nav.indoorUpper;
      const node = arr[Math.floor(this.rnd() * arr.length)];
      this.kind[i] = KIND_CIV;
      this.state[i] = C_WAIT;
      this.place(i, node, outdoor ? 1.6 : 2);
      this.timer[i] = this.rnd() * 6;
      this.tint[i] = Math.floor(this.rnd() * 8);
      this.civAlive++;
    }
  }

  /** Turn a random civilian far from the player into patient zero. Returns the actor or -1. */
  spawnPatientZero(px: number, pz: number, minDist = 70): number {
    for (let tries = 0; tries < 1200; tries++) {
      const i = Math.floor(this.rnd() * this.count);
      if (this.kind[i] !== KIND_CIV) continue;
      if (Math.hypot(this.x[i] - px, this.z[i] - pz) < minDist) continue;
      // At night patient zero starts outdoors (or in a stairwell) so the outbreak can spread.
      if (this.night && tries < 1000 && !this.outdoorOrStairwell(i)) continue;
      this.infect(i, true);
      return i;
    }
    return -1;
  }

  /** True if actor i is outside, or standing in a stairwell shaft. */
  private outdoorOrStairwell(i: number): boolean {
    const b = this.world.buildingAt(this.x[i], this.z[i]);
    if (!b) return true;
    const s = b.shaft;
    return this.x[i] >= s.x0 && this.x[i] <= s.x1 && this.z[i] >= s.z0 && this.z[i] <= s.z1;
  }

  /** Civilians inside building `id` panic (scream, flee or hide): used when its power is cut. */
  panicBuilding(id: number): number {
    let n = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.kind[i] !== KIND_CIV || this.state[i] === C_FLEE) continue;
      const b = this.world.buildingAt(this.x[i], this.z[i]);
      if (!b || b.id !== id) continue;
      this.state[i] = C_FLEE;
      this.lastScream[i] = this.time;
      this.emit("scream", i);
      const arr = RULES[this.difficulty].hideIndoors ? this.nav.indoor : this.rnd() < 0.5 ? this.nav.outdoor : this.nav.indoor;
      this.requestPath(i, arr[Math.floor(this.rnd() * arr.length)]);
      n++;
    }
    return n;
  }

  /** Zombie counts per building id (for power cuts). O(zombies). */
  zombiesPerBuilding(out: number[]): number[] {
    out.fill(0);
    for (let i = 0; i < this.count; i++) {
      if (this.kind[i] !== KIND_ZOMBIE) continue;
      const b = this.world.buildingAt(this.x[i], this.z[i]);
      if (b) out[b.id] = (out[b.id] ?? 0) + 1;
    }
    return out;
  }

  // ---------------------------------------------------------------- infection / damage

  private emit(type: SimEvent["type"], i: number): void {
    if (this.events.length < 80) this.events.push({ type, x: this.x[i], y: this.y[i], z: this.z[i] });
  }

  private makeZombie(i: number, count: boolean): void {
    this.kind[i] = KIND_ZOMBIE;
    this.state[i] = Z_WANDER;
    this.hp[i] = ZOMBIE_HP;
    this.path[i] = null;
    this.reqDest[i] = -1;
    this.target[i] = NO_TARGET;
    this.timer[i] = 0;
    this.biteCd[i] = 0.4;
    this.zombies++;
    if (count) this.everInfected++;
  }

  /** A zombie touched this civilian: they turn instantly. */
  infect(i: number, _patientZero = false): void {
    if (this.kind[i] !== KIND_CIV) return;
    this.civAlive--;
    this.makeZombie(i, true);
    this.emit("turn", i);
  }

  /** Damage an actor. Returns true if it died. Civilians killed by gunfire count as friendly-fire losses. */
  damage(i: number, amount: number): boolean {
    if (this.kind[i] === KIND_ZOMBIE) {
      this.hp[i] -= amount;
      if (this.hp[i] <= 0) {
        this.zombies--;
        this.zombiesKilled++;
        this.emit("kill", i);
        this.remove(i);
        return true;
      }
      // A shot zombie turns on whoever it can sense next.
      return false;
    }
    if (this.kind[i] === KIND_CIV) {
      this.civAlive--;
      this.civKilled++;
      this.emit("kill", i);
      this.emit("scream", i);
      this.remove(i);
      return true;
    }
    return false;
  }

  private remove(i: number): void {
    this.kind[i] = KIND_NONE;
    this.path[i] = null;
    this.free.push(i);
  }

  // ---------------------------------------------------------------- queries

  /** Nearest actor of `kind` within r of a point (|dy| < 2.2), or -1. */
  nearest(kind: number, x: number, y: number, z: number, r: number): number {
    const grid = kind === KIND_CIV ? this.civGrid : this.zomGrid;
    const cr = Math.ceil(r / CELL);
    const cx = Grid.cell(x);
    const cz = Grid.cell(z);
    let best = -1;
    let bd = r * r;
    for (let zz = Math.max(0, cz - cr); zz <= Math.min(GRID_W - 1, cz + cr); zz++) {
      for (let xx = Math.max(0, cx - cr); xx <= Math.min(GRID_W - 1, cx + cr); xx++) {
        for (let j = grid.head[zz * GRID_W + xx]; j !== -1; j = grid.next[j]) {
          if (Math.abs(this.y[j] - y) > 2.2) continue;
          const dx = this.x[j] - x;
          const dz = this.z[j] - z;
          const d = dx * dx + dz * dz;
          if (d < bd) {
            bd = d;
            best = j;
          }
        }
      }
    }
    return best;
  }

  /** First actor along a ray (civilians and zombies), limited by world geometry. Returns { index, dist } or null. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxD: number): { index: number; dist: number; y: number } | null {
    const wall = this.world.rayDistance(ox, oy, oz, dx, dy, dz, maxD);
    for (let t = 0.5; t <= wall; t += 0.4) {
      const x = ox + dx * t;
      const y = oy + dy * t;
      const z = oz + dz * t;
      const cx = Grid.cell(x);
      const cz = Grid.cell(z);
      for (let zz = Math.max(0, cz - 1); zz <= Math.min(GRID_W - 1, cz + 1); zz++) {
        for (let xx = Math.max(0, cx - 1); xx <= Math.min(GRID_W - 1, cx + 1); xx++) {
          for (const grid of [this.civGrid, this.zomGrid]) {
            for (let j = grid.head[zz * GRID_W + xx]; j !== -1; j = grid.next[j]) {
              if (y < this.y[j] || y > this.y[j] + 1.8) continue;
              const ex = this.x[j] - x;
              const ez = this.z[j] - z;
              if (ex * ex + ez * ez < 0.3 * 0.3) return { index: j, dist: t, y };
            }
          }
        }
      }
    }
    return null;
  }

  /** Alert zombies (and curious ones) to a noise. */
  hearNoise(x: number, y: number, z: number, radius: number): void {
    if (this.night) radius *= NIGHT_NOISE_BOOST;
    const r2 = radius * radius;
    let sent = 0;
    for (let i = 0; i < this.count && sent < (this.night ? 10 : 6); i++) {
      if (this.kind[i] !== KIND_ZOMBIE || this.state[i] === Z_CHASE) continue;
      const dx = this.x[i] - x;
      const dz = this.z[i] - z;
      if (dx * dx + dz * dz > r2 || Math.abs(this.y[i] - y) > 8) continue;
      if (this.rnd() < 0.5) continue;
      this.lastSeenX[i] = x;
      this.lastSeenZ[i] = z;
      this.state[i] = Z_SEEK;
      this.requestPath(i, this.nav.nearestNode(x, y, z));
      sent++;
    }
  }

  // ---------------------------------------------------------------- pathing

  requestPath(i: number, dest: number): void {
    if (dest < 0) return;
    if (this.reqDest[i] < 0) this.queue.push(i);
    this.reqDest[i] = dest;
    this.path[i] = null;
  }

  /** Door id on the nav edge a -> b, or -1. */
  private doorBetween(a: number, b: number): number {
    const adj = this.nav.map.nav.adj[a];
    for (let k = 0; k < adj.length; k += 3) if (adj[k] === b) return adj[k + 1];
    return -1;
  }

  private processQueue(near: boolean): void {
    let budget = this.pathBudget;
    void near;
    while (budget > 0 && this.queue.length) {
      const i = this.queue.shift()!;
      const dest = this.reqDest[i];
      this.reqDest[i] = -1;
      if (this.kind[i] === KIND_NONE || dest < 0) continue;
      budget--;
      const zombie = this.kind[i] === KIND_ZOMBIE;
      const dx = this.x[i] - this.px;
      const dz = this.z[i] - this.pz;
      const isNear = dx * dx + dz * dz < this.nearRadius * this.nearRadius;
      let start = isNear ? this.nav.nearestNode(this.x[i], this.y[i], this.z[i]) : this.lastNode[i];
      // Calm civilians stay off the road: from a road node (or a spot in the road) they head for the nearest footpath.
      const calm = this.kind[i] === KIND_CIV && this.state[i] !== C_FLEE;
      if (calm && this.y[i] < 0.5 && (start < 0 || this.nav.map.nav.lane[start] === 1)) {
        const w = this.nav.nearestWalkNode(this.x[i], this.z[i]);
        if (w >= 0) start = w;
      }
      const p = start >= 0 ? this.nav.findPath(start, dest, zombie, calm, zombie ? this.avoidDoor[i] : -1) : null;
      if (p && p.length > 0) {
        this.path[i] = p;
        this.pathI[i] = p.length > 1 && !isNear ? 1 : 0;
        this.edgeDoor[i] = this.pathI[i] === 1 ? this.doorBetween(p[0], p[1]) : -1;
        this.prevNode[i] = start;
      } else {
        this.path[i] = null;
        if (zombie) {
          if (this.state[i] === Z_SEEK || this.state[i] === Z_WANDER) this.timer[i] = 2;
        } else {
          this.state[i] = C_WAIT;
          this.timer[i] = 2 + this.rnd() * 3;
        }
      }
    }
  }

  // ---------------------------------------------------------------- main update

  update(dt: number, time: number, player: Human, bots: Human[]): void {
    this.time = time;
    this.px = player.x;
    this.py = player.y;
    this.pz = player.z;
    this.frame++;
    if (this.swarm && time >= this.swarmNodeT) {
      this.swarmNodeT = time + 0.5;
      this.swarmNode = this.nav.nearestNode(player.x, player.y, player.z);
    }
    this.civGrid.clear();
    this.zomGrid.clear();
    for (let i = 0; i < this.count; i++) {
      if (this.kind[i] === KIND_CIV) this.civGrid.add(i, this.x[i], this.z[i]);
      else if (this.kind[i] === KIND_ZOMBIE) this.zomGrid.add(i, this.x[i], this.z[i]);
    }
    const nr2 = this.nearRadius * this.nearRadius;
    for (let i = 0; i < this.count; i++) {
      const k = this.kind[i];
      if (k === KIND_NONE) continue;
      const dx = this.x[i] - this.px;
      const dz = this.z[i] - this.pz;
      const dy = (this.y[i] - this.py) * 2;
      const near = dx * dx + dz * dz + dy * dy < nr2;
      let step = dt;
      if (!near) {
        if (((this.frame + i) & 3) !== 0) continue;
        step = Math.min(0.5, time - this.lastT[i]);
      }
      this.lastT[i] = time;
      if (k === KIND_CIV) this.stepCivilian(i, step, near);
      else if (k === KIND_ZOMBIE) {
        this.stepZombie(i, step, near, player, bots);
        // Far zombies are unseen and walk the graph without collision: separating them just makes head-on pairs
        // cancel each other's steps forever. Spacing applies once they are near.
        if (near) this.separateZombie(i, player, bots);
      }
    }
    this.processQueue(true);
  }

  // ---------------------------------------------------------------- movement

  moveAlongPath(i: number, dt: number, speed: number, near: boolean, zombie: boolean): "moving" | "arrived" | "none" | "blocked" {
    const path = this.path[i];
    if (!path) return "none";
    const nav = this.nav.map.nav;
    const doors = this.nav.map.doors;
    let pi = this.pathI[i];
    if (pi >= path.length) return "arrived";
    let node = path[pi];
    let tx = nav.x[node];
    let tz = nav.z[node];
    let dx = tx - this.x[i];
    let dz = tz - this.z[i];
    let d = Math.hypot(dx, dz);
    if (d < 0.35) {
      this.lastNode[i] = node;
      this.prevNode[i] = node;
      pi++;
      this.pathI[i] = pi;
      if (pi >= path.length) {
        this.edgeDoor[i] = -1;
        return "arrived";
      }
      // Which door (if any) sits on the next edge?
      const adj = nav.adj[node];
      const nxt = path[pi];
      let door = -1;
      for (let a = 0; a < adj.length; a += 3) {
        if (adj[a] === nxt) {
          door = adj[a + 1];
          break;
        }
      }
      this.edgeDoor[i] = door;
      if (this.passedDoor[i] !== door && door >= 0) this.passedDoor[i] = door;
      node = nxt;
      tx = nav.x[node];
      tz = nav.z[node];
      dx = tx - this.x[i];
      dz = tz - this.z[i];
      d = Math.hypot(dx, dz);
    }
    // Footpath walkers keep their own sideways offset from the node line (fading out as they reach the node).
    if (this.kind[i] === KIND_CIV && this.lat[i] !== 0 && nav.lane[node] === 2) {
      const pn = this.prevNode[i];
      if (pn >= 0 && pn !== node && nav.lane[pn] === 2) {
        const ex = nav.x[node] - nav.x[pn];
        const ez = nav.z[node] - nav.z[pn];
        const el = Math.hypot(ex, ez);
        if (el > 0.5) {
          const k = (this.lat[i] * Math.min(1, d / 3)) / el;
          tx += ez * k;
          tz -= ex * k;
          dx = tx - this.x[i];
          dz = tz - this.z[i];
          d = Math.hypot(dx, dz);
        }
      }
    }
    // Door on this edge: open it, or bash it if it is barricaded / shut against zombies.
    const di = this.edgeDoor[i];
    if (di >= 0) {
      const door = doors[di];
      const dd = Math.hypot(door.x - this.x[i], door.z - this.z[i]);
      if (dd < 2.2) {
        if (door.barricadeHp > 0 || (door.shutHp > 0 && zombie)) {
          if (!zombie) {
            // Civilians cannot get through: pick again.
            return "blocked";
          }
          if (dd < 1.7) {
            this.bash(i, dt);
            this.speed[i] = 0;
            return "moving";
          }
        } else {
          if (!zombie) door.shutHp = 0;
          door.openTarget = 1;
          door.lastUse = this.time;
        }
      }
    }
    if (d < 1e-4) return "moving";
    const s = Math.min(speed * dt, d);
    const ux = dx / d;
    const uz = dz / d;
    let mx = ux * s;
    let mz = uz * s;
    if (near) {
      if (!zombie) {
        // Separation from close neighbours.
        const cx = Grid.cell(this.x[i]);
        const cz = Grid.cell(this.z[i]);
        let sx = 0;
        let sz = 0;
        for (let zz = Math.max(0, cz - 1); zz <= Math.min(GRID_W - 1, cz + 1); zz++) {
          for (let xx = Math.max(0, cx - 1); xx <= Math.min(GRID_W - 1, cx + 1); xx++) {
            for (let j = this.civGrid.head[zz * GRID_W + xx]; j !== -1; j = this.civGrid.next[j]) {
              if (j === i) continue;
              const ex = this.x[i] - this.x[j];
              const ez = this.z[i] - this.z[j];
              const dd2 = ex * ex + ez * ez;
              if (dd2 < 0.36 && dd2 > 1e-4 && Math.abs(this.y[i] - this.y[j]) < 1.5) {
                const dd = Math.sqrt(dd2);
                sx += (ex / dd) * (0.6 - dd);
                sz += (ez / dd) * (0.6 - dd);
              }
            }
          }
        }
        mx += sx * dt * 2;
        mz += sz * dt * 2;
      }
      this.world.moveCircle(this.x[i], this.z[i], this.y[i], mx, mz, 0.3, this.out);
      const moved = Math.hypot(this.out.x - this.x[i], this.out.z - this.z[i]);
      this.x[i] = this.out.x;
      this.z[i] = this.out.z;
      this.y[i] = this.world.groundY(this.x[i], this.z[i], this.y[i], 0.7);
      this.stuck[i] = moved < s * 0.2 ? this.stuck[i] + dt : 0;
    } else {
      this.x[i] += mx;
      this.z[i] += mz;
      // Interpolate height along the edge.
      const pn = this.prevNode[i];
      if (pn >= 0) {
        const total = Math.hypot(nav.x[pn] - tx, nav.z[pn] - tz);
        const t = total > 0.01 ? 1 - Math.min(1, d / total) : 1;
        this.y[i] = nav.y[pn] + (nav.y[node] - nav.y[pn]) * t;
      }
      this.stuck[i] = 0;
    }
    this.yaw[i] = Math.atan2(ux, uz);
    this.speed[i] = speed;
    this.phase[i] += speed * dt * 2.4;
    return "moving";
  }

  /** Civilians sheltering inside a building scream while its barricaded door is being hit. */
  private hidersScream(x: number, z: number, y: number): void {
    const b = this.world.buildingAt(x, z) ?? this.world.buildingAt(x + 1.5, z) ?? this.world.buildingAt(x - 1.5, z) ?? this.world.buildingAt(x, z + 1.5) ?? this.world.buildingAt(x, z - 1.5);
    if (!b) return;
    const cx = Grid.cell(x);
    const cz = Grid.cell(z);
    for (let zz = Math.max(0, cz - 2); zz <= Math.min(GRID_W - 1, cz + 2); zz++) {
      for (let xx = Math.max(0, cx - 2); xx <= Math.min(GRID_W - 1, cx + 2); xx++) {
        for (let j = this.civGrid.head[zz * GRID_W + xx]; j !== -1; j = this.civGrid.next[j]) {
          if (this.kind[j] !== KIND_CIV || Math.abs(this.y[j] - y) > 3) continue;
          if (this.x[j] < b.x0 || this.x[j] > b.x1 || this.z[j] < b.z0 || this.z[j] > b.z1) continue;
          if (this.time - this.lastScream[j] > 4) {
            this.lastScream[j] = this.time;
            this.emit("scream", j);
            return; // one voice per hit is enough
          }
        }
      }
    }
  }

  private bash(i: number, dt: number): void {
    const di = this.edgeDoor[i];
    if (di < 0) return;
    this.bashT[i] = this.time;
    const door = this.nav.map.doors[di];
    if (door.barricadeHp > 0) {
      door.barricadeHp -= ZOMBIE_BASH_DPS * dt;
      if (door.barricadeHp <= 0) {
        door.barricadeHp = 0;
        door.barricadeProgress = 0;
        door.openTarget = 1;
        door.lastUse = this.time;
        this.emit("smash", i);
      } else if (this.rnd() < dt * 1.5) {
        this.emit("bash", i);
        this.hidersScream(door.x, door.z, door.y);
      }
    } else if (door.shutHp > 0) {
      door.shutHp -= ZOMBIE_BASH_DPS * dt;
      if (door.shutHp <= 0) {
        door.shutHp = 0;
        door.openTarget = 1;
        door.lastUse = this.time;
        this.emit("smash", i);
      }
    }
  }

  /** Direct (path-less) movement toward a point with collision; used for chasing and fleeing in sight. */
  moveDirect(i: number, dt: number, speed: number, tx: number, tz: number, zombie: boolean): number {
    const dx = tx - this.x[i];
    const dz = tz - this.z[i];
    const d = Math.hypot(dx, dz);
    if (d < 0.05) return d;
    const s = Math.min(speed * dt, d);
    let ux = dx / d;
    let uz = dz / d;
    if (zombie) {
      // Fan out: lean away from zombies crowding the line to the target (speed is unchanged, only the heading).
      const cx = Grid.cell(this.x[i]);
      const cz = Grid.cell(this.z[i]);
      let sx = 0;
      let sz = 0;
      for (let zz = Math.max(0, cz - 1); zz <= Math.min(GRID_W - 1, cz + 1); zz++) {
        for (let xx = Math.max(0, cx - 1); xx <= Math.min(GRID_W - 1, cx + 1); xx++) {
          for (let j = this.zomGrid.head[zz * GRID_W + xx]; j !== -1; j = this.zomGrid.next[j]) {
            if (j === i || this.kind[j] !== KIND_ZOMBIE || Math.abs(this.y[i] - this.y[j]) > 1.5) continue;
            const ex = this.x[i] - this.x[j];
            const ez = this.z[i] - this.z[j];
            const e2 = ex * ex + ez * ez;
            if (e2 >= ZOMBIE_FAN * ZOMBIE_FAN) continue;
            const e = Math.sqrt(e2);
            const w = (ZOMBIE_FAN - e) / ZOMBIE_FAN;
            if (e < 1e-3) {
              sx += -uz * w * 2;
              sz += ux * w * 2;
              continue;
            }
            let ax = ex / e;
            let az = ez / e;
            // Dead ahead or behind: slide to one side (alternating by index) rather than shoving straight back.
            if (Math.abs(ax * ux + az * uz) > 0.8) {
              const sgn = i & 1 ? 1 : -1;
              ax = -uz * sgn;
              az = ux * sgn;
            }
            sx += ax * w * 1.6;
            sz += az * w * 1.6;
          }
        }
      }
      if (sx !== 0 || sz !== 0) {
        const hx = ux + sx;
        const hz = uz + sz;
        const hl = Math.hypot(hx, hz) || 1;
        ux = hx / hl;
        uz = hz / hl;
      }
    }
    const mx = ux * s;
    const mz = uz * s;
    this.world.moveCircle(this.x[i], this.z[i], this.y[i], mx, mz, 0.3, this.out);
    const moved = Math.hypot(this.out.x - this.x[i], this.out.z - this.z[i]);
    this.x[i] = this.out.x;
    this.z[i] = this.out.z;
    this.y[i] = this.world.groundY(this.x[i], this.z[i], this.y[i], 0.7);
    this.stuck[i] = moved < s * 0.25 ? this.stuck[i] + dt : 0;
    this.yaw[i] = Math.atan2(dx, dz);
    this.speed[i] = speed;
    this.phase[i] += speed * dt * 2.4;
    if (this.stuck[i] > 0.15) {
      // Pressing against a door? Open it, or bash it.
      for (const di of this.world.doorsNear(this.x[i], this.z[i])) {
        const door = this.nav.map.doors[di];
        if (Math.abs(door.y - this.y[i]) > 1.5 || Math.hypot(door.x - this.x[i], door.z - this.z[i]) > 1.6) continue;
        if (door.barricadeHp > 0 || (zombie && door.shutHp > 0)) {
          this.edgeDoor[i] = di;
          this.bash(i, dt);
        } else {
          door.openTarget = 1;
          door.lastUse = this.time;
          if (!zombie) door.shutHp = 0;
        }
      }
    }
    return d;
  }

  // ---------------------------------------------------------------- civilians

  private stepCivilian(i: number, dt: number, near: boolean): void {
    const rules = RULES[this.difficulty];
    const st = this.state[i];
    // Sensing.
    this.senseT[i] -= dt;
    if (this.senseT[i] <= 0) {
      this.senseT[i] = 0.25 + this.rnd() * 0.15;
      this.civSense(i, near, rules.reaction);
    }
    const state = this.state[i];
    if (state === C_WAIT || state === C_HIDE) {
      this.timer[i] -= dt;
      this.speed[i] = 0;
      if (this.timer[i] <= 0) {
        this.state[i] = C_WALK;
        const indoor = this.rnd() < 0.4;
        const arr = indoor ? this.nav.indoor : this.nav.walkOutdoor;
        this.stroll(i);
        this.requestPath(i, arr[Math.floor(this.rnd() * arr.length)]);
      }
      return;
    }
    if (state === C_WALK) {
      // Strolling: the odd stop to look around, and the odd change of mind.
      if (this.pause[i] > 0) {
        this.pause[i] -= dt;
        this.speed[i] = 0;
        return;
      }
      const roll = this.rnd();
      if (roll < dt * 0.03) {
        this.pause[i] = 0.8 + this.rnd() * 2.2;
        this.speed[i] = 0;
        return;
      }
      if (roll > 1 - dt * 0.006 && this.path[i]) {
        this.path[i] = null;
        this.state[i] = C_WAIT;
        this.timer[i] = 0.4 + this.rnd() * 1.2;
        this.speed[i] = 0;
        return;
      }
    }
    // Walking or fleeing along a path.
    if (!this.path[i]) {
      if (this.reqDest[i] < 0) {
        this.state[i] = C_WAIT;
        this.timer[i] = 1 + this.rnd() * 2;
      }
      this.speed[i] = 0;
      return;
    }
    const flee = state === C_FLEE;
    const r = this.moveAlongPath(i, dt, flee ? CIV_SPEED : CIV_WALK * this.spd[i], near, false);
    if (r === "blocked") {
      const p = this.path[i]!;
      this.requestPath(i, p[p.length - 1]);
      return;
    }
    if (r === "arrived") {
      this.path[i] = null;
      if (flee) {
        if (RULES[this.difficulty].hideIndoors && this.nav.map.nav.flag[this.lastNode[i]] === 1) {
          const di = this.passedDoor[i];
          if (di >= 0) {
            const door = this.nav.map.doors[di];
            if (door.barricadeHp <= 0) {
              door.shutHp = RULES[this.difficulty].shutDoorHp;
              door.openTarget = 0;
            }
          }
          this.state[i] = C_HIDE;
          const ht = RULES[this.difficulty].hideTime;
          this.timer[i] = ht[0] + this.rnd() * (ht[1] - ht[0]);
        } else {
          this.state[i] = C_WAIT;
          this.timer[i] = 4 + this.rnd() * 4;
        }
      } else {
        this.state[i] = C_WAIT;
        const indoors = this.nav.map.nav.flag[this.lastNode[i]] === 1;
        this.timer[i] = indoors ? 15 + this.rnd() * 45 : 3 + this.rnd() * 9;
      }
      this.speed[i] = 0;
    } else if (r === "moving" && flee && near) {
      // Panic: if a zombie is closing in, break away from it directly.
      const z = this.nearest(KIND_ZOMBIE, this.x[i], this.y[i], this.z[i], 5);
      if (z >= 0) {
        const ax = this.x[i] - this.x[z];
        const az = this.z[i] - this.z[z];
        const al = Math.hypot(ax, az) || 1;
        this.world.moveCircle(this.x[i], this.z[i], this.y[i], (ax / al) * CIV_SPEED * dt * 0.5, (az / al) * CIV_SPEED * dt * 0.5, 0.3, this.out);
        this.x[i] = this.out.x;
        this.z[i] = this.out.z;
      }
    }
    void st;
  }

  private civSense(i: number, near: boolean, reaction: "early" | "sight" | "attack"): void {
    const state = this.state[i];
    if (state === C_HIDE) return;
    const range = RULES[this.difficulty].civNotice[near ? 0 : 1];
    let threatX = 0;
    let threatZ = 0;
    let threat = false;
    const z = this.nearest(KIND_ZOMBIE, this.x[i], this.y[i], this.z[i], range);
    if (z >= 0) {
      const visible = !near || reaction === "attack" || this.world.los(this.x[i], this.y[i] + 1.5, this.z[i], this.x[z], this.y[z] + 1.5, this.z[z]);
      if (visible) {
        threat = true;
        threatX = this.x[z];
        threatZ = this.z[z];
      }
    }
    if (!threat && reaction === "early" && state !== C_FLEE) {
      // Early reactors also catch fear from panicked neighbours.
      const cx = Grid.cell(this.x[i]);
      const cz = Grid.cell(this.z[i]);
      const cr = near ? 3 : 1;
      outer: for (let zz = Math.max(0, cz - cr); zz <= Math.min(GRID_W - 1, cz + cr); zz++) {
        for (let xx = Math.max(0, cx - cr); xx <= Math.min(GRID_W - 1, cx + cr); xx++) {
          for (let j = this.civGrid.head[zz * GRID_W + xx]; j !== -1; j = this.civGrid.next[j]) {
            if (j === i || this.state[j] !== C_FLEE) continue;
            const dx = this.x[j] - this.x[i];
            const dz = this.z[j] - this.z[i];
            if (dx * dx + dz * dz > (near ? 14 : 6) ** 2 || Math.abs(this.y[j] - this.y[i]) > 2.2) continue;
            threat = true;
            threatX = this.x[j];
            threatZ = this.z[j];
            break outer;
          }
        }
      }
    }
    if (!threat) return;
    if (state === C_FLEE) return;
    this.state[i] = C_FLEE;
    if (this.time - this.lastScream[i] > 2.5) {
      this.lastScream[i] = this.time;
      this.emit("scream", i);
    }
    // Pick a refuge: indoors on Easy, otherwise just away from the threat.
    const arr = RULES[this.difficulty].hideIndoors ? this.nav.indoor : this.rnd() < 0.5 ? this.nav.outdoor : this.nav.indoor;
    const nav = this.nav.map.nav;
    let best = -1;
    let bestScore = -Infinity;
    for (let k = 0; k < 8; k++) {
      const n = arr[Math.floor(this.rnd() * arr.length)];
      const dMe = Math.hypot(nav.x[n] - this.x[i], nav.z[n] - this.z[i]);
      if (dMe < 8 || dMe > 90) continue;
      const dT = Math.hypot(nav.x[n] - threatX, nav.z[n] - threatZ);
      const score = dT - 0.7 * dMe;
      if (score > bestScore) {
        bestScore = score;
        best = n;
      }
    }
    if (best < 0) best = arr[Math.floor(this.rnd() * arr.length)];
    this.requestPath(i, best);
  }

  // ---------------------------------------------------------------- zombies

  private stepZombie(i: number, dt: number, near: boolean, player: Human, bots: Human[]): void {
    this.biteCd[i] -= dt;
    // Touch infection: instant.
    this.touch(i);
    // Swarm: everyone converges on the player (a zombie already routing somewhere keeps going until it arrives).
    if (this.swarm) {
      const sst = this.state[i];
      if (sst !== Z_CHASE && !(sst === Z_SEEK && (this.path[i] || this.reqDest[i] >= 0))) {
        this.state[i] = Z_CHASE;
        this.target[i] = TARGET_PLAYER;
        this.path[i] = null;
        this.timer[i] = 1;
      } else if (sst === Z_CHASE) this.target[i] = TARGET_PLAYER;
    }
    // Sensing.
    this.senseT[i] -= dt;
    if (this.senseT[i] <= 0 && !this.swarm) {
      this.senseT[i] = 0.3 + this.rnd() * 0.2;
      this.zombieSense(i, near, player, bots);
    }
    const st = this.state[i];
    if (near) this.zombieWatchdog(i, dt);
    if (st === Z_CHASE) {
      this.zombieChase(i, dt, near, player, bots);
      return;
    }
    if (st === Z_LURK) {
      this.timer[i] -= dt;
      this.speed[i] = 0;
      if (this.timer[i] <= 0) this.zombieNextWander(i);
      return;
    }
    // Wander / seek along a path.
    if (!this.path[i]) {
      if (this.reqDest[i] < 0) {
        this.timer[i] -= dt;
        this.speed[i] = 0;
        if (this.timer[i] <= 0) this.zombieNextWander(i);
      }
      return;
    }
    const r = this.moveAlongPath(i, dt, st === Z_SEEK ? ZOMBIE_SPEED * 0.7 : ZOMBIE_WANDER, near, true);
    if (r === "arrived") {
      this.path[i] = null;
      this.speed[i] = 0;
      const flag = this.nav.map.nav.flag[this.lastNode[i]];
      const lurk = RULES[this.difficulty].zombieLurk;
      if ((flag === 1 || flag === 3) && this.rnd() < lurk.chance) {
        this.state[i] = Z_LURK;
        this.timer[i] = (lurk.min + this.rnd() * (lurk.max - lurk.min)) * (this.night ? NIGHT_LURK[this.difficulty] : 1);
      } else {
        this.state[i] = Z_WANDER;
        this.timer[i] = 1 + this.rnd() * 5;
      }
    }
  }

  /**
   * Stuck detection: a zombie that means to move but makes < 0.5 m of progress in 1.5 s re-paths; if it is still stuck
   * at the next checkpoint it avoids the door it was using (or the nearest one) and routes through the next-nearest door.
   */
  private zombieWatchdog(i: number, dt: number): void {
    const moving = this.speed[i] > 0.1 && this.time - this.bashT[i] > 0.6;
    if (!moving) {
      this.progT[i] = 0;
      this.progX[i] = this.x[i];
      this.progZ[i] = this.z[i];
      return;
    }
    this.progT[i] += dt;
    if (this.progT[i] < 1.5) return;
    const moved = Math.hypot(this.x[i] - this.progX[i], this.z[i] - this.progZ[i]);
    this.progT[i] = 0;
    this.progX[i] = this.x[i];
    this.progZ[i] = this.z[i];
    if (moved >= 0.5) {
      this.stuckLvl[i] = 0;
      return;
    }
    this.stuckLvl[i]++;
    this.stuckEvents++;
    if (this.stuckLvl[i] >= 2) {
      let door = this.edgeDoor[i];
      if (door < 0) {
        let bd = 6;
        for (const di of this.world.doorsNear(this.x[i], this.z[i])) {
          const d = this.nav.map.doors[di];
          const dd = Math.hypot(d.x - this.x[i], d.z - this.z[i]);
          if (dd < bd) {
            bd = dd;
            door = di;
          }
        }
      }
      this.avoidDoor[i] = door;
    }
    const path = this.path[i];
    let dest = path ? path[path.length - 1] : -1;
    if (dest < 0) dest = this.nav.nearestNode(this.lastSeenX[i], this.y[i], this.lastSeenZ[i]);
    this.path[i] = null;
    this.losOk[i] = 0;
    this.losT[i] = this.time + 1.2; // take the nav route for a moment instead of the straight line
    if (this.state[i] === Z_CHASE) this.state[i] = Z_SEEK;
    this.requestPath(i, dest);
  }

  /**
   * Hard overlap resolution for one zombie: push it out of other zombies (min spacing ZOMBIE_SPACING), the player and
   * squad bots. Uses the zombie grid (3x3 cells), so the cost is linear in the crowd. Civilians are not pushed: a
   * zombie touching one turns it on the spot.
   */
  private separateZombie(i: number, player: Human, bots: Human[]): void {
    if (this.kind[i] !== KIND_ZOMBIE) return;
    const xi = this.x[i];
    const zi = this.z[i];
    const yi = this.y[i];
    let px = 0;
    let pz = 0;
    const cx = Grid.cell(xi);
    const cz = Grid.cell(zi);
    for (let zz = Math.max(0, cz - 1); zz <= Math.min(GRID_W - 1, cz + 1); zz++) {
      for (let xx = Math.max(0, cx - 1); xx <= Math.min(GRID_W - 1, cx + 1); xx++) {
        for (let j = this.zomGrid.head[zz * GRID_W + xx]; j !== -1; j = this.zomGrid.next[j]) {
          if (j === i || this.kind[j] !== KIND_ZOMBIE || Math.abs(yi - this.y[j]) > 1.5) continue;
          let dx = xi - this.x[j];
          let dz = zi - this.z[j];
          const d2 = dx * dx + dz * dz;
          if (d2 >= ZOMBIE_SPACING * ZOMBIE_SPACING) continue;
          let d = Math.sqrt(d2);
          if (d < 1e-3) {
            // Exactly on top of each other: split along a direction unique to this pair.
            const ang = (i * 2.399963 + j * 1.618) % (Math.PI * 2);
            dx = Math.cos(ang);
            dz = Math.sin(ang);
            d = 0;
          } else {
            dx /= d;
            dz /= d;
          }
          const push = (ZOMBIE_SPACING - d) * 0.75;
          px += dx * push;
          pz += dz * push;
        }
      }
    }
    const away = (ox: number, oy: number, oz: number): void => {
      if (Math.abs(yi - oy) > 1.5) return;
      const dx = xi - ox;
      const dz = zi - oz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= ZOMBIE_BODY_CLEAR * ZOMBIE_BODY_CLEAR) return;
      const d = Math.sqrt(d2);
      if (d < 1e-3) {
        px += ZOMBIE_BODY_CLEAR;
        return;
      }
      px += (dx / d) * (ZOMBIE_BODY_CLEAR - d);
      pz += (dz / d) * (ZOMBIE_BODY_CLEAR - d);
    };
    if (player.alive) away(player.x, player.y, player.z);
    for (let b = 0; b < bots.length; b++) if (bots[b].alive) away(bots[b].x, bots[b].y, bots[b].z);
    if (px === 0 && pz === 0) return;
    const m = Math.hypot(px, pz);
    if (m > 0.5) {
      px *= 0.5 / m;
      pz *= 0.5 / m;
    }
    this.world.moveCircle(xi, zi, yi, px, pz, 0.3, this.out);
    this.x[i] = this.out.x;
    this.z[i] = this.out.z;
    this.y[i] = this.world.groundY(this.x[i], this.z[i], yi, 0.7);
  }

  /**
   * Night search: pick an indoor node (same building first) on another floor, preferring the floor directly above,
   * so zombies sweep buildings floor by floor.
   */
  private nightSearchDest(i: number): number {
    const nav = this.nav.map.nav;
    const here = this.lastNode[i] >= 0 ? this.lastNode[i] : this.nav.nearestNode(this.x[i], this.y[i], this.z[i]);
    const arr = this.nav.indoor;
    let best = -1;
    let bestScore = Infinity;
    for (let k = 0; k < 14; k++) {
      const n = arr[Math.floor(this.rnd() * arr.length)];
      const d = Math.hypot(nav.x[n] - this.x[i], nav.z[n] - this.z[i]);
      if (d > 45) continue;
      const dy = nav.y[n] - this.y[i];
      const sameB = nav.building[n] === nav.building[here] ? 0 : 30;
      const floorPen = Math.abs(dy) < 1 ? 12 : dy > 0 ? Math.abs(dy) * 1.5 : Math.abs(dy) * 3;
      const score = sameB + floorPen + d * 0.3 + this.rnd() * 4;
      if (score < bestScore) {
        bestScore = score;
        best = n;
      }
    }
    return best;
  }

  private zombieNextWander(i: number): void {
    this.state[i] = Z_WANDER;
    const r = this.rnd();
    if (this.night && r < 0.8) {
      const n = this.nightSearchDest(i);
      if (n >= 0) {
        this.requestPath(i, n);
        this.timer[i] = 2;
        return;
      }
    }
    const arr = r < 0.6 ? this.nav.indoor : r < 0.9 ? this.nav.outdoor : this.nav.zombieDest;
    this.requestPath(i, arr[Math.floor(this.rnd() * arr.length)]);
    this.timer[i] = 2;
  }

  private touch(i: number): void {
    const cx = Grid.cell(this.x[i]);
    const cz = Grid.cell(this.z[i]);
    const r2 = TOUCH_RADIUS * TOUCH_RADIUS;
    for (let zz = Math.max(0, cz - 1); zz <= Math.min(GRID_W - 1, cz + 1); zz++) {
      for (let xx = Math.max(0, cx - 1); xx <= Math.min(GRID_W - 1, cx + 1); xx++) {
        for (let j = this.civGrid.head[zz * GRID_W + xx]; j !== -1; j = this.civGrid.next[j]) {
          if (this.kind[j] !== KIND_CIV) continue;
          const dx = this.x[j] - this.x[i];
          const dz = this.z[j] - this.z[i];
          if (dx * dx + dz * dz < r2 && Math.abs(this.y[j] - this.y[i]) < 1.5) {
            // Walls between them? Close-range check only matters for near actors; the radius is small enough to ignore.
            this.infect(j);
          }
        }
      }
    }
  }

  private zombieSense(i: number, near: boolean, player: Human, bots: Human[]): void {
    const sight = RULES[this.difficulty].zombieSight[near ? 0 : 1];
    const ex = this.x[i];
    const ey = this.y[i];
    const ez = this.z[i];
    // Candidate list (nearest few).
    let c0 = NO_TARGET;
    let c1 = NO_TARGET;
    let c2 = NO_TARGET;
    let d0 = sight * sight;
    let d1 = d0;
    let d2 = d0;
    const consider = (id: number, x: number, y: number, z: number): void => {
      if (Math.abs(y - ey) > 2.2) return;
      const d = (x - ex) ** 2 + (z - ez) ** 2;
      if (d >= d2) return;
      if (d < d0) {
        c2 = c1; d2 = d1; c1 = c0; d1 = d0; c0 = id; d0 = d;
      } else if (d < d1) {
        c2 = c1; d2 = d1; c1 = id; d1 = d;
      } else {
        c2 = id; d2 = d;
      }
    };
    const cr = Math.ceil(sight / CELL);
    const cx = Grid.cell(ex);
    const cz = Grid.cell(ez);
    for (let zz = Math.max(0, cz - cr); zz <= Math.min(GRID_W - 1, cz + cr); zz++) {
      for (let xx = Math.max(0, cx - cr); xx <= Math.min(GRID_W - 1, cx + cr); xx++) {
        for (let j = this.civGrid.head[zz * GRID_W + xx]; j !== -1; j = this.civGrid.next[j]) {
          if (this.kind[j] === KIND_CIV) consider(j, this.x[j], this.y[j], this.z[j]);
        }
      }
    }
    if (player.alive) consider(TARGET_PLAYER, player.x, player.y, player.z);
    for (let b = 0; b < bots.length; b++) if (bots[b].alive) consider(-2 - b, bots[b].x, bots[b].y, bots[b].z);
    for (const c of [c0, c1, c2]) {
      if (c === NO_TARGET) continue;
      const tx = c >= 0 ? this.x[c] : c === TARGET_PLAYER ? player.x : bots[-2 - c].x;
      const ty = c >= 0 ? this.y[c] : c === TARGET_PLAYER ? player.y : bots[-2 - c].y;
      const tz = c >= 0 ? this.z[c] : c === TARGET_PLAYER ? player.z : bots[-2 - c].z;
      if (!near || this.world.los(ex, ey + 1.5, ez, tx, ty + 1.5, tz)) {
        this.target[i] = c;
        this.lastSeenX[i] = tx;
        this.lastSeenZ[i] = tz;
        if (this.state[i] !== Z_CHASE) {
          this.state[i] = Z_CHASE;
          this.path[i] = null;
          this.timer[i] = 0;
        }
        return;
      }
    }
    this.zombieSmell(i, player, bots);
  }

  /**
   * Zombies smell and hear people inside buildings within ZOMBIE_SMELL metres, through walls. They route to the
   * building via the nav graph (which picks the cheapest usable door; barricades cost extra, so an open door wins).
   */
  private zombieSmell(i: number, player: Human, bots: Human[]): void {
    const st = this.state[i];
    if (st === Z_CHASE || this.time < this.smellT[i]) return;
    if (st === Z_SEEK && (this.path[i] || this.reqDest[i] >= 0)) return;
    this.smellT[i] = this.time + 1.2 + this.rnd() * 0.8;
    // Each whiff is only followed sometimes, so zombies are not all pulled off the streets into buildings.
    if (this.rnd() > Math.min(1, SMELL_CHANCE[this.difficulty] * (this.night ? NIGHT_SMELL_BOOST[this.difficulty] : 1))) return;
    const ex = this.x[i];
    const ez = this.z[i];
    const r2 = ZOMBIE_SMELL * ZOMBIE_SMELL;
    let best = NO_TARGET;
    let bd = r2;
    let bx = 0;
    let by = 0;
    let bz = 0;
    const cr = Math.ceil(ZOMBIE_SMELL / CELL);
    const cx = Grid.cell(ex);
    const cz = Grid.cell(ez);
    const consider = (id: number, x: number, y: number, z: number): void => {
      const d = (x - ex) ** 2 + (z - ez) ** 2;
      if (d >= bd || !this.world.buildingAt(x, z)) return;
      bd = d;
      best = id;
      bx = x;
      by = y;
      bz = z;
    };
    for (let zz = Math.max(0, cz - cr); zz <= Math.min(GRID_W - 1, cz + cr); zz++) {
      for (let xx = Math.max(0, cx - cr); xx <= Math.min(GRID_W - 1, cx + cr); xx++) {
        for (let j = this.civGrid.head[zz * GRID_W + xx]; j !== -1; j = this.civGrid.next[j]) {
          if (this.kind[j] === KIND_CIV) consider(j, this.x[j], this.y[j], this.z[j]);
        }
      }
    }
    if (player.alive) consider(TARGET_PLAYER, player.x, player.y, player.z);
    for (let b = 0; b < bots.length; b++) if (bots[b].alive) consider(-2 - b, bots[b].x, bots[b].y, bots[b].z);
    if (best === NO_TARGET) return;
    const dest = best >= 0 && this.lastNode[best] >= 0 ? this.lastNode[best] : this.nav.nearestNode(bx, by, bz);
    if (dest < 0) return;
    this.lastSeenX[i] = bx;
    this.lastSeenZ[i] = bz;
    this.state[i] = Z_SEEK;
    this.requestPath(i, dest);
  }

  private zombieChase(i: number, dt: number, near: boolean, player: Human, bots: Human[]): void {
    const t = this.target[i];
    let tx = 0;
    let ty = 0;
    let tz = 0;
    let valid = false;
    if (t >= 0) {
      if (this.kind[t] === KIND_CIV) {
        tx = this.x[t]; ty = this.y[t]; tz = this.z[t]; valid = true;
      }
    } else if (t === TARGET_PLAYER) {
      if (player.alive) {
        tx = player.x; ty = player.y; tz = player.z; valid = true;
      }
    } else if (t !== NO_TARGET) {
      const b = bots[-2 - t];
      if (b && b.alive) {
        tx = b.x; ty = b.y; tz = b.z; valid = true;
      }
    }
    const swarming = this.swarm && t === TARGET_PLAYER;
    if (!valid || (!swarming && Math.hypot(tx - this.x[i], tz - this.z[i]) > RULES[this.difficulty].zombieChaseLose)) {
      // Lost the target: check the last known position, then go back to wandering.
      this.target[i] = NO_TARGET;
      this.state[i] = Z_SEEK;
      this.requestPath(i, this.nav.nearestNode(this.lastSeenX[i], this.y[i], this.lastSeenZ[i]));
      return;
    }
    const dist = Math.hypot(tx - this.x[i], tz - this.z[i]);
    this.timer[i] += dt;
    const sameLevel = Math.abs(ty - this.y[i]) < 1.8;
    // Never steer straight through a wall: the direct line needs a clear view of the target (cached a few times a second).
    if (near && sameLevel && this.time >= this.losT[i]) {
      this.losT[i] = this.time + 0.25;
      this.losOk[i] = dist < 2.5 || this.world.los(this.x[i], this.y[i] + 1.2, this.z[i], tx, ty + 1.2, tz) ? 1 : 0;
    }
    if (near && sameLevel && this.losOk[i]) {
      if (dist < ZOMBIE_REACH && t < 0 && this.biteCd[i] <= 0) {
        this.biteCd[i] = ZOMBIE_BITE_COOLDOWN;
        this.emit("bite", i);
        this.hooks.bite(t, i);
      }
      if (dist > ZOMBIE_REACH * 0.7) this.moveDirect(i, dt, ZOMBIE_SPEED, tx, tz, true);
      else this.speed[i] = 0;
      this.lastSeenX[i] = tx;
      this.lastSeenZ[i] = tz;
      // Direct line blocked for a while (stairs, doors, corners): route by the nav graph instead.
      if (this.stuck[i] > 0.6) {
        this.stuck[i] = 0;
        this.state[i] = Z_SEEK;
        this.requestPath(i, this.nav.nearestNode(tx, ty, tz));
      }
    } else {
      // Cheap chase / different level: follow the graph to the target's node.
      if (!this.path[i] && this.reqDest[i] < 0 && this.timer[i] > (swarming && !near ? 2 : 0.8)) {
        this.timer[i] = 0;
        const dest = swarming && this.swarmNode >= 0 ? this.swarmNode : t >= 0 && this.lastNode[t] >= 0 ? this.lastNode[t] : this.nav.nearestNode(tx, ty, tz);
        this.requestPath(i, dest);
      }
      if (this.path[i]) {
        const r = this.moveAlongPath(i, dt, ZOMBIE_SPEED, near, true);
        if (r === "arrived") this.path[i] = null;
      } else this.speed[i] = 0;
    }
  }

  /** Start the swarm: every living zombie targets the player right now. */
  beginSwarm(player: Human): void {
    this.swarm = true;
    this.swarmNode = this.nav.nearestNode(player.x, player.y, player.z);
    this.swarmNodeT = this.time + 0.5;
    for (let i = 0; i < this.count; i++) {
      if (this.kind[i] !== KIND_ZOMBIE) continue;
      this.state[i] = Z_CHASE;
      this.target[i] = TARGET_PLAYER;
      this.path[i] = null;
      this.timer[i] = 1;
      this.lastSeenX[i] = player.x;
      this.lastSeenZ[i] = player.z;
    }
  }

  /** True when zombie `i` is hunting the player (test helper). */
  targetsPlayer(i: number): boolean {
    return this.kind[i] === KIND_ZOMBIE && this.state[i] === Z_CHASE && this.target[i] === TARGET_PLAYER;
  }

  setBarricade(doorId: number): void {
    const d = this.nav.map.doors[doorId];
    d.barricadeHp = BARRICADE_HP;
    d.barricadeProgress = 1;
    d.shutHp = 0;
    d.openTarget = 0;
  }
}
