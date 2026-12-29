import type * as THREE from "three";
import { MeshBatch } from "./batch";
import { tagStairs } from "./collision";
import type { AABB, BaseDef, CoverPoint, Waypoint } from "./types";

export interface TurretAnchor {
  id: string;
  baseId: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface FortAnchor {
  baseId: string;
  x: number;
  z: number;
  halfX: number;
  halfZ: number;
  baseY: number;
  gates: Array<{ x: number; z: number; ix: number; iz: number; ox: number; oz: number }>;
  corners: Array<{ x: number; y: number; z: number; stairX: number; stairZ: number; deckX: number; deckZ: number }>;
}

export interface StationAnchor {
  id: string;
  kind: "resupply" | "medic";
  baseId: string;
  x: number;
  y: number;
  z: number;
}

export interface MortarAnchor {
  id: string;
  baseId: string;
  faction: "blue" | "red";
  x: number;
  y: number;
  z: number;
}

/** Mortar pit center, relative to the HQ center (negated for Red). */
const MORTAR_OFFSET = { x: 4.5, z: -3.3 };
/** Half-size of the sandbag ring. */
const MORTAR_RING = 1.15;

export interface FortBuild {
  forts: FortAnchor[];
  turrets: TurretAnchor[];
  stations: StationAnchor[];
  mortars: MortarAnchor[];
  waypoints: Waypoint[];
}

interface FortSpec {
  baseId: string;
  halfX: number;
  halfZ: number;
  gate: number;
  sides: Array<"n" | "s" | "e" | "w">;
}

const WALL_H = 1.32;
const WALL_T = 0.52;
const PLAT = 2.36;
const PLAT_H = 2.24;
const STEP_COUNT = 6;
const STEP_DEPTH = 0.4;
const STEP_WIDTH = 1.22;
const CONCRETE = 0x8a8478;
const CONCRETE_DARK = 0x6f6a60;
const SANDBAG = 0xb7a27a;
const DECK = 0x5c656c;
const CRATE = 0x6b5a3e;

/** Home-base footprint: slightly larger, and carries the mortar pit on maps that have mortars. */
const HQ_FORT = { halfX: 7.8, halfZ: 6.9, gate: 4.0 };
/**
 * THE standardised capturable ground-base fort. Every non-HQ ground base on every map uses exactly this
 * footprint and layout: four flush-stair corner towers with chest-height manned-only turrets, sandbag
 * cover, a Resupply station and a hold-to-heal Medic station.
 */
export const STANDARD_FORT = { halfX: 6.5, halfZ: 6.5, gate: 3.8 };
const STATION_SPOT = { hq: { x: 5.55, z: 3.15 }, standard: { x: 4.25, z: 3.15 } };

export interface FortOptions {
  /** Build the manned mortar pit inside each HQ fort. */
  mortars: boolean;
}

function specFor(base: BaseDef): FortSpec {
  const size = base.id.endsWith("hq") ? HQ_FORT : STANDARD_FORT;
  return { baseId: base.id, ...size, sides: ["n", "s", "e", "w"] };
}

function addSolid(
  batch: MeshBatch,
  colliders: AABB[],
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  color: number,
): void {
  batch.box(x, y, z, w, h, d, color);
  colliders.push({
    minX: x - w / 2,
    maxX: x + w / 2,
    minZ: z - d / 2,
    maxZ: z + d / 2,
    minY: y - h / 2,
    maxY: y + h / 2,
  });
}

function sidePoint(spec: FortSpec, base: BaseDef, side: "n" | "s" | "e" | "w", along: number, outward: number): { x: number; z: number } {
  if (side === "n") return { x: base.x + along, z: base.z + spec.halfZ + outward };
  if (side === "s") return { x: base.x + along, z: base.z - spec.halfZ - outward };
  if (side === "e") return { x: base.x + spec.halfX + outward, z: base.z + along };
  return { x: base.x - spec.halfX - outward, z: base.z + along };
}

export function addForts(
  group: THREE.Group,
  colliders: AABB[],
  cover: CoverPoint[],
  bases: BaseDef[],
  groundHeight: (x: number, z: number) => number,
  options: FortOptions = { mortars: true },
): FortBuild {
  const batch = new MeshBatch();
  const forts: FortAnchor[] = [];
  const turrets: TurretAnchor[] = [];
  const stations: StationAnchor[] = [];
  const mortars: MortarAnchor[] = [];
  const waypoints: Waypoint[] = [];

  for (const base of bases) {
    if (base.fort === "none") continue;
    const spec = specFor(base);
    const baseY = groundHeight(base.x, base.z);
    const gates: FortAnchor["gates"] = [];
    const corners: FortAnchor["corners"] = [];

    for (const side of ["n", "s", "e", "w"] as Array<"n" | "s" | "e" | "w">) {
      const horizontal = side === "n" || side === "s";
      const span = horizontal ? spec.halfX : spec.halfZ;
      const gated = spec.sides.includes(side);
      if (!gated) {
        const wallSpan = Math.max(1.2, span * 2 - PLAT);
        const p = sidePoint(spec, base, side, 0, 0);
        const w = horizontal ? wallSpan : WALL_T;
        const d = horizontal ? WALL_T : wallSpan;
        addSolid(batch, colliders, p.x, baseY + WALL_H / 2, p.z, w, WALL_H, d, CONCRETE);
        batch.box(p.x, baseY + WALL_H + 0.06, p.z, w + 0.08, 0.12, d + 0.08, CONCRETE_DARK);
        continue;
      }
      const gap = spec.gate / 2;
      const inner = PLAT * 0.52;
      const seg = Math.max(0.7, span - gap - inner);
      const mid = gap + seg / 2;
      for (const sign of [-1, 1]) {
        const along = sign * mid;
        const p = sidePoint(spec, base, side, along, 0);
        const w = horizontal ? seg : WALL_T;
        const d = horizontal ? WALL_T : seg;
        addSolid(batch, colliders, p.x, baseY + WALL_H / 2, p.z, w, WALL_H, d, CONCRETE);
        batch.box(p.x, baseY + WALL_H + 0.06, p.z, w + 0.08, 0.12, d + 0.08, CONCRETE_DARK);
      }
      const gate = sidePoint(spec, base, side, 0, 0);
      const outsideDist = spec.baseId.endsWith("hq") && ((spec.baseId === "blue-hq" && side === "s") || (spec.baseId === "red-hq" && side === "n")) ? 1.15 : 2.3;
      const outside =
        side === "n" ? { x: gate.x, z: gate.z + outsideDist }
        : side === "s" ? { x: gate.x, z: gate.z - outsideDist }
        : side === "e" ? { x: gate.x + outsideDist, z: gate.z }
        : { x: gate.x - outsideDist, z: gate.z };
      const inside =
        side === "n" ? { x: gate.x, z: gate.z - 2.1 }
        : side === "s" ? { x: gate.x, z: gate.z + 2.1 }
        : side === "e" ? { x: gate.x - 2.1, z: gate.z }
        : { x: gate.x + 2.1, z: gate.z };
      gates.push({ x: gate.x, z: gate.z, ix: inside.x, iz: inside.z, ox: outside.x, oz: outside.z });
      waypoints.push({ x: outside.x, z: outside.z }, { x: gate.x, z: gate.z }, { x: inside.x, z: inside.z });
      const postA = sidePoint(spec, base, side, gap + 0.18, 0);
      const postB = sidePoint(spec, base, side, -(gap + 0.18), 0);
      addSolid(batch, colliders, postA.x, baseY + 1.05, postA.z, 0.38, 2.1, 0.38, CONCRETE_DARK);
      addSolid(batch, colliders, postB.x, baseY + 1.05, postB.z, 0.38, 2.1, 0.38, CONCRETE_DARK);
    }

    const cornerSigns: Array<[number, number]> = [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ];
    cornerSigns.forEach(([sx, sz], index) => {
      const cx = base.x + sx * (spec.halfX - PLAT / 2);
      const cz = base.z + sz * (spec.halfZ - PLAT / 2);
      const top = baseY + PLAT_H;
      addSolid(batch, colliders, cx, baseY + PLAT_H / 2, cz, PLAT, PLAT_H, PLAT, DECK);

      const outerX = cx + sx * (PLAT / 2 - 0.12);
      const outerZ = cz + sz * (PLAT / 2 - 0.12);
      addSolid(batch, colliders, outerX, top + 0.38, cz, 0.22, 0.76, PLAT - 0.1, CONCRETE);
      addSolid(batch, colliders, cx, top + 0.38, outerZ, PLAT - 0.1, 0.76, 0.22, CONCRETE);

      const alongZ = spec.halfZ - PLAT >= spec.halfX - PLAT;
      const rise = PLAT_H / STEP_COUNT;
      const edge = alongZ ? cz - sz * (PLAT / 2) : cx - sx * (PLAT / 2);
      const inward = alongZ ? -sz : -sx;
      const stairFrom = colliders.length;
      for (let i = 0; i < STEP_COUNT; i++) {
        const h = rise * (i + 1);
        const dist = (STEP_COUNT - 1 - i) * STEP_DEPTH + STEP_DEPTH / 2;
        const along = edge + inward * dist;
        const stepX = alongZ ? cx : along;
        const stepZ = alongZ ? along : cz;
        const w = alongZ ? STEP_WIDTH : STEP_DEPTH;
        const d = alongZ ? STEP_DEPTH : STEP_WIDTH;
        addSolid(batch, colliders, stepX, baseY + h / 2, stepZ, w, h, d, CONCRETE_DARK);
      }
      tagStairs(colliders, stairFrom);
      const footDist = STEP_COUNT * STEP_DEPTH + 0.55;
      const deckDist = 0.55;
      const stairX = alongZ ? cx : edge + inward * footDist;
      const stairZ = alongZ ? edge + inward * footDist : cz;
      const deckX = alongZ ? cx : edge - inward * deckDist;
      const deckZ = alongZ ? edge - inward * deckDist : cz;

      const yaw = Math.atan2(sx, sz);
      turrets.push({
        id: `${base.id}-t${index}`,
        baseId: base.id,
        x: cx,
        y: top,
        z: cz,
        yaw,
      });
      corners.push({ x: cx, y: top, z: cz, stairX, stairZ, deckX, deckZ });
      cover.push({ x: cx - sx * 1.7, z: cz - sz * 1.7 });
    });

    const bags: Array<[number, number, number, number]> = [
      [base.x - 2.5, base.z - 2.3, 2.3, 0.85],
      [base.x + 2.5, base.z + 2.3, 2.3, 0.85],
      [base.x - 2.4, base.z + 2.5, 0.85, 2.2],
      [base.x + 2.4, base.z - 2.5, 0.85, 2.2],
    ];
    for (const [x, z, w, d] of bags) {
      addSolid(batch, colliders, x, baseY + 0.52, z, w, 1.04, d, SANDBAG);
      cover.push({ x: x + (w > d ? 0 : 1.25), z: z + (d > w ? 0 : 1.25) });
    }
    addSolid(batch, colliders, base.x + 2.1, baseY + 0.55, base.z + 3.35, 1.15, 1.1, 1.15, CRATE);
    addSolid(batch, colliders, base.x - 2.1, baseY + 0.55, base.z - 3.35, 1.15, 1.1, 1.15, CRATE);
    cover.push({ x: base.x + 2.1, z: base.z + 2.1 }, { x: base.x - 2.1, z: base.z - 2.1 });

    // Home bases get a player-manned mortar pit: a sandbag ring tucked into the quarter that holds no
    // stairs, station, or gate lane. Blue's sits south-east of center, Red's north-west (point mirror).
    if (options.mortars && (spec.baseId === "blue-hq" || spec.baseId === "red-hq")) {
      const sign = spec.baseId === "blue-hq" ? 1 : -1;
      const px = base.x + sign * MORTAR_OFFSET.x;
      const pz = base.z + sign * MORTAR_OFFSET.z;
      const ringY = baseY + 0.3;
      addSolid(batch, colliders, px, ringY, pz - MORTAR_RING, MORTAR_RING * 2 + 0.4, 0.6, 0.4, SANDBAG);
      addSolid(batch, colliders, px, ringY, pz + MORTAR_RING, MORTAR_RING * 2 + 0.4, 0.6, 0.4, SANDBAG);
      addSolid(batch, colliders, px - MORTAR_RING, ringY, pz, 0.4, 0.6, MORTAR_RING * 2 - 0.4, SANDBAG);
      addSolid(batch, colliders, px + MORTAR_RING, ringY, pz, 0.4, 0.6, MORTAR_RING * 2 - 0.4, SANDBAG);
      batch.box(px, baseY + 0.04, pz, MORTAR_RING * 2 - 0.4, 0.08, MORTAR_RING * 2 - 0.4, 0x3a4046);
      mortars.push({ id: `${base.id}-mortar`, baseId: base.id, faction: sign === 1 ? "blue" : "red", x: px, y: baseY, z: pz });
    }

    const spot = base.id.endsWith("hq") ? STATION_SPOT.hq : STATION_SPOT.standard;
    const placed: Array<["resupply" | "medic", number, number]> = [
      ["resupply", base.x - spot.x, base.z - spot.z],
      ["medic", base.x + spot.x, base.z + spot.z],
    ];
    for (const [kind, x, z] of placed) {
      const w = kind === "resupply" ? 0.96 : 0.82;
      const d = kind === "resupply" ? 0.66 : 0.46;
      const h = kind === "resupply" ? 0.7 : 1.12;
      colliders.push({
        minX: x - w / 2,
        maxX: x + w / 2,
        minZ: z - d / 2,
        maxZ: z + d / 2,
        minY: baseY,
        maxY: baseY + h,
      });
      stations.push({ id: `${base.id}-${kind}`, kind, baseId: base.id, x, y: baseY, z });
    }

    waypoints.push({ x: base.x, z: base.z });
    forts.push({
      baseId: base.id,
      x: base.x,
      z: base.z,
      halfX: spec.halfX,
      halfZ: spec.halfZ,
      baseY,
      gates,
      corners,
    });
  }

  batch.finish(group);
  return { forts, turrets, stations, mortars, waypoints };
}
