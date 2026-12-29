import type { Difficulty, DifficultyParams, UpgradeDef, WeaponDef, WeaponId } from "./types";

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  rifle: {
    id: "rifle",
    name: "Service Rifle",
    damage: 18,
    pellets: 1,
    rpm: 420,
    mag: 30,
    reserve: 150,
    maxReserve: 300,
    spread: 0.018,
    range: 78,
    reload: 1.7,
    automatic: true,
    burst: 0,
    projectile: false,
    splash: 0,
    unlockCost: 0,
    shop: true,
  },
  carbine: {
    id: "carbine",
    name: "Tactical Carbine",
    damage: 16,
    pellets: 1,
    rpm: 640,
    mag: 32,
    reserve: 150,
    maxReserve: 300,
    spread: 0.022,
    range: 70,
    reload: 1.55,
    automatic: true,
    burst: 0,
    projectile: false,
    splash: 0,
    unlockCost: 200,
    shop: true,
  },
  shotgun: {
    id: "shotgun",
    name: "Combat Shotgun",
    damage: 11,
    pellets: 8,
    rpm: 72,
    mag: 6,
    reserve: 50,
    maxReserve: 100,
    spread: 0.11,
    range: 22,
    reload: 2.1,
    automatic: false,
    burst: 0,
    projectile: false,
    splash: 0,
    unlockCost: 400,
    shop: true,
  },
  burst: {
    id: "burst",
    name: "Burst Assault Rifle",
    damage: 20,
    pellets: 1,
    rpm: 520,
    mag: 30,
    reserve: 150,
    maxReserve: 300,
    spread: 0.014,
    range: 82,
    reload: 1.65,
    automatic: false,
    burst: 3,
    projectile: false,
    splash: 0,
    unlockCost: 700,
    shop: true,
  },
  lmg: {
    id: "lmg",
    name: "Heavy LMG",
    damage: 15,
    pellets: 1,
    rpm: 780,
    mag: 80,
    reserve: 150,
    maxReserve: 300,
    spread: 0.038,
    range: 74,
    reload: 2.6,
    automatic: true,
    burst: 0,
    projectile: false,
    splash: 0,
    unlockCost: 1100,
    shop: true,
  },
  // Streak reward only (never in the shop): one 300-round belt, no reload, no reserve.
  minigun: {
    id: "minigun",
    name: "Minigun",
    damage: 30,
    pellets: 1,
    rpm: 1000,
    mag: 300,
    reserve: 0,
    maxReserve: 0,
    spread: 0.035,
    range: 70,
    reload: 0,
    automatic: true,
    burst: 0,
    projectile: false,
    splash: 0,
    unlockCost: 0,
    shop: false,
  },
  sniper: {
    id: "sniper",
    name: "Marksman Rifle",
    damage: 88,
    pellets: 1,
    rpm: 42,
    mag: 5,
    reserve: 20,
    maxReserve: 40,
    spread: 0.002,
    range: 120,
    reload: 2.2,
    automatic: false,
    burst: 0,
    projectile: false,
    splash: 0,
    unlockCost: 0,
    shop: false,
  },
  rocket: {
    id: "rocket",
    name: "Rocket Launcher",
    damage: 92,
    pellets: 1,
    rpm: 36,
    mag: 1,
    reserve: 4,
    maxReserve: 8,
    spread: 0.004,
    range: 90,
    reload: 2.4,
    automatic: false,
    burst: 0,
    projectile: true,
    splash: 5.5,
    unlockCost: 0,
    shop: false,
  },
  sidearm: {
    id: "sidearm",
    name: "Service Pistol",
    damage: 22,
    pellets: 1,
    rpm: 280,
    mag: 12,
    reserve: 30,
    maxReserve: 100,
    spread: 0.02,
    range: 42,
    reload: 1.2,
    automatic: false,
    burst: 0,
    projectile: false,
    splash: 0,
    unlockCost: 0,
    shop: false,
  },
};

export const SHOP_WEAPONS: WeaponId[] = ["rifle", "carbine", "shotgun", "burst", "lmg"];

export const UPGRADES: UpgradeDef[] = [
  { id: "health", name: "Max Health", blurb: "+12 HP per rank", max: 5, costs: [100, 200, 350, 550, 800] },
  { id: "shield", name: "Max Shield", blurb: "+10 shield capacity", max: 5, costs: [100, 200, 350, 550, 800] },
  { id: "speed", name: "Move Speed", blurb: "+4% movement", max: 5, costs: [90, 180, 300, 480, 700] },
  { id: "capture", name: "Capture Speed", blurb: "+8% capture rate", max: 5, costs: [110, 220, 380, 580, 850] },
  { id: "spawn", name: "Bot Support", blurb: "Faster Blue soldiers", max: 5, costs: [125, 250, 425, 650, 950] },
  { id: "coins", name: "Coin Multiplier", blurb: "+10% coins and +10 match coin cap per level (50 at level 0, 100 at level 5)", max: 5, costs: [150, 300, 500, 750, 1050] },
];

export const DIFFICULTY_KEY = "urban-front-difficulty";

export const DIFFICULTY: Record<Difficulty, DifficultyParams> = {
  easy: { reaction: 0.75, spread: 1.9, fireDelay: 1.35, coverChance: 0.4, nadeInterval: 2.2, nadeChance: 0.35, capture: 0.88, teamwork: 0 },
  // Normal Red tracks a little tighter and fires a touch faster than the Blue baseline (DIFFICULTY_BASE).
  normal: { reaction: 0, spread: 0.85, fireDelay: 0.94, coverChance: 1, nadeInterval: 0.9, nadeChance: 1, capture: 1, teamwork: 1 },
  hard: { reaction: 0.25, spread: 0.55, fireDelay: 0.85, coverChance: 1, nadeInterval: 0.6, nadeChance: 1, capture: 1.12, teamwork: 1.6 },
};

/** Unscaled behaviour used for Blue units, the player's own shots and spectator modes. */
export const DIFFICULTY_BASE: DifficultyParams = { reaction: 0, spread: 1, fireDelay: 1, coverChance: 1, nadeInterval: 1, nadeChance: 1, capture: 1, teamwork: 0 };

export function isDifficulty(v: unknown): v is Difficulty {
  return v === "easy" || v === "normal" || v === "hard";
}

export function loadDifficulty(): Difficulty {
  try {
    const v = localStorage.getItem(DIFFICULTY_KEY);
    if (isDifficulty(v)) return v;
  } catch {
    /* storage unavailable */
  }
  return "normal";
}

/** Aim sensitivity multiplier: right stick, draggable FIRE and mouse look. Saved in localStorage. */
export const SENS_KEY = "urban-front-sens";
export const SENS_MIN = 0.3;
export const SENS_MAX = 2.0;
export const SENS_DEFAULT = 0.85;

export function clampSens(v: number): number {
  return Number.isFinite(v) ? Math.max(SENS_MIN, Math.min(SENS_MAX, Math.round(v * 20) / 20)) : SENS_DEFAULT;
}

export function loadSensitivity(): number {
  try {
    const raw = localStorage.getItem(SENS_KEY);
    if (raw !== null) return clampSens(Number(raw));
  } catch {
    /* storage unavailable */
  }
  return SENS_DEFAULT;
}

export function saveSensitivity(v: number): number {
  const s = clampSens(v);
  try {
    localStorage.setItem(SENS_KEY, String(s));
  } catch {
    /* storage unavailable */
  }
  return s;
}

export const PICKUP_LABEL: Record<string, string> = {
  shotgun: "Combat Shotgun",
  rocket: "Rocket Launcher",
  lmg: "Heavy LMG",
  sniper: "Marksman Rifle",
  shield: "Shield Cell",
  medkit: "Medkit",
  grenade: "Grenades",
};
