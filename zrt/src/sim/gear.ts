/**
 * The player's weapons, ammo and grenades. Pure TypeScript.
 *
 * Weapon stats (damage, pellets, rpm, magazine, reserve, spread, range, reload time, automatic/burst) come straight
 * from Urban Front's `src/data.ts` table, so a rifle here is the same rifle as there. The fire/reload/switch rules
 * mirror Urban Front's `tryFire` / `reload` / `finishReload`.
 */
import { WEAPONS } from "../../../src/data";
import type { WeaponId } from "../../../src/types";

/** Urban Front's thrown-grenade numbers (see `throwGrenade` / `NADE_BLAST` in src/game.ts). */
export const NADE_THROW = 13.5;
export const NADE_LIFT = 5.4;
export const NADE_PITCH_LIFT = 8;
export const NADE_FUSE_MIN = 1.8;
export const NADE_FUSE_SPAN = 0.4;
/** ZRT-only buff (Urban Front's is 4.6 m): zombies within NADE_KILL_RADIUS die outright. */
export const NADE_BLAST = 8;
export const NADE_KILL_RADIUS = 5;
/** Zombie damage falls from NADE_CENTER_DAMAGE at the kill radius to NADE_EDGE_DAMAGE at the blast edge. */
export const NADE_CENTER_DAMAGE = 100;
export const NADE_EDGE_DAMAGE = 50;
export const NADE_DAMAGE = 74;
export const NADE_CAP = 3;
export const NADE_START = 3;
export const GRAVITY = 24;

/** ZRT starts every weapon with double Urban Front's reserve (rifle 30 + 300, not 30 + 150); the reserve caps double too. */
export const AMMO_MULT = 2;
/** The Service Pistol is the free secondary in every loadout, with an unlimited reserve (reloads never use it up). */
export const SIDEARM_ID: WeaponId = "sidearm";
export const isUnlimited = (id: WeaponId): boolean => id === SIDEARM_ID;
export const startReserve = (id: WeaponId): number => (isUnlimited(id) ? Infinity : WEAPONS[id].reserve * AMMO_MULT);
export const maxReserve = (id: WeaponId): number => (isUnlimited(id) ? Infinity : WEAPONS[id].maxReserve * AMMO_MULT);

/** The squad's standard loadout: Urban Front's default rifle and sidearm, plus a shotgun for the room-to-room hunt. */
export const LOADOUT: WeaponId[] = ["rifle", "shotgun", "sidearm"];

export interface WeaponSlot {
  id: WeaponId;
  mag: number;
  reserve: number;
}

export interface Gear {
  weapons: WeaponSlot[];
  slot: number;
  /** Seconds until the next shot is allowed. */
  cooldown: number;
  /** Seconds of reload left (0 = not reloading). */
  reload: number;
  /** Rounds still to come in the current burst. */
  burstLeft: number;
  burstT: number;
  grenades: number;
  /** Trigger was released since the last shot (semi-auto / burst weapons need a fresh pull). */
  trigger: boolean;
  /** Minigun barrel spin-up timer. */
  spin: number;
  /** Armory loadout held aside while the dropped minigun is equipped (Urban Front's `minigunSaved`). */
  saved: { weapons: WeaponSlot[]; slot: number } | null;
}

/** Urban Front's minigun rules (src/game.ts): 0.3 s spin-up, 60% walk speed, no crouch, one belt, no resupply. */
export const MINIGUN_SPINUP = 0.3;
export const MINIGUN_SPEED_MULT = 0.6;

export function makeGear(loadout: WeaponId[] = LOADOUT): Gear {
  // The pistol is always carried as the secondary, whatever the loadout says.
  const ids = [...loadout.filter((id) => id !== SIDEARM_ID), SIDEARM_ID];
  return {
    weapons: ids.map((id) => ({ id, mag: WEAPONS[id].mag, reserve: startReserve(id) })),
    slot: 0,
    cooldown: 0,
    reload: 0,
    burstLeft: 0,
    burstT: 0,
    grenades: NADE_START,
    trigger: false,
    spin: 0,
    saved: null,
  };
}

export function hasMinigun(g: Gear): boolean {
  return g.saved !== null;
}

/** Swap the loadout for one 300-round minigun belt; the loadout comes back via `endMinigun`. */
export function equipMinigun(g: Gear): boolean {
  if (g.saved) return false;
  g.saved = { weapons: g.weapons, slot: g.slot };
  g.weapons = [{ id: "minigun", mag: WEAPONS.minigun.mag, reserve: 0 }];
  g.slot = 0;
  g.reload = 0;
  g.burstLeft = 0;
  g.spin = 0;
  g.cooldown = Math.max(g.cooldown, 0.2);
  return true;
}

/** Drop the minigun and restore the Armory loadout with its ammo as it was. */
export function endMinigun(g: Gear): boolean {
  if (!g.saved) return false;
  g.weapons = g.saved.weapons;
  g.slot = Math.min(g.saved.slot, g.weapons.length - 1);
  g.saved = null;
  g.spin = 0;
  g.reload = 0;
  g.cooldown = Math.max(g.cooldown, 0.35);
  return true;
}

/** Weapons that take a resupply: the current ones plus the held-aside loadout, never the minigun belt. */
function resupplyTargets(g: Gear): WeaponSlot[] {
  return [...g.weapons, ...(g.saved?.weapons ?? [])].filter((w) => w.id !== "minigun");
}

export function currentWeapon(g: Gear): WeaponSlot {
  return g.weapons[g.slot];
}

export function totalAmmo(g: Gear): number {
  return g.weapons.reduce((n, w) => n + w.mag + (isUnlimited(w.id) ? 0 : w.reserve), 0);
}

/** Full refill: every magazine topped off, every reserve at its starting value, grenades back to the starting count. */
export function resupply(g: Gear): void {
  for (const w of resupplyTargets(g)) {
    const d = WEAPONS[w.id];
    w.mag = d.mag;
    if (!isUnlimited(w.id)) w.reserve = startReserve(w.id);
  }
  g.grenades = Math.max(g.grenades, NADE_START);
  g.reload = 0;
}

/** Partial pickup (ammo crate): reload everything to full reserve and one extra grenade, up to the caps. */
export function crateRefill(g: Gear): void {
  for (const w of resupplyTargets(g)) {
    const d = WEAPONS[w.id];
    w.mag = d.mag;
    if (!isUnlimited(w.id)) w.reserve = maxReserve(w.id);
  }
  g.grenades = Math.min(NADE_CAP, g.grenades + 1);
  g.reload = 0;
}

export function startReload(g: Gear): boolean {
  const w = currentWeapon(g);
  const d = WEAPONS[w.id];
  if (g.reload > 0 || w.mag >= d.mag || w.reserve <= 0) return false;
  g.reload = d.reload;
  g.burstLeft = 0;
  return true;
}

function finishReload(g: Gear): void {
  const w = currentWeapon(g);
  const d = WEAPONS[w.id];
  const take = Math.min(d.mag - w.mag, w.reserve);
  w.mag += take;
  if (!isUnlimited(w.id)) w.reserve -= take;
}

export function switchWeapon(g: Gear, to?: number): void {
  const n = g.weapons.length;
  g.slot = to !== undefined ? ((to % n) + n) % n : (g.slot + 1) % n;
  g.reload = 0;
  g.burstLeft = 0;
  g.cooldown = Math.max(g.cooldown, 0.35);
}

/** Result of a gear tick: how many rounds left the barrel this tick (each one is a volley of `pellets`). */
export interface GearTick {
  shots: number;
  dry: boolean;
  reloaded: boolean;
}

/**
 * Advance timers and fire if the trigger is held. Respects magazine, reload time, rate of fire, burst and
 * semi-auto trigger discipline. Auto-reloads on an empty magazine.
 */
export function tickGear(g: Gear, dt: number, trigger: boolean): GearTick {
  const out: GearTick = { shots: 0, dry: false, reloaded: false };
  g.cooldown = Math.max(0, g.cooldown - dt);
  if (g.reload > 0) {
    g.reload -= dt;
    if (g.reload <= 0) {
      g.reload = 0;
      finishReload(g);
      out.reloaded = true;
    }
  }
  const w = currentWeapon(g);
  const d = WEAPONS[w.id];
  const fresh = trigger && !g.trigger;
  g.trigger = trigger;
  if (w.id === "minigun") {
    g.spin = trigger ? Math.min(MINIGUN_SPINUP + 0.15, g.spin + dt) : 0;
    if (g.spin < MINIGUN_SPINUP) return out;
  }
  if (g.reload > 0) return out;
  const wantsShot = g.burstLeft > 0 ? true : trigger && (d.automatic || fresh);
  if (!wantsShot || g.cooldown > 0) return out;
  if (w.mag <= 0) {
    out.dry = true;
    g.burstLeft = 0;
    startReload(g);
    return out;
  }
  w.mag -= 1;
  out.shots = 1;
  if (d.burst > 0) {
    g.burstLeft = g.burstLeft > 0 ? g.burstLeft - 1 : d.burst - 1;
    g.cooldown = g.burstLeft > 0 ? 60 / d.rpm : 60 / d.rpm + 0.18;
  } else {
    g.cooldown = 60 / d.rpm;
  }
  if (w.mag <= 0) startReload(g);
  return out;
}
