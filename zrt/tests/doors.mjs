// Every enterable building has an entrance on each exterior side that faces open ground, each door is on the
// footpath/alley network, keeps clear of cars and crates, and a civilian can really walk in through it.
// Run with: node zrt/tests/doors.mjs
import { loadSim, makeChecker } from "./_load.mjs";

const { check, finish } = makeChecker();
const t = await loadSim();
try {
  const cars = await t.load("/zrt/src/map/cars.ts");
  const map = t.gen.generateMap(20260101);
  const world = new t.world.World(map);
  const nav = new t.nav.Nav(world);
  const n = map.nav;
  for (const d of map.doors) d.openT = 1;

  const inBuilding = (x, z, ex) => map.buildings.some((o) => x > o.x0 - ex && x < o.x1 + ex && z > o.z0 - ex && z < o.z1 + ex);
  const free = (x, z) => Math.abs(x) < 198 && Math.abs(z) < 198 && !inBuilding(x, z, 0.5);
  const carHit = (x, z, m) => map.cars.some((c) => cars.insideCar(c, x, z, m));

  const walkNodes = [];
  for (let i = 0; i < n.count; i++) if (n.lane[i] === 2 && n.building[i] < 0) walkNodes.push(i);
  const origin = walkNodes.find((i) => Math.hypot(n.x[i], n.z[i]) < 60) ?? walkNodes[0];

  let doorsChecked = 0;
  let sidesOpen = 0;
  const out = { x: 0, z: 0 };
  for (const b of map.buildings) {
    const cx = (b.x0 + b.x1) / 2;
    const cz = (b.z0 + b.z1) / 2;
    const ground = map.doors.filter((d) => d.building === b.id && d.level === 0 && d.y === 0);
    const sides = [
      { name: "west", x: b.x0, z: cz, px: b.x0 - 3, pz: cz, on: (d) => Math.abs(d.x - b.x0) < 0.4 },
      { name: "east", x: b.x1, z: cz, px: b.x1 + 3, pz: cz, on: (d) => Math.abs(d.x - b.x1) < 0.4 },
      { name: "north", x: cx, z: b.z0, px: cx, pz: b.z0 - 3, on: (d) => Math.abs(d.z - b.z0) < 0.4 },
      { name: "south", x: cx, z: b.z1, px: cx, pz: b.z1 + 3, on: (d) => Math.abs(d.z - b.z1) < 0.4 },
    ];
    const exterior = [];
    for (const s of sides) {
      const doors = ground.filter((d) => s.on(d) && n.building[d.nodeA] === b.id);
      if (!free(s.px, s.pz)) {
        check(doors.length === 0, `building ${b.id} ${s.name}: blocked side must have no door`);
        continue;
      }
      sidesOpen++;
      check(doors.length >= 1, `building ${b.id} has no door on its open ${s.name} side`);
      for (const d of doors) {
        exterior.push(d);
        doorsChecked++;
        // Roughly centred on the wall.
        const off = s.name === "west" || s.name === "east" ? Math.abs(d.z - cz) : Math.abs(d.x - cx);
        check(off < 6, `building ${b.id} ${s.name} door is ${off.toFixed(1)} m off the wall centre`);
        // Clear of cars and outdoor crates, outside and in the approach.
        for (const dist of [1.5, 3, 4.5]) {
          const ox = s.name === "west" ? d.x - dist : s.name === "east" ? d.x + dist : d.x;
          const oz = s.name === "north" ? d.z - dist : s.name === "south" ? d.z + dist : d.z;
          check(!carHit(ox, oz, 0.6), `building ${b.id} ${s.name} door has a car ${dist} m in front`);
        }
        for (const c of map.ammoCrates) check(Math.hypot(c.x - d.x, c.z - d.z) > 1.8 || c.y !== d.y, `building ${b.id} ${s.name} door has an ammo crate on it`);
        // Door sits on the pavement / alley network: a calm civilian path from the street reaches its outside node.
        const p = nav.findPath(origin, d.nodeA, false, true);
        check(p !== null, `no calm footpath route to building ${b.id} ${s.name} door`);
      }
    }
    check(sidesOpen > 0, "no open sides at all");

    // A civilian reaches the interior through each door even when every other entrance is barricaded.
    for (const d of exterior) {
      for (const o of exterior) o.barricadeHp = o === d ? 0 : 5;
      const room = map.rooms.find((r) => r.building === b.id && r.level === 0 && r.type === "corridor");
      const p = nav.findPath(origin, room.node, false, false);
      check(p !== null && [...p].includes(d.nodeA) && [...p].includes(d.nodeB), `civilian cannot enter building ${b.id} through door ${d.id}`);
      // And physically walk the doorway (collision-checked).
      let x = n.x[d.nodeA];
      let z = n.z[d.nodeA];
      let ok = true;
      for (const target of [d.nodeB, d.nodeA]) {
        let steps = 0;
        while (Math.hypot(n.x[target] - x, n.z[target] - z) > 0.25 && ok) {
          if (steps++ > 200) ok = false;
          const dd = Math.hypot(n.x[target] - x, n.z[target] - z);
          const s = Math.min(0.1, dd);
          world.moveCircle(x, z, 0, ((n.x[target] - x) / dd) * s, ((n.z[target] - z) / dd) * s, 0.3, out);
          x = out.x;
          z = out.z;
        }
      }
      check(ok, `door ${d.id} of building ${b.id} cannot be walked through`);
      for (const o of exterior) o.barricadeHp = 0;
    }
  }
  check(sidesOpen >= map.buildings.length * 4 - 8, `expected ~4 open sides per building (got ${sidesOpen} for ${map.buildings.length})`);
  console.log(`checked ${doorsChecked} exterior doors on ${map.buildings.length} buildings (${sidesOpen} open sides)`);
} finally {
  await t.server.close();
}
finish("doors");
