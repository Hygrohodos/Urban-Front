// Barricades: civilians cannot path through them, zombies can but need several seconds to bash through.
// Run with: node zrt/tests/barricade.mjs
import { loadSim, makeChecker } from "./_load.mjs";

const { check, finish } = makeChecker();
const t = await loadSim();
const { Sim } = await t.load("/zrt/src/sim/sim.ts");
const { KIND_ZOMBIE, Z_SEEK } = await t.load("/zrt/src/sim/crowd.ts");
const map = t.gen.generateMap();

try {
  const sim = new Sim({ difficulty: "medium", population: 0, map, seed: 9 });
  sim.patientZeroSpawned = true;
  const b = map.buildings[3];
  const lobby = map.rooms.find((r) => r.building === b.id && r.type === "lobby" && r.level === 0);
  const nav = sim.nav;
  const door = map.doors[b.frontDoor];

  check(nav.findPath(b.frontNode, lobby.node, false) !== null, "civilians can reach the lobby through an open door");
  sim.crowd.setBarricade(door.id);
  check(door.barricadeHp > 0, "barricade applied");
  check(nav.findPath(b.frontNode, lobby.node, false) === null, "civilians cannot path through a barricaded front door (the building is sealed)");
  check(nav.findPath(b.frontNode, lobby.node, true) !== null, "zombies still plan a route through it (they bash)");

  // A zombie sent into the building has to break the barricade first.
  const c = sim.crowd;
  const sx = map.nav.x[b.frontNode];
  const sz = map.nav.z[b.frontNode];
  const z = c.spawnZombieAt(sx, 0, sz);
  c.state[z] = Z_SEEK;
  // Keep the player out of sight so the zombie sticks to its route (this also exercises the far-LOD bash path).
  sim.player.x = sx > 0 ? sx - 120 : sx + 120;
  sim.player.z = sz;
  c.requestPath(z, lobby.node);
  let time = 0;
  let brokeAt = -1;
  let inside = -1;
  for (let i = 0; i < 60 * 40 && inside < 0; i++) {
    time += 1 / 30;
    sim.update(1 / 30, { mx: 0, mz: 0, jump: false, fire: false, barricade: false });
    if (brokeAt < 0 && door.barricadeHp <= 0) brokeAt = time;
    const dx = c.x[z] - map.nav.x[lobby.node];
    const dz = c.z[z] - map.nav.z[lobby.node];
    if (c.kind[z] === KIND_ZOMBIE && Math.hypot(dx, dz) < 1.5) inside = time;
  }
  console.log(`barricade broke after ${brokeAt.toFixed(1)} s, zombie reached the lobby after ${inside.toFixed(1)} s`);
  check(brokeAt >= 5, `a single zombie needs several seconds to bash a barricade (took ${brokeAt.toFixed(1)} s)`);
  check(brokeAt > 0 && brokeAt < 20, "but it does get through");
  check(inside > brokeAt, "it only gets inside after the door gives way");

  // Holding the barricade control builds one on the nearest door.
  const sim2 = new Sim({ difficulty: "easy", population: 0, map, seed: 2 });
  const d2 = map.doors.find((d) => d.building === 5 && !d.front && d.level === 0);
  sim2.player.x = d2.x;
  sim2.player.z = d2.z + (d2.axis === 0 ? 1.0 : 0);
  sim2.player.x += d2.axis === 1 ? 1.0 : 0;
  sim2.player.y = d2.y;
  for (let i = 0; i < 30 * 5 && d2.barricadeHp <= 0; i++) sim2.update(1 / 30, { mx: 0, mz: 0, jump: false, fire: false, barricade: true });
  check(d2.barricadeHp > 0, "holding barricade near a door completes a barricade");
} finally {
  await t.server.close();
}
finish("barricade");
