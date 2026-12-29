// Incoming-fire style zombie direction indicators: pure maths, no DOM.
import { markerVisible, RULES, type Difficulty } from "../config";

export const IND_BINS = 8;
/** A civilian tagged within this many metres is "heard" (Easy and Medium only). */
export const TAG_EARSHOT = 70;
/** How long a tag flash lasts (matches Urban Front's enemy-fire ping). */
export const TAG_FLASH_S = 3;

export interface Pt {
  x: number;
  z: number;
}
export interface IndSeg {
  /** 0 = straight ahead (top of ring), 2 = right, 4 = behind (bottom), 6 = left. */
  bin: number;
  /** 0..1, higher = closer. */
  strength: number;
  flash: boolean;
}

/** Bearing of a world point relative to the facing direction, clockwise from "ahead", radians in (-PI, PI]. */
export function relBearing(px: number, pz: number, yaw: number, tx: number, tz: number): number {
  const dx = tx - px;
  const dz = tz - pz;
  const fwd = -Math.sin(yaw) * dx - Math.cos(yaw) * dz;
  const right = Math.cos(yaw) * dx - Math.sin(yaw) * dz;
  return Math.atan2(right, fwd);
}

/** Ring segment (0..7, 0 = top, clockwise) for a relative bearing. */
export function binOf(rel: number): number {
  const step = (Math.PI * 2) / IND_BINS;
  return ((Math.round(rel / step) % IND_BINS) + IND_BINS) % IND_BINS;
}

/** Closer = stronger. Floors at 0.2. */
export function strengthOf(dist: number, mapSize: number): number {
  return Math.max(0.2, Math.min(1, 1 - dist / (mapSize * 0.5)));
}

/**
 * Zombies -> merged ring segments (max 8). Difficulty rule: Easy all zombies, Medium within 20% of the
 * map size, Hard none. `flashes` are live civilian-tag locations (only heard within TAG_EARSHOT; none on Hard).
 */
export function buildIndicators(
  diff: Difficulty,
  mapSize: number,
  player: Pt & { yaw: number },
  zombies: Pt[],
  flashes: Pt[] = [],
): IndSeg[] {
  if (RULES[diff].markers === "none") return [];
  const segs = new Map<number, IndSeg>();
  const add = (p: Pt, flash: boolean): void => {
    const d = Math.hypot(p.x - player.x, p.z - player.z);
    const bin = binOf(relBearing(player.x, player.z, player.yaw, p.x, p.z));
    const s = strengthOf(d, mapSize);
    const cur = segs.get(bin);
    if (!cur) segs.set(bin, { bin, strength: s, flash });
    else {
      cur.strength = Math.max(cur.strength, s);
      cur.flash = cur.flash || flash;
    }
  };
  for (const z of zombies) {
    if (markerVisible(diff, Math.hypot(z.x - player.x, z.z - player.z), mapSize)) add(z, false);
  }
  for (const f of flashes) {
    if (Math.hypot(f.x - player.x, f.z - player.z) <= TAG_EARSHOT) add(f, true);
  }
  return [...segs.values()];
}
