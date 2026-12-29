// Headless check: a walker (no jumping, no climbing) can go up and down every staircase on every map.
// Uses the same circle collision and step-up support as the game. Run with: node tests/stairs.mjs
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
const failures = [];
const check = (ok, msg) => {
  if (!ok) failures.push(msg);
};

const STEP_HEIGHT = 0.48;
const RADIUS = 0.42;
const HEIGHT = 1.8;

try {
  const { buildMap } = await server.ssrLoadModule("/src/maps/index.ts");
  const { resolveCircle, indexColliders, supportHeightAt } = await server.ssrLoadModule("/src/collision.ts");

  const groupFlights = (stairs) => {
    const near = (a, b) =>
      a.minX <= b.maxX + 0.05 && b.minX <= a.maxX + 0.05 && a.minZ <= b.maxZ + 0.05 && b.minZ <= a.maxZ + 0.05 &&
      Math.abs(a.maxY - b.maxY) <= 0.5 && Math.abs(a.minY - b.minY) < 0.01;
    const seen = new Set();
    const flights = [];
    for (const s of stairs) {
      if (seen.has(s)) continue;
      const group = [s];
      seen.add(s);
      for (let i = 0; i < group.length; i++) {
        for (const o of stairs) if (!seen.has(o) && near(group[i], o)) (seen.add(o), group.push(o));
      }
      flights.push(group);
    }
    return flights;
  };

  const center = (b) => ({ x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2 });

  // Walk from (x,z,y) along dir for `len`; returns { y, x, z, stuck, fell }.
  const walk = (city, x, z, y, dx, dz, len) => {
    const stepLen = 0.08;
    let stuck = false;
    let fell = false;
    let travelled = 0;
    for (let d = 0; d < len; d += stepLen) {
      const before = { x, z };
      const next = resolveCircle(x + dx * stepLen, z + dz * stepLen, RADIUS, city.colliders, y, HEIGHT);
      x = next.x;
      z = next.z;
      const support = supportHeightAt(city.colliders, city.groundHeight, x, z, y, STEP_HEIGHT);
      if (Math.abs(support - y) <= STEP_HEIGHT + 0.02) y = support;
      else if (support < y) {
        fell = true;
        y = support;
      } else {
        stuck = true;
        x = before.x;
        z = before.z;
        break;
      }
      travelled += Math.hypot(x - before.x, z - before.z);
    }
    // Targets can sit a little inside a wall (centre of a flight against it); only a real stall counts.
    if (travelled < len * 0.7) stuck = true;
    return { x, z, y, stuck, fell };
  };

  for (const id of ["residential", "mainstreet", "docks", "bridges", "railyard"]) {
    const city = buildMap(id, false);
    indexColliders(city.colliders);
    const stairs = city.colliders.filter((c) => c.stair);
    check(stairs.length > 0, `${id}: no tagged stairs`);
    // Each flight is a single sloped ramp collider.
    const flights = stairs.filter((c) => c.ramp).map((c) => [c]);
    check(stairs.every((c) => c.ramp), `${id}: every flight is a merged ramp (found ${stairs.filter((c) => !c.ramp).length} loose steps)`);
    let tested = 0;
    for (const f of flights) {
      const ramp = f[0];
      const r = ramp.ramp;
      const cx = (ramp.minX + ramp.maxX) / 2;
      const cz = (ramp.minZ + ramp.maxZ) / 2;
      const inset = 0.2;
      const pt = (low) => {
        const atMin = low === r.lowAtMin;
        if (r.alongX) return { x: atMin ? ramp.minX + inset : ramp.maxX - inset, z: cz };
        return { x: cx, z: atMin ? ramp.minZ + inset : ramp.maxZ - inset };
      };
      const sorted = [{ ...ramp, minY: ramp.minY, maxY: ramp.minY }];
      const lo = pt(true);
      const hi = pt(false);
      const topY = ramp.maxY;
      const len = Math.hypot(hi.x - lo.x, hi.z - lo.z);
      const dx = (hi.x - lo.x) / len;
      const dz = (hi.z - lo.z) / len;
      const name = `${id} flight @(${lo.x.toFixed(1)},${lo.z.toFixed(1)})`;
      // Approach from straight ahead of the first step, or from either side (interior stairs sit against a wall).
      const sideX = -dz;
      const sideZ = dx;
      const candidates = [
        [-dx * 1.1, -dz * 1.1],
        [-dx * 0.7, -dz * 0.7],
        [sideX * 1.3, sideZ * 1.3],
        [-sideX * 1.3, -sideZ * 1.3],
      ].map(([ox, oz]) => ({ x: lo.x + ox, z: lo.z + oz }));
      const groundY0 = sorted[0].minY;
      const attempt = (start) => {
        const startY = supportHeightAt(city.colliders, city.groundHeight, start.x, start.z, groundY0, STEP_HEIGHT);
        const toFirst = Math.hypot(lo.x - start.x, lo.z - start.z);
        const fx = (lo.x - start.x) / toFirst;
        const fz = (lo.z - start.z) / toFirst;
        const up = walk(city, start.x, start.z, startY, fx, fz, toFirst);
        const up2 = up.stuck ? up : walk(city, up.x, up.z, up.y, dx, dz, Math.hypot(hi.x - up.x, hi.z - up.z));
        const errs = [];
        if (up.stuck || up2.stuck) errs.push(`stuck walking up (y=${up2.y.toFixed(2)} of ${topY.toFixed(2)})`);
        if (up.fell || up2.fell) errs.push("dropped while walking up");
        if (Math.abs(up2.y - topY) >= 0.06) errs.push(`walking up ended at y=${up2.y.toFixed(2)}, wanted ${topY.toFixed(2)}`);
        const d1 = walk(city, hi.x, hi.z, topY, -dx, -dz, Math.hypot(hi.x - lo.x, hi.z - lo.z));
        const d2 = d1.stuck ? d1 : walk(city, d1.x, d1.z, d1.y, -fx, -fz, toFirst);
        if (d1.stuck || d2.stuck) errs.push("stuck walking down");
        if (d1.fell || d2.fell) errs.push("free-fell while walking down (not snapped to steps)");
        if (Math.abs(d2.y - startY) >= 0.06) errs.push(`walking down ended at y=${d2.y.toFixed(2)}, wanted ${startY.toFixed(2)}`);
        return errs;
      };
      // Nudge each candidate clear of walls (e.g. against the wall beside an interior flight).
      const clear = candidates
        .map((c) => {
          const r = resolveCircle(c.x, c.z, RADIUS, city.colliders, groundY0, HEIGHT);
          return Math.hypot(r.x - c.x, r.z - c.z) < 0.45 ? r : null;
        })
        .filter((c) => c && !resolveCircle(c.x, c.z, RADIUS, city.colliders, groundY0, HEIGHT).moved);
      let best = null;
      for (const c of clear) {
        const errs = attempt(c);
        if (process.argv.includes("--debug") && errs.length) console.log(name, JSON.stringify(c), errs.join("; "));
        if (!best || errs.length < best.length) best = errs;
        if (!errs.length) break;
      }
      if (!best) best = ["no clear spot to step onto the stairs from"];
      for (const e of best) check(false, `${name}: ${e}`);
      tested += 1;
    }
    check(tested > 0, `${id}: no staircases tested`);
    console.log(`${id}: ${tested} staircases walked up and down`);
  }
} finally {
  await server.close();
}

if (failures.length) {
  console.error(`stairs: ${failures.length} failure(s)`);
  for (const f of failures.slice(0, 40)) console.error(" - " + f);
  process.exit(1);
}
console.log("stairs: ok");
