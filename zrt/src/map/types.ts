/** Plain-data description of the generated city. No three.js here: the sim and the node tests import it directly. */

export interface Box {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  y0: number;
  y1: number;
  /** Door id when this collider is a door leaf (solid only while the door is shut), else -1. */
  door: number;
  building: number;
}

/** Walkable surface. Flat when yLo === yHi; a ramp otherwise: height runs linearly along `ax` (0 = x, 1 = z) from yLo at the min coordinate to yHi at the max. */
export interface Surface {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  yLo: number;
  yHi: number;
  ax: 0 | 1;
  building: number;
}

export interface Car {
  x: number;
  z: number;
  /** Heading: the car's long axis points along (sin yaw, cos yaw). */
  yaw: number;
  color: number;
  /** True for kerb-parked cars, false for ones abandoned in the road. */
  parked: boolean;
}

export interface Door {
  id: number;
  x: number;
  z: number;
  /** Floor height the door stands on. */
  y: number;
  /** World axis the wall (and so the door leaf) runs along: 0 = x, 1 = z. */
  axis: 0 | 1;
  w: number;
  building: number;
  level: number;
  front: boolean;
  /** 0 closed .. 1 open (animated). */
  openT: number;
  openTarget: number;
  lastUse: number;
  /** Barricade hit points; > 0 means barricaded. */
  barricadeHp: number;
  barricadeProgress: number;
  /** Civilian-closed door: weak, only zombies must bash it. */
  shutHp: number;
  nodeA: number;
  nodeB: number;
}

export type RoomType =
  | "lobby"
  | "corridor"
  | "stairwell"
  | "toilet"
  | "apartment"
  | "office"
  | "shop"
  | "backroom"
  | "storage"
  | "boiler"
  | "roof";

export interface Room {
  id: number;
  building: number;
  level: number;
  type: RoomType;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  y: number;
  node: number;
}

export interface RenderBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  z0: number;
  z1: number;
  color: number;
}

export type BuildingType = "apartment" | "office" | "shop";

export interface Building {
  id: number;
  type: BuildingType;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  size: number;
  facing: 0 | 1 | 2 | 3;
  /** Above-ground floors; the roof sits at level `floors`. */
  floors: number;
  basement: boolean;
  /** Lowest level index (-1 with a basement, else 0). */
  minLevel: number;
  levelHeight: number;
  frontDoor: number;
  /** Nav node just outside the front door. */
  frontNode: number;
  /** Roof-side node outside the rooftop stair door. */
  roofNode: number;
  /** Stair landing node at the shaft door, per level (index = level - minLevel). */
  stairNodes: number[];
  /** World rect of the stair shaft. */
  shaft: { x0: number; x1: number; z0: number; z1: number };
  /** Where a rope drop lands on the roof (open roof beside the penthouse door). */
  ropePoint: { x: number; z: number };
  render: { ext: RenderBox[]; plain: RenderBox[]; inner: RenderBox[] };
  doorIds: number[];
}

export type BlockKind = "buildings" | "plaza" | "park";

export interface Block {
  kind: BlockKind;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface NavData {
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  /** 0 outdoor, 1 room centre (destination), 2 passage, 3 roof. */
  flag: Uint8Array;
  building: Int16Array;
  level: Int8Array;
  /** Outdoor lane: 0 other, 1 road centre-line lattice (fleeing only), 2 footpath (where calm civilians walk). */
  lane: Uint8Array;
  /** Flat adjacency per node: [to, door, cost, to, door, cost, ...]. */
  adj: number[][];
  count: number;
}

export interface MapData {
  size: number;
  walls: Box[];
  surfaces: Surface[];
  doors: Door[];
  rooms: Room[];
  buildings: Building[];
  blocks: Block[];
  trees: { x: number; z: number }[];
  props: { x: number; z: number; w: number; d: number; h: number; color: number }[];
  nav: NavData;
  streetCenters: number[];
  playerSpawn: { x: number; z: number };
  /** Ammo crates: in rooms of roughly every fourth building, plus a few outside (walk over one to refill every weapon). */
  ammoCrates: { x: number; y: number; z: number; building: number; indoor: boolean; room: number }[];
  /** Solid street cars (also present in `walls` as colliders). */
  cars: Car[];
  /** Footprints where there is no terrain at y=0 (basement stairwell holes). */
  basementFootprints: { x0: number; x1: number; z0: number; z1: number }[];
}
