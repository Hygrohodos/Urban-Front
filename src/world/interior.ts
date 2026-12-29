import * as THREE from "three";
import type { MeshBatch } from "../batch";
import { tagStairs } from "../collision";
import { emitBand, makeDoor, type DoorDef, type Opening } from "../buildings";
import type { AABB, Waypoint } from "../types";
import { env } from "./env";

const WALL = 0.34;
const FLOOR_Y = 3.4;
const SLAB = 0.2;
const DOOR_W = 1.7;
const DOOR_H = 2.42;
const RISE = 0.38;
const RUN = 0.4;

export interface InteriorStrip {
  doors: DoorDef[];
  waypoints: Waypoint[];
  /** Ground-floor waypoints just outside the street doors. */
  frontPoints: Waypoint[];
}

interface Cut {
  /** Wall coordinate along its run where a doorway (or window) opens. */
  at: number;
  w: number;
}

/**
 * Side Lane 2: one long two-floor building running parallel to the street, made of front rooms (street side),
 * a twisting central hallway, and back rooms. Every room connects by doorways, three exterior doors open onto
 * the street, two interior flights climb to second-floor overview rooms whose east windows look down the
 * street.
 *
 * East face is at x = `xEast`; the strip spans `z0..z1` and is `depth` deep toward -x.
 */
export function addInteriorStrip(
  group: THREE.Group,
  batch: MeshBatch,
  colliders: AABB[],
  xEast: number,
  depth: number,
  z0: number,
  z1: number,
  height: number,
  color: number,
  doorZs: number[],
): InteriorStrip {
  const xWest = xEast - depth;
  const doors: DoorDef[] = [];
  const waypoints: Waypoint[] = [];
  const frontPoints: Waypoint[] = [];
  const inner = 0xb8aa98;

  const solid = (minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number, c: number, em = 0) => {
    if (maxX - minX < 0.04 || maxY - minY < 0.04 || maxZ - minZ < 0.04) return;
    batch.box((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2, maxX - minX, maxY - minY, maxZ - minZ, c, em);
    colliders.push({ minX, maxX, minZ, maxZ, minY, maxY });
  };

  // Hallway: x in [hallW, hallE]. Front rooms east of it, back rooms west.
  const hallE = xEast - 8.6;
  const hallW = hallE - 3.6;
  const frontCuts = [-31.3, -15.7, 0, 15.7, 31.3];
  const backCuts = [-35, -17, 1, 19, 35];
  const frontCenters = [z0, ...frontCuts, z1].slice(0, -1).map((a, i) => (a + [z0, ...frontCuts, z1][i + 1]) / 2);
  const backCenters = [z0, ...backCuts, z1].slice(0, -1).map((a, i) => (a + [z0, ...backCuts, z1][i + 1]) / 2);

  const wallZ = (z: number, xa: number, xb: number, ya: number, yb: number, cuts: Cut[]) => {
    const openings: Opening[] = cuts.map((c) => ({ u0: c.at - c.w / 2, u1: c.at + c.w / 2, y0: ya, y1: ya + DOOR_H }));
    emitBand(batch, colliders, "z", z - WALL / 2, z + WALL / 2, xa, xb, ya, yb, openings, color, 0);
  };
  const wallX = (x: number, za: number, zb: number, ya: number, yb: number, cuts: Cut[]) => {
    const openings: Opening[] = cuts.map((c) => ({ u0: c.at - c.w / 2, u1: c.at + c.w / 2, y0: ya, y1: ya + DOOR_H }));
    emitBand(batch, colliders, "x", x - WALL / 2, x + WALL / 2, za, zb, ya, yb, openings, color, 0);
  };

  const stairs: Array<{ z: number; dir: 1 | -1 }> = [
    { z: -30, dir: 1 },
    { z: 30, dir: -1 },
  ];
  const stairX0 = (hallW + hallE) / 2 - 0.6;
  const stairX1 = stairX0 + 1.2;
  const steps = Math.ceil(FLOOR_Y / RISE);
  const rise = FLOOR_Y / steps;

  for (const floor of [0, 1]) {
    const y0 = floor === 0 ? 0 : FLOOR_Y;
    const y1 = floor === 0 ? FLOOR_Y - SLAB : height - SLAB;
    const top = floor === 0 ? FLOOR_Y : height;

    // Exterior shell. Street (east) wall: street doors on the ground floor, windows on both floors.
    const eastCuts: Cut[] = [];
    const eastOpenings: Opening[] = [];
    for (const c of frontCenters) {
      const isDoor = floor === 0 && doorZs.some((d) => Math.abs(d - c) < 1);
      if (isDoor) eastOpenings.push({ u0: c - DOOR_W / 2, u1: c + DOOR_W / 2, y0, y1: y0 + DOOR_H });
      else {
        for (const off of [-3.4, 3.4]) {
          eastOpenings.push({ u0: c + off - 0.85, u1: c + off + 0.85, y0: y0 + 1.04, y1: y0 + (floor === 0 ? 2.32 : 2.4) });
        }
      }
    }
    void eastCuts;
    emitBand(batch, colliders, "x", xEast - WALL, xEast, z0, z1, y0, top === height ? height - SLAB : y1, eastOpenings, color, 0);
    // West wall: small windows only.
    const westOpenings: Opening[] = backCenters.map((c) => ({ u0: c - 0.7, u1: c + 0.7, y0: y0 + 1.04, y1: y0 + 2.2 }));
    emitBand(batch, colliders, "x", xWest, xWest + WALL, z0, z1, y0, top === height ? height - SLAB : y1, westOpenings, color, 0);
    // South and north end walls.
    emitBand(batch, colliders, "z", z0, z0 + WALL, xWest, xEast, y0, top === height ? height - SLAB : y1, [], color, 0);
    emitBand(batch, colliders, "z", z1 - WALL, z1, xWest, xEast, y0, top === height ? height - SLAB : y1, [], color, 0);

    // Hallway walls with a doorway into every room.
    const wallTop = floor === 0 ? FLOOR_Y - SLAB : height - SLAB;
    wallX(hallE, z0, z1, y0, wallTop, frontCenters.map((at) => ({ at, w: DOOR_W })));
    wallX(hallW, z0, z1, y0, wallTop, backCenters.map((at) => ({ at, w: DOOR_W })));
    // Cross walls between rooms, each with a doorway so the rooms chain together.
    frontCuts.forEach((z, i) => wallZ(z, hallE, xEast - WALL, y0, wallTop, [{ at: hallE + 3.2 + (i % 2) * 2.6, w: DOOR_W }]));
    backCuts.forEach((z, i) => wallZ(z, xWest + WALL, hallW, y0, wallTop, [{ at: hallW - 2.4 - (i % 2) * 2.2, w: DOOR_W }]));
    // Zig-zag stubs in the hallway: alternate sides so the route twists.
    const stubZs = [-40, -22, -8, 8, 22, 40];
    stubZs.forEach((z, i) => {
      const fromEast = i % 2 === 0;
      const xa = fromEast ? hallE - 1.5 : hallW;
      const xb = fromEast ? hallE : hallW + 1.5;
      solid(xa, xb, y0, wallTop, z - 0.17, z + 0.17, color);
    });

    // Floor slab with a stairwell hole at each flight (floor 0's slab is the second floor).
    if (floor === 0) {
      const holes = stairs.map((s) => ({ za: s.dir === 1 ? s.z - 0.04 : s.z - steps * RUN - 0.04, zb: s.dir === 1 ? s.z + steps * RUN + 0.04 : s.z + 0.04 }));
      holes.sort((a, b) => a.za - b.za);
      let cursor = z0;
      const slab = (za: number, zb: number, xa: number, xb: number) => {
        solid(xa, xb, FLOOR_Y - SLAB, FLOOR_Y, za, zb, 0x7d7268);
        if (xb - xa > 0.1 && zb - za > 0.1) batch.box((xa + xb) / 2, FLOOR_Y + 0.02, (za + zb) / 2, xb - xa, 0.03, zb - za, 0x9a8d80);
      };
      for (const hole of holes) {
        slab(cursor, hole.za, xWest, xEast);
        slab(hole.za, hole.zb, xWest, stairX0 - 0.04);
        slab(hole.za, hole.zb, stairX1 + 0.04, xEast);
        cursor = hole.zb;
      }
      slab(cursor, z1, xWest, xEast);
    }
    void top;
  }

  // Roof slab and trim.
  solid(xWest, xEast, height - SLAB, height, z0, z1, 0x2c3338);
  batch.box((xWest + xEast) / 2, height + 0.04, (z0 + z1) / 2, depth + 0.16, 0.08, z1 - z0 + 0.16, 0x3a4248);

  // Ground floor slab visual.
  batch.box((xWest + xEast) / 2, 0.02, (z0 + z1) / 2, depth - WALL * 2, 0.04, z1 - z0 - WALL * 2, 0x8d8174);

  // Interior stairs: each flight climbs along the hallway to the second floor.
  const stairFrom = colliders.length;
  for (const s of stairs) {
    for (let i = 0; i < steps; i++) {
      const h = (i + 1) * rise;
      const za = s.dir === 1 ? s.z + i * RUN : s.z - (i + 1) * RUN;
      solid(stairX0, stairX1, 0, h, za, za + RUN, 0x6d5a46);
      batch.box((stairX0 + stairX1) / 2, h - 0.015, za + RUN / 2, 1.2, 0.03, RUN, 0xcbb79a);
    }
  }

  tagStairs(colliders, stairFrom);

  // Street doors (ground floor, east face).
  for (const dz of doorZs) {
    const closest = frontCenters.reduce((best, c) => (Math.abs(c - dz) < Math.abs(best - dz) ? c : best), frontCenters[0]);
    doors.push(makeDoor(group, colliders, "mainstreet-interior", `mainstreet-door-${closest.toFixed(0)}`, xEast - WALL / 2, closest, 1, 0));
    frontPoints.push({ x: xEast + 1.8, z: closest });
  }

  // Ceiling strips (glow at night) and a few real interior lights.
  for (const floor of [0, 1]) {
    const y = (floor === 0 ? FLOOR_Y - SLAB : height - SLAB) - 0.08;
    for (const c of frontCenters) batch.box(hallE + 4.2, y, c, 3.2, 0.06, 0.3, 0xffe2a8, env.night ? 0xffc978 : 0xffc978);
    for (const c of backCenters) batch.box(hallW - 3.8, y, c, 3.0, 0.06, 0.3, 0xffe2a8, 0xffc978);
  }
  for (const z of [-32, -8, 16, 38]) {
    const light = new THREE.PointLight(0xffe2c4, 1.05, 22, 1.4);
    light.position.set(hallE + 2, 2.4, z);
    group.add(light);
    const upper = new THREE.PointLight(0xffe6cc, 0.95, 22, 1.4);
    upper.position.set(hallE + 2, FLOOR_Y + 2.1, z);
    group.add(upper);
  }
  void inner;

  // Bot waypoints (ground floor only): hallway, room centers and room doorways.
  const hallX = (hallW + hallE) / 2;
  for (let z = z0 + 3; z <= z1 - 3; z += 4) {
    // The stair flights fill the middle of the hallway, so route beside them.
    for (const dx of [-1.3, 1.3]) waypoints.push({ x: hallX + dx, z });
  }
  for (const c of frontCenters) waypoints.push({ x: hallE + 3.2, z: c }, { x: hallE + 4.6, z: c }, { x: hallE - 0.6, z: c });
  for (const c of backCenters) waypoints.push({ x: hallW - 3, z: c }, { x: hallW + 0.6, z: c });
  for (const dz of doorZs) {
    const closest = frontCenters.reduce((best, c) => (Math.abs(c - dz) < Math.abs(best - dz) ? c : best), frontCenters[0]);
    waypoints.push({ x: xEast - 1.2, z: closest }, { x: xEast + 1.8, z: closest });
  }

  return { doors, waypoints, frontPoints };
}
