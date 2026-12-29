import * as THREE from "three";
import { MeshBatch } from "./batch";
import { texturedPlane } from "./textures";
import { addLargeBuilding, type BuildingShell, type DoorDef } from "./buildings";
import { addForts, type FortAnchor, type MortarAnchor, type StationAnchor, type TurretAnchor } from "./forts";
import { addFenceRun, addStreetDetail, type BuildingAnchor, type FenceAnchor, type TankAnchor, type VehicleAnchor } from "./street";
import type { AABB, BaseDef, CoverPoint, LadderDef, PickupDef, Waypoint } from "./types";
import { env, type LampDef } from "./world/env";
import { addStreetLight } from "./world/lights";

export type MapId = "residential" | "mainstreet" | "docks" | "bridges" | "railyard";

/** Zipline cable between two crane decks (world coordinates, ends at standing height). */
export interface ZipDef {
  id: string;
  fromBase: string;
  toBase: string;
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
}

/** Where an actor can grab a zipline end ("USE ZIPLINE"). One station per cable end. */
export interface ZipStation {
  id: string;
  zipId: string;
  end: "a" | "b";
  x: number;
  y: number;
  z: number;
}

/** Parachute rack beside a crane's Resupply station. */
export interface ChuteStation {
  id: string;
  baseId: string;
  x: number;
  y: number;
  z: number;
}

/** Where a ground unit starts climbing a crane, and the positions an AI actor passes through on the way up. */
export interface CraneRoute {
  baseId: string;
  approachX: number;
  approachZ: number;
  path: Array<{ x: number; y: number; z: number }>;
}

/** Elevated point from which AI actors jump with a parachute, and where they aim to land. */
export interface DropPoint {
  id: string;
  baseId: string;
  x: number;
  y: number;
  z: number;
  /** Ground landing targets (ship deck, dock, container yard) this jump point can reach. */
  landings: Array<{ x: number; z: number; label: string }>;
}

/** Height of a standard one-story building, in world units. */
export const ONE_STORY_HEIGHT = 4;

export interface CityMap {
  group: THREE.Group;
  colliders: AABB[];
  bases: BaseDef[];
  pickups: PickupDef[];
  cover: CoverPoint[];
  waypoints: Waypoint[];
  ladders: LadderDef[];
  vehicles: VehicleAnchor[];
  smallBuildings: BuildingAnchor[];
  fences: FenceAnchor[];
  tanks: TankAnchor[];
  forts: FortAnchor[];
  stations: StationAnchor[];
  turrets: TurretAnchor[];
  doors: DoorDef[];
  shells: BuildingShell[];
  mortars: MortarAnchor[];
  roads: RoadRect[];
  groundHeight: (x: number, z: number) => number;
  half: number;
  id: MapId;
  name: string;
  night: boolean;
  /** Light sources the night rig lights up near the player. */
  lamps: LampDef[];
  mortarsEnabled: boolean;
  zips: ZipDef[];
  zipStations: ZipStation[];
  chuteStations: ChuteStation[];
  dropPoints: DropPoint[];
  /** Minimap rectangles drawn as water. */
  water: RoadRect[];
  /** Ladder routes AI actors use to reach elevated bases. */
  craneRoutes: CraneRoute[];
}

export const lambert = (color: number) =>new THREE.MeshLambertMaterial({ color });

export function addBox(
  batch: MeshBatch,
  colliders: AABB[],
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  color: number,
  solid = true,
): void {
  batch.box(x, y, z, w, h, d, color);
  if (solid) {
    colliders.push({
      minX: x - w / 2,
      maxX: x + w / 2,
      minZ: z - d / 2,
      maxZ: z + d / 2,
      minY: y - h / 2,
      maxY: y + h / 2,
    });
  }
}

export function windows(batch: MeshBatch, x: number, z: number, w: number, h: number, d: number, yBase: number): void {
  const rows = Math.max(2, Math.floor(h / 2.4));
  for (let r = 0; r < rows; r++) {
    const y = yBase + 1.3 + r * 2.2;
    if (y > yBase + h - 0.8) break;
    // At night every other window glows warm; the rest stay dark.
    const lit = env.night && (r + Math.round(x + z)) % 2 === 0;
    const glass = lit ? 0xffd890 : 0x1b2836;
    const glow = lit ? 0xffc060 : 0x24384c;
    batch.box(x, y, z + d / 2 + 0.02, w * 0.72, 0.55, 0.08, glass, glow);
    batch.box(x, y, z - d / 2 - 0.02, w * 0.72, 0.55, 0.08, glass, glow);
    // Window frames: sill, lintel and a centre mullion on both faces (visual trim only).
    for (const sgn of [1, -1]) {
      const fz = z + sgn * (d / 2 + 0.05);
      batch.box(x, y - 0.34, fz, w * 0.78, 0.1, 0.14, 0x2b3034);
      batch.box(x, y + 0.34, fz, w * 0.78, 0.1, 0.14, 0x2b3034);
      batch.box(x, y, fz, 0.07, 0.6, 0.12, 0x2b3034);
    }
  }
}

/** Street grid: avenues run north-south at these x values, cross streets east-west at these z values. */
export const STREET_LINES = [-32, 0, 32];
/** Every street is this wide, so a fort (max half-size 7.8) fits inside an intersection. */
export const STREET_WIDTH = 16;
export const MAP_HALF = 62;

export interface RoadRect {
  x: number;
  z: number;
  w: number;
  d: number;
}

/** Road rectangles (center + size) for rendering, the minimap and layout checks. */
export const ROADS: RoadRect[] = [
  ...STREET_LINES.map((x) => ({ x, z: 0, w: STREET_WIDTH, d: MAP_HALF * 2 })),
  ...STREET_LINES.map((z) => ({ x: 0, z, w: MAP_HALF * 2, d: STREET_WIDTH })),
];

/**
 * All seven bases. The four field bases sit dead-center in the four corner intersections, the plaza in the
 * middle one, and the HQs at the two ends of the central avenue. Layout is point-symmetric, so:
 *   Blue HQ -> Central Plaza          = 54.00   Red HQ -> Central Plaza          = 54.00
 *   Blue HQ -> Outpost / Depot        = 38.83   Red HQ -> Comms / North Crossing = 38.83
 *   Blue HQ -> Comms / North Crossing = 91.76   Red HQ -> Outpost / Depot        = 91.76
 */
export const BASE_DEFS: BaseDef[] = [
  { id: "blue-hq", name: "Blue HQ", x: 0, z: -54, radius: 6.2, home: "blue" },
  { id: "red-hq", name: "Red HQ", x: 0, z: 54, radius: 6.2, home: "red" },
  { id: "plaza", name: "Central Plaza", x: 0, z: 0, radius: 5.4, home: null },
  { id: "outpost", name: "Outpost", x: -32, z: -32, radius: 5.2, home: null },
  { id: "depot", name: "Supply Depot", x: 32, z: -32, radius: 5.2, home: null },
  { id: "comms", name: "Comms Tower", x: -32, z: 32, radius: 5.2, home: null },
  { id: "north-crossing", name: "North Crossing", x: 32, z: 32, radius: 5.2, home: null },
];

/** The map is flat: there is no elevated terrain. */
export function groundHeight(_x: number, _z: number): number {
  return 0;
}

export function buildCity(): CityMap {
  const group = new THREE.Group();
  const colliders: AABB[] = [];
  const cover: CoverPoint[] = [];
  const ladders: LadderDef[] = [];
  const doors: DoorDef[] = [];
  const shells: BuildingShell[] = [];
  const half = MAP_HALF;
  const batch = new MeshBatch();

  const ground = texturedPlane(half * 2 + 8, half * 2 + 8, 0xa3ab92, "grass");
  group.add(ground);

  for (const { x, z, w, d } of ROADS) {
    const road = texturedPlane(w, d, 0x636b74, "asphalt");
    road.position.set(x, 0.02, z);
    group.add(road);
  }

  // Lane dashes along street centerlines (skipped inside intersections).
  const inIntersection = (v: number) => STREET_LINES.some((line) => Math.abs(v - line) < STREET_WIDTH / 2 + 1);
  for (const line of STREET_LINES) {
    for (let t = -56; t <= 56; t += 6) {
      if (!inIntersection(t)) {
        batch.box(line, 0.03, t, 0.28, 0.02, 2.4, 0xd8c27a);
        batch.box(t, 0.03, line, 2.4, 0.02, 0.28, 0xd8c27a);
      }
    }
  }

  // City blocks sit between the streets (block edges at |v| = 8, 24, 40 and the map wall at 62).
  // Every building keeps at least 2.5 units of sidewalk between its walls and any asphalt.
  const buildings: Array<[number, number, number, number, number, number]> = [
    // Inner blocks (one large building each, doors on the east/west faces).
    [-16, -16, 10, 10, 9, 0x4e5962],
    [16, -16, 10, 10, 9, 0x5d564e],
    [-16, 16, 10, 10, 13, 0x5a5048],
    [16, 16, 10, 10, 14, 0x4c5964],
    // HQ-side blocks.
    [-16, -47.5, 10, 9, 8, 0x6d6258],
    [16, -47.5, 10, 9, 7, 0x6b6156],
    [-16, 47.5, 10, 9, 9, 0x62584e],
    [16, 47.5, 10, 9, 10, 0x586068],
    // Outer flank blocks.
    [-51, -16, 12, 10, 12, 0x5c534c],
    [51, -16, 12, 10, 8, 0x555e66],
    [-51, 16, 12, 10, 11, 0x4f5960],
    [51, 16, 12, 10, 10, 0x64584c],
    // Corner blocks (two large buildings each).
    [-46, -48, 7, 9, 9, 0x5c534a],
    [-56.5, -48, 7, 9, 8, 0x74685c],
    [46, -48, 7, 9, 8, 0x705f52],
    [56.5, -48, 7, 9, 11, 0x5d564e],
    [-46, 48, 7, 9, 10, 0x6a6056],
    [-56.5, 48, 7, 9, 9, 0x7a6a58],
    [46, 48, 7, 9, 8, 0x6e6256],
    [56.5, 48, 7, 9, 12, 0x65584c],
    // One-story roof-access buildings behind the HQ-side blocks.
    [-16, -57.5, 6, 5, ONE_STORY_HEIGHT, 0x6a5d50],
    [16, -57.5, 6, 5, ONE_STORY_HEIGHT, 0x5e564c],
    [-16, 57.5, 6, 5, ONE_STORY_HEIGHT, 0x6a5d50],
    [16, 57.5, 6, 5, ONE_STORY_HEIGHT, 0x5e564c],
  ];

  const addLadder = (id: string, x: number, z: number, nx: number, nz: number, top: number, roofX: number, roofZ: number) => {
    const height = top - 0.15;
    batch.box(x - nz * 0.28, height / 2, z - nx * 0.28, 0.07, height, 0.07, 0x8d969e);
    batch.box(x + nz * 0.28, height / 2, z + nx * 0.28, 0.07, height, 0.07, 0x8d969e);
    for (let y = 0.35; y < top - 0.15; y += 0.38) {
      batch.box(x, y, z, Math.abs(nx) > 0.5 ? 0.05 : 0.62, 0.05, Math.abs(nz) > 0.5 ? 0.05 : 0.62, 0xc5ced6);
    }
    ladders.push({ id, x, z, nx, nz, bottom: 0, top, roofX, roofZ });
  };

  for (const [x, z, w, d, h, color] of buildings) {
    const faceNorth = z >= 0;
    const nz = faceNorth ? 1 : -1;
    if (h > ONE_STORY_HEIGHT) {
      const built = addLargeBuilding(group, batch, colliders, x, z, w, d, h, color);
      doors.push(...built.doors);
      shells.push(built.shell);
      const doorsOnZ = Math.abs(z) > Math.abs(x);
      const ladderX = doorsOnZ ? x + w / 2 - 0.85 : x;
      addLadder(`ladder-${x}-${z}`, ladderX, z + nz * (d / 2 + 0.22), 0, nz, h, ladderX, z + nz * (d / 2 - 0.75));
    } else {
      addBox(batch, colliders, x, h / 2, z, w, h, d, color);
      windows(batch, x, z, w, h, d, 0);
      batch.box(x, h - 0.02, z, w + 0.3, 0.18, d + 0.3, 0x2c3338);
      if (h >= ONE_STORY_HEIGHT) {
        addLadder(`ladder-${x}-${z}`, x, z + nz * (d / 2 + 0.22), 0, nz, h, x, z + nz * (d / 2 - 0.7));
      }
    }
  }

  // Ruined storefront shells and alley walls
  // Street barricades: all sit in the street lanes, away from fort gateways and building doors.
  addBox(batch, colliders, -13, 1.6, -4.2, 5, 3.2, 1.1, 0x8a7a68);
  addBox(batch, colliders, 13, 1.4, 4.2, 5, 2.8, 1.1, 0x7d7062);
  addBox(batch, colliders, -4.4, 0.7, 28, 2.2, 1.4, 1.6, 0x5c564e);
  addBox(batch, colliders, 4.4, 0.55, -28, 1.6, 1.1, 1.4, 0x4e4944);
  // Mantle ledge: three-quarter story, reachable by climb but not by a standing jump.
  addBox(batch, colliders, 10, (ONE_STORY_HEIGHT * 0.75) / 2, -28.6, 3.4, ONE_STORY_HEIGHT * 0.75, 2.2, 0x7a7064);
  addBox(batch, colliders, -10, 0.45, 28.6, 1.5, 0.9, 1.4, 0x74685a);

  const sand = 0xb7a27a;
  const bags: Array<[number, number, number, number]> = [
    [-5, -20, 4.2, 1.1],
    [5, 20, 4.2, 1.1],
    [-21, -1.5, 1.1, 3.4],
    [21, 1.5, 1.1, 3.2],
    [-4, -27, 3.6, 1.1],
    [4, 27, 3.6, 1.1],
    [-9.4, -38.6, 3.2, 1.1],
    [9.4, 38.6, 3.2, 1.1],
  ];
  for (const [x, z, w, d] of bags) {
    addBox(batch, colliders, x, 0.55, z, w, 1.1, d, sand);
    cover.push({ x: x + (w > d ? 0 : 1.4), z: z + (d > w ? 0 : 1.4) });
  }

  const crates: Array<[number, number]> = [
    [-4.5, 9.2],
    [4.5, -9.2],
    [-24, 4.5],
    [24, -4.5],
    [-36.5, -10],
    [36.5, 10],
    [4.5, -37],
    [-4.5, 37],
    [-20, -35.5],
    [20, 35.5],
  ];
  for (const [x, z] of crates) {
    addBox(batch, colliders, x, 0.6, z, 1.4, 1.2, 1.4, 0x6b5a3e);
    cover.push({ x: x + 1.3, z });
  }

  const street = addStreetDetail(group, colliders, cover, ladders);

  // Street lights: on both sidewalks mid-block and on every intersection corner. They skip anything that
  // would sit in front of a door or ladder, or inside a collider.
  const lamps: LampDef[] = [];
  const lampSpots: Array<[number, number, number, number]> = [];
  for (const line of STREET_LINES) {
    for (const side of [-1, 1]) {
      for (const t of [-48, -16, 16, 48]) lampSpots.push([line + side * 9.3, t, -side, 0]);
      // Cross-street lamps stay clear of the yard-fence gate gaps at x = +/-16.
      for (const t of [-48, -22, 22, 48]) lampSpots.push([t, line + side * 9.3, 0, -side]);
      for (const cross of STREET_LINES) {
        for (const sideB of [-1, 1]) lampSpots.push([line + side * 9.3, cross + sideB * 9.3, -side, 0]);
      }
    }
  }
  const seenLamp = new Set<string>();
  for (const [x, z, ax, az] of lampSpots) {
    const key = `${x},${z}`;
    if (seenLamp.has(key) || Math.abs(x) > half - 3 || Math.abs(z) > half - 3) continue;
    seenLamp.add(key);
    const nearDoor = doors.some((d) => Math.hypot(d.x - x, d.z - z) < 2.8);
    const nearLadder = ladders.some((l) => Math.hypot(l.x - x, l.z - z) < 2.4);
    const blocked = colliders.some((c) => x > c.minX - 0.9 && x < c.maxX + 0.9 && z > c.minZ - 0.9 && z < c.maxZ + 0.9 && c.maxY > 0.5);
    if (nearDoor || nearLadder || blocked) continue;
    addStreetLight(batch, colliders, lamps, x, z, ax, az);
  }

  // Driveways / front walks: dropped-curb concrete pads across the sidewalk by the inner buildings' doors.
  for (const [x, z] of [
    [-22.6, -16],
    [22.6, -16],
    [-22.6, 16],
    [22.6, 16],
  ] as Array<[number, number]>) {
    batch.box(x, 0.05, z, 3.2, 0.05, 3.4, 0x8d887c);
  }
  // Low residential yard fences on the street-facing sidewalk of each inner building, with a gate gap.
  for (const bx of [-16, 16]) {
    for (const sz of [-1, 1]) {
      const fz = sz * 9.9;
      addFenceRun(batch, colliders, bx - 4.6, fz, bx - 1.6, fz, 1.08, "low");
      addFenceRun(batch, colliders, bx + 1.6, fz, bx + 4.6, fz, 1.08, "low");
    }
  }

  // Boundary walls
  addBox(batch, colliders, 0, 2, -half - 1, half * 2 + 4, 4, 2, 0x2a3136);
  addBox(batch, colliders, 0, 2, half + 1, half * 2 + 4, 4, 2, 0x2a3136);
  addBox(batch, colliders, -half - 1, 2, 0, 2, 4, half * 2 + 4, 0x2a3136);
  addBox(batch, colliders, half + 1, 2, 0, 2, 4, half * 2 + 4, 0x2a3136);

  // HQ yards
  const blueYard = new THREE.Mesh(new THREE.CircleGeometry(8, 20), lambert(0x24384c));
  blueYard.rotation.x = -Math.PI / 2;
  blueYard.position.set(0, 0.03, -54);
  const redYard = blueYard.clone();
  redYard.material = lambert(0x4c2828);
  redYard.position.set(0, 0.03, 54);
  group.add(blueYard, redYard);

  // Comms tower landmark on the sidewalk corner beside the Comms Tower intersection.
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1.1, 16, 8), lambert(0x8b949c));
  tower.position.set(-42, 8, 9.6);
  const dish = new THREE.Mesh(new THREE.SphereGeometry(1.3, 8, 6), lambert(0xc5ced6));
  dish.position.set(-42, 16.2, 9.6);
  group.add(tower, dish);
  colliders.push({ minX: -43.2, maxX: -40.8, minZ: 8.4, maxZ: 10.8, minY: 0, maxY: 16 });

  const fortBuild = addForts(group, colliders, cover, BASE_DEFS, groundHeight, { mortars: true });
  batch.finish(group);

  const bases: BaseDef[] = BASE_DEFS.map((def) => ({ ...def }));

  // Pickups are point-mirrored, (x, z) -> (-x, -z), between the Blue (south) and Red (north) halves.
  // Every pickup is hidden: inside an enterable large building (ground floor y=0, upstairs room y=3.4)
  // or up on a one-story roof. Interior spots are building centres, clear of the stair strip and doors.
  const pickups: PickupDef[] = [
    { id: "p-shot", kind: "shotgun", x: -16, z: -16 },
    { id: "p-lmg", kind: "lmg", x: 16, z: 16 },
    { id: "p-rocket", kind: "rocket", x: 51, z: -16, y: 3.4 },
    { id: "p-rocket-red", kind: "rocket", x: -51, z: 16, y: 3.4 },
    { id: "p-shield-a", kind: "shield", x: -16, z: -47.5, y: 3.4 },
    { id: "p-shield-b", kind: "shield", x: 16, z: 47.5, y: 3.4 },
    { id: "p-med-a", kind: "medkit", x: 16, z: -16 },
    { id: "p-med-b", kind: "medkit", x: -16, z: 16 },
    { id: "p-med-c", kind: "medkit", x: -16, z: 47.5 },
    { id: "p-med-d", kind: "medkit", x: 16, z: -47.5 },
    { id: "p-nade-a", kind: "grenade", x: -51, z: -16 },
    { id: "p-nade-b", kind: "grenade", x: 51, z: 16 },
    { id: "p-nade-c", kind: "grenade", x: -51, z: -16, y: 3.4 },
    { id: "p-nade-d", kind: "grenade", x: 51, z: 16, y: 3.4 },
    { id: "p-roof-shield", kind: "shield", x: -16, z: -57.5, y: ONE_STORY_HEIGHT },
    { id: "p-roof-sniper", kind: "sniper", x: 16, z: -57.5, y: ONE_STORY_HEIGHT },
    { id: "p-roof-shield-red", kind: "shield", x: 16, z: 57.5, y: ONE_STORY_HEIGHT },
    { id: "p-roof-sniper-red", kind: "sniper", x: -16, z: 57.5, y: ONE_STORY_HEIGHT },
  ];

  // Street waypoints: every street centerline plus a lane on each side (+/-5) every 8 units,
  // then the 8 unit city grid. waypointOpen() drops anything inside a building, prop or fort wall.
  const coreWaypoints: Waypoint[] = [];
  for (const line of STREET_LINES) {
    for (let t = -56; t <= 56; t += 8) {
      for (const lane of [-5, 0, 5]) {
        coreWaypoints.push({ x: line + lane, z: t });
        coreWaypoints.push({ x: t, z: line + lane });
      }
    }
  }
  const extraWaypoints: Waypoint[] = [...street.gaps];
  for (let x = -56; x <= 56; x += 8) {
    for (let z = -56; z <= 56; z += 8) extraWaypoints.push({ x, z });
  }
  // Sidewalk points in front of every large-building door and ladder.
  for (const door of doors) extraWaypoints.push({ x: door.x + door.nx * 1.8, z: door.z + door.nz * 1.8 });
  for (const ladder of ladders) extraWaypoints.push({ x: ladder.x + ladder.nx * 1.6, z: ladder.z + ladder.nz * 1.6 });
  const waypoints = [...coreWaypoints, ...extraWaypoints, ...fortBuild.waypoints].filter((wp) => waypointOpen(wp, colliders, shells));

  return {
    group,
    colliders,
    bases,
    pickups,
    cover,
    waypoints,
    ladders,
    vehicles: street.vehicles,
    smallBuildings: street.buildings,
    fences: street.fences,
    tanks: street.tanks,
    forts: fortBuild.forts,
    stations: fortBuild.stations,
    turrets: fortBuild.turrets,
    doors,
    shells,
    mortars: fortBuild.mortars,
    roads: ROADS,
    groundHeight,
    half,
    id: "residential",
    name: "Residential Block",
    night: env.night,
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

export function waypointOpen(wp: Waypoint, colliders: AABB[], shells: BuildingShell[], ground: (x: number, z: number) => number = groundHeight): boolean {
  const gy = ground(wp.x, wp.z);
  for (const shell of shells) {
    if (wp.x > shell.minX - 0.7 && wp.x < shell.maxX + 0.7 && wp.z > shell.minZ - 0.7 && wp.z < shell.maxZ + 0.7) return false;
  }
  for (const box of colliders) {
    if (box.maxY < gy + 0.55 || box.minY > gy + 1.6) continue;
    if (wp.x > box.minX - 0.55 && wp.x < box.maxX + 0.55 && wp.z > box.minZ - 0.55 && wp.z < box.maxZ + 0.55) return false;
  }
  return true;
}
