import * as THREE from "three";
import { MeshBatch } from "../batch";
import { texturedPlane } from "../textures";
import { tagStairs } from "../collision";
import { emitBand, makeDoor, type BuildingShell, type DoorDef, type Opening } from "../buildings";
import { addForts } from "../forts";
import { addBox, lambert, waypointOpen, type CityMap, type RoadRect } from "../map";
import { addLadderMesh, addVehicle, pushBox, type BuildingAnchor, type FenceAnchor, type TankAnchor, type VehicleAnchor, type VehicleKind } from "../street";
import type { AABB, BaseDef, CoverPoint, LadderDef, PickupDef, Waypoint } from "../types";
import { env, type LampDef } from "../world/env";
import { addFloodlight, addStreetLight } from "../world/lights";

const HALF = 62;
const TRACKS = [-40, -28, -16, 16, 28, 40];
const CAR_LEN = 12;
const CAR_W = 3.0;
const CAR_H = 3.4;
const TOWER_H = 7;
const FLOOR_Y = 3.4;
const SLAB = 0.2;
const WALL = 0.34;

/**
 * Rail Depot. Blue HQ is at the south end, Red HQ at the north end; six tracks run east-west between them.
 *   Blue HQ (0,-54)    Yard West (-46,0)    Station (0,0)    Yard East (46,0)    Red HQ (0,54)
 * The Station is 54 from each HQ and the two yard bases are 70.9 from each HQ. The map is
 * point-symmetric: every item placed for the south half is mirrored (x,z -> -x,-z) for the north half.
 */
export const RAIL_BASES: BaseDef[] = [
  { id: "blue-hq", name: "Blue HQ", x: 0, z: -54, radius: 6.2, home: "blue" },
  { id: "yard-west", name: "Yard West", x: -46, z: 0, radius: 5.2, home: null },
  { id: "station", name: "Depot Station", x: 0, z: 0, radius: 5.2, home: null },
  { id: "yard-east", name: "Yard East", x: 46, z: 0, radius: 5.2, home: null },
  { id: "red-hq", name: "Red HQ", x: 0, z: 54, radius: 6.2, home: "red" },
];

export const RAIL_ROADS: RoadRect[] = [
  { x: -46, z: 0, w: 10, d: HALF * 2 },
  { x: 46, z: 0, w: 10, d: HALF * 2 },
  { x: 0, z: -54, w: 22, d: 14 },
  { x: 0, z: 54, w: 22, d: 14 },
];

const flat = () => 0;

/** Car centres on a track: stepped so neighbouring tracks have their crossing gaps staggered. */
export function carCenters(track: number): number[] {
  return Math.abs(track) === 28 ? [-24, -8, 8, 24] : [-32, -16, 0, 16, 32];
}

export function buildRailyard(): CityMap {
  const group = new THREE.Group();
  const colliders: AABB[] = [];
  const cover: CoverPoint[] = [];
  const ladders: LadderDef[] = [];
  const doors: DoorDef[] = [];
  const shells: BuildingShell[] = [];
  const lamps: LampDef[] = [];
  const vehicles: VehicleAnchor[] = [];
  const fences: FenceAnchor[] = [];
  const tanks: TankAnchor[] = [];
  const smallBuildings: BuildingAnchor[] = [];
  const batch = new MeshBatch();
  const night = env.night;
  const extraWaypoints: Waypoint[] = [];

  const ground = texturedPlane(HALF * 2 + 8, HALF * 2 + 8, 0xa09a8c, "dirt");
  group.add(ground);
  for (const { x, z, w, d } of RAIL_ROADS) {
    const road = texturedPlane(w, d, 0x636b74, "asphalt");
    road.position.set(x, 0.02, z);
    group.add(road);
  }
  // Track bed, rails and sleepers.
  for (const tz of TRACKS) {
    batch.box(0, 0.04, tz, HALF * 2, 0.08, 4.2, 0x5a554c);
    for (const side of [-0.72, 0.72]) batch.box(0, 0.2, tz + side, HALF * 2, 0.14, 0.12, 0x8d969e);
    for (let x = -60; x <= 60; x += 2) batch.box(x, 0.12, tz, 0.4, 0.08, 2.2, 0x4a3a2a);
  }

  const both = (fn: (s: 1 | -1) => void) => {
    fn(1);
    fn(-1);
  };
  const solid = (minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number, color: number) => {
    if (maxX - minX < 0.04 || maxY - minY < 0.04 || maxZ - minZ < 0.04) return;
    batch.box((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2, maxX - minX, maxY - minY, maxZ - minZ, color);
    colliders.push({ minX, maxX, minZ, maxZ, minY, maxY });
  };

  // --- Bases -----------------------------------------------------------------------------------------------
  const fortBuild = addForts(group, colliders, cover, RAIL_BASES, flat, { mortars: true });

  // --- Trains: freight (outer tracks) and passenger (inner tracks), each with ladders to the roof -------------
  const freight = [0x6a4a3a, 0x4a5a48, 0x5c4638, 0x44505c, 0x6e5a2e];
  for (const tz of TRACKS) {
    const passenger = Math.abs(tz) === 16;
    const s = tz < 0 ? 1 : -1;
    carCenters(tz).forEach((cx, i) => {
      const color = passenger ? (i % 2 ? 0x3b5f80 : 0x4a6a8a) : freight[(i + (tz > 0 ? 2 : 0)) % freight.length];
      batch.forceTex = "steel";
      batch.box(cx, 1.75, tz, CAR_LEN, 2.9, CAR_W, color);
      batch.forceTex = null;
      pushBox(colliders, cx, CAR_H / 2, tz, CAR_LEN, CAR_H, CAR_W);
      batch.box(cx, CAR_H - 0.06, tz, CAR_LEN + 0.1, 0.12, CAR_W + 0.1, 0x2c3338);
      for (const bx of [-4, 4]) batch.box(cx + bx, 0.45, tz, 2.4, 0.5, CAR_W - 0.5, 0x23282c);
      if (passenger) {
        for (let wx = -4.8; wx <= 4.8; wx += 2.4) {
          const lit = night && (i + Math.round(wx)) % 2 === 0;
          for (const f of [-1, 1]) batch.box(cx + wx, 2.1, tz + f * (CAR_W / 2 + 0.03), 1.4, 0.8, 0.06, lit ? 0xffd890 : 0x1b2836, lit ? 0xffc060 : 0x24384c);
        }
      } else {
        for (let wx = -5; wx <= 5; wx += 2) batch.box(cx + wx, 1.75, tz + s * (CAR_W / 2 + 0.02), 0.12, 2.6, 0.04, 0x2c3338);
      }
      cover.push({ x: cx, z: tz + s * 2.4 });
      // Roof ladder on every other car, on the side facing the middle of the yard.
      if (i % 2 === 0) {
        const face = tz + s * (CAR_W / 2);
        addLadderMesh(batch, ladders, `ladder-car-${tz}-${i}`, cx + 3, face + s * 0.22, 0, s, CAR_H, cx + 3, face - s * 0.95);
      }
    });
  }

  // --- Station: two enterable wings flanking the central fort ---------------------------------------------------
  const station = (cx: number, innerSign: 1 | -1, id: string) => {
    const x0 = cx - 6.5;
    const x1 = cx + 6.5;
    const zs = 4.5;
    const col = 0x7a6a58;
    const door = (u: number): Opening => ({ u0: u - 0.85, u1: u + 0.85, y0: 0, y1: 2.42 });
    const win = (u: number, w: number, y0: number, y1: number): Opening => ({ u0: u - w / 2, u1: u + w / 2, y0, y1 });
    for (const f of [-1, 1]) {
      // Track-facing walls: a street door and windows on the ground floor, big overlooks upstairs.
      emitBand(batch, colliders, "z", f > 0 ? zs - WALL : -zs, f > 0 ? zs : -zs + WALL, x0, x1, 0, FLOOR_Y - SLAB, [door(cx), win(cx - 4, 1.6, 1.0, 2.3), win(cx + 4, 1.6, 1.0, 2.3)], col, 0);
      emitBand(batch, colliders, "z", f > 0 ? zs - WALL : -zs, f > 0 ? zs : -zs + WALL, x0, x1, FLOOR_Y, 6.8, [win(cx - 2.6, 3.2, 1.1, 2.6), win(cx + 2.6, 3.2, 1.1, 2.6)].map((o) => ({ ...o, y0: o.y0 + FLOOR_Y, y1: o.y1 + FLOOR_Y })), col, 0);
      doors.push(makeDoor(group, colliders, id, `${id}-door-${f}`, cx, f * (zs - WALL / 2), 0, f));
      extraWaypoints.push({ x: cx, z: f * (zs + 1.8) }, { x: cx, z: f * (zs - 1.4) });
    }
    for (const f of [-1, 1]) {
      const inner = f === innerSign;
      const wx = f > 0 ? x1 - WALL : x0;
      emitBand(batch, colliders, "x", wx, wx + WALL, -zs, zs, 0, FLOOR_Y - SLAB, inner ? [door(0)] : [win(-2, 1.4, 1.0, 2.3), win(2, 1.4, 1.0, 2.3)], col, 0);
      emitBand(batch, colliders, "x", wx, wx + WALL, -zs, zs, FLOOR_Y, 6.8, [win(-2, 1.4, 4.6, 5.9), win(2, 1.4, 4.6, 5.9)], col, 0);
      if (inner) {
        doors.push(makeDoor(group, colliders, id, `${id}-door-inner`, wx + WALL / 2, 0, f, 0));
        extraWaypoints.push({ x: cx + f * (6.5 + 1.8), z: 0 }, { x: cx + f * (6.5 - 1.4), z: 0 });
      }
    }
    // Ground slab, roof and upper floor (with a stairwell above the stair flight).
    batch.box(cx, 0.02, 0, 12.6, 0.04, 8.6, 0x8d8174);
    const steps = 9;
    const rise = FLOOR_Y / steps;
    const sx0 = cx - 5.9;
    const stairFrom = colliders.length;
    for (let i = 0; i < steps; i++) solid(sx0 + i * 0.4, sx0 + (i + 1) * 0.4, 0, (i + 1) * rise, -zs + WALL, -zs + WALL + 1.2, 0x6d5a46);
    tagStairs(colliders, stairFrom);
    const holeZ = -zs + WALL + 1.26;
    solid(x0 + WALL, x1 - WALL, FLOOR_Y - SLAB, FLOOR_Y, holeZ, zs - WALL, 0x7d7268);
    solid(sx0 + steps * 0.4 + 0.04, x1 - WALL, FLOOR_Y - SLAB, FLOOR_Y, -zs + WALL, holeZ, 0x7d7268);
    solid(x0 + WALL, sx0 - 0.04, FLOOR_Y - SLAB, FLOOR_Y, -zs + WALL, holeZ, 0x7d7268);
    solid(x0, x1, 6.8, 7.0, -zs, zs, 0x2c3338);
    batch.box(cx, 7.06, 0, 13.2, 0.12, 9.2, 0x3a4248);
    for (const y of [FLOOR_Y - SLAB - 0.08, 6.72]) batch.box(cx, y, 0, 8, 0.06, 0.3, 0xffe2a8, 0xffc978);
    // Platform canopy along the track side.
    for (const f of [-1, 1]) batch.box(cx, 3.2, f * (zs + 1.4), 13, 0.14, 2.6, 0x4a4540);
    for (const f of [-1, 1]) for (const px of [-5.5, 5.5]) solid(cx + px - 0.12, cx + px + 0.12, 0, 3.2, f * (zs + 2.5) - 0.12, f * (zs + 2.5) + 0.12, 0x2a3136);
    extraWaypoints.push({ x: cx - 2, z: 0 }, { x: cx + 2, z: 0 }, { x: cx + 3.5, z: 1.4 }, { x: cx - 1, z: 2 });
  };
  station(-17, 1, "station-west");
  station(17, -1, "station-east");

  // --- Signal towers (ladder to a sniper platform) -----------------------------------------------------------
  const tower = (tx: number, tz: number, lx: number, id: string) => {
    solid(tx - 0.8, tx + 0.8, 0, TOWER_H, tz - 0.8, tz + 0.8, 0x6a7078);
    solid(tx - 2, tx + 2, TOWER_H - 0.3, TOWER_H, tz - 2, tz + 2, 0x4a5058);
    for (const [px, pz, w, d] of [[0, -1.85, 4, 0.3], [0, 1.85, 4, 0.3], [-1.85, 0, 0.3, 3.4], [1.85, 0, 0.3, 3.4]]) {
      if (lx !== 0 && Math.sign(px) === lx) continue;
      solid(tx + px - w / 2, tx + px + w / 2, TOWER_H, TOWER_H + 1.0, tz + pz - d / 2, tz + pz + d / 2, 0x8a8478);
    }
    batch.box(tx, TOWER_H + 0.55, tz, 0.5, 0.6, 0.5, night ? 0xff5030 : 0x8a3a2a, night ? 0xff3010 : 0);
    const fx = tx + lx * 2;
    addLadderMesh(batch, ladders, `ladder-${id}`, fx + lx * 0.22, tz, lx, 0, TOWER_H, fx - lx * 0.95, tz);
    extraWaypoints.push({ x: fx + lx * 1.8, z: tz });
  };
  tower(30, -22, -1, "signal-b1");
  tower(-36, -34, 1, "signal-b2");
  tower(-30, 22, 1, "signal-r1");
  tower(36, 34, -1, "signal-r2");

  // --- Yard props, mirrored --------------------------------------------------------------------------------------
  const veh = (kind: VehicleKind, x: number, z: number, alongZ: boolean, color: number, id: string) =>
    both((s) => addVehicle(batch, colliders, cover, vehicles, kind, x * s, z * s, alongZ, color, `${id}-${s === 1 ? "b" : "r"}`));
  veh("cargo", 51, -34, true, 0x6a5340, "yard-cargo");
  veh("military", -51, -22, true, 0x4a5538, "yard-mil");
  veh("van", 41.5, -46, true, 0x55616c, "yard-van");
  veh("sedan", -41.5, -12, true, 0x7a2e2e, "yard-sedan");
  veh("taxi", 13, -9, false, 0xc9a227, "depot-taxi");
  veh("bus", -12, -45, false, 0x355e74, "hq-bus");

  both((s) => {
    // Forklift: chassis, mast and forks, solid.
    const forklift = (x: number, z: number, yaw: 1 | -1) => {
      addBox(batch, colliders, s * x, 0.55, s * z, 1.2, 1.1, 2.0, 0xe0a020);
      batch.box(s * x, 1.5, s * z, 1.0, 0.1, 1.2, 0x2a3136);
      addBox(batch, colliders, s * x, 1.0, s * (z + yaw * 1.2), 0.2, 2.0, 0.2, 0x2a3136);
      cover.push({ x: s * x + 1.6, z: s * z });
    };
    forklift(49, -20, 1);
    forklift(-49, -37, -1);
    forklift(10, -23, 1);
    // Crate stacks and pallets in the yard.
    for (const [x, z, h] of [[56, -14, 1.4], [56, -16, 2.8], [-56, -28, 1.4], [-12, -30, 1.4], [20, -34, 1.4], [-24, -44, 1.4]]) {
      addBox(batch, colliders, s * x, h / 2, s * z, 1.5, h, 1.5, 0x6b5a3e);
      cover.push({ x: s * x, z: s * z + s * 1.6 });
    }
    // Sandbag walls at HQs and crossings.
    for (const [x, z] of [[14, -47], [-14, -47], [46, -12], [-46, -12]]) addBox(batch, colliders, s * x, 0.4, s * z, 2.6, 0.8, 0.9, 0xb7a27a);
  });
  // Fuel and propane tanks: explodable, in the open lanes between tracks.
  const tankSpots: Array<[TankAnchor["size"], number, number, string]> = [
    ["small", -20, -22, "tank-lane-w"],
    ["small", 20, -34, "tank-lane-e"],
    ["large", 52, -22, "tank-yard-e"],
    ["large", -54, -34, "tank-yard-w"],
    ["small", -8, -10, "tank-depot"],
    ["large", 24, -46, "tank-hq"],
  ];
  both((s) => {
    for (const [size, x, z, id] of tankSpots) {
      const radius = size === "large" ? 0.82 : 0.34;
      const height = size === "large" ? 1.85 : 0.95;
      tanks.push({ id: `${id}-${s === 1 ? "b" : "r"}`, size, x: x * s, z: z * s, radius, height });
      pushBox(colliders, x * s, height / 2, z * s, radius * 2, height, radius * 2);
      cover.push({ x: x * s + radius + 1.1, z: z * s });
    }
  });

  // --- Lighting: tall floodlight towers, trackside lamps ----------------------------------------------------------
  both((s) => {
    for (const [mx, mz, fx] of [[-54, -22, 1], [54, -10, -1]]) {
      const x = mx * s;
      const z = mz * s;
      solid(x - 0.3, x + 0.3, 0, 14, z - 0.3, z + 0.3, 0x2a3136);
      addFloodlight(batch, lamps, x, 13.6, z - 0.9, fx * s, 0);
      addFloodlight(batch, lamps, x, 12.6, z + 0.9, fx * s, 0);
    }
    for (const lx of [-44, -14, 14, 44]) addStreetLight(batch, colliders, lamps, lx * s, -22 * s, 0, s, 4.2);
    for (const lx of [-22, 22]) addStreetLight(batch, colliders, lamps, lx * s, -34 * s, 0, s, 4.2);
    for (const lx of [-10, 10]) addStreetLight(batch, colliders, lamps, lx * s, -50 * s, 0, s);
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

  // --- Pickups (point-mirrored) ---------------------------------------------------------------------------------
  const pickups: PickupDef[] = [];
  const pick = (id: string, kind: PickupDef["kind"], x: number, z: number, y?: number) => {
    pickups.push({ id: `${id}-b`, kind, x, z, ...(y ? { y } : {}) });
    pickups.push({ id: `${id}-r`, kind, x: -x, z: -z, ...(y ? { y } : {}) });
  };
  // Hidden: station wings (ground and upstairs), signal towers, and roofs of ladder cars on tracks +/-16 and +/-40
  // (those roof ladders are point-symmetric, unlike the +/-28 tracks).
  pick("p-shot", "shotgun", -15, -2.5);
  pick("p-lmg", "lmg", -14, -2.5, 3.4);
  pick("p-sniper", "sniper", 30, -22, TOWER_H);
  pick("p-shield", "shield", 32, -40, CAR_H);
  pick("p-rocket", "rocket", 0, -40, CAR_H);
  pick("p-med", "medkit", -18, 2.5);
  pick("p-med2", "medkit", -32, -16, CAR_H);
  pick("p-nade", "grenade", 0, -16, CAR_H);
  pick("p-nade2", "grenade", -36, -34, TOWER_H);

  // --- Waypoints ---------------------------------------------------------------------------------------------------
  const wps: Waypoint[] = [];
  for (let x = -58; x <= 58; x += 6) for (let z = -58; z <= 58; z += 6) wps.push({ x, z });
  for (const tz of TRACKS) {
    const centers = carCenters(tz);
    const gaps = centers.slice(0, -1).map((c) => c + CAR_LEN / 2 + 2);
    for (const gx of gaps) for (const dz of [-3, -1.5, 0, 1.5, 3]) wps.push({ x: gx, z: tz + dz });
    for (const c of centers) wps.push({ x: c + 3, z: tz > 0 ? tz - 2.6 : tz + 2.6 });
  }
  for (const z of [-58, -52, 52, 58]) for (let x = -56; x <= 56; x += 8) wps.push({ x, z });
  wps.push(...extraWaypoints, ...fortBuild.waypoints);
  const waypoints = wps.filter((wp) => Math.abs(wp.x) < HALF - 2 && Math.abs(wp.z) < HALF - 2 && waypointOpen(wp, colliders, shells, flat));

  return {
    group,
    colliders,
    bases: RAIL_BASES.map((b) => ({ ...b })),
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
    doors,
    shells,
    mortars: fortBuild.mortars,
    roads: RAIL_ROADS,
    groundHeight: flat,
    half: HALF,
    id: "railyard",
    name: "Rail Depot",
    night,
    lamps,
    mortarsEnabled: true,
    zips: [],
    zipStations: [],
    chuteStations: [],
    dropPoints: [],
    water: [],
    craneRoutes: [],
  };
}
