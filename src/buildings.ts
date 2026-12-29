import * as THREE from "three";
import type { MeshBatch } from "./batch";
import { tagStairs } from "./collision";
import type { AABB } from "./types";
import { env } from "./world/env";

export const FLOOR2_Y = 3.4;

const WALL = 0.34;
const SLAB = 0.2;
const DOOR_W = 1.58;
const DOOR_H = 2.42;
const SILL = 1.04;
const GROUND_WIN_TOP = 2.32;
const UPPER_WIN_H = 1.28;
const STAIR_W = 1.12;
const STEP_RISE = 0.38;
const STEP_RUN = 0.4;

export interface DoorDef {
  id: string;
  buildingId: string;
  x: number;
  z: number;
  nx: number;
  nz: number;
  open: boolean;
  swing: number;
  swingSign: number;
  hinge: THREE.Group;
  collider: AABB;
  closed: AABB;
}

export interface BuildingShell {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  roofY: number;
}

export interface LargeBuildingResult {
  id: string;
  doors: DoorDef[];
  shell: BuildingShell;
  stairs: number;
  rooms: number;
}

export interface Opening {
  u0: number;
  u1: number;
  y0: number;
  y1: number;
}

const lambert = (color: number) => new THREE.MeshLambertMaterial({ color });

function pushBox(colliders: AABB[], minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number): void {
  if (maxX - minX < 0.04 || maxZ - minZ < 0.04 || maxY - minY < 0.04) return;
  colliders.push({ minX, maxX, minZ, maxZ, minY, maxY });
}

function addSolid(
  batch: MeshBatch,
  colliders: AABB[],
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
  color: number,
  emissive = 0,
): void {
  const w = maxX - minX;
  const h = maxY - minY;
  const d = maxZ - minZ;
  if (w < 0.04 || h < 0.04 || d < 0.04) return;
  batch.box((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2, w, h, d, color, emissive);
  pushBox(colliders, minX, maxX, minY, maxY, minZ, maxZ);
}

function addVisual(
  batch: MeshBatch,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
  color: number,
  emissive = 0,
): void {
  const w = maxX - minX;
  const h = maxY - minY;
  const d = maxZ - minZ;
  if (w < 0.03 || h < 0.03 || d < 0.03) return;
  batch.box((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2, w, h, d, color, emissive);
}

function overlaps(a0: number, a1: number, b0: number, b1: number): boolean {
  return a0 < b1 - 0.01 && a1 > b0 + 0.01;
}

export function emitBand(
  batch: MeshBatch,
  colliders: AABB[],
  axis: "x" | "z",
  wall0: number,
  wall1: number,
  u0: number,
  u1: number,
  y0: number,
  y1: number,
  openings: Opening[],
  color: number,
  emissive: number,
): void {
  const cuts = [u0, u1];
  for (const opening of openings) {
    if (!overlaps(opening.y0, opening.y1, y0, y1)) continue;
    cuts.push(Math.max(u0, opening.u0), Math.min(u1, opening.u1));
  }
  cuts.sort((a, b) => a - b);
  const unique: number[] = [];
  for (const cut of cuts) {
    if (!unique.length || cut - unique[unique.length - 1] > 0.02) unique.push(cut);
  }
  for (let i = 0; i < unique.length - 1; i++) {
    const a = unique[i];
    const b = unique[i + 1];
    if (b - a < 0.04) continue;
    const mid = (a + b) / 2;
    const opening = openings.find((item) => mid > item.u0 && mid < item.u1 && overlaps(item.y0, item.y1, y0, y1));
    const place = (ya: number, yb: number) => {
      if (axis === "x") addSolid(batch, colliders, wall0, wall1, ya, yb, a, b, color, emissive);
      else addSolid(batch, colliders, a, b, ya, yb, wall0, wall1, color, emissive);
    };
    if (!opening) {
      place(y0, y1);
      continue;
    }
    if (opening.y0 > y0 + 0.03) place(y0, Math.min(y1, opening.y0));
    if (opening.y1 < y1 - 0.03) place(Math.max(y0, opening.y1), y1);
  }
}

function windowSlots(u0: number, u1: number, blocked: Array<[number, number]>, width: number): Array<[number, number]> {
  const span = u1 - u0;
  const slots: Array<[number, number]> = [];
  const want = span >= 9.2 ? 2 : 1;
  const margin = 0.72;
  for (let i = 0; i < want; i++) {
    const center = want === 1 ? (u0 + u1) / 2 : u0 + margin + width / 2 + i * ((span - margin * 2 - width) / Math.max(1, want - 1));
    const a = center - width / 2;
    const b = center + width / 2;
    if (a < u0 + 0.45 || b > u1 - 0.45) continue;
    if (blocked.some(([b0, b1]) => overlaps(a, b, b0, b1))) continue;
    slots.push([a, b]);
  }
  return slots;
}

export function makeDoor(
  group: THREE.Group,
  colliders: AABB[],
  buildingId: string,
  id: string,
  x: number,
  z: number,
  nx: number,
  nz: number,
): DoorDef {
  const alongX = Math.abs(nx) > 0.5;
  const closed: AABB = alongX
    ? { minX: x - WALL * 0.55, maxX: x + WALL * 0.55, minZ: z - DOOR_W / 2, maxZ: z + DOOR_W / 2, minY: 0, maxY: DOOR_H }
    : { minX: x - DOOR_W / 2, maxX: x + DOOR_W / 2, minZ: z - WALL * 0.55, maxZ: z + WALL * 0.55, minY: 0, maxY: DOOR_H };
  const collider: AABB = { ...closed };
  colliders.push(collider);

  const hinge = new THREE.Group();
  const leafW = DOOR_W - 0.08;
  const leaf = new THREE.Mesh(new THREE.BoxGeometry(alongX ? 0.08 : leafW, DOOR_H - 0.08, alongX ? leafW : 0.08), lambert(0x6a4630));
  const panel = new THREE.Mesh(new THREE.BoxGeometry(alongX ? 0.03 : leafW * 0.62, 0.72, alongX ? leafW * 0.62 : 0.03), lambert(0x8a5a38));
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), lambert(0xd8c27a));
  if (alongX) {
    hinge.position.set(x, 0, z - DOOR_W / 2);
    leaf.position.set(0, DOOR_H / 2, leafW / 2);
    panel.position.set(nx * 0.05, DOOR_H * 0.58, leafW / 2);
    knob.position.set(nx * 0.07, 1.05, leafW - 0.16);
  } else {
    hinge.position.set(x - DOOR_W / 2, 0, z);
    leaf.position.set(leafW / 2, DOOR_H / 2, 0);
    panel.position.set(leafW / 2, DOOR_H * 0.58, nz * 0.05);
    knob.position.set(leafW - 0.16, 1.05, nz * 0.07);
  }
  hinge.add(leaf, panel, knob);
  group.add(hinge);

  const swingSign = alongX ? (nx > 0 ? -1 : 1) : nx === 0 && nz > 0 ? 1 : -1;
  return { id, buildingId, x, z, nx, nz, open: false, swing: 0, swingSign, hinge, collider, closed };
}

export function setDoorOpen(door: DoorDef, open: boolean): void {
  door.open = open;
  if (open) {
    door.collider.minX = door.closed.minX;
    door.collider.maxX = door.closed.maxX;
    door.collider.minZ = door.closed.minZ;
    door.collider.maxZ = door.closed.maxZ;
    door.collider.minY = -24;
    door.collider.maxY = -23;
  } else {
    door.collider.minX = door.closed.minX;
    door.collider.maxX = door.closed.maxX;
    door.collider.minZ = door.closed.minZ;
    door.collider.maxZ = door.closed.maxZ;
    door.collider.minY = door.closed.minY;
    door.collider.maxY = door.closed.maxY;
  }
}

export function resetDoors(doors: DoorDef[]): void {
  for (const door of doors) {
    setDoorOpen(door, false);
    door.swing = 0;
    door.hinge.rotation.y = 0;
  }
}

export function updateDoors(doors: DoorDef[], dt: number): void {
  const blend = Math.min(1, dt * 9);
  for (const door of doors) {
    const target = door.open ? 1 : 0;
    door.swing += (target - door.swing) * blend;
    if (Math.abs(target - door.swing) < 0.002) door.swing = target;
    door.hinge.rotation.y = door.swing * door.swingSign * (Math.PI / 2);
  }
}

export function addLargeBuilding(
  group: THREE.Group,
  batch: MeshBatch,
  colliders: AABB[],
  x: number,
  z: number,
  w: number,
  d: number,
  h: number,
  color: number,
): LargeBuildingResult {
  const id = `bldg-${x}-${z}`;
  const x0 = x - w / 2;
  const x1 = x + w / 2;
  const z0 = z - d / 2;
  const z1 = z + d / 2;
  const inner = lighten(color);
  const floorColor = 0x8d8174;
  const stairColor = 0x6d5a46;
  const doorsOnX = Math.abs(x) >= Math.abs(z);
  const frontSign = doorsOnX ? (x >= 0 ? -1 : 1) : z >= 0 ? -1 : 1;

  addVisual(batch, x0 + WALL, x1 - WALL, 0.01, 0.05, z0 + WALL, z1 - WALL, floorColor);

  const steps = Math.ceil(FLOOR2_Y / STEP_RISE);
  const rise = FLOOR2_Y / steps;
  const runAvail = (doorsOnX ? w : d) - WALL * 2 - 0.7;
  const tread = Math.min(STEP_RUN, Math.max(0.3, (runAvail - 0.15) / steps));
  let stairX0: number;
  let stairX1: number;
  let stairZ0: number;
  let stairZ1: number;
  if (doorsOnX) {
    stairZ0 = z0 + WALL + 0.06;
    stairZ1 = stairZ0 + STAIR_W;
    stairX0 = x0 + WALL + 0.28;
    stairX1 = stairX0 + steps * tread;
  } else {
    stairX0 = x0 + WALL + 0.06;
    stairX1 = stairX0 + STAIR_W;
    stairZ0 = z0 + WALL + 0.28;
    stairZ1 = stairZ0 + steps * tread;
  }

  const stairFrom = colliders.length;
  for (let i = 0; i < steps; i++) {
    const top = (i + 1) * rise;
    if (doorsOnX) {
      const xa = stairX0 + i * tread;
      const xb = xa + tread;
      addSolid(batch, colliders, xa, xb, 0, top, stairZ0, stairZ1, stairColor);
      addVisual(batch, xa, xb, top - 0.03, top, stairZ0, stairZ1, 0xcbb79a);
    } else {
      const za = stairZ0 + i * tread;
      const zb = za + tread;
      addSolid(batch, colliders, stairX0, stairX1, 0, top, za, zb, stairColor);
      addVisual(batch, stairX0, stairX1, top - 0.03, top, za, zb, 0xcbb79a);
    }
  }

  tagStairs(colliders, stairFrom);

  const holeX0 = stairX0 - 0.04;
  const holeX1 = Math.min(x1 - WALL - 0.15, stairX1 + 0.08);
  const holeZ0 = stairZ0 - 0.04;
  const holeZ1 = Math.min(z1 - WALL - 0.15, stairZ1 + 0.08);
  const slabY0 = FLOOR2_Y - SLAB;
  const slabParts: Array<[number, number, number, number]> = [
    [x0, holeX0, z0, z1],
    [holeX1, x1, z0, z1],
    [holeX0, holeX1, z0, holeZ0],
    [holeX0, holeX1, holeZ1, z1],
  ];
  for (const [ax, bx, az, bz] of slabParts) {
    addSolid(batch, colliders, ax, bx, slabY0, FLOOR2_Y, az, bz, 0x7d7268);
    addVisual(batch, Math.max(ax, x0 + WALL), Math.min(bx, x1 - WALL), FLOOR2_Y + 0.01, FLOOR2_Y + 0.04, Math.max(az, z0 + WALL), Math.min(bz, z1 - WALL), 0x9a8d80);
  }

  addSolid(batch, colliders, x0, x1, h - 0.18, h, z0, z1, 0x2c3338);
  addVisual(batch, x0 - 0.08, x1 + 0.08, h - 0.02, h + 0.08, z0 - 0.08, z1 + 0.08, 0x3a4248);

  const groundOpenings = { south: [] as Opening[], north: [] as Opening[], west: [] as Opening[], east: [] as Opening[] };
  const upperOpenings = { south: [] as Opening[], north: [] as Opening[], west: [] as Opening[], east: [] as Opening[] };

  const doorU = (axis: "x" | "z") => (axis === "x" ? z : x);
  const placeDoor = (face: "south" | "north" | "west" | "east", outward: number) => {
    if (face === "south" || face === "north") {
      const u = doorU("z");
      groundOpenings[face].push({ u0: u - DOOR_W / 2, u1: u + DOOR_W / 2, y0: 0, y1: DOOR_H });
      return makeDoor(group, colliders, id, `${id}-${face}`, u, face === "south" ? z0 + WALL / 2 : z1 - WALL / 2, 0, outward);
    }
    const u = doorU("x");
    groundOpenings[face].push({ u0: u - DOOR_W / 2, u1: u + DOOR_W / 2, y0: 0, y1: DOOR_H });
    return makeDoor(group, colliders, id, `${id}-${face}`, face === "west" ? x0 + WALL / 2 : x1 - WALL / 2, u, outward, 0);
  };

  const doors: DoorDef[] = [];
  if (doorsOnX) {
    doors.push(placeDoor(frontSign < 0 ? "west" : "east", frontSign));
    doors.push(placeDoor(frontSign < 0 ? "east" : "west", -frontSign));
  } else {
    doors.push(placeDoor(frontSign < 0 ? "south" : "north", frontSign));
    doors.push(placeDoor(frontSign < 0 ? "north" : "south", -frontSign));
  }

  const addWindows = (face: "south" | "north" | "west" | "east", u0: number, u1: number, ground: boolean) => {
    const blocked = groundOpenings[face].map((opening) => [opening.u0 - 0.28, opening.u1 + 0.28] as [number, number]);
    const width = u1 - u0 >= 8 ? 1.55 : 1.28;
    if (ground) {
      for (const [a, b] of windowSlots(u0, u1, blocked, width)) {
        groundOpenings[face].push({ u0: a, u1: b, y0: SILL, y1: GROUND_WIN_TOP });
      }
    }
    const upperWidth = u1 - u0 >= 8 ? 1.7 : 1.35;
    const upperTop = Math.min(h - 0.38, FLOOR2_Y + SILL + UPPER_WIN_H);
    for (const [a, b] of windowSlots(u0, u1, [], upperWidth)) {
      upperOpenings[face].push({ u0: a, u1: b, y0: FLOOR2_Y + SILL, y1: upperTop });
    }
  };

  addWindows("south", x0, x1, true);
  addWindows("north", x0, x1, true);
  addWindows("west", z0, z1, true);
  addWindows("east", z0, z1, true);

  const faces: Array<{ face: "south" | "north" | "west" | "east"; axis: "x" | "z"; wall0: number; wall1: number; u0: number; u1: number }> = [
    { face: "south", axis: "z", wall0: z0, wall1: z0 + WALL, u0: x0, u1: x1 },
    { face: "north", axis: "z", wall0: z1 - WALL, wall1: z1, u0: x0, u1: x1 },
    { face: "west", axis: "x", wall0: x0, wall1: x0 + WALL, u0: z0, u1: z1 },
    { face: "east", axis: "x", wall0: x1 - WALL, wall1: x1, u0: z0, u1: z1 },
  ];
  for (const face of faces) {
    const openings = [...groundOpenings[face.face], ...upperOpenings[face.face]];
    emitBand(batch, colliders, face.axis, face.wall0, face.wall1, face.u0, face.u1, 0, FLOOR2_Y, openings, color, 0);
    emitBand(batch, colliders, face.axis, face.wall0, face.wall1, face.u0, face.u1, FLOOR2_Y, h - 0.18, openings, color, 0);
    openings.forEach((opening, openingIndex) => {
      // At night every other window frame glows warm.
      const lit = env.night && openingIndex % 2 === 0;
      const frame = lit ? 0xffd890 : 0x2a3136;
      const glow = lit ? 0xffc060 : 0;
      if (face.axis === "z") {
        addVisual(batch, opening.u0 - 0.05, opening.u0 + 0.04, opening.y0, opening.y1, face.wall0 - 0.02, face.wall1 + 0.02, frame, glow);
        addVisual(batch, opening.u1 - 0.04, opening.u1 + 0.05, opening.y0, opening.y1, face.wall0 - 0.02, face.wall1 + 0.02, frame, glow);
        addVisual(batch, opening.u0, opening.u1, opening.y1, opening.y1 + 0.06, face.wall0 - 0.02, face.wall1 + 0.02, frame, glow);
      } else {
        addVisual(batch, face.wall0 - 0.02, face.wall1 + 0.02, opening.y0, opening.y1, opening.u0 - 0.05, opening.u0 + 0.04, frame, glow);
        addVisual(batch, face.wall0 - 0.02, face.wall1 + 0.02, opening.y0, opening.y1, opening.u1 - 0.04, opening.u1 + 0.05, frame, glow);
        addVisual(batch, face.wall0 - 0.02, face.wall1 + 0.02, opening.y1, opening.y1 + 0.06, opening.u0, opening.u1, frame, glow);
      }
    });
  }

  for (const [ax, bx, az, bz] of slabParts) {
    addVisual(batch, Math.max(ax, x0 + WALL), Math.min(bx, x1 - WALL), FLOOR2_Y - SLAB - 0.04, FLOOR2_Y - SLAB, Math.max(az, z0 + WALL), Math.min(bz, z1 - WALL), inner, 0x3a322c);
  }
  addVisual(batch, x0 + WALL + 0.3, x1 - WALL - 0.3, h - 0.28, h - 0.2, z - 0.18, z + 0.18, 0xffe2a8, 0xffc978);
  addVisual(batch, x0 + WALL + 0.3, x1 - WALL - 0.3, FLOOR2_Y - 0.28, FLOOR2_Y - 0.2, z - 0.18, z + 0.18, 0xffe2a8, 0xffc978);

  const groundLight = new THREE.PointLight(0xffe2c4, 1.15, Math.max(w, d) + 4, 1.4);
  groundLight.position.set(x, 2.35, z);
  const upperLight = new THREE.PointLight(0xffe6cc, 1.05, Math.max(w, d) + 4, 1.4);
  upperLight.position.set(x, FLOOR2_Y + 1.7, z);
  group.add(groundLight, upperLight);

  return {
    id,
    doors,
    shell: {
      id,
      minX: x0,
      maxX: x1,
      minZ: z0,
      maxZ: z1,
      roofY: h,
    },
    stairs: 1,
    rooms: 1,
  };
}

function lighten(color: number): number {
  const r = Math.min(255, ((color >> 16) & 255) + 36);
  const g = Math.min(255, ((color >> 8) & 255) + 32);
  const b = Math.min(255, (color & 255) + 28);
  return (r << 16) | (g << 8) | b;
}

export function segmentHitsShell(ax: number, az: number, bx: number, bz: number, shell: BuildingShell, pad = 0.38): boolean {
  const minX = shell.minX - pad;
  const maxX = shell.maxX + pad;
  const minZ = shell.minZ - pad;
  const maxZ = shell.maxZ + pad;
  if (ax > minX && ax < maxX && az > minZ && az < maxZ) return true;
  if (bx > minX && bx < maxX && bz > minZ && bz < maxZ) return true;
  const dx = bx - ax;
  const dz = bz - az;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number) => {
    if (Math.abs(p) < 1e-8) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  return clip(-dx, ax - minX) && clip(dx, maxX - ax) && clip(-dz, az - minZ) && clip(dz, maxZ - az) && t0 <= t1;
}
