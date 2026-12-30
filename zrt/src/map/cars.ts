/**
 * Street cars: parked along the kerbs plus a few abandoned at angles in the road and at intersections.
 * Pure and deterministic. Cars are solid (their bounding box is added to the map's colliders, so they block movement,
 * bullets and sight lines for everyone) and are never placed on a nav edge, so scripted walking routes stay clear.
 * They keep clear of every ground-floor door, building, ammo crate and the player spawn.
 */
import type { Building, Car, Door, NavData } from "./types";

export const CAR_L = 4.2;
export const CAR_W = 1.8;
/** Collider and visual height (body 0.8 + cabin 0.6). */
export const CAR_H = 1.4;
export const CAR_COLORS = [0xb23a3a, 0x2f5d9a, 0xd9d9d9, 0x2b2b2e, 0xd8b53a, 0x3f7d4e];
/** Parked cars per street line (10 lines), and abandoned cars in the road / at intersections. */
export const PARKED_PER_STREET = 4;
export const ABANDONED_INTERSECTION = 7;
export const ABANDONED_ROAD = 5;
const DOOR_CLEAR = 4.5;
const EDGE_CLEAR = 0.7;

export function carAabb(c: { x: number; z: number; yaw: number }): { x0: number; x1: number; z0: number; z1: number } {
  const s = Math.abs(Math.sin(c.yaw));
  const co = Math.abs(Math.cos(c.yaw));
  const hx = (CAR_L / 2) * s + (CAR_W / 2) * co;
  const hz = (CAR_L / 2) * co + (CAR_W / 2) * s;
  return { x0: c.x - hx, x1: c.x + hx, z0: c.z - hz, z1: c.z + hz };
}

/** Is the point inside the car's rotated footprint, grown by `m` metres? */
export function insideCar(c: { x: number; z: number; yaw: number }, px: number, pz: number, m = 0): boolean {
  const dx = px - c.x;
  const dz = pz - c.z;
  const sn = Math.sin(c.yaw);
  const cs = Math.cos(c.yaw);
  const along = dx * sn + dz * cs;
  const side = dx * cs - dz * sn;
  return Math.abs(along) < CAR_L / 2 + m && Math.abs(side) < CAR_W / 2 + m;
}

export interface CarInputs {
  doors: Door[];
  buildings: Building[];
  nav: NavData;
  streetCenters: number[];
  /** Points to keep clear: [x, z, radius]. */
  avoid: [number, number, number][];
  rnd: () => number;
}

type Seg = [number, number, number, number];

function outdoorEdges(nav: NavData, buildings: Building[]): Seg[] {
  const out: Seg[] = [];
  for (let a = 0; a < nav.count; a++) {
    const adj = nav.adj[a];
    for (let k = 0; k < adj.length; k += 3) {
      const b = adj[k];
      if (b < a || nav.y[a] > 0.5 || nav.y[b] > 0.5) continue;
      const mx = (nav.x[a] + nav.x[b]) / 2;
      const mz = (nav.z[a] + nav.z[b]) / 2;
      if (buildings.some((bd) => mx > bd.x0 && mx < bd.x1 && mz > bd.z0 && mz < bd.z1)) continue;
      out.push([nav.x[a], nav.z[a], nav.x[b], nav.z[b]]);
    }
  }
  return out;
}

export function placeCars(inp: CarInputs): Car[] {
  const { rnd } = inp;
  const edges = outdoorEdges(inp.nav, inp.buildings);
  const groundDoors = inp.doors.filter((d) => d.y < 1);
  const cars: Car[] = [];
  const shuffle = <T>(a: T[]): T[] => {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const valid = (c: { x: number; z: number; yaw: number }): boolean => {
    if (Math.abs(c.x) > 196.5 || Math.abs(c.z) > 196.5) return false;
    const box = carAabb(c);
    if (box.x0 < -198 || box.x1 > 198 || box.z0 < -198 || box.z1 > 198) return false;
    for (const b of inp.buildings) {
      if (box.x1 > b.x0 - 1 && box.x0 < b.x1 + 1 && box.z1 > b.z0 - 1 && box.z0 < b.z1 + 1) return false;
    }
    for (const d of groundDoors) if (insideCar(c, d.x, d.z, DOOR_CLEAR)) return false;
    for (const [ax, az, r] of inp.avoid) if (Math.hypot(ax - c.x, az - c.z) < r + 3) return false;
    for (const o of cars) {
      const ob = carAabb(o);
      if (box.x1 > ob.x0 - 0.8 && box.x0 < ob.x1 + 0.8 && box.z1 > ob.z0 - 0.8 && box.z0 < ob.z1 + 0.8) return false;
    }
    for (const [x0, z0, x1, z1] of edges) {
      if (Math.min(x0, x1) > box.x1 + 1 || Math.max(x0, x1) < box.x0 - 1 || Math.min(z0, z1) > box.z1 + 1 || Math.max(z0, z1) < box.z0 - 1) continue;
      const len = Math.hypot(x1 - x0, z1 - z0);
      const n = Math.max(1, Math.ceil(len / 0.4));
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        if (insideCar(c, x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, EDGE_CLEAR)) return false;
      }
    }
    return true;
  };
  const add = (x: number, z: number, yaw: number, parked: boolean): boolean => {
    const c = { x, z, yaw, color: CAR_COLORS[Math.floor(rnd() * CAR_COLORS.length)], parked };
    if (!valid(c)) return false;
    cars.push(c);
    return true;
  };

  // Parked along the kerbs of every street, in the strip beside the pavement, never inside an intersection.
  const sc = inp.streetCenters;
  const KERB = 5.9;
  for (const axis of [0, 1]) {
    for (const line of sc) {
      const slots: { x: number; z: number; yaw: number }[] = [];
      for (const side of [-1, 1]) {
        for (let t = -190 + rnd() * 3; t < 190; t += 6.5) {
          if (sc.some((o) => Math.abs(t - o) < 10.5)) continue;
          const j = (rnd() - 0.5) * 0.08;
          // axis 0: street runs along z at x = line; axis 1: runs along x at z = line.
          slots.push(axis === 0 ? { x: line + side * KERB, z: t, yaw: j } : { x: t, z: line + side * KERB, yaw: Math.PI / 2 + j });
        }
      }
      let placed = 0;
      for (const s of shuffle(slots)) {
        if (placed >= PARKED_PER_STREET) break;
        if (add(s.x, s.z, s.yaw, true)) placed++;
      }
    }
  }

  // Abandoned at intersections: skewed, off the centre lines.
  const isects: [number, number][] = [];
  for (const a of sc) for (const b of sc) isects.push([a, b]);
  let n = 0;
  for (const [ix, iz] of shuffle(isects)) {
    if (n >= ABANDONED_INTERSECTION) break;
    for (let tries = 0; tries < 8; tries++) {
      const ox = (rnd() < 0.5 ? -1 : 1) * (3 + rnd() * 1.8);
      const oz = (rnd() < 0.5 ? -1 : 1) * (3 + rnd() * 1.8);
      if (add(ix + ox, iz + oz, rnd() * Math.PI, false)) {
        n++;
        break;
      }
    }
  }

  // Abandoned mid-road, at an angle, to one side of the centre line.
  n = 0;
  for (let tries = 0; tries < 400 && n < ABANDONED_ROAD; tries++) {
    const axis = rnd() < 0.5 ? 0 : 1;
    const line = sc[Math.floor(rnd() * sc.length)];
    const t = -180 + rnd() * 360;
    if (sc.some((o) => Math.abs(t - o) < 11)) continue;
    const lat = line + (rnd() < 0.5 ? -1 : 1) * (3.3 + rnd() * 0.7);
    const skew = (rnd() < 0.5 ? -1 : 1) * (0.4 + rnd() * 0.5);
    if (add(axis === 0 ? lat : t, axis === 0 ? t : lat, (axis === 0 ? 0 : Math.PI / 2) + skew, false)) n++;
  }
  return cars;
}
