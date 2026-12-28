import * as THREE from "three";
import { MeshBatch } from "../batch";
import { texturedPlane } from "../textures";
import type { BuildingShell, DoorDef } from "../buildings";
import { addForts } from "../forts";
import { addBox, lambert, waypointOpen, windows, type CityMap, type RoadRect } from "../map";
import { addFenceRun, addLadderMesh, addVehicle, pushBox, type TankAnchor, type VehicleAnchor, type FenceAnchor, type BuildingAnchor, type VehicleKind } from "../street";
import type { AABB, BaseDef, CoverPoint, LadderDef, PickupDef, Waypoint } from "../types";
import { env, type LampDef } from "../world/env";
import { addInteriorStrip } from "../world/interior";
import { addStreetLight } from "../world/lights";

const HALF = 62;
const STRIP_HALF = 8;
const ALLEY_X0 = 25;
const ALLEY_X1 = 33;
const ROW_X0 = 10.5;
const WEST_FACE = -10.4;

/**
 * Main Street: five bases in a straight line down the middle of a linear tug-of-war corridor.
 *   Blue HQ (0,-54) - Base A (0,-27) - Middle (0,0) - Base B (0,27) - Red HQ (0,54)
 * Spacing is exactly 27 between neighbours, so every pair of adjacent bases is the same distance apart and
 * both sides reach their first, second and third base at identical distances.
 */
export const MAIN_BASES: BaseDef[] = [
  { id: "blue-hq", name: "Blue HQ", x: 0, z: -54, radius: 6.2, home: "blue" },
  { id: "street-a", name: "Base A", x: 0, z: -27, radius: 5.2, home: null },
  { id: "street-mid", name: "Middle", x: 0, z: 0, radius: 5.2, home: null },
  { id: "street-b", name: "Base B", x: 0, z: 27, radius: 5.2, home: null },
  { id: "red-hq", name: "Red HQ", x: 0, z: 54, radius: 6.2, home: "red" },
];

export const MAIN_ROADS: RoadRect[] = [
  { x: 0, z: 0, w: STRIP_HALF * 2, d: HALF * 2 },
  { x: (ALLEY_X0 + ALLEY_X1) / 2, z: 0, w: ALLEY_X1 - ALLEY_X0, d: 98 },
];

export function buildMainStreet(): CityMap {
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
  const flat = () => 0;

  const ground = texturedPlane(HALF * 2 + 8, HALF * 2 + 8, 0x9a9488, "concrete");
  group.add(ground);
  for (const { x, z, w, d } of MAIN_ROADS) {
    const road = texturedPlane(w, d, 0x636b74, "asphalt");
    road.position.set(x, 0.02, z);
    group.add(road);
  }
  for (let z = -58; z <= 58; z += 6) batch.box(0, 0.03, z, 0.28, 0.02, 2.4, 0xd8c27a);
  for (const side of [-1, 1]) batch.box(side * 9, 0.045, 0, 2, 0.05, 118, 0x7a7368);

  // --- Bases (standard fort everywhere; mortars at both HQs) -----------------------------------------------
  const fortBuild = addForts(group, colliders, cover, MAIN_BASES, flat, { mortars: true });

  // --- East: Side Lane 1, the open-sky back alley ----------------------------------------------------------
  const rowColor = [0x5c534c, 0x555e66, 0x64584c, 0x4f5960, 0x5a5048, 0x4c5964];
  // [z0, z1, height]. Gaps are 3 wide hallways onto the strip; the accident (z=-16) and construction (z=16) gaps are wider.
  const east: Array<[number, number, number]> = [
    [-47, -33.5, 4],
    [-30.5, -19.2, 8],
    [-12.8, -1.5, 4],
    [1.5, 13.2, 4],
    [18.8, 30.5, 8],
    [33.5, 47, 4],
  ];
  east.forEach(([za, zb, h], i) => {
    const zc = (za + zb) / 2;
    const w = ALLEY_X0 - ROW_X0;
    const xc = (ROW_X0 + ALLEY_X0) / 2;
    addBox(batch, colliders, xc, h / 2, zc, w, h, zb - za, rowColor[i]);
    batch.box(xc, h + 0.02, zc, w + 0.3, 0.14, zb - za + 0.3, 0x2c3338);
    shells.push({ id: `east-${i}`, minX: ROW_X0, maxX: ALLEY_X0, minZ: za, maxZ: zb, roofY: h });
    // Window strips on the street and alley faces (glow at night).
    for (const [fx, sign] of [[ROW_X0, -1], [ALLEY_X0, 1]] as Array<[number, number]>) {
      for (let wz = za + 2.5; wz < zb - 1.5; wz += 4.2) {
        const lit = env.night && Math.round(wz + i) % 2 === 0;
        batch.box(fx + sign * 0.03, Math.min(h - 1.4, 2.0), wz, 0.08, 0.7, 1.5, lit ? 0xffd890 : 0x1b2836, lit ? 0xffc060 : 0x24384c);
      }
    }
    // Roof parapets: chest-high cover along both long edges, for sniping and overview.
    for (const px of [ROW_X0 + 0.2, ALLEY_X0 - 0.2]) {
      addBox(batch, colliders, px, h + 0.6, zc, 0.3, 1.0, zb - za - 0.6, 0x6d665c);
    }
    // Alley-side ladder to the roof overlook; the tall buildings also get a street-side ladder.
    addLadderMesh(batch, ladders, `ladder-east-${i}-alley`, ALLEY_X0 + 0.22, zc, 1, 0, h, ALLEY_X0 - 0.95, zc);
    if (h > 4) addLadderMesh(batch, ladders, `ladder-east-${i}-street`, ROW_X0 - 0.22, zc + 2.4, -1, 0, h, ROW_X0 + 0.95, zc + 2.4);
  });

  // Rear blocks close the alley to the east and fill the far west so the map has no dead space.
  addBox(batch, colliders, 47.5, 5, 0, 29, 10, 96, 0x45505a);
  shells.push({ id: "rear-east", minX: 33, maxX: 62, minZ: -48, maxZ: 48, roofY: 10 });
  addBox(batch, colliders, -47, 5, 0, 29, 10, 96, 0x4a4540);
  shells.push({ id: "rear-west", minX: -61.5, maxX: -32.5, minZ: -48, maxZ: 48, roofY: 10 });
  for (let z = -42; z <= 42; z += 7) {
    batch.box(ALLEY_X1 - 0.03, 3, z, 0.08, 0.9, 1.6, 0x1b2836, 0x24384c);
    batch.box(-32.45, 3, z, 0.08, 0.9, 1.6, 0x1b2836, 0x24384c);
  }
  void windows;

  // Accident breach (z = -16): a sedan nosed into the gap, a taxi spun across the alley mouth, rubble and a
  // knocked-over lamp post.
  addVehicle(batch, colliders, cover, vehicles, "sedan", 14.6, -16.4, false, 0x7a2e2e, "crash-sedan");
  addVehicle(batch, colliders, cover, vehicles, "taxi", 21.5, -16, true, 0xc9a227, "crash-taxi");
  addBox(batch, colliders, 12.4, 0.35, -19.0, 1.6, 0.7, 1.0, 0x7d7266);
  addBox(batch, colliders, 23.6, 0.3, -12.6, 1.2, 0.6, 1.1, 0x74685a);
  addBox(batch, colliders, 18.2, 0.45, -18.6, 1.0, 0.9, 0.8, 0x8a7a68);
  batch.box(17.6, 0.12, -14.0, 0.18, 0.18, 3.4, 0x2a3136);
  batch.box(17.6, 0.1, -12.2, 0.5, 0.1, 0.5, env.night ? 0xfff1c8 : 0xb9b39e, env.night ? 0xffe49a : 0);
  // Skid marks.
  batch.box(16.5, 0.05, -15.2, 0.3, 0.01, 6, 0x24282c);
  batch.box(18.2, 0.05, -15.2, 0.3, 0.01, 6, 0x24282c);

  // Construction breach (z = +16): jersey barriers in a chicane, orange cones, pipes and a work sign.
  const barrier = (x: number, z: number) => {
    addBox(batch, colliders, x, 0.45, z, 3.0, 0.9, 0.6, 0x8a8478);
    batch.box(x, 0.93, z, 3.0, 0.06, 0.62, 0xe0c030);
    cover.push({ x, z: z + 1.2 });
  };
  barrier(14.4, 14.4);
  barrier(18.4, 17.6);
  barrier(22.6, 14.6);
  const cone = (x: number, z: number) => {
    batch.box(x, 0.25, z, 0.36, 0.5, 0.36, 0xe8671a, env.night ? 0x7a3008 : 0);
    batch.box(x, 0.3, z, 0.38, 0.1, 0.38, 0xf2f2f2);
    pushBox(colliders, x, 0.25, z, 0.3, 0.5, 0.3);
  };
  for (const [cx, cz] of [
    [12.2, 15.2],
    [12.2, 17.0],
    [16.4, 15.4],
    [16.6, 18.6],
    [20.4, 16.0],
    [20.6, 18.4],
    [24.2, 16.2],
    [24.2, 17.6],
  ]) cone(cx, cz);
  addBox(batch, colliders, 23.2, 0.4, 18.4, 2.2, 0.8, 0.7, 0x5a6168);
  batch.box(11.6, 1.1, 18.2, 0.12, 2.2, 0.12, 0x2a3136);
  batch.box(11.6, 2.0, 18.2, 1.0, 0.8, 0.08, 0xe8a020, env.night ? 0x7a5008 : 0);

  // Alley props: short-sightline cover staggered down the lane, and crates that force turns at hallway mouths.
  const dumpster = (x: number, z: number, alongZ: boolean) => {
    const w = alongZ ? 1.5 : 2.4;
    const d = alongZ ? 2.4 : 1.5;
    addBox(batch, colliders, x, 0.65, z, w, 1.3, d, 0x36573d);
    batch.box(x, 1.34, z, w + 0.1, 0.08, d + 0.1, 0x2a3136);
    cover.push({ x: x + 1.6, z });
  };
  for (const [x, z, alongZ] of [
    [31.4, -40, true],
    [27.2, -34, true],
    [31.4, -26, true],
    [27.2, -6, true],
    [31.4, 6, true],
    [27.2, 26, true],
    [31.4, 34, true],
    [27.2, 40, true],
  ] as Array<[number, number, boolean]>) dumpster(x, z, alongZ);
  for (const gz of [-32, -16, 0, 16, 32]) {
    addBox(batch, colliders, 29.6, 0.6, gz, 1.4, 1.2, 1.4, 0x6b5a3e);
    cover.push({ x: 29.6, z: gz + 1.4 });
  }

  // --- West: Side Lane 2, the continuous interior (rooms, twisting halls, stairs to overlook rooms) -----------
  const interior = addInteriorStrip(group, batch, colliders, WEST_FACE, 19.6, -47, 47, 7.0, 0x6a5d52, [-39.2, -7.8, 7.8, 39.2]);
  doors.push(...interior.doors);
  shells.push({ id: "west-interior", minX: WEST_FACE - 19.6, maxX: WEST_FACE, minZ: -47, maxZ: 47, roofY: 7 });
  void ladders;

  // --- Center lane: heavy vehicle cover across the strip, offset from every fort gate ----------------------
  const cross = (kind: VehicleKind, x: number, z: number, color: number, id: string) =>
    addVehicle(batch, colliders, cover, vehicles, kind, x, z, false, color, id);
  const centre: Array<[VehicleKind, number, number, number, string]> = [
    ["bus", 3.4, -44.5, 0x2f6280, "bus-hq-blue"],
    ["military", -3.6, -40, 0x4a5538, "mil-hq-blue"],
    ["cargo", -3.6, -15, 0x6a5340, "cargo-south"],
    ["bus", 3.4, -12, 0x355e74, "bus-south"],
    ["cargo", 3.6, 15, 0x5c4a38, "cargo-north"],
    ["bus", -3.4, 12, 0x4a6a40, "bus-north"],
    ["bus", -3.4, 44.5, 0x5a3030, "bus-hq-red"],
    ["military", 3.6, 40, 0x445038, "mil-hq-red"],
  ];
  for (const [kind, x, z, color, id] of centre) cross(kind, x, z, color, id);

  // Fenced choke points: chain-link across both sides of each capturable base, leaving a 6.8 wide gap.
  for (const bz of [-27, 0, 27]) {
    for (const dz of [-9.2, 9.2]) {
      addFenceRun(batch, colliders, -STRIP_HALF, bz + dz, -3.4, bz + dz, 2.18, "chain");
      addFenceRun(batch, colliders, 3.4, bz + dz, STRIP_HALF, bz + dz, 2.18, "chain");
    }
  }

  // Street lights on both sidewalks, keeping clear of fort gates and street doors.
  for (const z of [-44, -36, -21, -12, 12, 21, 36, 44]) {
    for (const side of [-1, 1]) {
      const x = side * 9.2;
      if (interior.frontPoints.some((p) => Math.hypot(p.x - x, p.z - z) < 3)) continue;
      addStreetLight(batch, colliders, lamps, x, z, -side, 0);
    }
  }
  for (const z of [-40, -8, 8, 40]) addStreetLight(batch, colliders, lamps, ALLEY_X1 - 0.6, z + 3, -1, 0, 4.6);
  for (const z of [-24, 24]) addStreetLight(batch, colliders, lamps, ALLEY_X0 + 0.6, z + 3, 1, 0, 4.6);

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

  // --- Pickups, mirrored across z so the Blue and Red halves match -----------------------------------------
  const pickups: PickupDef[] = [
    // All hidden: east-row roofs (ladders from the alley) or rooms of the west interior building.
    { id: "p-shot-b", kind: "shotgun", x: 17.7, z: -7.3, y: 4 },
    { id: "p-shot-r", kind: "shotgun", x: 17.7, z: 7.3, y: 4 },
    { id: "p-lmg-b", kind: "lmg", x: -26.5, z: -9 },
    { id: "p-lmg-r", kind: "lmg", x: -26.5, z: 9 },
    { id: "p-sniper-b", kind: "sniper", x: 17.5, z: -24, y: 8 },
    { id: "p-sniper-r", kind: "sniper", x: 17.5, z: 24, y: 8 },
    { id: "p-shield-b", kind: "shield", x: -14.5, z: -7.8, y: 3.4 },
    { id: "p-shield-r", kind: "shield", x: -14.5, z: 7.8, y: 3.4 },
    { id: "p-rocket-b", kind: "rocket", x: 17.7, z: -40.3, y: 4 },
    { id: "p-rocket-r", kind: "rocket", x: 17.7, z: 40.3, y: 4 },
    { id: "p-med-b", kind: "medkit", x: -14.7, z: -39.2 },
    { id: "p-med-r", kind: "medkit", x: -14.7, z: 39.2 },
    { id: "p-med-b2", kind: "medkit", x: -14.7, z: -23.5 },
    { id: "p-med-r2", kind: "medkit", x: -14.7, z: 23.5 },
    { id: "p-nade-b", kind: "grenade", x: -26.3, z: -41 },
    { id: "p-nade-r", kind: "grenade", x: -26.3, z: 41 },
    { id: "p-nade-b2", kind: "grenade", x: -26.3, z: -26 },
    { id: "p-nade-r2", kind: "grenade", x: -26.3, z: 26 },
  ];

  // --- Waypoints -----------------------------------------------------------------------------------------
  const wps: Waypoint[] = [];
  for (let z = -58; z <= 58; z += 6) {
    for (const x of [-6.5, -3.2, 0, 3.2, 6.5, -9, 9]) wps.push({ x, z });
    for (const x of [27, 29.5, 31.5]) if (Math.abs(z) < 47) wps.push({ x, z });
  }
  for (const gz of [-32, -16, 0, 16, 32]) {
    for (let x = 11; x <= 25; x += 2.5) for (const dz of [-1, 0, 1]) wps.push({ x, z: gz + dz * 1.2 });
  }
  for (let x = -56; x <= 56; x += 8) for (const z of [-58, -52, 52, 58]) wps.push({ x, z });
  wps.push(...interior.waypoints, ...interior.frontPoints, ...fortBuild.waypoints);
  const waypoints = wps.filter((wp) => Math.abs(wp.x) < HALF - 2 && waypointOpen(wp, colliders, shells.filter((s) => s.id !== "west-interior"), flat));

  return {
    group,
    colliders,
    bases: MAIN_BASES.map((b) => ({ ...b })),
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
    shells: shells.filter((s) => s.id !== "west-interior"),
    mortars: fortBuild.mortars,
    roads: MAIN_ROADS,
    groundHeight: flat,
    half: HALF,
    id: "mainstreet",
    name: "Main Street",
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
