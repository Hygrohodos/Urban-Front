// Zombie AI: routes through doors and stairs (no pressing into walls), smells people indoors, barricade HP breaks.
// Run with: node zrt/tests/zombie-ai.mjs
import { loadSim, makeChecker } from "./_load.mjs";

const { check, finish } = makeChecker();
const t = await loadSim();
const { Sim } = await t.load("/zrt/src/sim/sim.ts");
const { KIND_NONE, KIND_ZOMBIE, KIND_CIV, C_WAIT, Z_WANDER } = await t.load("/zrt/src/sim/crowd.ts");
const { BARRICADE_HP, ZOMBIE_BASH_DPS, ZOMBIE_SMELL } = t.config;
const map = t.gen.generateMap();
const IDLE = { mx: 0, mz: 0, jump: false, fire: false, barricade: false };

try {
  // ---- barricade HP: about 8 s for one zombie
  check(BARRICADE_HP / ZOMBIE_BASH_DPS >= 7.5 && BARRICADE_HP / ZOMBIE_BASH_DPS <= 8.5, `barricade takes ~8 s for one zombie (${BARRICADE_HP / ZOMBIE_BASH_DPS} s)`);
  check(ZOMBIE_SMELL >= 24 && ZOMBIE_SMELL <= 26, "zombies smell people indoors at ~25 m");

  // ---- chase an indoor civilian on an upper floor, several seeds
  let worst = 0;
  let reached = 0;
  let runs = 0;
  let bashHits = 0;
  for (const [bi, seed] of [[3, 21], [10, 22], [17, 23]]) {
    const b = map.buildings[bi];
    const room = map.rooms.filter((r) => r.building === b.id && r.level >= 1 && (r.type === "apartment" || r.type === "office")).sort((a, c) => c.level - a.level)[0];
    if (!room) continue;
    runs++;
    const sim = new Sim({ difficulty: "easy", population: 0, map, seed });
    sim.patientZeroSpawned = true;
    const c = sim.crowd;
    const civ = c.spawnCivilianAt(map.nav.x[room.node], map.nav.y[room.node], map.nav.z[room.node]);
    c.state[civ] = C_WAIT;
    c.timer[civ] = 1e6;
    // Zombies start ~18 m outside the building on the open side; the player watches from a little way off.
    const zs = [];
    const fx = map.nav.x[b.frontNode];
    const fz = map.nav.z[b.frontNode];
    // Start on an open street node 15-22 m (horizontally) from the target room, i.e. inside smelling range but outside.
    let sn = -1;
    for (let n = 0; n < map.nav.count && sn < 0; n++) {
      const d = Math.hypot(map.nav.x[n] - map.nav.x[room.node], map.nav.z[n] - map.nav.z[room.node]);
      if (map.nav.flag[n] === 0 && map.nav.building[n] < 0 && map.nav.y[n] === 0 && d > 15 && d < 22) sn = n;
    }
    for (let k = 0; k < 4; k++) zs.push(c.spawnZombieAt(map.nav.x[sn] + k * 1.0, 0, map.nav.z[sn] + k * 1.0));
    // The watcher stands on an open street node about 50-70 m away, out of the zombies' sight.
    const nv = map.nav;
    let pn = -1;
    for (let n = 0; n < nv.count && pn < 0; n++) {
      const d = Math.hypot(nv.x[n] - fx, nv.z[n] - fz);
      if (nv.flag[n] === 0 && nv.building[n] < 0 && nv.y[n] === 0 && d > 50 && d < 70) pn = n;
    }
    sim.player.x = nv.x[pn];
    sim.player.z = nv.z[pn];
    sim.player.y = 0;
    const press = new Map();
    const last = new Map();
    const dt = 1 / 30;
    let done = false;
    for (let s = 0; s < 30 * 100 && !done; s++) {
      sim.update(dt, IDLE);
      const time = s * dt;
      for (const z of zs) {
        if (c.kind[z] !== KIND_ZOMBIE) continue;
        const l = last.get(z) ?? { x: c.x[z], z: c.z[z], t: time };
        if (time - l.t >= 0.5) {
          const moved = Math.hypot(c.x[z] - l.x, c.z[z] - l.z);
          const wantsToMove = c.speed[z] > 0.1 && sim.time - c.bashT[z] > 0.6 && c.state[z] !== Z_WANDER;
          press.set(z, wantsToMove && moved < 0.2 ? (press.get(z) ?? 0) + 0.5 : 0);
          worst = Math.max(worst, press.get(z));
          last.set(z, { x: c.x[z], z: c.z[z], t: time });
        } else if (!last.has(z)) last.set(z, l);
        if (Math.hypot(c.x[z] - map.nav.x[room.node], c.z[z] - map.nav.z[room.node]) < 3 && Math.abs(c.y[z] - room.y) < 1.5) done = true;
      }
      if (c.kind[civ] !== KIND_CIV) done = true; // a zombie reached and turned them
    }
    if (process.argv.includes("--dbg")) console.log(`b${bi} room L${room.level} done=${done}`, zs.map((z) => `k${c.kind[z]} s${c.state[z]} ${c.x[z].toFixed(0)},${c.y[z].toFixed(1)},${c.z[z].toFixed(0)}`).join(" | "), "room", map.nav.x[room.node].toFixed(0), map.nav.z[room.node].toFixed(0), "civ kind", c.kind[civ]);
    if (done) reached++;
    if (c.kind[civ] !== KIND_CIV) done = true; // turned: a zombie got to them
    bashHits += c.stuckEvents;
  }
  check(runs >= 2, "test rooms found");
  check(reached >= Math.ceil(runs * 0.66), `zombies smell an upper-floor civilian and reach the room through doors and stairs (${reached}/${runs})`);
  check(worst <= 2, `no zombie presses against a wall for more than 2 s (worst ${worst.toFixed(1)} s, ${bashHits} watchdog escalations)`);

  // ---- barricade breaks: HP drops and it breaks after about 8 s
  {
    const sim = new Sim({ difficulty: "medium", population: 0, map, seed: 5 });
    sim.patientZeroSpawned = true;
    const b = map.buildings[6];
    const c = sim.crowd;
    const doors = map.doors.filter((d) => d.building === b.id && d.level === 0 && d.y === 0);
    for (const d of doors) c.setBarricade(d.id);
    const civ = c.spawnCivilianAt(map.nav.x[b.frontNode], 0, map.nav.z[b.frontNode]);
    void civ;
    const lobby = map.rooms.find((r) => r.building === b.id && r.type === "lobby" && r.level === 0);
    const z = c.spawnZombieAt(map.nav.x[b.frontNode], 0, map.nav.z[b.frontNode]);
    sim.player.x = map.nav.x[b.frontNode] > 0 ? -150 : 150;
    sim.player.z = 150;
    c.requestPath(z, lobby.node);
    let min = BARRICADE_HP;
    let broke = -1;
    for (let s = 0; s < 30 * 40 && broke < 0; s++) {
      sim.update(1 / 30, IDLE);
      for (const d of doors) {
        if (d.barricadeHp > 0) min = Math.min(min, d.barricadeHp);
        else if (broke < 0 && min < BARRICADE_HP) broke = s / 30;
      }
    }
    check(min < BARRICADE_HP, "zombie bashing lowers barricade HP");
    check(broke > 0, "barricade breaks when HP hits 0");
  }

  // ---- indoor spawn ratio (day maps): 35-40% start inside, spread over floors
  {
    const sim = new Sim({ difficulty: "medium", population: 400, map, seed: 31 });
    const c = sim.crowd;
    let inside = 0;
    let upper = 0;
    let n = 0;
    for (let i = 0; i < c.count; i++) {
      if (c.kind[i] === KIND_NONE) continue;
      n++;
      if (map.nav.flag[c.lastNode[i]] === 1) {
        inside++;
        if (c.y[i] > 1) upper++;
      }
    }
    const ratio = inside / n;
    console.log(`indoor start ${(ratio * 100).toFixed(1)}% of ${n}, ${upper} on upper floors`);
    check(ratio >= 0.33 && ratio <= 0.42, `35-40% of civilians start indoors (${(ratio * 100).toFixed(1)}%)`);
    check(upper > inside * 0.3, "indoor starters are spread over upper floors too");
  }
} finally {
  await t.server.close();
}
finish("zombie-ai");
