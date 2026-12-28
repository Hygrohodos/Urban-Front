import type { SaveData, UpgradeId, WeaponId } from "./types";
import { SHOP_WEAPONS, UPGRADES, WEAPONS } from "./data";

const KEY = "urban-front-save-v1";

const DEFAULT_UPGRADES: Record<UpgradeId, number> = {
  health: 0,
  shield: 0,
  speed: 0,
  capture: 0,
  spawn: 0,
  coins: 0,
};

export function defaultSave(): SaveData {
  return {
    coins: 0,
    unlocked: ["rifle"],
    loadout: "rifle",
    upgrades: { ...DEFAULT_UPGRADES },
    muted: false,
    autoFire: true,
  };
}

export function loadSave(): SaveData {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultSave();
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    const base = defaultSave();
    const unlocked = Array.isArray(parsed.unlocked)
      ? parsed.unlocked.filter((id): id is WeaponId => id in WEAPONS)
      : base.unlocked;
    if (!unlocked.includes("rifle")) unlocked.unshift("rifle");
    const loadout = parsed.loadout && unlocked.includes(parsed.loadout) ? parsed.loadout : "rifle";
    const upgrades = { ...DEFAULT_UPGRADES };
    for (const upgrade of UPGRADES) {
      const value = parsed.upgrades?.[upgrade.id];
      upgrades[upgrade.id] = typeof value === "number" ? Math.max(0, Math.min(upgrade.max, Math.floor(value))) : 0;
    }
    return {
      coins: typeof parsed.coins === "number" ? Math.max(0, Math.floor(parsed.coins)) : 0,
      unlocked,
      loadout: SHOP_WEAPONS.includes(loadout) ? loadout : "rifle",
      upgrades,
      muted: Boolean(parsed.muted),
      autoFire: parsed.autoFire !== false,
    };
  } catch {
    return defaultSave();
  }
}

export function writeSave(data: SaveData): void {
  localStorage.setItem(KEY, JSON.stringify(data));
}

export function coinMultiplier(save: SaveData): number {
  return 1 + save.upgrades.coins * 0.1;
}
