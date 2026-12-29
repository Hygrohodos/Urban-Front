import type { WeaponId } from "./types";

/**
 * Procedural weapon designs: a list of boxes with the barrel along +z and the origin at the receiver.
 * Parts tagged "mag" (magazine / drum / warhead) and "pump" (pump, bolt) animate during a reload.
 * Used for both the 3rd-person soldier gun and the first-person viewmodel.
 */
export type GunTag = "mag" | "pump" | "spin";
export interface GunPart {
  w: number;
  h: number;
  d: number;
  c: number;
  x: number;
  y: number;
  z: number;
  tag?: GunTag;
}
export interface GunSpec {
  parts: GunPart[];
  /** Muzzle distance along +z. */
  muzzle: number;
  /** Height of the sight line above the receiver centre (used to line up ADS). */
  sight: number;
  /** Where the support hand grips, along +z. */
  hand: number;
}

const GUNMETAL = 0x1a1f24;
const MATTE = 0x2a3036;
const BLACK = 0x101417;
const POLYMER = 0x23282c;
const WOOD = 0x6a4a2e;
const OLIVE = 0x4a5240;
const BRASS = 0xd8d0b0;
const gp = (w: number, h: number, d: number, c: number, x: number, y: number, z: number, tag?: GunTag): GunPart => ({ w, h, d, c, x, y, z, tag });

const GUNS: Record<WeaponId, GunSpec> = {
  // Service rifle: wood furniture, gas tube, curved banana magazine.
  rifle: {
    muzzle: 0.86,
    sight: 0.07,
    hand: 0.45,
    parts: [
      gp(0.08, 0.1, 0.34, GUNMETAL, 0, 0, 0.1),
      gp(0.075, 0.08, 0.28, WOOD, 0, -0.005, 0.4),
      gp(0.03, 0.03, 0.3, BLACK, 0, 0.01, 0.7),
      gp(0.03, 0.025, 0.3, MATTE, 0, 0.06, 0.45),
      gp(0.02, 0.05, 0.02, BLACK, 0, 0.05, 0.82),
      gp(0.06, 0.14, 0.08, BLACK, 0, -0.13, 0.2, "mag"),
      gp(0.06, 0.1, 0.08, BLACK, 0, -0.24, 0.25, "mag"),
      gp(0.07, 0.12, 0.24, WOOD, 0, -0.02, -0.2),
      gp(0.06, 0.12, 0.06, POLYMER, 0, -0.1, -0.02),
    ],
  },
  // Carbine: short rail handguard, straight stick magazine, red dot, collapsed stock.
  carbine: {
    muzzle: 0.68,
    sight: 0.1,
    hand: 0.38,
    parts: [
      gp(0.07, 0.1, 0.3, GUNMETAL, 0, 0, 0.08),
      gp(0.075, 0.08, 0.22, MATTE, 0, 0, 0.36),
      gp(0.028, 0.028, 0.2, BLACK, 0, 0.01, 0.58),
      gp(0.055, 0.2, 0.07, POLYMER, 0, -0.17, 0.14, "mag"),
      gp(0.05, 0.06, 0.1, BLACK, 0, 0.08, 0.12),
      gp(0.04, 0.04, 0.012, 0xff3030, 0, 0.082, 0.18),
      gp(0.05, 0.09, 0.2, POLYMER, 0, -0.01, -0.18),
      gp(0.03, 0.03, 0.14, MATTE, 0, 0.02, -0.12),
      gp(0.055, 0.11, 0.06, POLYMER, 0, -0.1, -0.02),
    ],
  },
  // Combat shotgun: barrel over a magazine tube (twin tubes), wooden pump and stock.
  shotgun: {
    muzzle: 0.83,
    sight: 0.05,
    hand: 0.4,
    parts: [
      gp(0.075, 0.1, 0.3, GUNMETAL, 0, 0, 0.08),
      gp(0.04, 0.04, 0.55, BLACK, 0, 0.02, 0.55),
      gp(0.035, 0.035, 0.5, MATTE, 0, -0.035, 0.52),
      gp(0.07, 0.07, 0.2, WOOD, 0, -0.035, 0.4, "pump"),
      gp(0.015, 0.03, 0.015, BRASS, 0, 0.055, 0.82),
      gp(0.07, 0.14, 0.28, WOOD, 0, -0.03, -0.2),
      gp(0.06, 0.1, 0.06, WOOD, 0, -0.09, -0.02),
    ],
  },
  // Burst rifle: compact bullpup with a carry-handle sight and the magazine behind the grip.
  burst: {
    muzzle: 0.64,
    sight: 0.12,
    hand: 0.3,
    parts: [
      gp(0.09, 0.13, 0.6, MATTE, 0, 0, 0.05),
      gp(0.04, 0.08, 0.2, BLACK, 0, 0.1, 0),
      gp(0.03, 0.03, 0.25, BLACK, 0, 0.01, 0.5),
      gp(0.06, 0.18, 0.08, BLACK, 0, -0.14, -0.1, "mag"),
      gp(0.05, 0.1, 0.05, POLYMER, 0, -0.09, 0.3),
      gp(0.08, 0.12, 0.1, POLYMER, 0, -0.01, -0.28),
    ],
  },
  // LMG: long barrel in a shroud, carry handle, bipod and a big box magazine.
  lmg: {
    muzzle: 1.0,
    sight: 0.09,
    hand: 0.5,
    parts: [
      gp(0.09, 0.12, 0.4, GUNMETAL, 0, 0, 0.1),
      gp(0.09, 0.09, 0.4, MATTE, 0, 0, 0.5),
      gp(0.035, 0.035, 0.3, BLACK, 0, 0.01, 0.85),
      gp(0.12, 0.16, 0.16, 0x3a4030, 0, -0.14, 0.1, "mag"),
      gp(0.03, 0.07, 0.3, BLACK, 0, 0.1, 0.35),
      gp(0.02, 0.2, 0.02, BLACK, -0.05, -0.12, 0.7),
      gp(0.02, 0.2, 0.02, BLACK, 0.05, -0.12, 0.7),
      gp(0.08, 0.14, 0.26, POLYMER, 0, -0.02, -0.22),
      gp(0.06, 0.12, 0.06, POLYMER, 0, -0.1, -0.02),
    ],
  },
  // Sniper rifle: long barrel with muzzle brake, mounted telescopic scope, bolt handle, bipod.
  sniper: {
    muzzle: 1.2,
    sight: 0.16,
    hand: 0.5,
    parts: [
      gp(0.07, 0.1, 0.4, GUNMETAL, 0, 0, 0.1),
      gp(0.032, 0.032, 0.75, BLACK, 0, 0.015, 0.75),
      gp(0.05, 0.05, 0.1, BLACK, 0, 0.015, 1.15),
      gp(0.06, 0.06, 0.42, BLACK, 0, 0.12, 0.15),
      gp(0.07, 0.07, 0.04, 0x0c0e10, 0, 0.12, 0.38),
      gp(0.07, 0.07, 0.04, 0x0c0e10, 0, 0.12, -0.07),
      gp(0.03, 0.04, 0.03, MATTE, 0, 0.07, 0.0),
      gp(0.03, 0.04, 0.03, MATTE, 0, 0.07, 0.3),
      gp(0.02, 0.18, 0.02, BLACK, -0.05, -0.1, 0.75),
      gp(0.02, 0.18, 0.02, BLACK, 0.05, -0.1, 0.75),
      gp(0.1, 0.03, 0.03, GUNMETAL, 0.07, 0.02, 0.05, "pump"),
      gp(0.05, 0.1, 0.08, BLACK, 0, -0.09, 0.15, "mag"),
      gp(0.07, 0.14, 0.32, WOOD, 0, -0.03, -0.25),
      gp(0.06, 0.05, 0.14, WOOD, 0, 0.05, -0.3),
    ],
  },
  // Rocket launcher: wide tube, warhead and grips, flared rear exhaust.
  rocket: {
    muzzle: 1.0,
    sight: 0.13,
    hand: 0.45,
    parts: [
      gp(0.16, 0.16, 0.9, OLIVE, 0, 0.03, 0.3),
      gp(0.22, 0.22, 0.18, 0x7a6a2a, 0, 0.03, 0.82, "mag"),
      gp(0.12, 0.12, 0.1, 0x7a6a2a, 0, 0.03, 0.95, "mag"),
      gp(0.22, 0.22, 0.1, BLACK, 0, 0.03, -0.2),
      gp(0.14, 0.14, 0.1, MATTE, 0, 0.03, -0.3),
      gp(0.06, 0.14, 0.06, POLYMER, 0, -0.1, 0.1),
      gp(0.06, 0.12, 0.06, POLYMER, 0, -0.1, 0.45),
      gp(0.03, 0.08, 0.1, BLACK, 0, 0.14, 0.3),
    ],
  },
  // Minigun (streak reward): rotating six-barrel cluster ("spin"), ammo box, carry handle, grip.
  minigun: {
    muzzle: 0.95,
    sight: 0.14,
    hand: 0.3,
    parts: [
      gp(0.16, 0.16, 0.34, MATTE, 0, 0, 0.05),
      gp(0.2, 0.2, 0.08, GUNMETAL, 0, 0, 0.3),
      gp(0.05, 0.05, 0.62, GUNMETAL, 0.06, 0.06, 0.64, "spin"),
      gp(0.05, 0.05, 0.62, GUNMETAL, -0.06, 0.06, 0.64, "spin"),
      gp(0.05, 0.05, 0.62, GUNMETAL, 0.09, -0.01, 0.64, "spin"),
      gp(0.05, 0.05, 0.62, GUNMETAL, -0.09, -0.01, 0.64, "spin"),
      gp(0.05, 0.05, 0.62, GUNMETAL, 0.06, -0.08, 0.64, "spin"),
      gp(0.05, 0.05, 0.62, GUNMETAL, -0.06, -0.08, 0.64, "spin"),
      gp(0.24, 0.24, 0.05, BLACK, 0, 0, 0.93, "spin"),
      gp(0.14, 0.2, 0.24, OLIVE, 0.17, -0.06, -0.02),
      gp(0.03, 0.03, 0.03, BRASS, 0.17, 0.05, -0.02),
      gp(0.04, 0.08, 0.24, BLACK, 0, 0.14, 0.05),
      gp(0.2, 0.03, 0.05, BLACK, 0, 0.18, 0.05),
      gp(0.06, 0.14, 0.06, POLYMER, 0, -0.14, 0.05),
      gp(0.08, 0.12, 0.2, POLYMER, 0, -0.02, -0.26),
    ],
  },
  // Sidearm: slide over a polymer frame, short grip with the magazine in it.
  sidearm: {
    muzzle: 0.3,
    sight: 0.07,
    hand: 0.06,
    parts: [
      gp(0.05, 0.06, 0.26, GUNMETAL, 0, 0.04, 0.1),
      gp(0.05, 0.04, 0.22, POLYMER, 0, -0.01, 0.08),
      gp(0.05, 0.13, 0.07, POLYMER, 0, -0.09, -0.01),
      gp(0.04, 0.06, 0.06, BLACK, 0, -0.17, -0.01, "mag"),
      gp(0.02, 0.02, 0.06, BLACK, 0, 0.04, 0.25),
      gp(0.012, 0.02, 0.012, BRASS, 0, 0.078, 0.2),
      gp(0.02, 0.02, 0.012, BRASS, 0, 0.078, -0.02),
    ],
  },
};

export function gunSpec(id: WeaponId): GunSpec {
  return GUNS[id] ?? GUNS.rifle;
}

/** 0..1 "how far out of the gun" a magazine is at reload progress `frac` (0..1): drop, hold, seat. */
export function reloadDrop(frac: number): number {
  if (frac <= 0 || frac >= 1) return 0;
  if (frac < 0.3) return frac / 0.3;
  if (frac < 0.6) return 1;
  if (frac < 0.85) return 1 - (frac - 0.6) / 0.25;
  return 0;
}

/** Pump / bolt travel (0..1) over a reload: two cycles, finishing before the end. */
export function reloadPump(frac: number): number {
  if (frac <= 0 || frac >= 0.95) return 0;
  return Math.abs(Math.sin((frac / 0.95) * Math.PI * 2));
}
