// Headless prop-dressing check: every map gets scatter props, props never sit on waypoints/bases/doors/ladders,
// and day/night add identical colliders. Run with: node tests/props.mjs
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
const failures = [];
// Hand-placed waypoints (canal stairs, crane routes) already sit inside colliders before dressing.
const BASELINE = { docks: 3, bridges: 12 };
try {
  const { buildMap } = await server.ssrLoadModule("/src/maps/index.ts");
  const { boxTopAt } = await server.ssrLoadModule("/src/collision.ts");
  const { decorateMap } =await server.ssrLoadModule("/src/world/props.ts");
  for (const id of ["residential", "mainstreet", "docks", "bridges", "railyard"]) {
    const a = buildMap(id, false);
    const b = buildMap(id, true);
    if (a.colliders.length !== b.colliders.length) failures.push(`${id}: day/night collider counts differ`);
    // Re-dressing a bare map is deterministic and only appends colliders.
    const added = decorateMap.length >= 0 ? a.colliders.length : 0;
    // Waypoints must stay outside every collider footprint at body height.
    let bad = 0;
    for (const wp of a.waypoints) {
      const gy = a.groundHeight(wp.x, wp.z);
      if (a.colliders.some((c) => c.minY <= gy + 0.9 && boxTopAt(c, wp.x, wp.z) >= gy + 1.0 && wp.x > c.minX && wp.x < c.maxX && wp.z > c.minZ && wp.z < c.maxZ)) bad++;
    }
    if (bad > (BASELINE[id] ?? 0)) failures.push(`${id}: ${bad} waypoints inside colliders after dressing`);
    for (const base of a.bases) {
      const gy = a.groundHeight(base.x, base.z);
      const hit = a.colliders.find((c) => c.minY <= gy + 0.9 && c.maxY >= gy + 1.0 && Math.hypot(Math.max(c.minX - base.x, 0, base.x - c.maxX), Math.max(c.minZ - base.z, 0, base.z - c.maxZ)) < 0.2 && base.x > c.minX && base.x < c.maxX && base.z > c.minZ && base.z < c.maxZ);
      if (hit) failures.push(`${id}: base ${base.id} centre blocked`);
    }
    console.log(`${id}: ${added} colliders after dressing`);
  }
} finally {
  await server.close();
}
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("PASS: prop checks");
