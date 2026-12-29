import * as THREE from "three";
import { MeshBatch } from "../batch";
import { texturedPlane } from "../textures";
import type { BuildingShell, DoorDef } from "../buildings";
import { tagStairs } from "../collision";
import { addForts, type StationAnchor } from "../forts";
import { addBox, lambert, waypointOpen, type ChuteStation, type CityMap, type CraneRoute, type DropPoint, type RoadRect, type ZipDef, type ZipStation } from "../map";
import { addVehicle, pushBox, type VehicleAnchor } from "../street";
import type { AABB, BaseDef, CoverPoint, LadderDef, PickupDef, Waypoint } from "../types";
import { env, type LampDef } from "../world/env";
import { addFloodlight } from "../world/lights";

const HALF = 62;
const CRANE_X = [-36, 0, 36];
const CRANE_Z = 4;
const DECK_Y = 10;
const STAGE_Y = 5;
const SHIP_Y = 4;
/** North face of the hull; the apron meets it here. */
const HULL_Z = -14;
const CORE = 4.5;

/**
 * Shipping Docks. All elevated bases are crane tops (y = 10); the ship base sits on the deck (y = 4).
 *   Blue HQ  (-36, 4) crane 1     Dock Crane (0, 4)     Red HQ (36, 4) crane 3
 *   Container Ship (0, -36)       Container Yard (0, 44)
 * Ship and yard are both 40 from the middle crane and 53.8 from each HQ, so the two sides are symmetric.
 */
export const DOCK_BASES: BaseDef[] = [
  { id: "blue-hq", name: "Blue HQ (Crane 1)", x: CRANE_X[0], z: CRANE_Z, radius: 4.2, home: "blue", y: DECK_Y, fort: "none" },
  { id: "dock-crane", name: "Middle Crane", x: CRANE_X[1], z: CRANE_Z, radius: 4.2, home: null, y: DECK_Y, fort: "none" },
  { id: "red-hq", name: "Red HQ (Crane 3)", x: CRANE_X[2], z: CRANE_Z, radius: 4.2, home: "red", y: DECK_Y, fort: "none" },
  { id: "ship", name: "Container Ship", x: 0, z: -36, radius: 5.2, home: null },
  { id: "yard", name: "Container Yard", x: 0, z: 44, radius: 5.2, home: null },
];

export const DOCK_ROADS: RoadRect[] = [
  { x: 0, z: 0, w: 124, d: 28 },
  { x: -34, z: 38, w: 14, d: 48 },
  { x: 0, z: 38, w: 18, d: 48 },
  { x: 34, z: 38, w: 14, d: 48 },
  { x: 0, z: 44, w: 124, d: 18 },
  { x: 0, z: 20, w: 124, d: 12 },
];

export function dockGround(x: number, z: number): number {
  if (z < HULL_Z) return SHIP_Y;
  for (const cx of CRANE_X) {
    if (Math.abs(x - cx) < CORE && z > CRANE_Z - CORE && z < CRANE_Z + CORE) return DECK_Y;
  }
  return 0;
}

export function buildDocks(): CityMap {
  const group = new THREE.Group();
  const colliders: AABB[] = [];
  const cover: CoverPoint[] = [];
  const ladders: LadderDef[] = [];
  const doors: DoorDef[] = [];
  const shells: BuildingShell[] = [];
  const lamps: LampDef[] = [];
  const vehicles: VehicleAnchor[] = [];
  const stations: StationAnchor[] = [];
  const chuteStations: ChuteStation[] = [];
  const zips: ZipDef[] = [];
  const zipStations: ZipStation[] = [];
  const dropPoints: DropPoint[] = [];
  const craneRoutes: CraneRoute[] = [];
  const batch = new MeshBatch();

  const ground = texturedPlane(HALF * 2 + 8, HALF * 2 + 8, 0x9e9a90, "concrete");
  group.add(ground);
  for (const { x, z, w, d } of DOCK_ROADS) {
    const road = texturedPlane(w, d, 0x6a7078, "asphalt");
    road.position.set(x, 0.02, z);
    group.add(road);
  }
  // Quay marking and bollards along the hull.
  batch.box(0, 0.04, HULL_Z + 0.4, 124, 0.02, 0.4, 0xe0c030);
  for (let x = -56; x <= 56; x += 8) batch.box(x, 0.3, HULL_Z + 1.2, 0.5, 0.6, 0.5, 0x2a3136);

  // --- Container ship (Side 1): full-length hull, 3 stairs up from the quay, open deck, a few stacks ------
  const hullDepth = HULL_Z + HALF - 1;
  const hullCz = HULL_Z - hullDepth / 2;
  addBox(batch, colliders, 0, SHIP_Y / 2, hullCz, 124, SHIP_Y, hullDepth, 0x6e2a24);
  batch.box(0, SHIP_Y + 0.02, hullCz, 123, 0.04, hullDepth - 1, 0x5c6870);
  batch.box(0, 2.9, HULL_Z + 0.04, 124, 0.35, 0.06, 0xd8d2c4);
  batch.box(0, 0.55, HULL_Z + 0.04, 124, 1.1, 0.06, 0x2a1512);
  // Bridge and funnel at the east end.
  addBox(batch, colliders, 53, SHIP_Y + 6, -52, 14, 12, 12, 0xd8d2c4);
  for (let i = 0; i < 4; i++) {
    const lit = env.night && i % 2 === 0;
    batch.box(53, SHIP_Y + 2 + i * 2.6, -45.95, 11, 0.8, 0.08, lit ? 0xffd890 : 0x1b2836, lit ? 0xffc060 : 0x24384c);
  }
  addBox(batch, colliders, 53, SHIP_Y + 14, -52, 4, 4, 4, 0x9a2a20);
  shells.push({ id: "ship-bridge", minX: 46, maxX: 60, minZ: -58, maxZ: -46, roofY: SHIP_Y + 12 });

  const containerColors = [0xb23a2c, 0x2c5f9a, 0x3f7a3c, 0xc9a227, 0x6a4a8c, 0xa85a20, 0x8d969e, 0x2a7a7a];
  const colorOf = (i: number) => containerColors[Math.abs(Math.floor(i)) % containerColors.length];
  const container = (x: number, z: number, len: number, wid: number, levels: number, y0: number, seed: number) => {
    const h = 2.6 * levels;
    batch.forceTex = "steel";
    addBox(batch, colliders, x, y0 + h / 2, z, len, h, wid, colorOf(seed));
    batch.forceTex = null;
    for (let l = 0; l < levels; l++) batch.box(x, y0 + 2.6 * l + 0.04, z, len + 0.04, 0.08, wid + 0.04, 0x1f2428);
    cover.push({ x: x + len / 2 + 1.3, z });
  };
  // Three stacks on the deck, well away from the ship fort and the stairs.
  container(-38, -24, 12.2, 2.5, 2, SHIP_Y, 1);
  container(-38, -26.7, 12.2, 2.5, 2, SHIP_Y, 2);
  container(34, -49, 12.2, 2.5, 2, SHIP_Y, 3);
  container(34, -51.7, 12.2, 2.5, 3, SHIP_Y, 4);
  container(-30, -54, 6.1, 2.5, 2, SHIP_Y, 5);
  // Single containers (top is mantle height) that carry hidden pickups; mirrored across x.
  for (const sx of [-1, 1]) {
    container(sx * 22, -40, 6.1, 2.5, 1, SHIP_Y, 11);
    container(sx * 10, -48, 6.1, 2.5, 1, SHIP_Y, 12);
  }
  // Three stairs from the quay up to the deck.
  const STEPS = 10;
  const stairFrom = colliders.length;
  for (const sx of [-20, 0, 20]) {
    for (let i = 0; i < STEPS; i++) {
      const h = (i + 1) * (SHIP_Y / STEPS);
      const z = HULL_Z + (STEPS - i - 0.5) * 0.4;
      addBox(batch, colliders, sx, h / 2, z, 3.2, h, 0.4, 0x8a8478);
    }
    batch.box(sx - 1.7, 1.2, HULL_Z + 2, 0.12, 2.4, 4.2, 0xe0c030);
    batch.box(sx + 1.7, 1.2, HULL_Z + 2, 0.12, 2.4, 4.2, 0xe0c030);
  }
  tagStairs(colliders, stairFrom);

  // --- Cranes (center): solid machinery core, big deck, boom over the ship, ladders up from the quay ----------
  const bases = DOCK_BASES.map((b) => ({ ...b }));
  const rail = (x: number, y: number, z: number, w: number, d: number) => addBox(batch, colliders, x, y + 0.55, z, w, 1.1, d, 0xe0a020);
  CRANE_X.forEach((cx, index) => {
    const baseId = index === 0 ? "blue-hq" : index === 1 ? "dock-crane" : "red-hq";
    // Core: solid so nobody can stand under the base zone.
    addBox(batch, colliders, cx, DECK_Y / 2, CRANE_Z, CORE * 2, DECK_Y, CORE * 2, 0xc9a227);
    for (let y = 1.5; y < DECK_Y; y += 2.5) batch.box(cx, y, CRANE_Z, CORE * 2 + 0.1, 0.18, CORE * 2 + 0.1, 0x2a3136);
    // Legs at the deck corners.
    for (const [lx, lz] of [[-7.3, -3.3], [7.3, -3.3], [-7.3, 7.9], [7.3, 7.9]]) {
      if (Math.abs(lx) < CORE + 0.4 && lz > -CORE + CRANE_Z - 0.6 && lz < CRANE_Z + CORE + 0.6) continue;
      addBox(batch, colliders, cx + lx, (DECK_Y - 0.5) / 2, lz, 0.9, DECK_Y - 0.5, 0.9, 0xb48a1c);
    }
    // Deck slab (enlarged top platform, 16 x 12.5).
    const deckZ0 = CRANE_Z - 8;
    const deckZ1 = CRANE_Z + CORE;
    const deckCz = (deckZ0 + deckZ1) / 2;
    addBox(batch, colliders, cx, DECK_Y - 0.25, deckCz, 16, 0.5, deckZ1 - deckZ0, 0x5c656c);
    batch.box(cx, DECK_Y + 0.01, deckCz, 15.4, 0.03, deckZ1 - deckZ0 - 0.6, index === 0 ? 0x24384c : index === 2 ? 0x4c2828 : 0x4a5058);
    // Edge rails with gaps: north (ladder hatch), south (boom), west/east (zip stations).
    rail(cx - 3.9, DECK_Y, deckZ1 - 0.08, 8.0, 0.14);
    rail(cx + 5.2, DECK_Y, deckZ1 - 0.08, 5.6, 0.14);
    rail(cx - 4.8, DECK_Y, deckZ0 + 0.08, 6.4, 0.14);
    rail(cx + 4.8, DECK_Y, deckZ0 + 0.08, 6.4, 0.14);
    for (const side of [-1, 1]) {
      const hasZip = (side === 1 && index < 2) || (side === -1 && index > 0);
      const ex = cx + side * 7.92;
      if (hasZip) {
        rail(ex, DECK_Y, (deckZ0 + 3.2 + deckZ0) / 2 + 0.6, 0.14, 3.2 + 0.0);
        rail(ex, DECK_Y, (deckZ1 + 6.6) / 2 + 0.2, 0.14, deckZ1 - 6.6);
      } else {
        rail(ex, DECK_Y, deckCz, 0.14, deckZ1 - deckZ0);
      }
    }
    // Minimised operator cabin.
    addBox(batch, colliders, cx - 5.6, DECK_Y + 1.2, CRANE_Z + 3.2, 2.8, 2.4, 2.6, 0xd8d2c4);
    const cabinLit = env.night;
    batch.box(cx - 5.6, DECK_Y + 1.5, CRANE_Z + 1.88, 2.0, 0.8, 0.08, cabinLit ? 0xffd890 : 0x1b2836, cabinLit ? 0xffc060 : 0x24384c);
    // Floodlights on masts.
    for (const mx of [-7.2, 7.2]) {
      batch.box(cx + mx, DECK_Y + 2.2, deckZ0 + 0.5, 0.2, 4.4, 0.2, 0x2a3136);
      addFloodlight(batch, lamps, cx + mx, DECK_Y + 4.4, deckZ0 + 0.5, 0, -1);
    }

    // Stations: Resupply and Medic, with the Parachute Station beside Resupply.
    const sx = (kind: "resupply" | "medic", x: number, z: number) => {
      const w = kind === "resupply" ? 0.96 : 0.82;
      const d = kind === "resupply" ? 0.66 : 0.46;
      const h = kind === "resupply" ? 0.7 : 1.12;
      colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, minY: DECK_Y, maxY: DECK_Y + h });
      stations.push({ id: `${baseId}-${kind}`, kind, baseId, x, y: DECK_Y, z });
    };
    sx("resupply", cx - 5.6, CRANE_Z - 3.4);
    sx("medic", cx + 5.6, CRANE_Z - 3.4);
    const chuteX = cx - 3.4;
    const chuteZ = CRANE_Z - 3.4;
    chuteStations.push({ id: `${baseId}-chute`, baseId, x: chuteX, y: DECK_Y, z: chuteZ });
    batch.box(chuteX, DECK_Y + 0.55, chuteZ, 0.9, 1.1, 0.5, 0x3a6a8c);
    batch.box(chuteX, DECK_Y + 1.2, chuteZ, 0.6, 0.3, 0.4, 0xd8742a);
    colliders.push({ minX: chuteX - 0.45, maxX: chuteX + 0.45, minZ: chuteZ - 0.25, maxZ: chuteZ + 0.25, minY: DECK_Y, maxY: DECK_Y + 1.2 });

    // Walkable boom out over the ship; the last few meters have no rails so players can walk off.
    const boomZ0 = deckZ0;
    const boomZ1 = -34;
    addBox(batch, colliders, cx, DECK_Y - 0.2, (boomZ0 + boomZ1) / 2, 2.6, 0.4, boomZ0 - boomZ1, 0xc9a227);
    batch.box(cx, DECK_Y - 1.4, (boomZ0 + boomZ1) / 2, 0.3, 2.0, boomZ0 - boomZ1, 0x8a6a14);
    for (const side of [-1, 1]) rail(cx + side * 1.25, DECK_Y, (boomZ0 - 2 + -29) / 2, 0.12, boomZ0 - 2 + 29);
    batch.box(cx, DECK_Y + 0.35, boomZ1 + 0.1, 3.0, 0.7, 0.2, 0xe0c030);
    dropPoints.push({
      id: `${baseId}-boom`,
      baseId,
      x: cx,
      y: DECK_Y,
      z: boomZ1 + 1.2,
      landings: [
        { x: cx + 6, z: -22, label: "ship" },
        { x: cx - 6, z: -46, label: "ship" },
        { x: cx * 0.4, z: -34, label: "ship" },
      ],
    });
    dropPoints.push({
      id: `${baseId}-yard`,
      baseId,
      x: cx + (index === 2 ? -3 : 3),
      y: DECK_Y,
      z: deckZ1 - 1.0,
      landings: [
        { x: cx, z: 16, label: "dock" },
        { x: cx * 0.8, z: 22, label: "yard" },
        { x: cx > 0 ? 34 : cx < 0 ? -34 : 0, z: 40, label: "yard" },
      ],
    });

    // Two enclosed ladders: quay -> staging platform (y 5) -> deck (y 10).
    const stageX0 = cx - 2.2;
    const stageZ0 = CRANE_Z + CORE;
    addBox(batch, colliders, cx, STAGE_Y - 0.2, stageZ0 + 1.85, 4.4, 0.4, 3.7, 0x5c656c);
    for (const [px, pz] of [[-2.0, 3.5], [2.0, 3.5]]) batch.box(cx + px, STAGE_Y / 2, stageZ0 + pz, 0.2, STAGE_Y - 0.4, 0.2, 0x2a3136);
    rail(cx - 2.1, STAGE_Y, stageZ0 + 1.85, 0.12, 3.7);
    rail(cx + 2.1, STAGE_Y, stageZ0 + 1.85, 0.12, 3.7);
    const ladder = (id: string, x: number, z: number, bottom: number, top: number, roofX: number, roofZ: number) => {
      for (const s of [-1, 1]) batch.box(x + s * 0.28, (bottom + top) / 2, z + 0.1, 0.07, top - bottom, 0.07, 0x8d969e);
      for (let y = bottom + 0.35; y < top - 0.1; y += 0.38) batch.box(x, y, z + 0.1, 0.62, 0.05, 0.05, 0xc5ced6);
      // Cage: hoops and side plates make the climb "enclosed".
      for (let y = bottom + 1.2; y < top - 0.2; y += 1.1) {
        batch.box(x, y, z + 0.62, 0.84, 0.05, 0.05, 0x2a3136);
        batch.box(x - 0.42, y, z + 0.36, 0.05, 0.05, 0.56, 0x2a3136);
        batch.box(x + 0.42, y, z + 0.36, 0.05, 0.05, 0.56, 0x2a3136);
      }
      batch.box(x - 0.42, (bottom + top) / 2, z + 0.62, 0.04, top - bottom - 1, 0.04, 0x2a3136);
      batch.box(x + 0.42, (bottom + top) / 2, z + 0.62, 0.04, top - bottom - 1, 0.04, 0x2a3136);
      ladders.push({ id, x, z, nx: 0, nz: 1, bottom, top, roofX, roofZ });
    };
    const aZ = stageZ0 + 3.92;
    const bX = cx + 1.2;
    const bZ = stageZ0 + 0.22;
    ladder(`ladder-${baseId}-a`, cx, aZ, 0, STAGE_Y, cx, aZ - 0.9);
    ladder(`ladder-${baseId}-b`, bX, bZ, STAGE_Y, DECK_Y, bX, stageZ0 - 0.8);
    craneRoutes.push({
      baseId,
      approachX: cx,
      approachZ: aZ + 1.1,
      path: [
        { x: cx, y: 0, z: aZ + 0.3 },
        { x: cx, y: STAGE_Y, z: aZ - 0.9 },
        { x: bX, y: STAGE_Y, z: bZ + 0.6 },
        { x: bX, y: DECK_Y, z: stageZ0 - 0.8 },
      ],
    });
    void stageX0;
  });

  // Ziplines: crane 1 <-> middle crane <-> crane 3, stations at the deck edges.
  for (let i = 0; i < 2; i++) {
    const ax = CRANE_X[i] + 7.6;
    const bx = CRANE_X[i + 1] - 7.6;
    const zz = CRANE_Z + 1.2;
    const zip: ZipDef = {
      id: `zip-${i}`,
      fromBase: i === 0 ? "blue-hq" : "dock-crane",
      toBase: i === 0 ? "dock-crane" : "red-hq",
      ax,
      ay: DECK_Y + 1.5,
      az: zz,
      bx,
      by: DECK_Y + 0.9,
      bz: zz,
    };
    zips.push(zip);
    zipStations.push({ id: `${zip.id}-a`, zipId: zip.id, end: "a", x: ax - 0.6, y: DECK_Y, z: zz });
    zipStations.push({ id: `${zip.id}-b`, zipId: zip.id, end: "b", x: bx + 0.6, y: DECK_Y, z: zz });
    for (const [px, py] of [[ax, zip.ay], [bx, zip.by]]) {
      batch.box(px, DECK_Y + (py - DECK_Y) / 2 - 0.2, zz, 0.2, py - DECK_Y + 0.4, 0.2, 0x2a3136);
      batch.box(px, py + 0.05, zz, 0.5, 0.12, 0.4, 0xe03020);
    }
    // Cable (visual only).
    const len = bx - ax;
    const mid = (ax + bx) / 2;
    const cable = new THREE.Mesh(new THREE.BoxGeometry(Math.abs(len), 0.04, 0.04), lambert(0x1c1f22));
    cable.position.set(mid, (zip.ay + zip.by) / 2, zz);
    cable.rotation.z = Math.atan2(zip.by - zip.ay, len);
    group.add(cable);
  }

  // --- Dock apron: road trains, loose containers, forklifts ----------------------------------------------
  const roadTrain = (cabX: number, z: number, trailers: number, id: string) => {
    // Cab faces +x; each trailer is a flatbed with a sea container behind it.
    addVehicle(batch, colliders, cover, vehicles, "cargo", cabX, z, false, 0x3a4550, `${id}-cab`);
    let x = cabX - 4.4;
    for (let t = 0; t < trailers; t++) {
      const len = 12.2;
      x -= len / 2;
      addBox(batch, colliders, x, 0.9, z, len, 0.5, 2.4, 0x1f2428);
      for (const wx of [-4.5, 4.5]) batch.box(x + wx, 0.4, z, 1.6, 0.8, 2.7, 0x1a1d20);
      addBox(batch, colliders, x, 0.95 + 1.3, z, len - 0.2, 2.6, 2.5, colorOf(cabX + t * 3 + z));
      cover.push({ x: x, z: z + 2.4 });
      x -= len / 2 + 0.3;
    }
  };
  roadTrain(-7, -3.0, 1, "train-west");
  roadTrain(31, -3.0, 1, "train-east");
  // Loose sea containers along the quay.
  for (const [x, z, levels, len] of [
    [-50, -9, 2, 12.2],
    [-50, -6.2, 1, 12.2],
    [50, -9, 2, 12.2],
    [50, -6.2, 1, 12.2],
    [-52, 9, 1, 6.1],
    [52, 9, 1, 6.1],
    [-24, 10, 2, 6.1],
    [24, 10, 2, 6.1],
  ] as Array<[number, number, number, number]>) container(x, z, len, 2.5, levels, 0, x * 3 + z);

  const forklift = (x: number, z: number, yaw: number) => {
    const al = Math.abs(Math.cos(yaw)) > 0.5; // along x when true
    const w = al ? 2.7 : 1.3;
    const d = al ? 1.3 : 2.7;
    addBox(batch, colliders, x, 0.7, z, w, 1.0, d, 0xe0a020);
    batch.box(x, 1.75, z, al ? 1.2 : 1.1, 0.12, al ? 1.1 : 1.2, 0x2a3136);
    const fx = al ? x + Math.sign(Math.cos(yaw)) * 1.6 : x;
    const fz = al ? z : z + Math.sign(Math.sin(yaw)) * 1.6;
    batch.box(fx, 1.2, fz, al ? 0.12 : 1.1, 2.4, al ? 1.1 : 0.12, 0x2a3136);
    batch.box(fx, 0.12, fz, al ? 0.8 : 1.0, 0.1, al ? 1.0 : 0.8, 0x2a3136);
    cover.push({ x: x + 1.6, z });
  };
  forklift(-44, 3, 0);
  forklift(44, 3, Math.PI);
  forklift(-14, 11, Math.PI / 2);
  forklift(14, 11, -Math.PI / 2);
  forklift(-52, -2, 0);

  // --- Container storage yard (Side 2) ---------------------------------------------------------------------
  const blocksX: Array<[number, number]> = [[-61, -41], [-27, -9], [9, 27], [41, 61]];
  const blocksZ: Array<[number, number]> = [[29, 35], [53, 61]];
  let seed = 7;
  for (const [x0, x1] of blocksX) {
    for (const [z0, z1] of blocksZ) {
      for (let z = z0 + 1.3; z < z1 - 0.9; z += 2.8) {
        let x = x0;
        while (x < x1 - 4) {
          const len = x1 - x >= 12.4 + 6.1 ? 12.2 : x1 - x >= 12.4 ? 12.2 : 6.1;
          seed += 1;
          const levels = 1 + (seed % 3);
          container(x + len / 2, z, len, 2.5, levels, 0, seed);
          x += len + 0.4;
        }
      }
    }
  }
  // Vehicles in the yard roads: trucks, utes, forklifts.
  addVehicle(batch, colliders, cover, vehicles, "cargo", -36.5, 31, true, 0x6a5340, "yard-truck-w");
  addVehicle(batch, colliders, cover, vehicles, "military", 36.5, 31, true, 0x4a5538, "yard-truck-e");
  addVehicle(batch, colliders, cover, vehicles, "cargo", -22, 39.5, false, 0x5c4a38, "yard-truck-n");
  addVehicle(batch, colliders, cover, vehicles, "cargo", 22, 48.5, false, 0x355e74, "yard-truck-s");
  const ute = (x: number, z: number, color: number) => {
    addBox(batch, colliders, x, 0.7, z - 0.9, 2.0, 1.1, 2.0, color);
    batch.box(x, 1.4, z - 1.1, 1.7, 0.45, 1.1, 0x1a242e);
    addBox(batch, colliders, x, 0.55, z + 1.5, 2.0, 0.5, 2.2, color);
    batch.box(x - 0.98, 0.9, z + 1.5, 0.06, 0.4, 2.2, color);
    batch.box(x + 0.98, 0.9, z + 1.5, 0.06, 0.4, 2.2, color);
    cover.push({ x: x + 2.0, z });
  };
  ute(-31.5, 46, 0xb23a2c);
  ute(31.5, 46, 0x2c5f9a);
  ute(-36.5, 20, 0x3f7a3c);
  ute(36.5, 20, 0xc9a227);
  forklift(-34, 48, Math.PI / 2);
  forklift(34, 48, -Math.PI / 2);
  forklift(-12, 22, 0);
  forklift(12, 22, Math.PI);

  // Dock/yard floodlight masts and lampposts (lit at night).
  for (const [x, z] of [[-58, 12], [-16, 12], [16, 12], [58, 12], [-58, -11], [58, -11], [-16, -11], [16, -11], [-48, 52], [-14, 52], [14, 52], [48, 52], [-48, 33], [48, 33]] as Array<[number, number]>) {
    batch.box(x, 4.5, z, 0.3, 9, 0.3, 0x2a3136);
    colliders.push({ minX: x - 0.25, maxX: x + 0.25, minZ: z - 0.25, maxZ: z + 0.25, minY: 0, maxY: 9 });
    addFloodlight(batch, lamps, x, 9, z, 0, z > 0 ? -1 : 1);
  }
  // Ship deck lights.
  for (const [x, z] of [[-40, -40], [40, -30], [-10, -55], [10, -20], [-52, -20]] as Array<[number, number]>) {
    batch.box(x, SHIP_Y + 3, z, 0.25, 6, 0.25, 0x2a3136);
    colliders.push({ minX: x - 0.2, maxX: x + 0.2, minZ: z - 0.2, maxZ: z + 0.2, minY: SHIP_Y, maxY: SHIP_Y + 6 });
    addFloodlight(batch, lamps, x, SHIP_Y + 6, z, 0, 0);
  }

  // Ship fort + yard fort: the standard capturable ground base. No mortars on this map.
  const fortBuild = addForts(group, colliders, cover, bases, dockGround, { mortars: false });

  // Boundary walls.
  addBox(batch, colliders, 0, 2, -HALF - 1, HALF * 2 + 4, 4, 2, 0x2a3136);
  addBox(batch, colliders, 0, 2, HALF + 1, HALF * 2 + 4, 4, 2, 0x2a3136);
  addBox(batch, colliders, -HALF - 1, 2, 0, 2, 4, HALF * 2 + 4, 0x2a3136);
  addBox(batch, colliders, HALF + 1, 2, 0, 2, 4, HALF * 2 + 4, 0x2a3136);
  void pushBox;
  batch.finish(group);

  // --- Pickups mirrored across x ----------------------------------------------------------------------------
  const pairs: Array<[string, PickupDef["kind"], number, number, number | undefined]> = [
    // All elevated: crane booms, crane decks, a staging platform and single-container tops on the ship.
    ["shot", "shotgun", -36, -14, DECK_Y],
    ["lmg", "lmg", -22, -40, SHIP_Y + 2.6],
    ["rocket", "rocket", -10, -48, SHIP_Y + 2.6],
    ["sniper", "sniper", -36, -31, DECK_Y],
    ["shield", "shield", -31.5, 5.5, DECK_Y],
    ["med", "medkit", -37.2, 10.2, STAGE_Y],
    ["med2", "medkit", -33, -2.5, DECK_Y],
    ["nade", "grenade", -36, -22, DECK_Y],
    ["nade2", "grenade", -40.5, 3.2, DECK_Y],
  ];
  const pickups: PickupDef[] = [];
  for (const [id, kind, x, z, y] of pairs) {
    pickups.push({ id: `p-${id}-w`, kind, x, z, ...(y !== undefined ? { y } : {}) });
    pickups.push({ id: `p-${id}-e`, kind, x: -x, z, ...(y !== undefined ? { y } : {}) });
  }

  // --- Waypoints --------------------------------------------------------------------------------------------
  const wps: Waypoint[] = [];
  for (let x = -58; x <= 58; x += 6) {
    for (let z = -12; z <= 13; z += 5) wps.push({ x, z });
    for (let z = -58; z <= -16; z += 6) wps.push({ x, z });
    for (const z of [18, 22, 26, 38, 41, 44, 47, 50]) wps.push({ x, z });
  }
  for (const lx of [-34, 0, 34]) for (let z = 28; z <= 58; z += 5) wps.push({ x: lx, z }, { x: lx - 4, z }, { x: lx + 4, z });
  for (const route of craneRoutes) wps.push({ x: route.approachX, z: route.approachZ }, { x: route.approachX - 3, z: route.approachZ }, { x: route.approachX + 3, z: route.approachZ });
  wps.push(...fortBuild.waypoints);
  const waypoints = wps.filter((wp) => Math.abs(wp.x) < HALF - 2 && waypointOpen(wp, colliders, shells, dockGround));
  // Stair foot, middle and top points are always valid (the steps themselves are colliders).
  for (const sx of [-20, 0, 20]) waypoints.push({ x: sx, z: HULL_Z + 5 }, { x: sx, z: HULL_Z + 2.2 }, { x: sx, z: HULL_Z - 1.2 }, { x: sx, z: HULL_Z - 4 });

  return {
    group,
    colliders,
    bases,
    pickups,
    cover,
    waypoints,
    ladders,
    vehicles,
    smallBuildings: [],
    fences: [],
    tanks: [],
    forts: fortBuild.forts,
    stations: [...fortBuild.stations, ...stations],
    turrets: fortBuild.turrets,
    doors,
    shells,
    mortars: [],
    roads: DOCK_ROADS,
    groundHeight: dockGround,
    half: HALF,
    id: "docks",
    name: "Shipping Docks",
    night: env.night,
    lamps,
    mortarsEnabled: false,
    zips,
    zipStations,
    chuteStations,
    dropPoints,
    water: [],
    craneRoutes,
  };
}
