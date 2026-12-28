import * as THREE from "three";
import { MeshBatch } from "./batch";
import { addLargeBuilding, type BuildingShell, type DoorDef } from "./buildings";
import { addForts, type FortAnchor, type StationAnchor, type TurretAnchor } from "./forts";
import { addStreetDetail, type BuildingAnchor, type FenceAnchor, type TankAnchor, type VehicleAnchor } from "./street";
import type { AABB, BaseDef, CoverPoint, LadderDef, PickupDef, Waypoint } from "./types";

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
  groundHeight: (x: number, z: number) => number;
  half: number;
}

const lambert = (color: number) => new THREE.MeshLambertMaterial({ color });

function addBox(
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

function windows(batch: MeshBatch, x: number, z: number, w: number, h: number, d: number, yBase: number): void {
  const rows = Math.max(2, Math.floor(h / 2.4));
  for (let r = 0; r < rows; r++) {
    const y = yBase + 1.3 + r * 2.2;
    if (y > yBase + h - 0.8) break;
    batch.box(x, y, z + d / 2 + 0.02, w * 0.72, 0.55, 0.08, 0x1b2836, 0x24384c);
    batch.box(x, y, z - d / 2 - 0.02, w * 0.72, 0.55, 0.08, 0x1b2836, 0x24384c);
  }
}

export const OVERPASS_Z0 = 27.0;
export const OVERPASS_Z1 = 37.8;
export const OVERPASS_DECK_Y = 2.8;

export function groundHeight(x: number, z: number): number {
  if (z < OVERPASS_Z0 || z > OVERPASS_Z1) return 0;
  if (x >= -2 && x <= 18) return OVERPASS_DECK_Y;
  if (x > -8 && x < -2) return ((x + 8) / 6) * OVERPASS_DECK_Y;
  if (x > 18 && x < 24) return ((24 - x) / 6) * OVERPASS_DECK_Y;
  return 0;
}

export function buildCity(): CityMap {
  const group = new THREE.Group();
  const colliders: AABB[] = [];
  const cover: CoverPoint[] = [];
  const ladders: LadderDef[] = [];
  const doors: DoorDef[] = [];
  const shells: BuildingShell[] = [];
  const half = 62;
  const batch = new MeshBatch();

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(half * 2 + 8, half * 2 + 8), lambert(0x6a6258));
  ground.rotation.x = -Math.PI / 2;
  group.add(ground);

  const roadMat = lambert(0x3c434c);
  const roads: Array<[number, number, number, number]> = [
    [0, 0, 14, half * 2],
    [0, 0, half * 2, 12],
    [0, -32, half * 2, 10],
    [0, 32, half * 2, 10],
    [-32, 0, 10, half * 2],
    [32, 0, 10, half * 2],
  ];
  for (const [x, z, w, d] of roads) {
    const road = new THREE.Mesh(new THREE.PlaneGeometry(w, d), roadMat);
    road.rotation.x = -Math.PI / 2;
    road.position.set(x, 0.02, z);
    group.add(road);
  }

  for (let z = -56; z <= 56; z += 6) batch.box(0, 0.03, z, 0.28, 0.02, 2.4, 0xd8c27a);
  for (let x = -56; x <= 56; x += 6) batch.box(x, 0.03, 0, 2.4, 0.02, 0.28, 0xd8c27a);

  const buildings: Array<[number, number, number, number, number, number]> = [
    [-42, -48, 12, 10, 12, 0x5c534c],
    [-42, -16, 12, 12, 8, 0x4e5962],
    [-42, 6, 12, 10, 13, 0x5a5048],
    [-42, 46, 12, 10, 11, 0x4f5960],
    [-18, 46, 12, 10, 9, 0x62584e],
    [42, -48, 12, 10, 8, 0x555e66],
    [42, -16, 12, 12, 9, 0x5d564e],
    [42, 8, 12, 12, 14, 0x4c5964],
    [42, 46, 12, 10, 10, 0x586068],
    [23.5, 50.8, 10, 5.6, 9, 0x6a6056],
    [-18, -50, 10, 8, 8, 0x6d6258],
    [18, -48, 10, 8, 7, 0x6b6156],
    [-40, 30, 12, 10, 10, 0x74685c],
    [46, 28, 10, 10, 11, 0x64584c],
    [-40, -32, 12, 10, 9, 0x5c534a],
    [46, -34, 10, 10, 8, 0x705f52],
    [-13.2, 6.0, 5.2, 5.2, 7, 0x7a6a58],
    [13.2, -5.6, 6.0, 5.6, 8, 0x6e6256],
    [-17.4, -41.0, 6.2, 5.6, 6, 0x65584c],
    [16, 42, 8, 7, 7, 0x5a534c],
    [-10, -34, 6, 6, ONE_STORY_HEIGHT, 0x6a5d50],
    [11, -34, 6, 5, ONE_STORY_HEIGHT, 0x5e564c],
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
  addBox(batch, colliders, -12, 1.6, -8, 5, 3.2, 1.1, 0x8a7a68);
  addBox(batch, colliders, 12, 1.4, 9, 5, 2.8, 1.1, 0x7d7062);
  addBox(batch, colliders, -18, 1.3, -8, 1.1, 2.6, 6, 0x7d7064);
  addBox(batch, colliders, 20, 1.2, 6, 1.1, 2.4, 5.5, 0x74685c);
  addBox(batch, colliders, -8, 0.7, 14, 2.2, 1.4, 1.6, 0x5c564e);
  addBox(batch, colliders, 11.6, 0.55, -18, 1.6, 1.1, 1.4, 0x4e4944);
  // Mantle ledge: three-quarter story, reachable by climb but not by a standing jump.
  addBox(batch, colliders, 6.2, (ONE_STORY_HEIGHT * 0.75) / 2, -28, 3.4, ONE_STORY_HEIGHT * 0.75, 2.2, 0x7a7064);
  // Keep the west lane beside the south one-story building open, and leave the roof step on the north face.
  addBox(batch, colliders, -12.4, 0.6, -38.6, 1.4, 1.2, 1.4, 0x6b5a3e);
  addBox(batch, colliders, -12.4, 1.8, -38.6, 1.2, 1.2, 1.2, 0x5c4c34);
  addBox(batch, colliders, -10, 0.45, -30.2, 1.5, 0.9, 1.4, 0x74685a);
  batch.box(-12, 2.7, -7.2, 4.2, 0.12, 1.4, 0x8d3d3d);

  const sand = 0xb7a27a;
  const bags: Array<[number, number, number, number]> = [
    [-6, -20, 4.2, 1.1],
    [9.6, 21.6, 4.2, 1.1],
    [-20.6, 1.4, 1.1, 3.4],
    [18.8, -2.2, 1.1, 3.2],
    [-4, 22, 3.6, 1.1],
    [4, -24, 3.6, 1.1],
    [-28.6, -4.2, 3.4, 1.1],
    [34.8, 12.8, 1.1, 3.2],
    [-9.4, -38.6, 3.2, 1.1],
    [9.4, 38.6, 3.2, 1.1],
  ];
  for (const [x, z, w, d] of bags) {
    addBox(batch, colliders, x, 0.55, z, w, 1.1, d, sand);
    cover.push({ x: x + (w > d ? 0 : 1.4), z: z + (d > w ? 0 : 1.4) });
  }

  const crates: Array<[number, number]> = [
    [-10, -12],
    [11, 14],
    [-30, 24],
    [30, -28],
    [-19.4, 36],
    [16, -36],
    [-32.2, -34],
    [36, 22],
    [-33.4, 12.4],
    [9, -9],
  ];
  for (const [x, z] of crates) {
    addBox(batch, colliders, x, 0.6, z, 1.4, 1.2, 1.4, 0x6b5a3e);
    cover.push({ x: x + 1.3, z });
  }

  const street = addStreetDetail(group, colliders, cover, ladders);

  // Streetlamps
  for (const [x, z] of [
    [-10.7, -24.2],
    [10.7, -24.2],
    [-10.7, 24.2],
    [10.7, 24.2],
    [-9.4, 2.2],
    [9.1, -1.2],
    [-24, -40.4],
    [28.6, 30.2],
  ] as Array<[number, number]>) {
    batch.box(x, 2.1, z, 0.16, 4.2, 0.16, 0x2a3136);
    batch.box(x, 4.2, z, 0.5, 0.18, 0.5, 0xffe2a8, 0xffc978);
    colliders.push({ minX: x - 0.2, maxX: x + 0.2, minZ: z - 0.2, maxZ: z + 0.2, minY: 0, maxY: 4.2 });
  }

  // Overpass deck and rails, widened so the elevated fort and corner turrets fit.
  const deckDepth = OVERPASS_Z1 - OVERPASS_Z0;
  batch.box(8, 2.62, 32.4, 22, 0.35, deckDepth, 0x4a5158);
  addBox(batch, colliders, 8, 3.3, OVERPASS_Z0 + 0.12, 20, 1.1, 0.28, 0x6d767e);
  addBox(batch, colliders, 8, 3.3, OVERPASS_Z1 - 0.12, 20, 1.1, 0.28, 0x6d767e);
  for (const x of [-1, 8, 17]) {
    addBox(batch, colliders, x, 1.3, 32.4, 0.7, 2.6, 0.7, 0x3e464c);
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

  // Comms tower landmark, shifted north so the mini-fort and corner turrets stay clear.
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1.1, 16, 8), lambert(0x8b949c));
  tower.position.set(-28, 8, 25.4);
  const dish = new THREE.Mesh(new THREE.SphereGeometry(1.3, 8, 6), lambert(0xc5ced6));
  dish.position.set(-28, 16.2, 25.4);
  group.add(tower, dish);
  colliders.push({ minX: -29.2, maxX: -26.8, minZ: 24.2, maxZ: 26.6, minY: 0, maxY: 16 });

  const fortBuild = addForts(group, colliders, cover, [
    { id: "blue-hq", name: "Blue HQ", x: 0, z: -54, radius: 6.2, home: "blue" },
    { id: "red-hq", name: "Red HQ", x: 0, z: 54, radius: 6.2, home: "red" },
    { id: "plaza", name: "Central Plaza", x: 0, z: 0, radius: 5.4, home: null },
    { id: "comms", name: "Comms Tower", x: -24, z: 16, radius: 5.2, home: null },
    { id: "depot", name: "Supply Depot", x: 26, z: -16, radius: 5.2, home: null },
    { id: "overpass", name: "Overpass", x: 8, z: 32.4, radius: 4.6, home: null },
    { id: "outpost", name: "Outpost", x: -24, z: -30, radius: 5.2, home: null },
  ], groundHeight);
  batch.finish(group);

  const bases: BaseDef[] = [
    { id: "blue-hq", name: "Blue HQ", x: 0, z: -54, radius: 6.2, home: "blue" },
    { id: "red-hq", name: "Red HQ", x: 0, z: 54, radius: 6.2, home: "red" },
    { id: "plaza", name: "Central Plaza", x: 0, z: 0, radius: 5.4, home: null },
    { id: "comms", name: "Comms Tower", x: -24, z: 16, radius: 5.2, home: null },
    { id: "depot", name: "Supply Depot", x: 26, z: -16, radius: 5.2, home: null },
    { id: "overpass", name: "Overpass", x: 8, z: 32.4, radius: 4.6, home: null },
    { id: "outpost", name: "Outpost", x: -24, z: -30, radius: 5.2, home: null },
  ];

  const pickups: PickupDef[] = [
    { id: "p-shot", kind: "shotgun", x: -16, z: -6 },
    { id: "p-rocket", kind: "rocket", x: 26.2, z: -26.6 },
    { id: "p-lmg", kind: "lmg", x: -22.4, z: -1.6 },
    { id: "p-sniper", kind: "sniper", x: 18.6, z: 2.4 },
    { id: "p-shield-a", kind: "shield", x: -10.8, z: -40.0 },
    { id: "p-shield-b", kind: "shield", x: 18, z: 22 },
    { id: "p-med-a", kind: "medkit", x: 8.8, z: -3.4 },
    { id: "p-med-b", kind: "medkit", x: -22, z: 4 },
    { id: "p-med-c", kind: "medkit", x: 4, z: 44 },
    { id: "p-med-d", kind: "medkit", x: -4, z: -44 },
    { id: "p-nade-a", kind: "grenade", x: -9.2, z: -13.4 },
    { id: "p-nade-b", kind: "grenade", x: 11.4, z: 15.6 },
    { id: "p-nade-c", kind: "grenade", x: -26.4, z: -6.2 },
    { id: "p-roof-shield", kind: "shield", x: -10, z: -34, y: ONE_STORY_HEIGHT },
    { id: "p-roof-sniper", kind: "sniper", x: 11, z: -34, y: ONE_STORY_HEIGHT },
  ];

  const coreWaypoints: Waypoint[] = [
    { x: 0, z: -48 },
    { x: 0, z: -32 },
    { x: 0, z: -16 },
    { x: 0, z: 0 },
    { x: 0, z: 16 },
    { x: 0, z: 32 },
    { x: -7, z: 32.4 },
    { x: 23, z: 32.4 },
    { x: 8, z: 32.4 },
    { x: 0, z: 48 },
    { x: -24, z: -32 },
    { x: -32, z: -16 },
    { x: -24, z: 0 },
    { x: -32, z: 16 },
    { x: -24, z: 32 },
    { x: 24, z: -32 },
    { x: 32, z: -16 },
    { x: 24, z: 0 },
    { x: 32, z: 16 },
    { x: 24, z: 32 },
    { x: -12, z: -8 },
    { x: 12, z: 8 },
  ];
  const extraWaypoints: Waypoint[] = [
    { x: 0, z: -40 },
    { x: 0, z: -24 },
    { x: 0, z: -8 },
    { x: 0, z: 8 },
    { x: 0, z: 24 },
    { x: 0, z: 40 },
    { x: -16, z: 0 },
    { x: 16, z: 0 },
    { x: -32, z: -32 },
    { x: -32, z: -8 },
    { x: -32, z: 0 },
    { x: -32, z: 32 },
    { x: 32, z: -32 },
    { x: 32, z: -8 },
    { x: 32, z: 0 },
    { x: 32, z: 32 },
    { x: -16, z: -32 },
    { x: -18.8, z: -22.6 },
    { x: -6.4, z: -34 },
    { x: -14.5, z: -38.4 },
    { x: 16, z: -32 },
    { x: -16, z: 32 },
    { x: -10.5, z: 24.6 },
    { x: -10.5, z: 40.2 },
    { x: 26, z: 24.6 },
    { x: 26, z: 40.2 },
    { x: 16, z: 27 },
    { x: 24, z: -8 },
    { x: 22, z: 0 },
    { x: 28, z: 0 },
    { x: 30, z: 0 },
    { x: 36, z: 0 },
    { x: 36, z: -8 },
    { x: 34, z: -10 },
    { x: 14, z: -2 },
    { x: 14, z: -16 },
    { x: 12, z: -20 },
    { x: 16, z: -22 },
    { x: 26, z: -28 },
    { x: 26, z: -3.2 },
    { x: 34, z: -8 },
    { x: -24, z: 3.2 },
    { x: -28, z: 3.2 },
    { x: -20, z: 3.2 },
    { x: -9, z: -28 },
    { x: -12, z: -27 },
    { x: -4, z: -28 },
    { x: 6, z: -28 },
    { x: -4, z: 26 },
    { x: -4, z: 39 },
    { x: 20, z: 26 },
    { x: 20, z: 39 },
    { x: -8, z: -32 },
    { x: 8, z: -32 },
    { x: -20, z: -4 },
    { x: -24, z: -6 },
    { x: -16, z: -4 },
    { x: 16, z: -28 },
    { x: 16, z: -32 },
    { x: 6, z: -36 },
    { x: 36, z: 8 },
    { x: 36, z: 16 },
    { x: 36, z: 24 },
    { x: -36, z: 8 },
    { x: -36, z: -8 },
    { x: 8, z: -20 },
    { x: -8, z: 20 },
    { x: 8, z: 16 },
    { x: -8, z: -16 },
    { x: -9.4, z: -24.6 },
    { x: 9.4, z: -24.6 },
    { x: -9.4, z: 24.6 },
    { x: 9.4, z: 24.6 },
    { x: -12.6, z: 13.5 },
    { x: -12.6, z: 2.5 },
    { x: -23.5, z: 13.5 },
    { x: -23.5, z: 2.4 },
    { x: -15.4, z: 2.2 },
    { x: -20.6, z: 2.2 },
    { x: 12.6, z: -13.5 },
    { x: 12.6, z: -2.5 },
    { x: 23.5, z: -13.5 },
    { x: 23.5, z: -2.4 },
    { x: 15.4, z: -2.2 },
    { x: 20.6, z: -2.2 },
    { x: -16.4, z: 13.6 },
    { x: 16.4, z: -13.6 },
    { x: -12.8, z: 6.3 },
    { x: -12.4, z: 3.4 },
    { x: -12.4, z: 12.8 },
    { x: -18.0, z: 13.4 },
    { x: -18.0, z: 2.6 },
    { x: -22.6, z: 6.4 },
    { x: -16.8, z: 1.2 },
    { x: -16.2, z: 14.2 },
    { x: 22.8, z: -11.1 },
    { x: 20.4, z: -11.4 },
    { x: 24.8, z: -6.6 },
    { x: -24.2, z: -8.8 },
    { x: -30.8, z: -8.6 },
    { x: -24.4, z: -14.6 },
    { x: -30.6, z: -14.4 },
    { x: -26.2, z: -6.2 },
    { x: -31.2, z: -11.6 },
    { x: 3.8, z: 22.4 },
    { x: 30.6, z: 11.6 },
    { x: 33.6, z: 8.4 },
    { x: 30.6, z: 5.2 },
    { x: 27.6, z: 6.4 },
    { x: 27.8, z: 11.2 },
    { x: -15.9, z: 9.6 },
    { x: -10.2, z: 6.0 },
    { x: -13.2, z: 2.4 },
    { x: -13.2, z: 10.2 },
    { x: -9.6, z: 10.0 },
    { x: -16.8, z: 10.2 },
    { x: -9.4, z: 8.8 },
    { x: -24.6, z: -17.6 },
    { x: -24.8, z: -20.4 },
    { x: -27.8, z: -16.2 },
    { x: 6.2, z: -22.4 },
    { x: 8.6, z: -20.6 },
    { x: 3.2, z: -20.8 },
    { x: 16.8, z: -5.6 },
    { x: 13.2, z: -9.4 },
    { x: 13.2, z: -1.8 },
    { x: -20.6, z: 32.4 },
    { x: 29.6, z: 12.4 },
    { x: 31.8, z: 8.2 },
    ...street.gaps,
  ];
  for (let x = -56; x <= 56; x += 8) {
    for (let z = -56; z <= 56; z += 8) extraWaypoints.push({ x, z });
  }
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
    groundHeight,
    half,
  };
}

function waypointOpen(wp: Waypoint, colliders: AABB[], shells: BuildingShell[]): boolean {
  const gy = groundHeight(wp.x, wp.z);
  for (const shell of shells) {
    if (wp.x > shell.minX - 0.7 && wp.x < shell.maxX + 0.7 && wp.z > shell.minZ - 0.7 && wp.z < shell.maxZ + 0.7) return false;
  }
  for (const box of colliders) {
    if (box.maxY < gy + 0.55 || box.minY > gy + 1.6) continue;
    if (wp.x > box.minX - 0.55 && wp.x < box.maxX + 0.55 && wp.z > box.minZ - 0.55 && wp.z < box.maxZ + 0.55) return false;
  }
  return true;
}
