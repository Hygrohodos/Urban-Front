// Night mode: indoor spawn ratio, outdoor patient zero, a night zombie reaching a 2nd-floor room, power cuts.
// Run with: node zrt/tests/night.mjs
import { loadSim, makeChecker } from "./_load.mjs";

const { check, finish } = makeChecker();
const t = await loadSim();
const { Sim } = await t.load("/zrt/src/sim/sim.ts");
const { KIND_CIV, KIND_ZOMBIE } = await t.load("/zrt/src/sim/crowd.ts");
const { POWER_CUT_ZOMBIES, NIGHT_INDOOR_START } = t.config;
const map = t.gen.generateMap();
const IDLE = { mx: 0, mz: 0, jump: false, fire: false, barricade: false };

try {
  // ---- indoor spawn ratio: 85-90% inside, sleepers on every floor
  const night = new Sim({ difficulty: "medium", population: 400, map, seed: 5, night: true });
  const day = new Sim({ difficulty: "medium", population: 400, map, seed: 5 });
  const frac = (s) => {
    let inside = 0;
    let upper = 0;
    let n = 0;
    const c = s.crowd;
    for (let i = 0; i < c.count; i++) {
      if (c.kind[i] !== KIND_CIV) continue;
      n++;
      if (s.world.buildingAt(c.x[i], c.z[i])) {
        inside++;
        if (c.y[i] >= 1) upper++;
      }
    }
    return { inside: inside / n, upper, n };
  };
  const nf = frac(night);
  const df = frac(day);
  check(nf.inside >= 0.84 && nf.inside <= 0.91, `night: 85-90% of civilians start indoors (${(nf.inside * 100).toFixed(1)}%)`);
  check(df.inside < 0.45, `day indoor share unchanged (${(df.inside * 100).toFixed(1)}%)`);
  check(nf.upper > 100, `night sleepers spread over upper floors (${nf.upper})`);
  check(NIGHT_INDOOR_START >= 0.85 && NIGHT_INDOOR_START <= 0.9, "NIGHT_INDOOR_START in range");

  // ---- patient zero starts outdoors or in a stairwell
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const s = new Sim({ difficulty: "easy", population: 400, map, seed, night: true });
    for (let k = 0; k < 60 && !s.patientZeroSpawned; k++) s.update(0.05, IDLE);
    const c = s.crowd;
    let z = -1;
    for (let i = 0; i < c.count; i++) if (c.kind[i] === KIND_ZOMBIE) z = i;
    const b = z >= 0 ? s.world.buildingAt(c.x[z], c.z[z]) : null;
    const sh = b ? b.shaft : null;
    const ok = z >= 0 && (!b || (c.x[z] >= sh.x0 && c.x[z] <= sh.x1 && c.z[z] >= sh.z0 && c.z[z] <= sh.z1));
    check(ok, `night seed ${seed}: patient zero starts outdoors or in a stairwell`);
  }

  // ---- a night zombie reaches a 2nd-floor room (smells the sleeper, climbs the stairs)
  let reached = 0;
  let runs = 0;
  for (const [bi, seed] of [[3, 31], [10, 32], [17, 33]]) {
    const b = map.buildings[bi];
    const room = map.rooms.filter((r) => r.building === b.id && r.level >= 2 && (r.type === "apartment" || r.type === "office")).sort((a, c) => a.level - c.level)[0];
    if (!room) continue;
    runs++;
    const s = new Sim({ difficulty: "hard", population: 0, map, seed, night: true });
    s.patientZeroSpawned = true;
    const c = s.crowd;
    const y = room.level * b.levelHeight;
    const civ = c.spawnCivilianAt((room.x0 + room.x1) / 2, y, (room.z0 + room.z1) / 2);
    const zb = c.spawnZombieAt(b.frontNode >= 0 ? map.nav.x[b.frontNode] : b.x0 - 3, 0, b.frontNode >= 0 ? map.nav.z[b.frontNode] : b.z0 - 3);
    s.player.x = -190;
    s.player.z = -190;
    let top = 0;
    for (let k = 0; k < 20 * 150; k++) {
      s.update(0.05, IDLE);
      if (c.kind[zb] === KIND_ZOMBIE) top = Math.max(top, c.y[zb]);
      if (c.kind[civ] !== KIND_CIV) break;
    }
    const infected = c.kind[civ] !== KIND_CIV;
    if (infected || top >= y - 1) reached++;
  }
  check(runs > 0 && reached === runs, `night zombie reaches a 2nd-floor room (${reached}/${runs})`);

  // ---- power cut: 10 zombies inside one building cut its power; others stay lit; civilians inside panic
  const pc = new Sim({ difficulty: "medium", population: 0, map, seed: 9, night: true });
  pc.patientZeroSpawned = true;
  const b0 = map.buildings[2];
  const lit = map.buildings[6];
  const room = map.rooms.find((r) => r.building === b0.id && r.level === 0 && r.x1 - r.x0 > 3 && r.z1 - r.z0 > 3);
  const cx = (room.x0 + room.x1) / 2;
  const cz = (room.z0 + room.z1) / 2;
  const civ = pc.crowd.spawnCivilianAt(cx + 0.2, 0, cz + 0.2);
  pc.player.x = -190;
  pc.player.z = -190;
  for (let k = 0; k < POWER_CUT_ZOMBIES - 1; k++) pc.crowd.spawnZombieAt(cx + 0.5 * k - 2, 0, cz - 1);
  for (let k = 0; k < 20; k++) pc.update(0.05, IDLE);
  check(!pc.powerOut[b0.id], "9 zombies inside do not cut the power");
  pc.crowd.spawnZombieAt(cx + 2.5, 0, cz + 1);
  let cut = false;
  let screamed = false;
  for (let k = 0; k < 40; k++) {
    pc.update(0.05, IDLE);
    for (const e of pc.drainEvents()) {
      if (e.type === "powercut") cut = true;
      if (e.type === "scream") screamed = true;
    }
  }
  check(pc.powerOut[b0.id] && cut, "10 zombies inside one building cut its power (powercut event)");
  check(!pc.powerOut[lit.id], "other buildings stay lit");
  check(screamed || pc.crowd.kind[civ] !== KIND_CIV, "civilians inside the dark building scream or are caught");
  for (let k = 0; k < 400; k++) pc.update(0.05, IDLE);
  check(pc.powerOut[b0.id], "power stays out for the rest of the mission");
} finally {
  await t.server.close();
}
finish("night");
