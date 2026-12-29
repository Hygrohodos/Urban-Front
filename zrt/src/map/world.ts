/** Collision, ground-height and line-of-sight queries over a generated map. Pure (no three.js). */
import type { Building, Door, MapData } from "./types";

const CELL = 8;
const HALF = 200;
const GW = 50;

export interface MoveOut {
  x: number;
  z: number;
}

export function doorSolid(d: Door): boolean {
  return d.openT < 0.55 || d.barricadeHp > 0;
}

export class World {
  readonly map: MapData;
  private wallCells: number[][];
  private surfCells: number[][];
  private doorCells: number[][];
  private bldCells: number[][];
  private basementCells: Uint8Array;
  // Flat wall arrays for speed.
  private wx0: Float32Array;
  private wx1: Float32Array;
  private wz0: Float32Array;
  private wz1: Float32Array;
  private wy0: Float32Array;
  private wy1: Float32Array;
  private wdoor: Int32Array;

  constructor(map: MapData) {
    this.map = map;
    const n = map.walls.length;
    this.wx0 = new Float32Array(n);
    this.wx1 = new Float32Array(n);
    this.wz0 = new Float32Array(n);
    this.wz1 = new Float32Array(n);
    this.wy0 = new Float32Array(n);
    this.wy1 = new Float32Array(n);
    this.wdoor = new Int32Array(n);
    const mk = (): number[][] => Array.from({ length: GW * GW }, () => []);
    this.wallCells = mk();
    this.surfCells = mk();
    this.doorCells = mk();
    this.bldCells = mk();
    this.basementCells = new Uint8Array(GW * GW);
    map.walls.forEach((w, i) => {
      this.wx0[i] = w.x0;
      this.wx1[i] = w.x1;
      this.wz0[i] = w.z0;
      this.wz1[i] = w.z1;
      this.wy0[i] = w.y0;
      this.wy1[i] = w.y1;
      this.wdoor[i] = w.door;
      this.insert(this.wallCells, i, w.x0, w.x1, w.z0, w.z1);
    });
    // Trees: trunk colliders.
    map.surfaces.forEach((s, i) => this.insert(this.surfCells, i, s.x0, s.x1, s.z0, s.z1));
    map.doors.forEach((d, i) => this.insert(this.doorCells, i, d.x - 1, d.x + 1, d.z - 1, d.z + 1));
    map.buildings.forEach((b, i) => this.insert(this.bldCells, i, b.x0, b.x1, b.z0, b.z1));
    for (const f of map.basementFootprints) {
      for (let cz = this.ci(f.z0); cz <= this.ci(f.z1); cz++) {
        for (let cx = this.ci(f.x0); cx <= this.ci(f.x1); cx++) this.basementCells[cz * GW + cx] = 1;
      }
    }
  }

  private ci(v: number): number {
    return Math.max(0, Math.min(GW - 1, Math.floor((v + HALF) / CELL)));
  }

  private insert(cells: number[][], idx: number, x0: number, x1: number, z0: number, z1: number): void {
    for (let cz = this.ci(z0); cz <= this.ci(z1); cz++) {
      for (let cx = this.ci(x0); cx <= this.ci(x1); cx++) cells[cz * GW + cx].push(idx);
    }
  }

  inBounds(x: number, z: number): boolean {
    return x > -HALF + 0.5 && x < HALF - 0.5 && z > -HALF + 0.5 && z < HALF - 0.5;
  }

  buildingAt(x: number, z: number): Building | null {
    const cell = this.bldCells[this.ci(z) * GW + this.ci(x)];
    for (const i of cell) {
      const b = this.map.buildings[i];
      if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1) return b;
    }
    return null;
  }

  private inBasementFootprint(x: number, z: number): boolean {
    if (!this.basementCells[this.ci(z) * GW + this.ci(x)]) return false;
    for (const f of this.map.basementFootprints) if (x >= f.x0 && x <= f.x1 && z >= f.z0 && z <= f.z1) return true;
    return false;
  }

  /** Highest walkable surface at (x,z) that is no more than `step` above yRef. */
  groundY(x: number, z: number, yRef: number, step = 0.6): number {
    let best = -Infinity;
    const limit = yRef + step;
    const cell = this.surfCells[this.ci(z) * GW + this.ci(x)];
    const surfs = this.map.surfaces;
    for (let i = 0; i < cell.length; i++) {
      const s = surfs[cell[i]];
      if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) continue;
      let y = s.yLo;
      if (s.yHi !== s.yLo) {
        const t = s.ax === 0 ? (x - s.x0) / (s.x1 - s.x0) : (z - s.z0) / (s.z1 - s.z0);
        y = s.yLo + (s.yHi - s.yLo) * Math.max(0, Math.min(1, t));
      }
      if (y <= limit && y > best) best = y;
    }
    if (!this.inBasementFootprint(x, z) && 0 <= limit && best < 0) best = 0;
    if (best === -Infinity) return yRef;
    return best;
  }

  private wallRelevant(i: number, y: number): boolean {
    if (this.wy1[i] <= y + 0.35 || this.wy0[i] >= y + 1.7) return false;
    const d = this.wdoor[i];
    if (d >= 0 && !doorSolid(this.map.doors[d])) return false;
    return true;
  }

  /** Move a circle (radius r) by (dx,dz) at height y, sliding along walls. */
  moveCircle(x: number, z: number, y: number, dx: number, dz: number, r: number, out: MoveOut): void {
    let nx = x;
    let nz = z;
    if (dx !== 0) {
      const tx = x + dx;
      if (!this.hits(tx, z, y, r) || this.hits(x, z, y, r)) nx = tx;
    }
    if (dz !== 0) {
      const tz = z + dz;
      if (!this.hits(nx, tz, y, r) || this.hits(nx, z, y, r)) nz = tz;
    }
    out.x = nx;
    out.z = nz;
  }

  hits(x: number, z: number, y: number, r: number): boolean {
    const cx0 = this.ci(x - r);
    const cx1 = this.ci(x + r);
    const cz0 = this.ci(z - r);
    const cz1 = this.ci(z + r);
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const cell = this.wallCells[cz * GW + cx];
        for (let k = 0; k < cell.length; k++) {
          const i = cell[k];
          if (x + r > this.wx0[i] && x - r < this.wx1[i] && z + r > this.wz0[i] && z - r < this.wz1[i] && this.wallRelevant(i, y)) return true;
        }
      }
    }
    return false;
  }

  /** Is the 3D point inside a wall, a floor slab, or below the terrain? Used for bullets and sight lines. */
  blockedPoint(x: number, y: number, z: number): boolean {
    const ci = this.ci(z) * GW + this.ci(x);
    const cell = this.wallCells[ci];
    for (let k = 0; k < cell.length; k++) {
      const i = cell[k];
      if (x > this.wx0[i] && x < this.wx1[i] && z > this.wz0[i] && z < this.wz1[i] && y > this.wy0[i] && y < this.wy1[i]) {
        const d = this.wdoor[i];
        if (d >= 0 && !doorSolid(this.map.doors[d])) continue;
        return true;
      }
    }
    const sc = this.surfCells[ci];
    for (let k = 0; k < sc.length; k++) {
      const s = this.map.surfaces[sc[k]];
      if (s.yLo === s.yHi && y <= s.yLo && y > s.yLo - 0.25 && x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1) return true;
    }
    if (y < 0 && !this.inBasementFootprint(x, z)) return true;
    return false;
  }

  /** Distance travelled along a ray before it hits the world (or maxDist). */
  rayDistance(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): number {
    const step = 0.3;
    for (let t = step; t < maxDist; t += step) {
      if (this.blockedPoint(ox + dx * t, oy + dy * t, oz + dz * t)) return t - step;
    }
    return maxDist;
  }

  /** Clear sight between two eye points. */
  los(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.5) return true;
    const step = 0.7;
    const n = Math.floor(len / step);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (this.blockedPoint(x0 + dx * t, y0 + dy * t, z0 + dz * t)) return false;
    }
    return true;
  }

  doorsNear(x: number, z: number): number[] {
    return this.doorCells[this.ci(z) * GW + this.ci(x)];
  }

  /** Advance door animation; doors left alone close after a short while. */
  updateDoors(dt: number, time: number): void {
    for (const d of this.map.doors) {
      if (d.barricadeHp > 0) {
        d.openTarget = 0;
      } else if (d.openTarget > 0 && time - d.lastUse > 2.5) {
        d.openTarget = 0;
      }
      if (d.openT !== d.openTarget) {
        const s = dt * 4;
        d.openT = d.openT < d.openTarget ? Math.min(d.openTarget, d.openT + s) : Math.max(d.openTarget, d.openT - s);
      }
    }
  }
}
