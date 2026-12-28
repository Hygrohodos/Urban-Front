import type * as THREE from "three";
import type { AABB, CoverPoint, LadderDef, Waypoint } from "./types";
import { MeshBatch } from "./batch";
import { addHeadlights } from "./world/lights";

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

export function pushBox(colliders: AABB[], x: number, y: number, z: number, w: number, h: number, d: number): void {
  colliders.push({
    minX: x - w / 2,
    maxX: x + w / 2,
    minZ: z - d / 2,
    maxZ: z + d / 2,
    minY: y - h / 2,
    maxY: y + h / 2,
  });
}

export function addLadderMesh(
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

export function addVehicle(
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

  addHeadlights(batch, x, z, alongZ, length, width, 1);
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

export function addSmallBuilding(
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

export function addFenceRun(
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
  // Sidewalk strips hug every curb (street half-width 8) on the block side.
  for (const line of [-32, 0, 32]) {
    for (const side of [-1, 1]) {
      const c = line + side * 8.75;
      batch.box(c, 0.045, 0, 1.5, 0.05, 118, sidewalk);
      batch.box(0, 0.046, c, 118, 0.05, 1.5, sidewalk);
    }
  }

  // Vehicles park 5.2 off a street centerline, so the center lane and every fort gateway stay open,
  // and clear of every fort footprint.
  const parked: Array<[VehicleKind, number, number, boolean, number, string]> = [
    ["sedan", -5.2, -43.5, true, 0x3a4550, "sedan-west-hq"],
    ["sedan", 5.2, 43.5, true, 0x5a3030, "sedan-east-hq"],
    ["sedan", -5.2, -16, true, 0x3d4c3a, "sedan-west-south"],
    ["taxi", -5.2, 14, true, 0xc9a227, "taxi-west-mid"],
    ["bus", 5.2, 14, true, 0x2f6280, "bus-east-north"],
    ["sedan", 5.2, -16, true, 0x4a4038, "sedan-east-south"],
    ["van", -26.8, -16, true, 0x6d7380, "van-west-street"],
    ["military", -37.2, 16, true, 0x4a5538, "military-west-street"],
    ["sedan", -26.8, 48, true, 0x3c342c, "sedan-west-street-n"],
    ["cargo", 37.2, 16, true, 0x6a5340, "cargo-east-street"],
    ["bus", 26.8, -16, true, 0x355e74, "bus-east-street"],
    ["taxi", 37.2, -48, true, 0xc9a227, "taxi-east-street"],
    ["sedan", 16, -26.8, false, 0x2f3a34, "sedan-south-cross"],
    ["van", -14.8, 35.55, false, 0x4e5962, "van-north-cross"],
    ["cargo", 48, 26.8, false, 0x5c4a38, "cargo-north-cross"],
    ["sedan", -16, 5.2, false, 0x3a4550, "sedan-west-avenue"],
    ["taxi", 16, -5.2, false, 0xd4ae2e, "taxi-east-avenue"],
    ["military", -48, -37.2, false, 0x445038, "military-south-cross"],
    ["van", 48, 5.2, false, 0x616870, "van-lot-east"],
  ];
  for (const [kind, x, z, alongZ, color, id] of parked) {
    addVehicle(batch, colliders, cover, vehicles, kind, x, z, alongZ, color, id);
  }

  // Small buildings sit in the rear strip of the four corner blocks (z = +/-57.5), at least 2.5 units
  // behind the large buildings' front doors and clear of every street.
  const smalls: Array<[string, string, number, number, number, number, number, number]> = [
    ["shelter-west", "shelter", -57, -57.5, 3.6, 1.55, 2.45, 0x4e5c64],
    ["shop-sw", "shop", -51, -57.5, 5.2, 4.4, ONE_STORY_HEIGHT, 0x7a624c],
    ["kiosk-west", "kiosk", -45, -57.5, 2.2, 2.0, 2.3, 0x7d6844],
    ["guard-se", "guard", 45, -57.5, 3.6, 3.4, ONE_STORY_HEIGHT, 0x5e6758],
    ["garage-west", "garage", 51.5, -57.5, 4.3, 3.5, 2.8, 0x5a5348],
    ["kiosk-east", "kiosk", 57, -57.5, 2.3, 2.1, 2.35, 0x8a7048],
    ["garage-nw", "garage", -45, 57.5, 5.4, 4.6, ONE_STORY_HEIGHT, 0x5c564c],
    ["utility-ne", "utility", -52.5, 57.5, 4.4, 4.0, ONE_STORY_HEIGHT, 0x656058],
    ["shed-east", "shed", -57.8, 57.5, 3.1, 2.7, 2.6, 0x6a5d4c],
    ["shelter-east", "shelter", 48, 57.5, 3.6, 1.55, 2.45, 0x4e5c64],
  ];
  for (const [id, kind, x, z, w, d, h, color] of smalls) {
    addSmallBuilding(batch, colliders, ladders, cover, buildings, id, kind, x, z, w, d, h, color);
  }

  // Street fences sit on the curb side of the lanes, with walk-through gaps. They stay clear of fort gates.
  // Concrete barrier on the south edge of the plaza's west street.
  addFenceRun(batch, colliders, -20, -6.9, -12, -6.9, 1.18, "concrete");
  // Chain-link on the north edge of the plaza's east street, with a gap mid-run.
  addFenceRun(batch, colliders, 12, 6.9, 15, 6.9, 2.18, "chain");
  addFenceRun(batch, colliders, 17, 6.9, 20, 6.9, 2.18, "chain");
  // Low fences along the west and east avenue curbs.
  addFenceRun(batch, colliders, -39.2, 8.8, -39.2, 11.5, 1.08, "low");
  addFenceRun(batch, colliders, -39.2, 20.5, -39.2, 23, 1.08, "low");
  addFenceRun(batch, colliders, 39.2, -11.5, 39.2, -8.8, 1.08, "low");
  addFenceRun(batch, colliders, 39.2, -23, 39.2, -20.5, 1.08, "low");
  gaps.push({ x: 16, z: 6.9 }, { x: -39.2, z: 16 }, { x: 39.2, z: -16 });

  const low = fences;
  low.push({
    id: "low-outpost",
    kind: "low",
    x: -39.2,
    z: 10.15,
    height: 1.08,
    jumpable: true,
    approachX: -37.8,
    approachZ: 10.15,
    faceYaw: -Math.PI / 2,
    crossX: -40.6,
    crossZ: 10.15,
  });
  low.push({
    id: "chain-depot",
    kind: "chain",
    x: 13.5,
    z: 6.9,
    height: 2.18,
    jumpable: false,
    approachX: 13.5,
    approachZ: 5.4,
    faceYaw: 0,
    crossX: 13.5,
    crossZ: 8.4,
  });
  low.push({
    id: "concrete-west",
    kind: "concrete",
    x: -16,
    z: -6.9,
    height: 1.18,
    jumpable: true,
    approachX: -16,
    approachZ: -5.4,
    faceYaw: Math.PI,
    crossX: -16,
    crossZ: -8.4,
  });

  // Propane tanks stand on sidewalks beside building side faces (never in front of doors or ladders) and
  // in street lanes clear of forts. Counts are balanced between the Blue (z<0) and Red (z>0) halves.
  const tankSpots: Array<[TankAnchor["size"], number, number, string]> = [
    ["small", 12.5, 22.3, "tank-shop-sw"],
    ["small", -19.5, 22.3, "tank-guard-se"],
    ["small", 19.5, -22.3, "tank-garage-nw"],
    ["small", -12.5, -22.3, "tank-utility-ne"],
    ["small", 12.5, 53.6, "tank-kiosk-east"],
    ["small", -19.5, -53.6, "tank-kiosk-west"],
    ["small", 46.5, 22.4, "tank-alley-west"],
    ["small", -46.5, -22.4, "tank-fence-east"],
    ["small", 55.5, 9.6, "tank-garage-west"],
    ["small", -55.5, -9.6, "tank-depot-south"],
    ["small", 50.5, 41.8, "tank-shelter-west"],
    ["small", -50.5, -41.8, "tank-shelter-east"],
    ["large", -44.5, 4.5, "tank-west-yard"],
    ["large", 44.5, -4.5, "tank-east-yard"],
    ["large", -12.4, 29.2, "tank-north-lane"],
    ["large", 12.4, -33.5, "tank-south-lane"],
    ["large", -50, -28, "tank-nw-block"],
    ["large", 50, 35, "tank-ne-block"],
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
