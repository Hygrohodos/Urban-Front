/**
 * Footpaths. Streets are 16 m wide; parked cars sit about 5-7 m from the centre line, so the pavement is the strip
 * between the cars and the building fronts. Calm civilians walk the footpath graph (nodes at FOOT_LATERAL from the
 * centre line, on both sides of every street, joined by crossings at the intersection corners).
 * Pure functions, shared by the map generator, the crowd and the tests.
 */
export const STREET_CENTERS = [-192, -96, 0, 96, 192];
/** Footpath node offset from the street centre line (m). */
export const FOOT_LATERAL = 7.8;
/** A point counts as footpath when its offset from a street centre line is within this band. */
export const FOOT_BAND: [number, number] = [6.6, 10];
/** Walkers wobble this far either side of the node line. */
export const FOOT_WOBBLE = 0.9;

const inBand = (v: number): boolean => {
  for (const c of STREET_CENTERS) {
    const d = Math.abs(v - c);
    if (d >= FOOT_BAND[0] && d <= FOOT_BAND[1]) return true;
  }
  return false;
};

/** Is this outdoor ground point on a footpath or crossing (or inside a plaza / park block)? */
export function onFootpath(x: number, z: number, blocks?: { kind: string; x0: number; z0: number; x1: number; z1: number }[]): boolean {
  if (inBand(x) || inBand(z)) return true;
  if (blocks) for (const b of blocks) if (b.kind !== "buildings" && x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1) return true;
  return false;
}
