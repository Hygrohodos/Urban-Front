// Static layout check: builds the city headlessly (no browser) and verifies the street grid rules.
// Run with: node tests/layout.mjs
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
const failures = [];
const check = (ok, msg) => {
  if (!ok) failures.push(msg);
};

try {
  const { buildCity } = await server.ssrLoadModule("/src/map.ts");
  const city = buildCity();
  const rect = (cx, cz, w, d) => ({ minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2 });
  const overlap = (a, b, pad = 0) => a.minX < b.maxX + pad && a.maxX > b.minX - pad && a.minZ < b.maxZ + pad && a.maxZ > b.minZ - pad;
  const roads = city.roads.map((r) => rect(r.x, r.z, r.w, r.d));

  // 1. Buildings sit off every road, with 2.5 units of sidewalk for doors and exterior ladders.
  for (const shell of city.shells) {
    for (const road of roads) check(!overlap(shell, road, 2.4), `building ${shell.id} is within 2.4 of a road`);
  }
  check(city.shells.length === 20, `expected 20 large buildings, got ${city.shells.length}`);
  for (const b of city.smallBuildings) {
    const box = rect(b.x, b.z, 0.1, 0.1);
    for (const road of roads) check(!overlap(box, road, 1.9), `small building ${b.id} touches a road`);
  }
  for (const ladder of city.ladders) {
    const box = rect(ladder.x + ladder.nx * 0.7, ladder.z + ladder.nz * 0.7, 0.7, 0.7);
    for (const road of roads) check(!overlap(box, road, 0.2), `ladder ${ladder.id} base sits on a road`);
  }

  // 2. No Overpass anywhere.
  check(!city.bases.some((b) => /overpass/i.test(b.id)), "overpass base still present");
  check(city.groundHeight(8, 32.4) === 0, "elevated ground remains at the old overpass");

  // 3. Bases sit in intersections; distances are balanced.
  const lines = [-32, 0, 32];
  const byId = Object.fromEntries(city.bases.map((b) => [b.id, b]));
  check(city.bases.length === 7, `expected 7 bases, got ${city.bases.length}`);
  for (const b of city.bases) {
    if (b.home) continue;
    check(lines.includes(b.x) && lines.includes(b.z), `${b.id} is not at a street intersection`);
  }
  const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  const blue = byId["blue-hq"];
  const red = byId["red-hq"];
  check(Math.abs(dist(blue, byId.plaza) - dist(red, byId.plaza)) < 1e-9, "plaza is not equidistant from both HQs");
  const blueNear = ["outpost", "depot"].map((id) => dist(blue, byId[id]));
  const redNear = ["comms", "north-crossing"].map((id) => dist(red, byId[id]));
  check(blueNear.every((d) => Math.abs(d - redNear[0]) < 1e-9) && redNear.every((d) => Math.abs(d - redNear[0]) < 1e-9), "near-base distances differ");

  // 4. Forts stay inside their intersections; no prop collider intrudes on a fort gateway lane.
  for (const fort of city.forts) {
    if (fort.baseId.endsWith("hq")) continue;
    check(fort.halfX <= 8 && fort.halfZ <= 8, `fort ${fort.baseId} is wider than its intersection`);
  }
  check(city.forts.length === 7 && city.turrets.length === 28 && city.stations.length === 14, "fort/turret/station counts changed");
  const gateLane = (g) => rect((g.x + g.ox) / 2, (g.z + g.oz) / 2, Math.abs(g.ox - g.x) > 0.1 ? 3.0 : 2.4, Math.abs(g.oz - g.z) > 0.1 ? 3.0 : 2.4);
  for (const fort of city.forts) {
    for (const gate of fort.gates) {
      const lane = gateLane(gate);
      for (const box of city.colliders) {
        if (box.minY > 1.6 || box.maxY < 0.2) continue;
        // The HQ's far gate faces the map boundary wall by design.
        if (Math.abs(box.minX + box.maxX) / 2 > 62 || Math.abs(box.minZ + box.maxZ) / 2 > 62) continue;
        check(!overlap(lane, box), `collider blocks the ${fort.baseId} gate at ${gate.x},${gate.z}`);
      }
    }
  }

  // 5. Props and pickups do not clip buildings, forts, or each other.
  const solids = [...city.shells, ...city.forts.map((f) => rect(f.x, f.z, f.halfX * 2, f.halfZ * 2))];
  for (const v of city.vehicles) {
    const box = { minX: v.x - v.halfW, maxX: v.x + v.halfW, minZ: v.z - v.halfL, maxZ: v.z + v.halfL };
    for (const s of solids) check(!overlap(box, s, 0.3), `vehicle ${v.id} clips a building or fort`);
    for (const t of city.tanks) check(!overlap(box, rect(t.x, t.z, t.radius * 2, t.radius * 2)), `vehicle ${v.id} overlaps tank ${t.id}`);
  }
  for (const t of city.tanks) {
    const box = rect(t.x, t.z, t.radius * 2, t.radius * 2);
    for (const s of solids) check(!overlap(box, s, 0.2), `tank ${t.id} clips a building or fort`);
  }
  for (const p of city.pickups) {
    if (p.y) continue;
    const box = rect(p.x, p.z, 0.8, 0.8);
    for (const c of city.colliders) {
      if (c.minY > 1.2 || c.maxY < 0.1) continue;
      check(!overlap(box, c), `pickup ${p.id} sits inside a collider`);
    }
  }
  const half = (z) => city.pickups.filter((p) => (z < 0 ? p.z < 0 : p.z > 0));
  for (const kind of ["shotgun", "lmg", "rocket", "sniper", "shield", "medkit", "grenade"]) {
    const a = half(-1).filter((p) => p.kind === kind).length;
    const b = half(1).filter((p) => p.kind === kind).length;
    if (kind === "shotgun" || kind === "lmg") continue; // one of each, mirrored across halves as a pair
    check(a === b, `pickup kind ${kind} unbalanced: blue ${a} red ${b}`);
  }
  check(city.mortars.length === 2, "expected one mortar pit per HQ");
  const mortar = await server.ssrLoadModule("/src/mortar.ts");
  const maxRange = mortar.mortarMaxRange(city.half);
  check(Math.abs(maxRange - city.half * 2 * 0.6) < 1e-9, "mortar max range is not 60% of the map width");
  check(mortar.mortarFlightTime(0, maxRange) === 2 && mortar.mortarFlightTime(maxRange, maxRange) === 4, "mortar flight time is not 2s..4s");
  check(Math.abs(mortar.mortarFlightTime(maxRange / 2, maxRange) - 3) < 1e-9, "mortar flight time does not scale linearly");
  check(mortar.mortarFlightTime(maxRange * 3, maxRange) === 4, "mortar flight time is not capped at 4s");
  const clamped = mortar.clampToRange(0, 0, 500, 0, maxRange);
  check(Math.abs(clamped.x - maxRange) < 1e-9 && clamped.z === 0, "reticle is not clamped inside the range circle");
  for (const m of city.mortars) {
    for (const box of city.colliders) {
      if (box.maxY > 0.7 || box.minY > 0.1) continue;
    }
    for (const f of city.forts) {
      for (const s of city.stations) {
        if (s.baseId !== m.baseId) continue;
        check(Math.hypot(s.x - m.x, s.z - m.z) > 2.5, `mortar ${m.id} crowds station ${s.id}`);
      }
      for (const c of f.corners) {
        if (f.baseId !== m.baseId) continue;
        check(Math.hypot(c.stairX - m.x, c.stairZ - m.z) > 2.2, `mortar ${m.id} blocks a corner stair`);
      }
    }
  }
} finally {
  await server.close();
}

if (failures.length) {
  console.error([...new Set(failures)].join("\n"));
  process.exit(1);
}
console.log(JSON.stringify({ ok: true, check: "layout" }));
