import * as THREE from "three";
import { MeshBatch } from "../batch";
import { texturedPlane } from "../textures";
import type { BuildingShell } from "../buildings";
import { tagStairs } from "../collision";
import { addForts } from "../forts";
import { addBox, lambert, waypointOpen, type CityMap, type RoadRect } from "../map";
import { addFenceRun, addLadderMesh, addVehicle, pushBox, type FenceAnchor, type TankAnchor, type VehicleAnchor, type VehicleKind, type BuildingAnchor } from "../street";
import type { AABB, BaseDef, CoverPoint, LadderDef, PickupDef, Waypoint } from "../types";
import { env, type LampDef } from "../world/env";
import { addFloodlight, addStreetLight } from "../world/lights";

const HALF = 62;
/** The river runs east-west across the middle of the map: |z| < RIVER. */
const RIVER = 12;
const BRIDGE_X = 26;
const BRIDGE_HALF = 8;
/** The dry canal floor sits this far below street level. */
const CANAL_Y = -3;
const CANAL_HALF = 9;
const RAMP_LEN = 6;
const WALL_H = 2.6;

/**
 * Twin Bridges. A river splits the map; Blue HQ is on the south bank, Red HQ on the north bank.
 *   Blue HQ (0,-54)    West Bridge (-26,0)    Canal Crossing (0,0, 3 below street level)    East Bridge (26,0)    Red HQ (0,54)
 * Every layout item is placed once for the south half and point-mirrored (x,z -> -x,-z) for the north half,
 * so both sides get identical distances: 54 to the canal, 59.9 to each bridge.
 */
export const BRIDGE_BASES: BaseDef[] = [
  { id: "blue-hq", name: "Blue HQ", x: 0, z: -54, radius: 6.2, home: "blue" },
  { id: "bridge-west", name: "West Bridge", x: -BRIDGE_X, z: 0, radius: 5.2, home: null },
  { id: "canal", name: "Canal Crossing", x: 0, z: 0, radius: 5.2, home: null },
  { id: "bridge-east", name: "East Bridge", x: BRIDGE_X, z: 0, radius: 5.2, home: null },
  { id: "red-hq", name: "Red HQ", x: 0, z: 54, radius: 6.2, home: "red" },
];

export const BRIDGE_ROADS: RoadRect[] = [
  { x: -BRIDGE_X, z: 0, w: BRIDGE_HALF * 2, d: HALF * 2 },
  { x: BRIDGE_X, z: 0, w: BRIDGE_HALF * 2, d: HALF * 2 },
  { x: 0, z: -24, w: HALF * 2, d: 6 },
  { x: 0, z: 24, w: HALF * 2, d: 6 },
];

/** Water on the minimap: the river minus bridge decks and the canal opening. */
export const BRIDGE_WATER: RoadRect[] = [
  { x: -48, z: 0, w: 28, d: RIVER * 2 },
  { x: -13.5, z: 0, w: 9, d: RIVER * 2 },
  { x: 13.5, z: 0, w: 9, d: RIVER * 2 },
  { x: 48, z: 0, w: 28, d: RIVER * 2 },
];

export const onBridge = (x: number) => Math.abs(Math.abs(x) - BRIDGE_X) < BRIDGE_HALF;
/** True inside the stair ramps that lead down to the canal. */
export const inCanalRamp = (x: number, z: number) => Math.abs(x) < CANAL_HALF && Math.abs(z) >= RIVER && Math.abs(z) < RIVER + RAMP_LEN;

export function bridgeGround(x: number, z: number): number {
  if (Math.abs(z) < RIVER) return onBridge(x) ? 0 : CANAL_Y;
  if (Math.abs(x) < CANAL_HALF && Math.abs(z) < RIVER + RAMP_LEN) return CANAL_Y;
  return 0;
}

export function buildBridges(): CityMap {
  const group = new THREE.Group();
  const colliders: AABB[] = [];
  const cover: CoverPoint[] = [];
  const ladders: LadderDef[] = [];
  const shells: BuildingShell[] = [];
  const lamps: LampDef[] = [];
  const vehicles: VehicleAnchor[] = [];
  const fences: FenceAnchor[] = [];
  const tanks: TankAnchor[] = [];
  const smallBuildings: BuildingAnchor[] = [];
  const batch = new MeshBatch();
  const night = env.night;

  // --- Land, decks, canal floor and water ----------------------------------------------------------------
  const land = (x0: number, x1: number, z0: number, z1: number) =>
    batch.box((x0 + x1) / 2, -0.5, (z0 + z1) / 2, x1 - x0, 1, z1 - z0, 0x6a6258);
  for (const s of [-1, 1]) {
    const a = s * (RIVER + RAMP_LEN);
    const b = s * (HALF + 4);
    land(-HALF - 4, HALF + 4, Math.min(a, b), Math.max(a, b));
    const c = s * RIVER;
    land(-HALF - 4, -CANAL_HALF, Math.min(c, a), Math.max(c, a));
    land(CANAL_HALF, HALF + 4, Math.min(c, a), Math.max(c, a));
  }
  batch.box(0, CANAL_Y - 0.5, 0, CANAL_HALF * 2, 1, (RIVER + RAMP_LEN) * 2, 0x5c6168);
  const waterMat = new THREE.MeshLambertMaterial({ color: night ? 0x0e1c2e : 0x3a6a86, emissive: night ? 0x102a44 : 0x0a1c2a, emissiveIntensity: night ? 0.7 : 0.3 });
  for (const w of BRIDGE_WATER) {
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(w.w, w.d), waterMat);
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(w.x, -2.4, w.z);
    group.add(plane);
    batch.box(w.x, -4, w.z, w.w, 3, w.d, 0x2a3138);
  }
  // Water reflections: pale streaks on the surface (they glow at night).
  for (let i = 0; i < 28; i++) {
    const x = ((i * 37) % 120) - 60;
    if (onBridge(x) || Math.abs(x) < CANAL_HALF) continue;
    const z = ((i * 11) % 18) - 9;
    batch.box(x, -2.38, z, 2.6, 0.01, 0.16, night ? 0x7aa6d4 : 0xbfd8e8, night ? 0x4a78a8 : 0);
  }
  // Bridge decks with piers underneath, and road paint.
  for (const bx of [-BRIDGE_X, BRIDGE_X]) {
    batch.box(bx, -0.6, 0, BRIDGE_HALF * 2, 1.2, RIVER * 2, 0x59606a);
    for (const pz of [-7, 7]) batch.box(bx, -1.8, pz, BRIDGE_HALF * 2 - 2, 2.6, 1.6, 0x4a4f56);
    for (let z = -11; z <= 11; z += 4) batch.box(bx, 0.03, z, 0.26, 0.02, 2, 0xd8c27a);
  }
  for (const { x, z, w, d } of BRIDGE_ROADS) {
    for (const [zc, len] of z === 0 ? [[-(RIVER + (HALF - RIVER) / 2), HALF - RIVER], [RIVER + (HALF - RIVER) / 2, HALF - RIVER]] : [[z, d]]) {
      const road = texturedPlane(w, z === 0 ? len : d, 0x636b74, "asphalt");
      road.position.set(x, 0.02, zc);
      group.add(road);
    }
  }

  // Retaining / quay walls: the river edge (except bridge decks and the canal), bridge parapets, ramp sides.
  const wall = (x: number, z: number, w: number, d: number, y0: number, y1: number, color = 0x7a7468) => {
    batch.box(x, (y0 + y1) / 2, z, w, y1 - y0, d, color);
    colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, minY: y0, maxY: y1 });
  };
  const edges: Array<[number, number]> = [[-HALF - 2, -BRIDGE_X - BRIDGE_HALF], [-BRIDGE_X + BRIDGE_HALF, -CANAL_HALF], [CANAL_HALF, BRIDGE_X - BRIDGE_HALF], [BRIDGE_X + BRIDGE_HALF, HALF + 2]];
  for (const s of [-1, 1]) {
    for (const [x0, x1] of edges) wall((x0 + x1) / 2, s * (RIVER + 0.3), x1 - x0, 0.6, -3.2, WALL_H);
    // Ramp side walls of the canal trench.
    wall(CANAL_HALF + 0.3, s * (RIVER + RAMP_LEN / 2), 0.6, RAMP_LEN, CANAL_Y, 1.0);
    wall(-CANAL_HALF - 0.3, s * (RIVER + RAMP_LEN / 2), 0.6, RAMP_LEN, CANAL_Y, 1.0);
  }
  // Bridge parapets (full river width) and canal-side river walls.
  for (const bx of [-BRIDGE_X, BRIDGE_X]) for (const side of [-1, 1]) wall(bx + side * (BRIDGE_HALF - 0.3), 0, 0.6, RIVER * 2, -3.2, WALL_H, 0x8a8478);
  for (const side of [-1, 1]) wall(side * (CANAL_HALF + 0.3), 0, 0.6, RIVER * 2, -3.2, WALL_H, 0x6a7078);
  // Stairs down to the canal: 10 steps of 0.3 over 6 units on each end.
  const STEPS = 10;
  const stairFrom = colliders.length;
  for (const s of [-1, 1]) {
    for (let i = 0; i < STEPS; i++) {
      const h = (i + 1) * (-CANAL_Y / STEPS);
      const zc = s * (RIVER + (i + 0.5) * (RAMP_LEN / STEPS));
      addBox(batch, colliders, 0, CANAL_Y + h / 2, zc, CANAL_HALF * 2, h, RAMP_LEN / STEPS, 0x8a8478);
    }
    batch.box(-CANAL_HALF + 0.9, 0.55, s * (RIVER + RAMP_LEN / 2), 0.1, 1.1, RAMP_LEN, 0xe0c030);
    batch.box(CANAL_HALF - 0.9, 0.55, s * (RIVER + RAMP_LEN / 2), 0.1, 1.1, RAMP_LEN, 0xe0c030);
  }
  tagStairs(colliders, stairFrom);

  // --- Bases -----------------------------------------------------------------------------------------------
  const fortBuild = addForts(group, colliders, cover, BRIDGE_BASES, bridgeGround, { mortars: true });

  // --- Mirrored layout -------------------------------------------------------------------------------------
  const both = (fn: (s: 1 | -1) => void) => {
    fn(1);
    fn(-1);
  };
  const veh = (kind: VehicleKind, x: number, z: number, alongZ: boolean, color: number, id: string) =>
    both((s) => addVehicle(batch, colliders, cover, vehicles, kind, x * s, z * s, alongZ, color, `${id}-${s === 1 ? "b" : "r"}`));
  // Stalled traffic on the bridges (off the fort gate lanes) and the approaches.
  veh("sedan", BRIDGE_X + 5.2, -9.4, true, 0x7a2e2e, "stall-sedan-e");
  veh("van", -BRIDGE_X - 5.2, -10, true, 0x55616c, "stall-van-w");
  veh("taxi", BRIDGE_X - 5.2, -21, true, 0xc9a227, "stall-taxi-e");
  veh("cargo", -BRIDGE_X + 4.4, -19, true, 0x6a5340, "stall-cargo-w");
  veh("bus", BRIDGE_X + 4.2, -32, true, 0x355e74, "stall-bus-e");
  veh("military", -BRIDGE_X - 4.2, -36, true, 0x4a5538, "stall-mil-w");
  veh("sedan", 9, -26, false, 0x3d5a80, "mid-sedan");
  veh("van", -9, -41, false, 0x7a7a6e, "hq-van");

  // Concrete barricades and sandbags: staggered chicanes at both ends of each bridge deck.
  const barrier = (x: number, z: number, alongX: boolean) => {
    const w = alongX ? 3.0 : 0.6;
    const d = alongX ? 0.6 : 3.0;
    addBox(batch, colliders, x, 0.45, z, w, 0.9, d, 0x8a8478);
    batch.box(x, 0.93, z, w, 0.06, d, 0xe0c030);
  };
  const sandbags = (x: number, z: number, alongX: boolean) => {
    addBox(batch, colliders, x, 0.4, z, alongX ? 2.6 : 0.9, 0.8, alongX ? 0.9 : 2.6, 0xb7a27a);
    batch.box(x, 0.84, z, alongX ? 2.2 : 0.7, 0.1, alongX ? 0.7 : 2.2, 0xa8946c);
  };
  both((s) => {
    for (const bx of [-BRIDGE_X, BRIDGE_X]) {
      barrier(s * (bx - 4.8), s * -11.2, true);
      barrier(s * (bx + 4.8), s * -14.4, true);
      sandbags(s * (bx + (bx < 0 ? -2.4 : 2.4)), s * -17.6, true);
      cover.push({ x: s * bx, z: s * -12.5 });
    }
    // Bank cover near the HQs and the cross road.
    sandbags(s * 14, s * -45, true);
    sandbags(s * -14, s * -45, true);
    barrier(s * 4, s * -24, true);
    barrier(s * -40, s * -23, false);
    barrier(s * 40, s * -25, false);
    // Chain-link at the bridgeheads keeps the canal ramps from becoming a shooting gallery.
    addFenceRun(batch, colliders, s * 11, s * -18.5, s * 17, s * -18.5, 2.18, "chain");
    addFenceRun(batch, colliders, s * -11, s * -18.5, s * -17, s * -18.5, 2.18, "chain");
  });

  // Propane tanks along the bridges and approaches (mirrored, so both halves have the same count).
  const tankSpots: Array<[TankAnchor["size"], number, number, string]> = [
    ["small", BRIDGE_X - 6.4, -9.2, "tank-east-deck"],
    ["small", -BRIDGE_X + 6.4, -10.4, "tank-west-deck"],
    ["large", BRIDGE_X + 6.2, -24.6, "tank-east-approach"],
    ["large", -BRIDGE_X - 6.2, -27.4, "tank-west-approach"],
    ["small", 12, -16, "tank-canal-bank"],
    ["small", -42, -34, "tank-bank-west"],
    ["small", 42, -40, "tank-bank-east"],
  ];
  both((s) => {
    for (const [size, x, z, id] of tankSpots) {
      const radius = size === "large" ? 0.82 : 0.34;
      const height = size === "large" ? 1.85 : 0.95;
      const tx = x * s;
      const tz = z * s;
      tanks.push({ id: `${id}-${s === 1 ? "b" : "r"}`, size, x: tx, z: tz, radius, height });
      pushBox(colliders, tx, height / 2, tz, radius * 2, height, radius * 2);
      cover.push({ x: tx + radius + 1.1, z: tz });
    }
  });

  // Bank warehouses with roof ladders (sniper overviews of the bridges); two per bank.
  const block = (cx: number, cz: number, w: number, d: number, h: number, ladderSide: 1 | -1, id: string, color: number) => {
    addBox(batch, colliders, cx, h / 2, cz, w, h, d, color);
    batch.box(cx, h + 0.04, cz, w + 0.3, 0.1, d + 0.3, 0x2c3338);
    shells.push({ id, minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2, roofY: h });
    const fx = cx + ladderSide * (w / 2);
    addLadderMesh(batch, ladders, `ladder-${id}`, fx + ladderSide * 0.22, cz, ladderSide, 0, h, fx - ladderSide * 0.95, cz);
    for (let z = cz - d / 2 + 2; z < cz + d / 2 - 1; z += 3.6) {
      const lit = night && Math.round(z + cx) % 2 === 0;
      batch.box(cx - ladderSide * (w / 2) - ladderSide * 0.03, 2.0, z, 0.08, 0.8, 1.4, lit ? 0xffd890 : 0x1b2836, lit ? 0xffc060 : 0x24384c);
    }
  };
  both((s) => {
    const p = s === 1 ? "b" : "r";
    block(s * -47, s * -38, 12, 9, 4, s === 1 ? 1 : -1, `warehouse-${p}1`, 0x5c534c);
    block(s * 47, s * -38, 12, 9, 4, s === 1 ? -1 : 1, `warehouse-${p}2`, 0x555e66);
  });
  // Crates, dumpsters and stacked pallets on the banks.
  both((s) => {
    for (const [x, z] of [[-18, -32], [18, -34], [-36, -16.2], [36, -17]]) {
      addBox(batch, colliders, s * x, 0.6, s * z, 1.4, 1.2, 1.4, 0x6b5a3e);
      cover.push({ x: s * x + 1.4, z: s * z });
    }
  });

  // --- Lighting: bridge floodlights, bank street lights --------------------------------------------------------
  both((s) => {
    for (const bx of [-BRIDGE_X, BRIDGE_X]) {
      for (const [dx, dz] of [[-BRIDGE_HALF + 1.2, -9], [BRIDGE_HALF - 1.2, -3.5]]) {
        const x = s * (bx + dx);
        const z = s * dz;
        batch.box(x, 3.1, z, 0.22, 6.2, 0.22, 0x2a3136);
        colliders.push({ minX: x - 0.12, maxX: x + 0.12, minZ: z - 0.12, maxZ: z + 0.12, minY: 0, maxY: 6.2 });
        addFloodlight(batch, lamps, x, 6.0, z, -Math.sign(dx) * s, 0);
      }
      for (const lz of [-30, -42]) addStreetLight(batch, colliders, lamps, s * (bx + 8.9), s * lz, -s, 0);
    }
    for (const lx of [-50, -12, 12, 50]) addStreetLight(batch, colliders, lamps, s * lx, s * -21, 0, s);
    for (const lx of [-9, 9]) addStreetLight(batch, colliders, lamps, s * lx, s * -52, 0, s);
    // Canal wall lamps (low, glow at night).
    for (const lz of [-9, -3]) {
      batch.box(s * 8.55, -1.2, s * lz, 0.14, 0.4, 0.5, night ? 0xfff1c8 : 0x9a9684, night ? 0xffe49a : 0);
      if (night) lamps.push({ x: s * 8.0, y: -0.8, z: s * lz, color: 0xffe2a0, range: 14 });
    }
  });

  // HQ yards and boundary walls.
  const blueYard = new THREE.Mesh(new THREE.CircleGeometry(8, 20), lambert(0x24384c));
  blueYard.rotation.x = -Math.PI / 2;
  blueYard.position.set(0, 0.03, -54);
  const redYard = blueYard.clone();
  redYard.material = lambert(0x4c2828);
  redYard.position.set(0, 0.03, 54);
  group.add(blueYard, redYard);
  addBox(batch, colliders, 0, 2, -HALF - 1, HALF * 2 + 4, 4, 2, 0x2a3136);
  addBox(batch, colliders, 0, 2, HALF + 1, HALF * 2 + 4, 4, 2, 0x2a3136);
  addBox(batch, colliders, -HALF - 1, 2, 0, 2, 4, HALF * 2 + 4, 0x2a3136);
  addBox(batch, colliders, HALF + 1, 2, 0, 2, 4, HALF * 2 + 4, 0x2a3136);
  batch.finish(group);

  // --- Pickups (point-mirrored) --------------------------------------------------------------------------------
  const pickups: PickupDef[] = [];
  const pick = (id: string, kind: PickupDef["kind"], x: number, z: number, y?: number) => {
    pickups.push({ id: `${id}-b`, kind, x, z, ...(y ? { y } : {}) });
    pickups.push({ id: `${id}-r`, kind, x: -x, z: -z, ...(y ? { y } : {}) });
  };
  // All on bank-warehouse roofs (ladders at the bridge-facing ends); the red half is the point mirror.
  pick("p-shot", "shotgun", -50.5, -35, 4);
  pick("p-lmg", "lmg", 50.5, -35, 4);
  pick("p-sniper", "sniper", -47, -38, 4);
  pick("p-shield", "shield", 47, -38, 4);
  pick("p-rocket", "rocket", -50.5, -41, 4);
  pick("p-med", "medkit", 50.5, -41, 4);
  pick("p-med2", "medkit", 44.5, -35, 4);
  pick("p-nade", "grenade", -44.5, -35, 4);
  pick("p-nade2", "grenade", 44.5, -41, 4);

  // --- Waypoints ----------------------------------------------------------------------------------------------
  const wps: Waypoint[] = [];
  const isWater = (wp: Waypoint) => Math.abs(wp.z) < RIVER + 0.5 && !onBridge(wp.x) && Math.abs(wp.x) > CANAL_HALF - 1;
  for (let x = -56; x <= 56; x += 6) for (let z = -58; z <= -14; z += 6) wps.push({ x, z }, { x: -x, z: -z });
  for (const bx of [-BRIDGE_X, BRIDGE_X]) {
    for (let z = -13; z <= 13; z += 2.6) for (const dx of [-5.8, -2.6, 0, 2.6, 5.8]) wps.push({ x: bx + dx, z });
  }
  for (let z = -11; z <= 11; z += 3.2) for (const x of [-6, -3, 0, 3, 6]) wps.push({ x, z });
  for (const s of [-1, 1]) for (const x of [-26, -14, 14, 26, 0]) wps.push({ x, z: s * 21 }, { x, z: s * 16 });
  wps.push(...fortBuild.waypoints);
  const open = wps.filter((wp) => Math.abs(wp.x) < HALF - 2 && !isWater(wp) && !inCanalRamp(wp.x, wp.z) && waypointOpen(wp, colliders, shells, bridgeGround));
  // Stair points: two on every flight (foot of the stairs in the canal, head on the bank).
  const stairPoints: Waypoint[] = [];
  for (const s of [-1, 1]) for (const x of [-3, 0, 3]) for (const z of [RIVER + 0.8, RIVER + 2.6, RIVER + 4.4, RIVER + 6.6]) stairPoints.push({ x, z: s * z });
  const waypoints = [...open, ...stairPoints];

  return {
    group,
    colliders,
    bases: BRIDGE_BASES.map((b) => ({ ...b })),
    pickups,
    cover,
    waypoints,
    ladders,
    vehicles,
    smallBuildings,
    fences,
    tanks,
    forts: fortBuild.forts,
    stations: fortBuild.stations,
    turrets: fortBuild.turrets,
    doors: [],
    shells,
    mortars: fortBuild.mortars,
    roads: BRIDGE_ROADS,
    groundHeight: bridgeGround,
    half: HALF,
    id: "bridges",
    name: "Twin Bridges",
    night,
    lamps,
    mortarsEnabled: true,
    zips: [],
    zipStations: [],
    chuteStations: [],
    dropPoints: [],
    water: BRIDGE_WATER,
    craneRoutes: [],
  };
}
