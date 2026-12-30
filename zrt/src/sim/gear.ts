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
export const NADE_BLAST = 4.6;
export const NADE_DAMAGE = 74;
export const NADE_CAP = 3;
export const NADE_START = 3;
export const GRAVITY = 24;

/** The squad's standard loadout: Urban Front's default rifle and sidearm, plus a shotgun for the room-to-room hunt. */
export const LOADOUT: WeaponId[] = ["rifle", "shotgun", "sidearm"];

/** The service pistol is the free secondary: reloads never use up its reserve. */
export const UNLIMITED_AMMO: WeaponId[] = ["sidearm"];

export function isUnlimited(id: WeaponId): boolean {
  return UNLIMITED_AMMO.includes(id);
}

export interface WeaponSlot {
  id: WeaponId;
  mag: number;
  /** Rounds in reserve; `Infinity` for the pistol. */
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
}

export function makeGear(): Gear {
  return {
    weapons: LOADOUT.map((id) => ({ id, mag: WEAPONS[id].mag, reserve: isUnlimited(id) ? Infinity : WEAPONS[id].reserve })),
    slot: 0,
    cooldown: 0,
    reload: 0,
    burstLeft: 0,
    burstT: 0,
    grenades: NADE_START,
    trigger: false,
  };
}

export function currentWeapon(g: Gear): WeaponSlot {
  return g.weapons[g.slot];
}

export function totalAmmo(g: Gear): number {
  return g.weapons.reduce((n, w) => n + w.mag + (isUnlimited(w.id) ? 0 : w.reserve), 0);
}

/** Full refill: every magazine topped off, every reserve at its starting value, grenades back to the starting count. */
export function resupply(g: Gear): void {
  for (const w of g.weapons) {
    const d = WEAPONS[w.id];
    w.mag = d.mag;
    w.reserve = isUnlimited(w.id) ? Infinity : d.reserve;
  }
  g.grenades = Math.max(g.grenades, NADE_START);
  g.reload = 0;
}

/** Partial pickup (ammo crate): reload everything to full reserve and one extra grenade, up to the caps. */
export function crateRefill(g: Gear): void {
  for (const w of g.weapons) {
    const d = WEAPONS[w.id];
    w.mag = d.mag;
    w.reserve = isUnlimited(w.id) ? Infinity : d.maxReserve;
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
