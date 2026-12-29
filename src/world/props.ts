import { MeshBatch } from "../batch";
import type { CityMap } from "../map";

/**
 * Post-build dressing shared by all 5 maps: building detail (door frames, plinth ledges, rooftop units) and
 * scatter props (barrels, crates, sandbags, rubble, burnt-out cars, low fences, dead lamp posts).
 *
 * Props are cover only. Every spot is chosen deterministically (seeded per map) and rejected when it is near an
 * existing collider, building, base/fort, spawn area, door, ladder, pickup, station, vehicle, tank, zipline or
 * parachute point, water, or any walkable waypoint link, so existing routes, spawns, bases and ladders stay clear.
 * Day and night add the same colliders, so geometry is identical.
 */

type P = { x: number; z: number };

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function seedOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

function distSeg(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

const PER_MAP = 26;

export function decorateMap(city: CityMap): void {
  const batch = new MeshBatch();
  addBuildingDetail(city, batch);
  addScatterProps(city, batch);
  batch.finish(city.group);
}

/** Door frames, a plinth ledge round each large building and rooftop units. All visual only (no colliders). */
function addBuildingDetail(city: CityMap, batch: MeshBatch): void {
  const trim = 0x2b3034;
  for (const door of city.doors) {
    const alongX = Math.abs(door.nx) > 0.5;
    const off = 0.06;
    const w = 1.58;
    const fx = door.x + door.nx * off;
    const fz = door.z + door.nz * off;
    if (alongX) {
      batch.box(fx, 1.25, door.z - w / 2 - 0.08, 0.18, 2.5, 0.16, trim);
      batch.box(fx, 1.25, door.z + w / 2 + 0.08, 0.18, 2.5, 0.16, trim);
      batch.box(fx, 2.55, door.z, 0.18, 0.16, w + 0.32, trim);
      batch.box(fx + door.nx * 0.12, 0.05, door.z, 0.5, 0.1, w + 0.2, 0x8a867d);
    } else {
      batch.box(door.x - w / 2 - 0.08, 1.25, fz, 0.16, 2.5, 0.18, trim);
      batch.box(door.x + w / 2 + 0.08, 1.25, fz, 0.16, 2.5, 0.18, trim);
      batch.box(door.x, 2.55, fz, w + 0.32, 0.16, 0.18, trim);
      batch.box(door.x, 0.05, fz + door.nz * 0.12, w + 0.2, 0.1, 0.5, 0x8a867d);
    }
  }
  for (const shell of city.shells) {
    const w = shell.maxX - shell.minX;
    const d = shell.maxZ - shell.minZ;
    const cx = (shell.minX + shell.maxX) / 2;
    const cz = (shell.minZ + shell.maxZ) / 2;
    const gy = city.groundHeight(cx, cz);
    if (gy !== 0) continue;
    // Plinth ledge and a roof parapet lip.
    batch.box(cx, 0.45, cz, w + 0.24, 0.9, d + 0.24, 0x5c5a56);
    batch.box(cx, shell.roofY + 0.14, cz, w + 0.3, 0.28, d + 0.3, 0x35393d);
    // Rooftop units in the corner away from the centre (ladder landings and pickups sit near edges/centre).
    const r = rng(seedOf(shell.id));
    const ux = cx + (r() < 0.5 ? -1 : 1) * (w / 2 - 1.3);
    const uz = cz + (r() < 0.5 ? -1 : 1) * (d / 2 - 1.3);
    batch.box(ux, shell.roofY + 0.7, uz, 1.5, 0.9, 1.1, 0x70767c);
    batch.box(ux, shell.roofY + 1.22, uz, 0.9, 0.14, 0.7, 0x4a4f54);
    batch.box(cx - (ux - cx) * 0.6, shell.roofY + 0.55, cz - (uz - cz) * 0.6, 0.5, 0.6, 0.5, 0x5a6066);
    // Rooftop units are solid cover (low enough to vault).
    const solidBox = (x: number, z: number, w2: number, d2: number, h: number) =>
      city.colliders.push({ minX: x - w2 / 2, maxX: x + w2 / 2, minZ: z - d2 / 2, maxZ: z + d2 / 2, minY: shell.roofY, maxY: shell.roofY + h });
    solidBox(ux, uz, 1.5, 1.1, 1.29);
    solidBox(cx - (ux - cx) * 0.6, cz - (uz - cz) * 0.6, 0.5, 0.5, 0.85);
  }
}

function addScatterProps(city: CityMap, batch: MeshBatch): void {
  const half = city.half;
  const r = rng(seedOf(city.id) ^ 0x9e3779b9);

  // Everything props must stay away from, with clearance radius.
  const keepOut: Array<P & { r: number }> = [];
  const add = (list: ReadonlyArray<P>, rad: number) => {
    for (const p of list) keepOut.push({ x: p.x, z: p.z, r: rad });
  };
  add(city.bases, 12.5);
  add(city.doors, 3.2);
  add(city.ladders, 3.2);
  add(city.pickups, 3);
  add(city.stations, 3.5);
  add(city.turrets, 4);
  add(city.vehicles, 5);
  add(city.tanks, 3.2);
  add(city.fences, 2.6);
  add(city.smallBuildings, 5);
  add(city.mortars, 5);
  add(city.zipStations, 4);
  add(city.chuteStations, 4);
  add(city.dropPoints, 4);
  add(city.forts, 11);
  for (const route of city.craneRoutes) keepOut.push({ x: route.approachX, z: route.approachZ, r: 5 });
  for (const route of city.craneRoutes) for (const p of route.path) keepOut.push({ x: p.x, z: p.z, r: 3 });

  const wps = city.waypoints;
  const placed: P[] = [];
  const kinds = ["barrels", "crates", "sandbags", "rubble", "burnt", "fence", "lamp", "rubble", "barrels", "crates"] as const;
  let attempts = 0;
  let count = 0;
  while (count < PER_MAP && attempts < 2500) {
    attempts++;
    const x = (r() * 2 - 1) * (half - 5);
    const z = (r() * 2 - 1) * (half - 5);
    const kind = kinds[Math.floor(r() * kinds.length)];
    const rad = kind === "burnt" ? 3 : kind === "fence" ? 2.2 : 1.4;
    if (!spotFree(city, keepOut, wps, placed, x, z, rad)) continue;
    placed.push({ x, z });
    count++;
    place(city, batch, kind, x, z, r);
  }
}

function spotFree(
  city: CityMap,
  keepOut: ReadonlyArray<P & { r: number }>,
  wps: ReadonlyArray<P>,
  placed: ReadonlyArray<P>,
  x: number,
  z: number,
  rad: number,
): boolean {
  // Flat ground only, and not on anything elevated or sunk.
  const gy = city.groundHeight(x, z);
  if (gy !== 0) return false;
  for (const [dx, dz] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) if (city.groundHeight(x + dx, z + dz) !== 0) return false;
  for (const k of keepOut) if (Math.hypot(k.x - x, k.z - z) < k.r) return false;
  for (const p of placed) if (Math.hypot(p.x - x, p.z - z) < 5) return false;
  for (const w of city.water) {
    if (x > w.x - w.w / 2 - 3 && x < w.x + w.w / 2 + 3 && z > w.z - w.d / 2 - 3 && z < w.z + w.d / 2 + 3) return false;
  }
  for (const s of city.shells) {
    if (x > s.minX - 2 && x < s.maxX + 2 && z > s.minZ - 2 && z < s.maxZ + 2) return false;
  }
  for (const c of city.colliders) {
    if (c.maxY < 0.2 || c.minY > 6) continue;
    if (x > c.minX - rad - 1 && x < c.maxX + rad + 1 && z > c.minZ - rad - 1 && z < c.maxZ + rad + 1) return false;
  }
  // Keep off walkable links: waypoints themselves and the straight links between near neighbours.
  const near: P[] = [];
  for (const w of wps) {
    const d = Math.hypot(w.x - x, w.z - z);
    if (d < rad + 1.4) return false;
    if (d < 13) near.push(w);
  }
  for (let i = 0; i < near.length; i++) {
    for (let j = i + 1; j < near.length; j++) {
      const a = near[i];
      const b = near[j];
      if (Math.hypot(a.x - b.x, a.z - b.z) > 9.2) continue;
      if (distSeg(x, z, a.x, a.z, b.x, b.z) < rad + 0.6) return false;
    }
  }
  return true;
}

function solid(city: CityMap, batch: MeshBatch, x: number, y: number, z: number, w: number, h: number, d: number, color: number): void {
  batch.box(x, y, z, w, h, d, color);
  city.colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, minY: y - h / 2, maxY: y + h / 2 });
}

function place(city: CityMap, batch: MeshBatch, kind: string, x: number, z: number, r: () => number): void {
  switch (kind) {
    case "barrels": {
      // Cluster of oil drums; the collider is the cluster footprint (low enough to vault).
      const n = 2 + Math.floor(r() * 2);
      for (let i = 0; i < n; i++) {
        const bx = x + (i % 2) * 0.72 - 0.36;
        const bz = z + Math.floor(i / 2) * 0.72 - 0.36;
        batch.box(bx, 0.5, bz, 0.6, 1.0, 0.6, i % 2 ? 0xa4592b : 0x3f6a8c);
        batch.box(bx, 1.02, bz, 0.5, 0.06, 0.5, 0x23262a);
      }
      city.colliders.push({ minX: x - 0.75, maxX: x + 0.75, minZ: z - 0.75, maxZ: z + 0.75, minY: 0, maxY: 1.05 });
      break;
    }
    case "crates": {
      solid(city, batch, x, 0.6, z, 1.4, 1.2, 1.4, 0x6b5a3e);
      if (r() < 0.6) batch.box(x + 0.15, 1.42, z - 0.1, 0.9, 0.5, 0.9, 0x6b5a3e);
      break;
    }
    case "sandbags": {
      const alongX = r() < 0.5;
      solid(city, batch, x, 0.45, z, alongX ? 3.2 : 1.0, 0.9, alongX ? 1.0 : 3.2, 0xb7a27a);
      break;
    }
    case "rubble": {
      // Broken-slab pile: a few offset chunks; one collider for the heap.
      for (let i = 0; i < 5; i++) {
        const w = 0.4 + r() * 0.7;
        const h = 0.25 + r() * 0.45;
        batch.box(x + (r() - 0.5) * 1.5, h / 2, z + (r() - 0.5) * 1.5, w, h, 0.4 + r() * 0.7, i % 2 ? 0x77736b : 0x58554f);
      }
      city.colliders.push({ minX: x - 0.9, maxX: x + 0.9, minZ: z - 0.9, maxZ: z + 0.9, minY: 0, maxY: 0.7 });
      break;
    }
    case "burnt": {
      // Burnt-out car shell: charred body, no glass, roof sagging. Cover only (no explosion logic).
      const alongX = r() < 0.5;
      const L = 4.0;
      const W = 1.8;
      const bw = alongX ? L : W;
      const bd = alongX ? W : L;
      batch.box(x, 0.6, z, bw, 0.7, bd, 0x242120);
      batch.box(x, 1.12, z, alongX ? 2.0 : 1.5, 0.45, alongX ? 1.5 : 2.0, 0x1a1817);
      batch.box(x, 0.18, z, bw - 0.2, 0.2, bd - 0.2, 0x4a2a18);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        batch.box(x + (alongX ? sx * 1.3 : sz * 0.95), 0.3, z + (alongX ? sz * 0.95 : sx * 1.3), 0.5, 0.6, 0.5, 0x121212);
      }
      city.colliders.push({ minX: x - bw / 2, maxX: x + bw / 2, minZ: z - bd / 2, maxZ: z + bd / 2, minY: 0, maxY: 1.35 });
      break;
    }
    case "fence": {
      // Low wooden/metal fence run, vaultable.
      const alongX = r() < 0.5;
      const len = 3.4;
      solid(city, batch, x, 0.4, z, alongX ? len : 0.18, 0.8, alongX ? 0.18 : len, 0x7a6c58);
      for (let i = -1; i <= 1; i++) {
        batch.box(x + (alongX ? i * 1.5 : 0), 0.55, z + (alongX ? 0 : i * 1.5), 0.22, 1.1, 0.22, 0x4a4036);
      }
      break;
    }
    case "lamp": {
      // Dead/unlit lamp post: thin solid pole, no light (real street lights stay as they are).
      solid(city, batch, x, 2.2, z, 0.3, 4.4, 0.3, 0x3a4046);
      batch.box(x, 4.45, z, 1.1, 0.14, 0.3, 0x2b3034);
      break;
    }
  }
}
