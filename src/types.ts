export type Faction = "blue" | "red" | "neutral";
export type WeaponId =
  | "rifle"
  | "carbine"
  | "shotgun"
  | "burst"
  | "lmg"
  | "sniper"
  | "rocket"
  | "sidearm";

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
