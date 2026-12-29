// Every building must have a stairwell reaching the roof from the ground floor, and it must really be walkable.
// Run with: node zrt/tests/stairwell.mjs
import { loadSim, makeChecker } from "./_load.mjs";

const { check, finish } = makeChecker();
const t = await loadSim();
try {
  const map = t.gen.generateMap(20260101);
  const world = new t.world.World(map);
  const nav = new t.nav.Nav(world);
  const n = map.nav;
  check(map.buildings.length >= 30 && map.buildings.length <= 60, `30-60 buildings (got ${map.buildings.length})`);
  check(map.size === 400, "map is 400 m");

  // Open every door so the walk test only exercises geometry (doors open themselves in play).
  // (`--closed` leaves them shut: the test must then fail, which proves the walk is really collision-checked.)
  for (const d of map.doors) d.openT = process.argv.includes("--closed") ? 0 : 1;

  const out = { x: 0, z: 0 };
  function walk(path) {
    let x = n.x[path[0]];
    let z = n.z[path[0]];
    let y = n.y[path[0]];
    for (let i = 1; i < path.length; i++) {
      const tx = n.x[path[i]];
      const tz = n.z[path[i]];
      let steps = 0;
      while (Math.hypot(tx - x, tz - z) > 0.25) {
        if (steps++ > 400) return `stuck walking to node ${path[i]} (${tx.toFixed(1)},${tz.toFixed(1)}) from (${x.toFixed(1)},${z.toFixed(1)}) y=${y.toFixed(2)}`;
        const d = Math.hypot(tx - x, tz - z);
        const s = Math.min(0.1, d);
        world.moveCircle(x, z, y, ((tx - x) / d) * s, ((tz - z) / d) * s, 0.3, out);
        x = out.x;
        z = out.z;
        const gy = world.groundY(x, z, y, 0.6);
        if (Math.abs(gy - y) > 0.65) return `height jump ${y.toFixed(2)} -> ${gy.toFixed(2)} near (${x.toFixed(1)},${z.toFixed(1)})`;
        y = gy;
      }
      if (Math.abs(y - n.y[path[i]]) > 0.6) return `arrived at node ${path[i]} at y=${y.toFixed(2)} expected ${n.y[path[i]].toFixed(2)}`;
    }
    return null;
  }

  let walked = 0;
  for (const b of map.buildings) {
    check(b.stairNodes.length === b.floors - b.minLevel + 1, `building ${b.id}: a stair landing on every level incl. roof`);
    const roofLanding = b.stairNodes[b.stairNodes.length - 1];
    check(Math.abs(n.y[roofLanding] - b.floors * b.levelHeight) < 0.01, `building ${b.id}: top landing is at roof height`);
    check(Math.abs(n.y[b.stairNodes[0 - 0]] - b.minLevel * b.levelHeight) < 0.01, `building ${b.id}: bottom landing at lowest level`);
    const path = nav.findPath(b.roofNode, b.frontNode, false);
    check(path !== null, `building ${b.id}: path exists from roof to street door`);
    if (!path) continue;
    // The route has to pass through every floor's stair landing.
    for (let k = 0; k <= b.floors; k++) {
      if (k < 0) continue;
      const node = b.stairNodes[k - b.minLevel];
      check(path.includes(node), `building ${b.id}: roof route passes the level ${k} landing`);
    }
    const err = walk(path);
    check(err === null, `building ${b.id}: walking roof -> ground failed: ${err}`);
    // And back up from the street door to the roof.
    const up = nav.findPath(b.frontNode, b.roofNode, false);
    check(up !== null, `building ${b.id}: path exists from street door to roof`);
    if (up) check(walk(up) === null, `building ${b.id}: walking ground -> roof failed`);
    walked++;
  }
  console.log(`walked ${walked} buildings roof<->ground`);
} finally {
  await t.server.close();
}
finish("stairwell");
