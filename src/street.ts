import type * as THREE from "three";
import type { AABB, CoverPoint, LadderDef, Waypoint } from "./types";
import { MeshBatch } from "./batch";

const ONE_STORY_HEIGHT = 4;

export type VehicleKind = "sedan" | "taxi" | "van" | "bus" | "cargo" | "military";

export interface VehicleAnchor {
  id: string;
  kind: VehicleKind;
  x: number;
  z: number;
  roofY: number;
  hoodY: number;
  approachX: number;
  approachZ: number;
  faceYaw: number;
  mantle: boolean;
  color: number;
  alongZ: boolean;
  explodable: boolean;
  halfW: number;
  halfL: number;
}

export interface TankAnchor {
  id: string;
  size: "small" | "large";
  x: number;
  z: number;
  radius: number;
  height: number;
}

export interface BuildingAnchor {
  id: string;
  kind: string;
  x: number;
  z: number;
  roofY: number;
  ladder: boolean;
  approachX: number;
  approachZ: number;
  faceYaw: number;
}

export interface FenceAnchor {
  id: string;
  kind: "low" | "chain" | "concrete" | "metal";
  x: number;
  z: number;
  height: number;
  jumpable: boolean;
  approachX: number;
  approachZ: number;
  faceYaw: number;
  crossX: number;
  crossZ: number;
}

export interface StreetDetail {
  vehicles: VehicleAnchor[];
  buildings: BuildingAnchor[];
  fences: FenceAnchor[];
  tanks: TankAnchor[];
  gaps: Waypoint[];
}

const GLASS = 0x1a242e;
const RUBBER = 0x1a1d20;
const TRIM = 0x2a3136;
const LAMP = 0xd8c27a;

function pushBox(colliders: AABB[], x: number, y: number, z: number, w: number, h: number, d: number): void {
  colliders.push({
    minX: x - w / 2,
    maxX: x + w / 2,
    minZ: z - d / 2,
    maxZ: z + d / 2,
    minY: y - h / 2,
    maxY: y + h / 2,
  });
}

function addLadderMesh(
  batch: MeshBatch,
  ladders: LadderDef[],
  id: string,
  x: number,
  z: number,
  nx: number,
  nz: number,
  top: number,
  roofX: number,
  roofZ: number,
): void {
  const height = top - 0.15;
  batch.box(x - nz * 0.28, height / 2, z - nx * 0.28, 0.07, height, 0.07, 0x8d969e);
  batch.box(x + nz * 0.28, height / 2, z + nx * 0.28, 0.07, height, 0.07, 0x8d969e);
  for (let y = 0.35; y < top - 0.15; y += 0.38) {
    batch.box(x, y, z, Math.abs(nx) > 0.5 ? 0.05 : 0.62, 0.05, Math.abs(nz) > 0.5 ? 0.05 : 0.62, 0xc5ced6);
  }
  ladders.push({ id, x, z, nx, nz, bottom: 0, top, roofX, roofZ });
}

function wheels(batch: MeshBatch, x: number, z: number, alongZ: boolean, length: number, width: number): void {
  const inset = Math.min(1.15, length * 0.32);
  const side = width * 0.42;
  const spots: Array<[number, number]> = alongZ
    ? [
        [x - side, z - inset],
        [x + side, z - inset],
        [x - side, z + inset],
        [x + side, z + inset],
      ]
    : [
        [x - inset, z - side],
        [x + inset, z - side],
        [x - inset, z + side],
        [x + inset, z + side],
      ];
  for (const [wx, wz] of spots) batch.box(wx, 0.32, wz, alongZ ? 0.28 : 0.62, 0.52, alongZ ? 0.62 : 0.28, RUBBER);
}

function addVehicle(
  batch: MeshBatch,
  colliders: AABB[],
  cover: CoverPoint[],
  vehicles: VehicleAnchor[],
  kind: VehicleKind,
  x: number,
  z: number,
  alongZ: boolean,
  color: number,
  id: string,
): void {
  const spec = {
    sedan: { w: 2.02, len: 4.25, roof: 1.46, hood: 1.02, body: 0.72 },
    taxi: { w: 2.02, len: 4.25, roof: 1.46, hood: 1.02, body: 0.72 },
    van: { w: 2.12, len: 5.05, roof: 1.82, hood: 1.12, body: 0.92 },
    bus: { w: 2.52, len: 8.3, roof: 2.62, hood: 2.62, body: 1.7 },
    cargo: { w: 2.48, len: 7.15, roof: 2.55, hood: 1.85, body: 1.15 },
    military: { w: 2.5, len: 6.7, roof: 2.48, hood: 1.9, body: 1.2 },
  }[kind];

  const width = spec.w;
  const length = spec.len;
  const bw = alongZ ? width : length;
  const bd = alongZ ? length : width;
  const explodable = kind === "sedan" || kind === "taxi" || kind === "van";
  if (!explodable) {
    batch.box(x, spec.body * 0.55 + 0.28, z, bw * 0.96, spec.body, bd * 0.96, color);
    wheels(batch, x, z, alongZ, length, width);
  }

  if (explodable) {
    pushBox(colliders, x, spec.roof / 2, z, bw, spec.roof, bd);
  } else if (kind === "bus") {
    batch.box(x, spec.roof - 0.08, z, bw * 0.98, 0.16, bd * 0.98, TRIM);
    batch.box(x, 1.55, z, alongZ ? width * 0.72 : length * 0.78, 0.7, alongZ ? length * 0.78 : width * 0.72, GLASS);
    pushBox(colliders, x, spec.roof / 2, z, bw, spec.roof, bd);
  } else if (kind === "cargo" || kind === "military") {
    const cabLen = 2.15;
    const bedLen = length - cabLen - 0.15;
    const cabShift = (length - cabLen) / 2;
    const bedShift = -(length - bedLen) / 2 + 0.05;
    const cabX = alongZ ? x : x + cabShift;
    const cabZ = alongZ ? z + cabShift : z;
    const bedX = alongZ ? x : x + bedShift;
    const bedZ = alongZ ? z + bedShift : z;
    batch.box(cabX, 1.45, cabZ, alongZ ? width * 0.92 : cabLen, 1.15, alongZ ? cabLen : width * 0.92, kind === "military" ? 0x3e4a32 : 0x3a4550);
    batch.box(cabX, 1.72, cabZ, alongZ ? width * 0.7 : cabLen * 0.55, 0.42, alongZ ? cabLen * 0.55 : width * 0.7, GLASS);
    batch.box(bedX, spec.roof / 2 + 0.15, bedZ, alongZ ? width : bedLen, spec.roof - 0.3, alongZ ? bedLen : width, color);
    batch.box(bedX, spec.roof - 0.06, bedZ, alongZ ? width * 0.98 : bedLen, 0.12, alongZ ? bedLen : width * 0.98, TRIM);
    if (kind === "military") {
      batch.box(bedX, spec.roof + 0.18, bedZ, alongZ ? width * 0.7 : bedLen * 0.55, 0.28, alongZ ? bedLen * 0.55 : width * 0.7, 0x3a4430);
    }
    pushBox(colliders, x, spec.roof / 2, z, bw, spec.roof, bd);
  } else {
    const hoodLen = kind === "van" ? 1.15 : 1.35;
    const cabinLen = kind === "van" ? 2.5 : 2.05;
    const hoodShift = length / 2 - hoodLen / 2 - 0.08;
    const cabinShift = kind === "van" ? -0.35 : -0.15;
    const hoodX = alongZ ? x : x + hoodShift;
    const hoodZ = alongZ ? z + hoodShift : z;
    const cabX = alongZ ? x : x + cabinShift;
    const cabZ = alongZ ? z + cabinShift : z;
    batch.box(hoodX, spec.hood / 2 + 0.08, hoodZ, alongZ ? width * 0.9 : hoodLen, spec.hood - 0.16, alongZ ? hoodLen : width * 0.9, color);
    batch.box(cabX, (spec.hood + spec.roof) / 2, cabZ, alongZ ? width * 0.88 : cabinLen, spec.roof - spec.hood, alongZ ? cabinLen : width * 0.88, color);
    batch.box(cabX, spec.roof - 0.28, cabZ, alongZ ? width * 0.7 : cabinLen * 0.72, 0.38, alongZ ? cabinLen * 0.72 : width * 0.7, GLASS);
    if (kind === "taxi") batch.box(cabX, spec.roof + 0.12, cabZ, 0.55, 0.18, 0.28, LAMP);
    const hoodW = alongZ ? width : hoodLen;
    const hoodD = alongZ ? hoodLen : width;
    const cabW = alongZ ? width : length - hoodLen;
    const cabD = alongZ ? length - hoodLen : width;
    const cabCenterX = alongZ ? x : x - hoodLen / 2;
    const cabCenterZ = alongZ ? z - hoodLen / 2 : z;
    pushBox(colliders, hoodX, spec.hood / 2, hoodZ, hoodW, spec.hood, hoodD);
    pushBox(colliders, cabCenterX, spec.roof / 2, cabCenterZ, cabW, spec.roof, cabD);
  }

  cover.push({ x: x + (alongZ ? width / 2 + 1.3 : 0), z: z + (alongZ ? 0 : width / 2 + 1.3) });
  vehicles.push({
    id,
    kind,
    x,
    z,
    roofY: spec.roof,
    hoodY: spec.hood,
    approachX: alongZ ? x : x - length / 2 - 0.72,
    approachZ: alongZ ? z - length / 2 - 0.72 : z,
    faceYaw: alongZ ? 0 : Math.PI / 2,
    mantle: spec.roof > 2.05,
    color,
    alongZ,
    explodable,
    halfW: bw / 2,
    halfL: bd / 2,
  });
}

function addSmallBuilding(
  batch: MeshBatch,
  colliders: AABB[],
  ladders: LadderDef[],
  cover: CoverPoint[],
  buildings: BuildingAnchor[],
  id: string,
  kind: string,
  x: number,
  z: number,
  w: number,
  d: number,
  h: number,
  color: number,
): void {
  batch.box(x, h / 2, z, w, h, d, color);
  batch.box(x, h + 0.06, z, w + 0.22, 0.12, d + 0.22, TRIM);
  if (h >= 2.1) {
    batch.box(x, Math.min(h - 0.55, 1.45), z + d / 2 + 0.03, w * 0.55, 0.48, 0.06, GLASS);
  }
  if (kind === "shop") {
    batch.box(x, 2.15, z + d / 2 + 0.45, w * 0.86, 0.1, 0.9, 0x8d3d3d);
  }
  if (kind === "shelter") {
    batch.box(x - w / 2 + 0.12, h / 2, z, 0.12, h, 0.12, 0x8d969e);
    batch.box(x + w / 2 - 0.12, h / 2, z, 0.12, h, 0.12, 0x8d969e);
    batch.box(x, 0.48, z - d / 2 + 0.18, w * 0.7, 0.08, 0.28, 0x6b5a3e);
  }
  pushBox(colliders, x, h / 2, z, w, h, d);
  cover.push({ x: x + w / 2 + 1.2, z });

  const ladder = h >= ONE_STORY_HEIGHT;
  let approachX = x;
  let approachZ = z - d / 2 - 0.72;
  let faceYaw = 0;
  if (ladder) {
    const faceNorth = z >= 0;
    const nz = faceNorth ? 1 : -1;
    const lx = x;
    const lz = z + nz * (d / 2 + 0.22);
    addLadderMesh(batch, ladders, `ladder-${id}`, lx, lz, 0, nz, h, x, z + nz * (d / 2 - 0.65));
    approachX = lx;
    approachZ = lz + nz * 0.7;
    faceYaw = faceNorth ? Math.PI : 0;
  }
  buildings.push({ id, kind, x, z, roofY: h, ladder, approachX, approachZ, faceYaw });
}

function addFenceRun(
  batch: MeshBatch,
  colliders: AABB[],
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  height: number,
  kind: FenceAnchor["kind"],
): void {
  const horizontal = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
  const length = horizontal ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
  if (length < 0.4) return;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const thick = kind === "concrete" ? 0.42 : kind === "metal" ? 0.22 : 0.12;
  const color = kind === "concrete" ? 0x8a8478 : kind === "low" ? 0x6d6254 : kind === "metal" ? 0x5c656c : 0x7d868c;
  const w = horizontal ? length : thick;
  const d = horizontal ? thick : length;
  batch.box(cx, height / 2, cz, w, height, d, color);
  pushBox(colliders, cx, height / 2, cz, w, height, d);

  const posts = Math.max(2, Math.round(length / 2.1) + 1);
  for (let i = 0; i < posts; i++) {
    const t = posts === 1 ? 0.5 : i / (posts - 1);
    const px = x0 + (x1 - x0) * t;
    const pz = z0 + (z1 - z0) * t;
    const postH = kind === "low" ? height + 0.12 : height + 0.22;
    const postW = kind === "concrete" ? 0.38 : 0.16;
    batch.box(px, postH / 2, pz, postW, postH, postW, kind === "concrete" ? 0x6f6a60 : 0x4e585e);
    if (kind !== "low") {
      pushBox(colliders, px, postH / 2, pz, postW, postH, postW);
    }
  }
  if (kind === "chain" || kind === "metal") {
    batch.box(cx, height - 0.06, cz, horizontal ? length : 0.08, 0.07, horizontal ? 0.08 : length, 0xc5ced6);
    batch.box(cx, 0.18, cz, horizontal ? length : 0.08, 0.07, horizontal ? 0.08 : length, 0xc5ced6);
  }
}

export function addStreetDetail(
  group: THREE.Group,
  colliders: AABB[],
  cover: CoverPoint[],
  ladders: LadderDef[],
): StreetDetail {
  const batch = new MeshBatch();
  const vehicles: VehicleAnchor[] = [];
  const buildings: BuildingAnchor[] = [];
  const fences: FenceAnchor[] = [];
  const tanks: TankAnchor[] = [];
  const gaps: Waypoint[] = [];

  const sidewalk = 0x7a7368;
  batch.box(-8.15, 0.045, 0, 1.5, 0.05, 118, sidewalk);
  batch.box(8.15, 0.045, 0, 1.5, 0.05, 118, sidewalk);
  batch.box(0, 0.045, -7.15, 118, 0.05, 1.4, sidewalk);
  batch.box(0, 0.045, 7.15, 118, 0.05, 1.4, sidewalk);

  const parked: Array<[VehicleKind, number, number, boolean, number, string]> = [
    ["sedan", -5.55, -26.2, true, 0x3d4c3a, "sedan-west-south"],
    ["taxi", -5.55, 11.0, true, 0xc9a227, "taxi-west-mid"],
    ["van", -5.55, 18.6, true, 0x5c6670, "van-west-north"],
    ["sedan", -5.55, -41.5, true, 0x3a4550, "sedan-west-hq"],
    ["sedan", 5.55, -18.4, true, 0x4a4038, "sedan-east-south"],
    ["taxi", 5.55, 11.2, true, 0xd4ae2e, "taxi-east-mid"],
    ["bus", 5.55, 20.2, true, 0x2f6280, "bus-east-north"],
    ["sedan", 5.55, -40.8, true, 0x5a3030, "sedan-east-hq"],
    ["van", -28.55, -8.8, true, 0x6d7380, "van-west-street"],
    ["military", -35.35, 21.5, true, 0x4a5538, "military-west-street"],
    ["sedan", -28.55, 40.2, true, 0x3c342c, "sedan-west-street-n"],
    ["cargo", 34.3, 27.4, true, 0x6a5340, "cargo-east-street"],
    ["bus", 24.15, 18.4, true, 0x355e74, "bus-east-street"],
    ["taxi", 35.35, -40.5, true, 0xc9a227, "taxi-east-street"],
    ["sedan", 22.4, -35.55, false, 0x2f3a34, "sedan-south-cross"],
    ["van", -14.8, 35.55, false, 0x4e5962, "van-north-cross"],
    ["cargo", 30.2, 35.5, false, 0x5c4a38, "cargo-north-cross"],
    ["sedan", -32.4, 4.75, false, 0x3a4550, "sedan-west-avenue"],
    ["taxi", 33.6, -4.75, false, 0xd4ae2e, "taxi-east-avenue"],
    ["military", 32.6, -35.55, false, 0x445038, "military-south-cross"],
    ["bus", -28.7, -18.0, true, 0x3d6a82, "bus-west-street"],
    ["van", 14.2, 24.6, true, 0x616870, "van-lot-east"],
  ];
  for (const [kind, x, z, alongZ, color, id] of parked) {
    addVehicle(batch, colliders, cover, vehicles, kind, x, z, alongZ, color, id);
  }

  addSmallBuilding(batch, colliders, ladders, cover, buildings, "shop-sw", "shop", -15.6, -19.4, 5.2, 4.4, ONE_STORY_HEIGHT, 0x7a624c);
  addSmallBuilding(batch, colliders, ladders, cover, buildings, "guard-se", "guard", 13.4, -25.8, 3.6, 3.4, ONE_STORY_HEIGHT, 0x5e6758);
  addSmallBuilding(batch, colliders, ladders, cover, buildings, "garage-nw", "garage", -20.6, 29.6, 5.4, 4.6, ONE_STORY_HEIGHT, 0x5c564c);
  addSmallBuilding(batch, colliders, ladders, cover, buildings, "utility-ne", "utility", 31.2, 20.2, 4.4, 4.0, ONE_STORY_HEIGHT, 0x656058);
  addSmallBuilding(batch, colliders, ladders, cover, buildings, "kiosk-east", "kiosk", 9.6, -12.6, 2.3, 2.1, 2.35, 0x8a7048);
  addSmallBuilding(batch, colliders, ladders, cover, buildings, "kiosk-west", "kiosk", -12.2, 14.6, 2.2, 2.0, 2.3, 0x7d6844);
  addSmallBuilding(batch, colliders, ladders, cover, buildings, "shelter-west", "shelter", -11.2, 20.4, 3.6, 1.55, 2.45, 0x4e5c64);
  addSmallBuilding(batch, colliders, ladders, cover, buildings, "shelter-east", "shelter", 12.6, 17.8, 3.6, 1.55, 2.45, 0x4e5c64);
  addSmallBuilding(batch, colliders, ladders, cover, buildings, "shed-east", "shed", 30.6, 8.4, 3.1, 2.7, 2.6, 0x6a5d4c);
  addSmallBuilding(batch, colliders, ladders, cover, buildings, "garage-west", "garage", -33.6, -20.8, 4.3, 3.5, 2.8, 0x5a5348);

  // Depot yard: chain-link with road-facing gaps. Capture ring stays open.
  addFenceRun(batch, colliders, 18.6, -24.2, 18.6, -18.0, 2.18, "chain");
  addFenceRun(batch, colliders, 18.6, -14.0, 18.6, -8.2, 2.18, "chain");
  addFenceRun(batch, colliders, 33.4, -24.2, 33.4, -18.0, 2.18, "chain");
  addFenceRun(batch, colliders, 33.4, -14.0, 33.4, -8.2, 2.18, "chain");
  addFenceRun(batch, colliders, 18.6, -24.2, 24.2, -24.2, 2.18, "chain");
  addFenceRun(batch, colliders, 27.8, -24.2, 33.4, -24.2, 2.18, "chain");
  addFenceRun(batch, colliders, 18.6, -8.2, 24.2, -8.2, 1.28, "concrete");
  addFenceRun(batch, colliders, 27.8, -8.2, 33.4, -8.2, 1.28, "concrete");
  gaps.push({ x: 18.6, z: -16 }, { x: 26, z: -24.2 }, { x: 26, z: -8.2 }, { x: 26, z: -16 });

  // Outpost south yard fence, street stays open.
  addFenceRun(batch, colliders, -30.4, -38.7, -26.0, -38.7, 1.08, "low");
  addFenceRun(batch, colliders, -22.0, -38.7, -17.6, -38.7, 1.08, "low");
  addFenceRun(batch, colliders, -30.4, -38.7, -30.4, -37.2, 1.08, "low");
  gaps.push({ x: -24, z: -38.7 }, { x: -24, z: -37.4 });

  // Alley chain-link off the main avenues, with mid-block gaps.
  addFenceRun(batch, colliders, -26.2, -22.5, -26.2, -18.4, 2.16, "chain");
  addFenceRun(batch, colliders, -26.2, -13.6, -26.2, -8.6, 2.16, "chain");
  addFenceRun(batch, colliders, 26.4, 8.6, 26.4, 13.4, 2.16, "chain");
  addFenceRun(batch, colliders, 26.4, 17.2, 26.4, 20.6, 2.16, "chain");
  gaps.push({ x: -26.2, z: -16 }, { x: 26.4, z: 15.3 });

  // Metal perimeter beside the west garage lot.
  addFenceRun(batch, colliders, -35.15, -21.4, -35.15, -15.2, 2.22, "metal");
  addFenceRun(batch, colliders, -35.15, -21.4, -33.4, -21.4, 2.22, "metal");
  gaps.push({ x: -33.6, z: -18.2 });

  // Low shop-yard fence with a walk-through gap.
  addFenceRun(batch, colliders, -19.2, -21.3, -17.4, -21.3, 1.06, "low");
  addFenceRun(batch, colliders, -13.8, -21.3, -11.6, -21.3, 1.06, "low");
  gaps.push({ x: -15.6, z: -21.3 }, { x: -18.8, z: -22.6 }, { x: -6.4, z: -34 });

  // Concrete barriers shaping side lanes without sealing them.
  addFenceRun(batch, colliders, -20.4, -4.7, -17.6, -4.7, 1.18, "concrete");
  addFenceRun(batch, colliders, 21.2, 4.7, 24.0, 4.7, 1.18, "concrete");

  const low = fences;
  low.push({
    id: "low-outpost",
    kind: "low",
    x: -20.0,
    z: -38.7,
    height: 1.08,
    jumpable: true,
    approachX: -20.0,
    approachZ: -40.1,
    faceYaw: 0,
    crossX: -20.0,
    crossZ: -37.2,
  });
  low.push({
    id: "chain-depot",
    kind: "chain",
    x: 18.6,
    z: -21.1,
    height: 2.18,
    jumpable: false,
    approachX: 16.5,
    approachZ: -21.1,
    faceYaw: Math.PI / 2,
    crossX: 20.4,
    crossZ: -21.1,
  });
  low.push({
    id: "concrete-west",
    kind: "concrete",
    x: -19.0,
    z: -4.7,
    height: 1.18,
    jumpable: true,
    approachX: -19.0,
    approachZ: -6.2,
    faceYaw: 0,
    crossX: -19.0,
    crossZ: -3.2,
  });

  const tankSpots: Array<[TankAnchor["size"], number, number, string]> = [
    ["small", -18.8, -21.8, "tank-shop-sw"],
    ["small", 14.6, -29.4, "tank-guard-se"],
    ["small", -27.2, 28.6, "tank-garage-nw"],
    ["small", 30.4, 25.6, "tank-utility-ne"],
    ["small", 9.4, -17.6, "tank-kiosk-east"],
    ["small", -11.1, 17.8, "tank-kiosk-west"],
    ["small", -28.4, -23.2, "tank-alley-west"],
    ["small", 33.4, 11.2, "tank-fence-east"],
    ["small", -34.8, -16.6, "tank-garage-west"],
    ["small", 21.6, -25.8, "tank-depot-south"],
    ["small", -12.8, 22.2, "tank-shelter-west"],
    ["small", 15.4, 19.6, "tank-shelter-east"],
    ["large", -34.3, 8.6, "tank-west-yard"],
    ["large", 36.6, -8.8, "tank-east-yard"],
    ["large", -12.4, 29.2, "tank-north-lane"],
    ["large", 18.8, -38.6, "tank-south-lane"],
    ["large", -32.5, 32.6, "tank-nw-block"],
    ["large", 34.6, 33.8, "tank-ne-block"],
  ];
  for (const [size, x, z, id] of tankSpots) {
    const radius = size === "large" ? 0.82 : 0.34;
    const height = size === "large" ? 1.85 : 0.95;
    tanks.push({ id, size, x, z, radius, height });
    pushBox(colliders, x, height / 2, z, radius * 2, height, radius * 2);
    cover.push({ x: x + radius + 1.1, z });
  }

  batch.finish(group);
  return { vehicles, buildings, fences, tanks, gaps };
}
