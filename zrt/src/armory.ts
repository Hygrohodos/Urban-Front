/**
 * ZRT Armory & Loadout: pure logic (no DOM), so node tests can drive it.
 *
 * Weapons, stats and unlock prices come straight from Urban Front's `src/data.ts` (read-only). Urban Front's Armory
 * only offers `SHOP_WEAPONS` as the selectable primary; the sidearm is its fixed second slot, and the sniper, rocket
 * launcher and minigun are pickups/streak weapons that never appear in the loadout. ZRT follows the same rules.
 * Unlocks are paid from ZRT's own wallet (`settings.coins`) and saved under ZRT's own storage key.
 */
import { SHOP_WEAPONS, WEAPONS } from "../../src/data";
import type { WeaponId } from "../../src/types";

export const ARMORY_KEY = "zrt-armory-v1";
/** Selectable primaries, in Urban Front's order (rifle 0, carbine 200, shotgun 400, burst 700, LMG 1100 coins). */
export const PRIMARIES: WeaponId[] = [...SHOP_WEAPONS];
/** Fixed second slot, as in Urban Front. */
export const SIDEARM: WeaponId = "sidearm";

export interface ArmorySave {
  unlocked: WeaponId[];
  loadout: WeaponId;
}

export function defaultArmory(): ArmorySave {
  return { unlocked: PRIMARIES.filter((id) => WEAPONS[id].unlockCost === 0), loadout: "rifle" };
}

export function loadArmory(storage?: Pick<Storage, "getItem"> | null): ArmorySave {
  const s = defaultArmory();
  try {
    const st = storage === undefined ? localStorage : storage;
    const raw = JSON.parse(st?.getItem(ARMORY_KEY) || "{}");
    if (Array.isArray(raw.unlocked)) for (const id of raw.unlocked) if (PRIMARIES.includes(id) && !s.unlocked.includes(id)) s.unlocked.push(id);
    if (PRIMARIES.includes(raw.loadout) && s.unlocked.includes(raw.loadout)) s.loadout = raw.loadout;
  } catch {
    /* storage unavailable or corrupt: defaults */
  }
  return s;
}

export function saveArmory(s: ArmorySave, storage?: Pick<Storage, "setItem"> | null): void {
  try {
    const st = storage === undefined ? localStorage : storage;
    st?.setItem(ARMORY_KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}

/** Pay for a weapon from the wallet. Like Urban Front, a fresh unlock is also equipped. Returns false if it can't be bought. */
export function buyWeapon(wallet: { coins: number }, s: ArmorySave, id: WeaponId): boolean {
  if (!PRIMARIES.includes(id) || s.unlocked.includes(id)) return false;
  const cost = WEAPONS[id].unlockCost;
  if (wallet.coins < cost) return false;
  wallet.coins -= cost;
  s.unlocked.push(id);
  s.loadout = id;
  return true;
}

export function equipWeapon(s: ArmorySave, id: WeaponId): boolean {
  if (!s.unlocked.includes(id)) return false;
  s.loadout = id;
  return true;
}

/** What the player spawns with: the chosen primary, then the sidearm. */
export function loadoutWeapons(s: ArmorySave): WeaponId[] {
  return [s.loadout, SIDEARM];
}

/** Stat bars 0..1 for the weapon card (damage per volley, fire rate, magazine, range), relative to the best listed weapon. */
export function statBars(id: WeaponId): { label: string; v: number }[] {
  const pool = [...PRIMARIES, SIDEARM].map((w) => WEAPONS[w]);
  const d = WEAPONS[id];
  const rel = (f: (w: typeof d) => number) => Math.max(0.06, Math.min(1, f(d) / Math.max(...pool.map(f))));
  return [
    { label: "DMG", v: rel((w) => w.damage * w.pellets) },
    { label: "ROF", v: rel((w) => w.rpm) },
    { label: "MAG", v: rel((w) => w.mag) },
    { label: "RNG", v: rel((w) => w.range) },
  ];
}
