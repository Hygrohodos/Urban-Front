import type { AABB } from "./types";

const CELL = 6;

type IndexedBox = AABB & { _i?: number };

class ColliderGrid {
  private cells = new Map<number, AABB[]>();
  private seen: Uint32Array;
  private stamp = 1;
  readonly boxes: AABB[];

  constructor(boxes: AABB[]) {
    this.boxes = boxes;
    this.seen = new Uint32Array(boxes.length);
    boxes.forEach((box, i) => {
      (box as IndexedBox)._i = i;
      const x0 = Math.floor(box.minX / CELL);
      const x1 = Math.floor(box.maxX / CELL);
      const z0 = Math.floor(box.minZ / CELL);
      const z1 = Math.floor(box.maxZ / CELL);
      for (let ix = x0; ix <= x1; ix++) {
        for (let iz = z0; iz <= z1; iz++) {
          const key = ix * 73856093 ^ iz * 19349663;
          const list = this.cells.get(key);
          if (list) list.push(box);
          else this.cells.set(key, [box]);
        }
      }
    });
  }

  forEach(minX: number, maxX: number, minZ: number, maxZ: number, visit: (box: AABB) => void): void {
    this.stamp += 1;
    if (this.stamp === 0xffffffff) {
      this.seen.fill(0);
      this.stamp = 1;
    }
    const x0 = Math.floor(minX / CELL);
    const x1 = Math.floor(maxX / CELL);
    const z0 = Math.floor(minZ / CELL);
    const z1 = Math.floor(maxZ / CELL);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const list = this.cells.get(ix * 73856093 ^ iz * 19349663);
        if (!list) continue;
        for (const box of list) {
          const id = (box as IndexedBox)._i ?? -1;
          if (id < 0 || this.seen[id] === this.stamp) continue;
          this.seen[id] = this.stamp;
          visit(box);
        }
      }
    }
  }
}

let grid: ColliderGrid | null = null;

/**
 * Marks the colliders added since `from` as staircase steps (walkable, never a CLIMB/vault target) and
 * replaces each step by a run of thin slices rising at most ~0.1 apiece. The visual steps stay as built,
 * but collision becomes a smooth ramp: the player circle (wider than a tread) can step onto it from any
 * side without catching on the next riser, and walking down snaps to the slice below.
 */
export function tagStairs(boxes: AABB[], from: number): void {
  const steps = boxes.slice(from);
  const out: AABB[] = [];
  // Consecutive steps of one flight touch and differ in height by one rise; flights meeting at an end
  // have equal heights there, so they stay separate.
  const near = (a: AABB, b: AABB) => {
    const dy = Math.abs(a.maxY - b.maxY);
    return (
      a.minX <= b.maxX + 0.05 && b.minX <= a.maxX + 0.05 && a.minZ <= b.maxZ + 0.05 && b.minZ <= a.maxZ + 0.05 &&
      Math.abs(a.minY - b.minY) < 0.01 && dy > 0.01 && dy <= 0.5
    );
  };
  const seen = new Set<AABB>();
  for (const first of steps) {
    if (seen.has(first)) continue;
    const group = [first];
    seen.add(first);
    for (let i = 0; i < group.length; i++) {
      for (const o of steps) if (!seen.has(o) && near(group[i], o)) (seen.add(o), group.push(o));
    }
    if (group.length < 2) {
      out.push({ ...first, stair: true });
      continue;
    }
    group.sort((a, b) => a.maxY - b.maxY);
    const lowStep = group[0];
    const highStep = group[group.length - 1];
    const dx = (highStep.minX + highStep.maxX - lowStep.minX - lowStep.maxX) / 2;
    const dz = (highStep.minZ + highStep.maxZ - lowStep.minZ - lowStep.maxZ) / 2;
    const alongX = Math.abs(dx) >= Math.abs(dz);
    const lowTop = lowStep.maxY;
    const highTop = highStep.maxY;
    const rise = (highTop - lowTop) / (group.length - 1);
    out.push({
      minX: Math.min(...group.map((g) => g.minX)),
      maxX: Math.max(...group.map((g) => g.maxX)),
      minZ: Math.min(...group.map((g) => g.minZ)),
      maxZ: Math.max(...group.map((g) => g.maxZ)),
      minY: lowStep.minY,
      maxY: highTop,
      stair: true,
      // Passes through the middle of each tread: half a rise below the first top, half above the last.
      ramp: { alongX, lowAtMin: (alongX ? dx : dz) > 0, yLow: lowTop - rise / 2, yRaw: highTop + rise / 2 },
    });
  }
  boxes.length = from;
  boxes.push(...out);
}

/** Walkable top of a collider at (x, z). Flat boxes return `maxY`; a stair ramp slopes along its run. */
export function boxTopAt(box: AABB, x: number, z: number): number {
  const r = box.ramp;
  if (!r) return box.maxY;
  const lo = r.alongX ? box.minX : box.minZ;
  const hi = r.alongX ? box.maxX : box.maxZ;
  const p = r.alongX ? x : z;
  let t = hi > lo ? (p - lo) / (hi - lo) : 0;
  t = Math.max(0, Math.min(1, t));
  if (!r.lowAtMin) t = 1 - t;
  return Math.min(box.maxY, r.yLow + (r.yRaw - r.yLow) * t);
}

/** Walkable surface height at (x, z) for feet at feetY: ground, or the highest collider top within a step-up. */
export function supportHeightAt(
  boxes: AABB[],
  groundHeight: (x: number, z: number) => number,
  x: number,
  z: number,
  feetY: number,
  stepHeight: number,
): number {
  let best = groundHeight(x, z);
  const R = 0.28;
  for (const box of collidersNear(boxes, x - R, x + R, z - R, z + R)) {
    // Stair slices are sampled at the walker's centre so the ramp neither leads nor lags the feet.
    const r = box.stair ? 0.03 : R;
    if (x < box.minX - r || x > box.maxX + r || z < box.minZ - r || z > box.maxZ + r) continue;
    const top = box.ramp ? boxTopAt(box, x, z) : box.maxY;
    if (top <= feetY + stepHeight && top >= best - 0.01) best = top;
  }
  return best;
}

export function indexColliders(boxes: AABB[]): void {
  grid = new ColliderGrid(boxes);
}

const nearScratch: AABB[] = [];
const alongScratch: AABB[] = [];

function fillNear(boxes: AABB[], minX: number, maxX: number, minZ: number, maxZ: number, out: AABB[]): AABB[] {
  if (!(grid && grid.boxes === boxes)) return boxes;
  out.length = 0;
  grid.forEach(minX, maxX, minZ, maxZ, (box) => out.push(box));
  return out;
}

export function collidersNear(boxes: AABB[], minX: number, maxX: number, minZ: number, maxZ: number): AABB[] {
  return fillNear(boxes, minX, maxX, minZ, maxZ, nearScratch);
}

export function collidersAlong(boxes: AABB[], ax: number, az: number, bx: number, bz: number, pad = 0): AABB[] {
  return fillNear(
    boxes,
    Math.min(ax, bx) - pad,
    Math.max(ax, bx) + pad,
    Math.min(az, bz) - pad,
    Math.max(az, bz) + pad,
    alongScratch,
  );
}

export function rayAabb(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  box: AABB,
  maxDist: number,
): number | null {
  let tmin = 0;
  let tmax = maxDist;
  const axes: Array<[number, number, number, number]> = [
    [ox, dx, box.minX, box.maxX],
    [oy, dy, box.minY, box.maxY],
    [oz, dz, box.minZ, box.maxZ],
  ];
  for (const [origin, dir, min, max] of axes) {
    if (Math.abs(dir) < 1e-8) {
      if (origin < min || origin > max) return null;
      continue;
    }
    let t1 = (min - origin) / dir;
    let t2 = (max - origin) / dir;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  if (box.ramp) {
    // A ramp is a wedge, not its bounding box: march the overlap and hit only where the ray is under the slope.
    for (let t = tmin; t <= tmax + 1e-6; t += 0.15) {
      const tt = Math.min(t, tmax);
      if (oy + dy * tt <= boxTopAt(box, ox + dx * tt, oz + dz * tt)) return tt;
    }
    return null;
  }
  return tmin;
}

function circleOverlaps(
  px: number,
  pz: number,
  radius: number,
  colliders: AABB[],
  y: number,
  height: number,
): boolean {
  const limit = Math.max(0.05, radius - 0.012);
  const nearby = fillNear(colliders, px - radius - 0.2, px + radius + 0.2, pz - radius - 0.2, pz + radius + 0.2, nearScratch);
  for (const box of nearby) {
    const nearestX = Math.max(box.minX, Math.min(px, box.maxX));
    const nearestZ = Math.max(box.minZ, Math.min(pz, box.maxZ));
    const top = box.ramp ? boxTopAt(box, nearestX, nearestZ) : box.maxY;
    if (y + height <= box.minY + 0.04 || y >= top - (box.stair ? 0.56 : 0.48)) continue;
    const dx = px - nearestX;
    const dz = pz - nearestZ;
    if (dx * dx + dz * dz < limit * limit) return true;
  }
  return false;
}

export function resolveCircle(
  x: number,
  z: number,
  radius: number,
  colliders: AABB[],
  y: number,
  height: number,
): { x: number; z: number } {
  let px = x;
  let pz = z;
  for (let iter = 0; iter < 4; iter++) {
    const nearby = fillNear(colliders, px - radius - 0.4, px + radius + 0.4, pz - radius - 0.4, pz + radius + 0.4, alongScratch);
    for (const box of nearby) {
      const nearestX = Math.max(box.minX, Math.min(px, box.maxX));
      const nearestZ = Math.max(box.minZ, Math.min(pz, box.maxZ));
      const top = box.ramp ? boxTopAt(box, nearestX, nearestZ) : box.maxY;
      if (y + height <= box.minY + 0.04 || y >= top - (box.stair ? 0.56 : 0.48)) continue;
      let dx = px - nearestX;
      let dz = pz - nearestZ;
      const distSq = dx * dx + dz * dz;
      if (distSq >= radius * radius) continue;
      if (distSq < 1e-8) {
        const left = px - box.minX;
        const right = box.maxX - px;
        const down = pz - box.minZ;
        const up = box.maxZ - pz;
        const m = Math.min(left, right, down, up);
        if (m === left) px = box.minX - radius;
        else if (m === right) px = box.maxX + radius;
        else if (m === down) pz = box.minZ - radius;
        else pz = box.maxZ + radius;
        continue;
      }
      const dist = Math.sqrt(distSq);
      const push = (radius - dist) / dist;
      px += dx * push;
      pz += dz * push;
    }
  }
  if (!circleOverlaps(px, pz, radius, colliders, y, height)) return { x: px, z: pz };

  for (let step = 1; step <= 20; step++) {
    const dist = step * 0.12;
    for (let k = 0; k < 24; k++) {
      const ang = (k / 24) * Math.PI * 2;
      const cx = x + Math.cos(ang) * dist;
      const cz = z + Math.sin(ang) * dist;
      if (!circleOverlaps(cx, cz, radius, colliders, y, height)) return { x: cx, z: cz };
    }
  }
  return { x: px, z: pz };
}

export interface SweepHit {
  t: number;
  nx: number;
  ny: number;
  nz: number;
}

function pointInBox(x: number, y: number, z: number, box: AABB, pad: number): boolean {
  return x >= box.minX - pad && x <= box.maxX + pad && y >= box.minY - pad && y <= box.maxY + pad && z >= box.minZ - pad && z <= box.maxZ + pad;
}

function boxNormal(x: number, y: number, z: number, box: AABB, radius: number): { nx: number; ny: number; nz: number } {
  const cx = Math.max(box.minX, Math.min(x, box.maxX));
  const cy = Math.max(box.minY, Math.min(y, box.maxY));
  const cz = Math.max(box.minZ, Math.min(z, box.maxZ));
  let dx = x - cx;
  let dy = y - cy;
  let dz = z - cz;
  const distSq = dx * dx + dy * dy + dz * dz;
  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    return { nx: dx / dist, ny: dy / dist, nz: dz / dist };
  }
  const left = x - (box.minX - radius);
  const right = box.maxX + radius - x;
  const down = y - (box.minY - radius);
  const up = box.maxY + radius - y;
  const back = z - (box.minZ - radius);
  const front = box.maxZ + radius - z;
  const nearest = Math.min(left, right, down, up, back, front);
  if (nearest === left) return { nx: -1, ny: 0, nz: 0 };
  if (nearest === right) return { nx: 1, ny: 0, nz: 0 };
  if (nearest === down) return { nx: 0, ny: -1, nz: 0 };
  if (nearest === up) return { nx: 0, ny: 1, nz: 0 };
  if (nearest === back) return { nx: 0, ny: 0, nz: -1 };
  return { nx: 0, ny: 0, nz: 1 };
}

function sweepBox(
  ax: number,
  ay: number,
  az: number,
  dx: number,
  dy: number,
  dz: number,
  box: AABB,
  radius: number,
): SweepHit | null {
  if (pointInBox(ax, ay, az, box, radius - 1e-4)) {
    const normal = boxNormal(ax, ay, az, box, radius);
    return { t: 0, ...normal };
  }
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-8) return null;
  const ndx = dx / len;
  const ndy = dy / len;
  const ndz = dz / len;
  const expanded: AABB = {
    minX: box.minX - radius,
    maxX: box.maxX + radius,
    minY: box.minY - radius,
    maxY: box.maxY + radius,
    minZ: box.minZ - radius,
    maxZ: box.maxZ + radius,
  };
  let tmin = 0;
  let tmax = len;
  let axis: "x" | "y" | "z" = "x";
  let sign = 1;
  const axes: Array<["x" | "y" | "z", number, number, number, number]> = [
    ["x", ax, ndx, expanded.minX, expanded.maxX],
    ["y", ay, ndy, expanded.minY, expanded.maxY],
    ["z", az, ndz, expanded.minZ, expanded.maxZ],
  ];
  for (const [name, origin, dir, min, max] of axes) {
    if (Math.abs(dir) < 1e-8) {
      if (origin < min || origin > max) return null;
      continue;
    }
    let t1 = (min - origin) / dir;
    let t2 = (max - origin) / dir;
    let enterSign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      enterSign = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      axis = name;
      sign = enterSign;
    }
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  if (tmin < 0 || tmin > len) return null;
  return {
    t: tmin / len,
    nx: axis === "x" ? sign : 0,
    ny: axis === "y" ? sign : 0,
    nz: axis === "z" ? sign : 0,
  };
}

export function sweepSphere(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  radius: number,
  colliders: AABB[],
): SweepHit | null {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const nearby = collidersAlong(colliders, ax, az, bx, bz, radius + 0.08);
  let best: SweepHit | null = null;
  for (const box of nearby) {
    const hit = sweepBox(ax, ay, az, dx, dy, dz, box, radius);
    if (!hit) continue;
    if (!best || hit.t < best.t) best = hit;
  }
  return best;
}

export function sightBlocked(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  colliders: AABB[],
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.hypot(dx, dy, dz) || 1;
  const ndx = dx / len;
  const ndy = dy / len;
  const ndz = dz / len;
  const nearby = collidersAlong(colliders, ax, az, bx, bz, 0.04);
  for (const box of nearby) {
    if (pointInBox(ax, ay, az, box, 0.01)) return true;
    const hit = rayAabb(ax, ay, az, ndx, ndy, ndz, box, len);
    if (hit !== null && hit < len - 0.012) return true;
  }
  return false;
}

export function segmentBlocked(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  colliders: AABB[],
  pad = 0,
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.hypot(dx, dy, dz) || 1;
  const ndx = dx / len;
  const ndy = dy / len;
  const ndz = dz / len;
  const nearby = fillNear(
    colliders,
    Math.min(ax, bx) - pad - 0.05,
    Math.max(ax, bx) + pad + 0.05,
    Math.min(az, bz) - pad - 0.05,
    Math.max(az, bz) + pad + 0.05,
    alongScratch,
  );
  for (const box of nearby) {
    const hit = rayAabb(
      ax,
      ay,
      az,
      ndx,
      ndy,
      ndz,
      pad
        ? { minX: box.minX - pad, maxX: box.maxX + pad, minZ: box.minZ - pad, maxZ: box.maxZ + pad, minY: box.minY, maxY: box.maxY }
        : box,
      len,
    );
    if (hit !== null && hit > 0.05 && hit < len - 0.05) return true;
  }
  return false;
}
