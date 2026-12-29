export type Faction = "blue" | "red" | "neutral";
export type WeaponId =
  | "rifle"
  | "carbine"
  | "shotgun"
  | "burst"
  | "lmg"
  | "sniper"
  | "rocket"
  | "sidearm"
  | "minigun";

export type PickupKind = "shotgun" | "rocket" | "lmg" | "sniper" | "shield" | "medkit" | "grenade";
export type UpgradeId = "health" | "shield" | "speed" | "capture" | "spawn" | "coins";

export interface WeaponDef {
  id: WeaponId;
  name: string;
  damage: number;
  pellets: number;
  rpm: number;
  mag: number;
  reserve: number;
  spread: number;
  range: number;
  reload: number;
  maxReserve: number;
  automatic: boolean;
  burst: number;
  projectile: boolean;
  splash: number;
  unlockCost: number;
  shop: boolean;
}

export interface UpgradeDef {
  id: UpgradeId;
  name: string;
  blurb: string;
  max: number;
  costs: number[];
}

export interface SaveData {
  coins: number;
  unlocked: WeaponId[];
  loadout: WeaponId;
  upgrades: Record<UpgradeId, number>;
  muted: boolean;
  autoFire: boolean;
}

export interface AABB {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
  /** Part of a walkable staircase: never a mantle/CLIMB target. */
  stair?: boolean;
  /**
   * A whole staircase flight as one sloped collider. The walkable top rises along the run axis from the
   * low end (`yLow`) toward `yRaw`, capped at `maxY`, passing through the middle of each visible step.
   */
  ramp?: { alongX: boolean; lowAtMin: boolean; yLow: number; yRaw: number };
}

export interface BaseDef {
  id: string;
  name: string;
  x: number;
  z: number;
  radius: number;
  home: Faction | null;
  /** Capture-platform height for elevated bases (crane tops). Defaults to the ground height. */
  y?: number;
  /** "none": the map builds this base's structure itself (crane tops). Default is the standard ground fort. */
  fort?: "standard" | "none";
}

export interface PickupDef {
  id: string;
  kind: PickupKind;
  x: number;
  z: number;
  y?: number;
}

export interface LadderDef {
  id: string;
  x: number;
  z: number;
  nx: number;
  nz: number;
  bottom: number;
  top: number;
  roofX: number;
  roofZ: number;
}

export interface CoverPoint {
  x: number;
  z: number;
}

export interface Waypoint {
  x: number;
  z: number;
}

export type Difficulty = "easy" | "normal" | "hard";

/** Tuning for the enemy (Red) bots and commander. `normal` reproduces the pre-difficulty behaviour. */
export interface DifficultyParams {
  /** Seconds an AI waits after first lining up a target before its first shot (randomised 50-100%). */
  reaction: number;
  /** Multiplier on the AI's aim spread. */
  spread: number;
  /** Multiplier on the delay between AI shots. */
  fireDelay: number;
  /** Chance an AI looks for cover when it meets a new threat; otherwise it fights in the open. */
  coverChance: number;
  /** Multiplier on the AI's grenade think interval (larger = fewer throws). */
  nadeInterval: number;
  /** Chance a grenade opportunity is actually taken. */
  nadeChance: number;
  /** Multiplier on AI move speed (capture pressure). */
  capture: number;
  /** Squad coordination: 0 = solo bots (Easy), 1 = rally/escort/flank/turret watch (Normal), >1 = more of it (Hard). */
  teamwork: number;
}
