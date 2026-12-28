import { buildCity, type CityMap, type MapId } from "../map";
import { env } from "../world/env";
import { buildDocks } from "./docks";
import { buildMainStreet } from "./mainstreet";

export interface MapInfo {
  id: MapId;
  name: string;
  blurb: string;
}

export const MAPS: MapInfo[] = [
  { id: "residential", name: "Residential Block", blurb: "Balanced street grid, 7 bases, HQ mortars" },
  { id: "mainstreet", name: "Main Street", blurb: "Linear tug-of-war: strip, alley and interior lane" },
  { id: "docks", name: "Shipping Docks", blurb: "Cranes, ziplines, parachutes, ship and yard" },
];

export function isMapId(value: unknown): value is MapId {
  return value === "residential" || value === "mainstreet" || value === "docks";
}

/**
 * Builds a map. Day and night share identical geometry: `night` only changes which materials glow and which
 * lights (street lights, floodlights, windows, headlights) are emitted.
 */
export function buildMap(id: MapId, night: boolean): CityMap {
  env.night = night;
  if (id === "mainstreet") return buildMainStreet();
  if (id === "docks") return buildDocks();
  return buildCity();
}

export type { CityMap, MapId };
