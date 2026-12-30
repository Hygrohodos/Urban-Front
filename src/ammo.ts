import type { WeaponId } from "./types";

/** The player's Service Pistol has unlimited reserve ammo; the magazine and reloads still apply. */
export const hasUnlimitedReserve = (id: WeaponId): boolean => id === "sidearm";

export interface AmmoState {
  id: WeaponId;
  mag: number;
  reserve: number;
}

/** True when a reload can start: magazine not full and reserve available (always for the pistol). */
export function canReload(w: AmmoState, magSize: number): boolean {
  return w.mag < magSize && (hasUnlimitedReserve(w.id) || w.reserve > 0);
}

/** Refill the magazine from reserve. The pistol never spends its reserve. */
export function applyReload(w: AmmoState, magSize: number): void {
  const need = magSize - w.mag;
  if (hasUnlimitedReserve(w.id)) {
    w.mag += need;
    return;
  }
  const take = Math.min(need, w.reserve);
  w.mag += take;
  w.reserve -= take;
}

/** HUD ammo text, e.g. "12 / ∞". */
export function reserveText(w: AmmoState): string {
  return hasUnlimitedReserve(w.id) ? "∞" : String(w.reserve);
}
