/** Waypoint graph search over the city nav data. Streets, plazas, rooms, doors and stairs are all nodes. */
import type { MapData } from "../map/types";
import type { World } from "../map/world";

const CELL = 8;
const HALF = 200;
const GW = 50;

export class Nav {
  readonly map: MapData;
  readonly world: World;
  private cells: number[][];
  private g: Float32Array;
  private stamp: Uint32Array;
  private closed: Uint32Array;
  private from: Int32Array;
  private run = 0;
  private heapN: Int32Array;
  private heapF: Float32Array;
  private heapSize = 0;
  /** Nodes civilians may pick as wander destinations. */
  readonly civDest: Int32Array;
  readonly zombieDest: Int32Array;
  readonly outdoor: Int32Array;
  /** Outdoor nodes calm civilians may walk to (everything but the road centre-line lattice). */
  readonly walkOutdoor: Int32Array;
  readonly indoor: Int32Array;
  /** Indoor nodes split by level, for the indoor spawn spread. */
  indoorGround: Int32Array;
  indoorUpper: Int32Array;
  /** Expansions spent so far (for the stress overlay). */
  expansions = 0;

  constructor(world: World) {
    this.world = world;
    this.map = world.map;
    const n = this.map.nav.count;
    this.g = new Float32Array(n);
    this.stamp = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.from = new Int32Array(n);
    this.heapN = new Int32Array(n * 4 + 16);
    this.heapF = new Float32Array(n * 4 + 16);
    this.cells = Array.from({ length: GW * GW }, () => []);
    const nav = this.map.nav;
    const civ: number[] = [];
    const zom: number[] = [];
    const out: number[] = [];
    const ind: number[] = [];
    for (let i = 0; i < n; i++) {
      this.cells[this.ci(nav.z[i]) * GW + this.ci(nav.x[i])].push(i);
      if (nav.flag[i] === 0 && nav.building[i] < 0) {
        civ.push(i);
        zom.push(i);
        out.push(i);
      } else if (nav.flag[i] === 1) {
        civ.push(i);
        zom.push(i);
        ind.push(i);
      } else if (nav.flag[i] === 3) {
        zom.push(i);
      }
    }
    this.civDest = Int32Array.from(civ);
    this.zombieDest = Int32Array.from(zom);
    this.outdoor = Int32Array.from(out);
    this.walkOutdoor = Int32Array.from(out.filter((n) => nav.lane[n] !== 1));
    this.indoor = Int32Array.from(ind);
    this.indoorGround = Int32Array.from(ind.filter((n) => Math.abs(nav.y[n]) < 1));
    this.indoorUpper = Int32Array.from(ind.filter((n) => Math.abs(nav.y[n]) >= 1));
    if (this.indoorGround.length === 0) this.indoorGround = this.indoor;
    if (this.indoorUpper.length === 0) this.indoorUpper = this.indoor;
  }

  private ci(v: number): number {
    return Math.max(0, Math.min(GW - 1, Math.floor((v + HALF) / CELL)));
  }

  doorBlocked(door: number): boolean {
    return door >= 0 && this.map.doors[door].barricadeHp > 0;
  }

  private push(node: number, f: number): void {
    let i = this.heapSize++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.heapF[p] <= f) break;
      this.heapF[i] = this.heapF[p];
      this.heapN[i] = this.heapN[p];
      i = p;
    }
    this.heapF[i] = f;
    this.heapN[i] = node;
  }

  private pop(): number {
    const top = this.heapN[0];
    const last = --this.heapSize;
    if (last > 0) {
      const f = this.heapF[last];
      const n = this.heapN[last];
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= last) break;
        if (c + 1 < last && this.heapF[c + 1] < this.heapF[c]) c++;
        if (this.heapF[c] >= f) break;
        this.heapF[i] = this.heapF[c];
        this.heapN[i] = this.heapN[c];
        i = c;
      }
      this.heapF[i] = f;
      this.heapN[i] = n;
    }
    return top;
  }

  /** A* from node `a` to node `b`. Civilians treat barricaded doors as walls; zombies path through them (and bash). */
  findPath(a: number, b: number, zombie: boolean, calm = false, avoid = -1): Int32Array | null {
    if (a === b) return Int32Array.of(a);
    const nav = this.map.nav;
    const doors = this.map.doors;
    this.run++;
    this.heapSize = 0;
    const run = this.run;
    this.g[a] = 0;
    this.stamp[a] = run;
    this.from[a] = -1;
    const bx = nav.x[b];
    const by = nav.y[b];
    const bz = nav.z[b];
    this.push(a, Math.hypot(nav.x[a] - bx, nav.y[a] - by, nav.z[a] - bz));
    let guard = 0;
    while (this.heapSize > 0 && guard++ < 9000) {
      const cur = this.pop();
      if (cur === b) {
        let len = 0;
        for (let n = cur; n !== -1; n = this.from[n]) len++;
        const path = new Int32Array(len);
        for (let n = cur, i = len - 1; n !== -1; n = this.from[n], i--) path[i] = n;
        this.expansions += guard;
        return path;
      }
      if (this.closed[cur] === run) continue;
      this.closed[cur] = run;
      const adj = nav.adj[cur];
      for (let i = 0; i < adj.length; i += 3) {
        const to = adj[i];
        if (this.closed[to] === run) continue;
        // Calm civilians stay off the road centre line.
        if (calm && nav.lane[to] === 1) continue;
        let cost = adj[i + 2];
        const di = adj[i + 1];
        if (di >= 0) {
          const d = doors[di];
          if (d.barricadeHp > 0) {
            if (!zombie) continue;
            cost += 10 + d.barricadeHp;
          } else if (d.shutHp > 0 && zombie) cost += 3;
          if (di === avoid) cost += 80;
        }
        const ng = this.g[cur] + cost;
        if (this.stamp[to] !== run || ng < this.g[to]) {
          this.stamp[to] = run;
          this.g[to] = ng;
          this.from[to] = cur;
          this.push(to, ng + Math.hypot(nav.x[to] - bx, nav.y[to] - by, nav.z[to] - bz));
        }
      }
    }
    this.expansions += guard;
    return null;
  }

  /** Nearest footpath (or plaza / curb) node to an outdoor point, or -1. */
  nearestWalkNode(x: number, z: number): number {
    const nav = this.map.nav;
    const cx = this.ci(x);
    const cz = this.ci(z);
    let best = -1;
    let bd = Infinity;
    for (let ring = 1; ring <= 4 && best < 0; ring++) {
      for (let zz = Math.max(0, cz - ring); zz <= Math.min(GW - 1, cz + ring); zz++) {
        for (let xx = Math.max(0, cx - ring); xx <= Math.min(GW - 1, cx + ring); xx++) {
          for (const n of this.cells[zz * GW + xx]) {
            if (nav.lane[n] !== 2 || nav.y[n] > 0.5) continue;
            const d = Math.hypot(nav.x[n] - x, nav.z[n] - z);
            if (d < bd) {
              bd = d;
              best = n;
            }
          }
        }
      }
    }
    return best;
  }

  /** Nearest node on the same level with a clear line, falling back to the plain nearest. */
  nearestNode(x: number, y: number, z: number): number {
    const nav = this.map.nav;
    const cx = this.ci(x);
    const cz = this.ci(z);
    let best = -1;
    let bestD = Infinity;
    let fallback = -1;
    let fallbackD = Infinity;
    for (let ring = 1; ring <= 3 && best < 0; ring++) {
      for (let zz = Math.max(0, cz - ring); zz <= Math.min(GW - 1, cz + ring); zz++) {
        for (let xx = Math.max(0, cx - ring); xx <= Math.min(GW - 1, cx + ring); xx++) {
          for (const n of this.cells[zz * GW + xx]) {
            if (Math.abs(nav.y[n] - y) > 2.0) continue;
            const d = Math.hypot(nav.x[n] - x, nav.z[n] - z);
            if (d < fallbackD) {
              fallbackD = d;
              fallback = n;
            }
            if (d < bestD && this.world.los(x, y + 1, z, nav.x[n], nav.y[n] + 1, nav.z[n])) {
              bestD = d;
              best = n;
            }
          }
        }
      }
    }
    return best >= 0 ? best : fallback;
  }
}
