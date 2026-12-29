/** One story in world units (kept in sync with ONE_STORY_HEIGHT in map.ts). */
export const STORY = 4;
/** A free fall of this many stories or more is lethal on landing. */
export const LETHAL_FALL_STORIES = 2;
export const LETHAL_FALL_HEIGHT = LETHAL_FALL_STORIES * STORY;

/**
 * True when a free fall from `peakY` down to `landY` kills. Landing under an open parachute, zipline rides and
 * ladders never count as free falls, so callers pass `exempt` for those.
 */
export function isLethalFall(peakY: number, landY: number, exempt = false): boolean {
  return !exempt && peakY - landY >= LETHAL_FALL_HEIGHT;
}
