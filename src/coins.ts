/** Match coin economy. Pure constants and helpers so tests can load them headless. */
export const BASE_MATCH_COIN_CAP = 50;
/** Extra per-match cap for each Coin Multiplier level. */
export const COIN_CAP_PER_LEVEL = 10;
/** Bot kills stop paying after this many coins. */
export const BOT_KILL_COIN_CAP = 10;
export const COIN_BOT_KILL = 1;
export const COIN_COMMANDER_KILL = 2;
export const COIN_CAPTURE = 5;
export const COIN_HOME_CAPTURE = 8;
export const COIN_VICTORY = 12;
export const COIN_DEFEAT = 1;
/** Max early-victory bonus (before the multiplier), scaled by the share of the timer left. */
export const EARLY_WIN_BONUS_MAX = 30;
/** Everything except the early-victory bonus can fill at most this share of the cap. */
export const NON_BONUS_CAP_SHARE = 0.8;

/** Per-match coin cap for a given Coin Multiplier level: 50 at level 0, 100 at level 5. */
export function matchCoinCap(level: number): number {
  return BASE_MATCH_COIN_CAP + COIN_CAP_PER_LEVEL * Math.max(0, Math.floor(level));
}

/** Cap on coins from kills, captures and the result. Only the early-victory bonus can fill the rest. */
export function nonBonusCoinCap(level: number): number {
  return Math.floor(matchCoinCap(level) * NON_BONUS_CAP_SHARE);
}

/** Early-victory bonus before the multiplier: proportional to the share of the match timer left. */
export function earlyWinBonus(timeElapsed: number, matchSeconds: number): number {
  if (timeElapsed >= matchSeconds) return 0;
  return Math.round(EARLY_WIN_BONUS_MAX * (1 - timeElapsed / matchSeconds));
}
