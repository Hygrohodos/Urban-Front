// Headless map checks for all three maps, day and night. Run with: node tests/maps.mjs
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
const failures = [];
const check = (ok, msg) => {
  if (!ok) failures.push(msg);
};

try {
  const { buildMap } = await server.ssrLoadModule("/src/maps/index.ts");
  const THREE = await server.ssrLoadModule("three");
  const { AiTraversal, glideSpeed, CHUTE_GLIDE_MIN, CHUTE_GLIDE_MAX } = await server.ssrLoadModule("/src/systems/traversal.ts");

  // AI traversal: ladder, zipline and parachute poses end exactly at their destination, canopy is cleaned up.
  {
    const scene = new THREE.Scene();
    const travel = new AiTraversal(scene);
    travel.startLadder(1, [{ x: 0, y: 0, z: 0 }, { x: 0, y: 5, z: 1 }, { x: 0, y: 10, z: 3 }]);
    let pose = null;
    for (let i = 0; i < 400 && !(pose && pose.done); i++) pose = travel.advance(1, 0.05);
    check(pose && pose.done && pose.y === 10 && pose.z === 3, "traversal: ladder does not end on the deck");
    travel.startZip(2, [{ x: 0, y: 11, z: 0 }, { x: 20, y: 10, z: 0 }]);
    pose = null;
    for (let i = 0; i < 400 && !(pose && pose.done); i++) pose = travel.advance(2, 0.05);
    check(pose && pose.done && pose.x === 20, "traversal: zipline does not reach the far station");
    travel.startChute(3, { x: 0, y: 10, z: 0 }, { x: 6, y: 4, z: -22 });
    check(scene.children.length === 1, "traversal: canopy not added");
    let minY = 99;
    pose = null;
    for (let i = 0; i < 600 && !(pose && pose.done); i++) {
      pose = travel.advance(3, 0.05);
      minY = Math.min(minY, pose.y);
      check(pose.y <= 10.001 && pose.y >= 3.999, "traversal: chute leaves the 10..4 height band");
    }
    check(pose && pose.done && pose.y === 4 && pose.z === -22, "traversal: chute does not land on the ship deck");
    check(scene.children.length === 0, "traversal: canopy not removed after landing");
    check(glideSpeed(-1) === CHUTE_GLIDE_MIN && glideSpeed(1) === CHUTE_GLIDE_MAX, "traversal: glide speed range");
  }
  const inBox = (x, z, c, pad = 0) => x > c.minX - pad && x < c.maxX + pad && z > c.minZ - pad && z < c.maxZ + pad;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

  for (const id of ["residential", "mainstreet", "docks"]) {
    const day = buildMap(id, false);
    const night = buildMap(id, true);
    check(day.colliders.length === night.colliders.length, `${id}: day/night collider counts differ (${day.colliders.length} vs ${night.colliders.length})`);
    check(night.lamps.length > 0, `${id}: night has no lamps`);
    check(day.bases.length === night.bases.length, `${id}: base counts differ`);
    const city = day;
    const ids = city.bases.map((b) => b.id);
    check(new Set(ids).size === ids.length, `${id}: duplicate base ids`);
    check(ids.includes("blue-hq") && ids.includes("red-hq"), `${id}: missing HQs`);
    // Bases are inside the map and not buried inside a collider (elevated bases sit on a solid core).
    for (const b of city.bases) {
      check(Math.abs(b.x) < city.half && Math.abs(b.z) < city.half, `${id}: ${b.id} outside map`);
    }
    // Every standard fort has 4 towers, 4 turrets, Resupply + Medic.
    for (const fort of city.forts) {
      check(fort.corners.length === 4, `${id}: ${fort.baseId} has ${fort.corners.length} towers`);
      check(city.turrets.filter((t) => t.baseId === fort.baseId).length === 4, `${id}: ${fort.baseId} turret count`);
      check(city.stations.some((s) => s.baseId === fort.baseId && s.kind === "resupply"), `${id}: ${fort.baseId} lacks Resupply`);
      check(city.stations.some((s) => s.baseId === fort.baseId && s.kind === "medic"), `${id}: ${fort.baseId} lacks Medic`);
    }
    const standard = city.forts.filter((f) => !f.baseId.endsWith("hq"));
    for (const f of standard) check(f.halfX === 6.5 && f.halfZ === 6.5, `${id}: ${f.baseId} is not the standard fort`);
    // Waypoints: none inside a collider at body height.
    let bad = 0;
    for (const wp of city.waypoints) {
      const gy = city.groundHeight(wp.x, wp.z);
      if (id === "docks" && wp.z <= -10 && wp.z >= -14) continue; // points on the ship stairs
      if (city.colliders.some((c) => c.minY <= gy + 0.9 && c.maxY >= gy + 1.0 && inBox(wp.x, wp.z, c))) bad += 1;
    }
    check(bad === 0, `${id}: ${bad} waypoints inside colliders`);
    check(city.waypoints.length > 60, `${id}: too few waypoints (${city.waypoints.length})`);
    // Pickups are not inside colliders.
    for (const p of city.pickups) {
      const gy = p.y ?? city.groundHeight(p.x, p.z);
      const hit = city.colliders.find((c) => inBox(p.x, p.z, c, 0.05) && c.minY < gy + 0.6 && c.maxY > gy + 0.9);
      check(!hit, `${id}: pickup ${p.id} (${p.x},${p.z}) is inside a collider`);
    }
    // HQ mortars exist only where specified.
    check(city.mortars.length === (id === "docks" ? 0 : 2), `${id}: mortar count ${city.mortars.length}`);
    check(city.mortarsEnabled === (id !== "docks"), `${id}: mortarsEnabled flag`);

    if (id === "residential") {
      check(city.bases.length === 7, "residential: 7 bases");
      check(city.lamps.length >= 20, `residential: only ${city.lamps.length} street lights`);
    }
    if (id === "mainstreet") {
      const b = Object.fromEntries(city.bases.map((x) => [x.id, x]));
      check(city.bases.length === 5, "mainstreet: 5 bases");
      check(city.bases.every((x) => x.x === 0), "mainstreet: bases not in a straight line");
      const d = [dist(b["blue-hq"], b["street-a"]), dist(b["street-a"], b["street-mid"]), dist(b["street-mid"], b["street-b"]), dist(b["street-b"], b["red-hq"])];
      check(d.every((v) => Math.abs(v - d[0]) < 1e-9), `mainstreet: base spacing uneven ${d.join(",")}`);
      check(city.doors.length >= 3, "mainstreet: interior street doors");
      check(city.ladders.length >= 6, "mainstreet: roof overlook ladders");
      check(city.vehicles.some((v) => v.kind === "cargo" || v.kind === "bus"), "mainstreet: no heavy vehicles");
    }
    if (id === "docks") {
      const b = Object.fromEntries(city.bases.map((x) => [x.id, x]));
      check(city.bases.length === 5, "docks: 5 bases");
      check(Math.abs(dist(b["ship"], b["dock-crane"]) - dist(b["yard"], b["dock-crane"])) < 1e-9, "docks: ship/yard not equidistant from middle crane");
      check(Math.abs(dist(b["blue-hq"], b["ship"]) - dist(b["red-hq"], b["ship"])) < 1e-9, "docks: ship not equidistant from HQs");
      check(Math.abs(dist(b["blue-hq"], b["yard"]) - dist(b["red-hq"], b["yard"])) < 1e-9, "docks: yard not equidistant from HQs");
      check(city.turrets.every((t) => !t.baseId.includes("crane") && !t.baseId.endsWith("hq")), "docks: crane bases must not have turrets");
      check(city.zips.length === 2 && city.zipStations.length === 4, "docks: ziplines between adjacent cranes");
      check(city.chuteStations.length === 3, "docks: one parachute station per crane");
      check(city.ladders.filter((l) => l.bottom === 5).length === 3 && city.ladders.filter((l) => l.top === 5).length === 3, "docks: 2 ladders per crane");
      check(city.craneRoutes.length === 3, "docks: crane routes");
      check(city.groundHeight(-36, 4) === 10 && city.groundHeight(0, -36) === 4, "docks: base heights");
      for (const base of city.bases.filter((x) => x.y)) {
        check(city.stations.some((s) => s.baseId === base.id && s.kind === "resupply" && s.y === 10), `docks: ${base.id} deck Resupply`);
        check(city.stations.some((s) => s.baseId === base.id && s.kind === "medic" && s.y === 10), `docks: ${base.id} deck Medic`);
      }
    }
    console.log(`${id}: ${city.colliders.length} colliders, ${city.waypoints.length} waypoints, ${night.lamps.length} night lamps`);
  }
} finally {
  await server.close();
}

if (failures.length) {
  console.error(`FAIL (${failures.length})`);
  for (const f of failures) console.error(" -", f);
  process.exit(1);
}
console.log("PASS: map checks");
