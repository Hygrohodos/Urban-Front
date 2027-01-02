// Transmission rules: instant infection on touch, zombie speed = 2x civilian speed in motion, reinforcements by infection %.
// Run with: node zrt/tests/infection.mjs
import { loadSim, makeChecker } from "./_load.mjs";

const { check, finish } = makeChecker();
const t = await loadSim();
const { Sim } = await t.load("/zrt/src/sim/sim.ts");
const { KIND_CIV, KIND_ZOMBIE } = await t.load("/zrt/src/sim/crowd.ts");
const map = t.gen.generateMap();
const ctl = { mx: 0, mz: 0, jump: false, fire: false, barricade: false };

function fresh(difficulty = "medium", population = 0) {
  const sim = new Sim({ difficulty, population, map, seed: 3 });
  // Put the player right next to the action so everything runs at full (near) detail.
  sim.player.x = 0;
  sim.player.z = 12;
  sim.patientZeroSpawned = true;
  return sim;
}

try {
  // --- Instant infection ------------------------------------------------------------------------------------------
  {
    const sim = fresh();
    const c = sim.crowd;
    const z = c.spawnZombieAt(0, 0, 0);
    const a = c.spawnCivilianAt(0.5, 0, 0);
    const b = c.spawnCivilianAt(-0.4, 0, 0.5);
    const far = c.spawnCivilianAt(6, 0, 0);
    check(c.zombies === 1 && c.civAlive === 3, "starts with 1 zombie, 3 civilians");
    c.update(0.016, 1, sim.player, sim.bots);
    check(c.kind[a] === KIND_ZOMBIE && c.kind[b] === KIND_ZOMBIE, "civilians touched by a zombie turn in the same tick");
    check(c.kind[far] === KIND_CIV, "a civilian out of reach is untouched on that tick");
    check(c.zombies === 3 && c.civAlive === 1 && c.everInfected === 2, `counts after touch: zombies=${c.zombies} civ=${c.civAlive} ever=${c.everInfected}`);
    check(c.kind[z] === KIND_ZOMBIE, "original zombie unchanged");
    // The new zombies spread it on in turn (chain reaction): run a few seconds, nobody can hide on an open street.
    let ts = 1;
    for (let i = 0; i < 400 && c.civAlive > 0; i++) {
      ts += 0.016;
      c.update(0.016, ts, sim.player, sim.bots);
    }
    check(c.civAlive === 0 && c.zombies === 4, `the remaining civilian is eventually caught (zombies=${c.zombies})`);
    check(c.everInfected === 3, "ever-infected counts every conversion");
  }

  // --- Speed: hunting zombie vs fleeing civilian, measured from real movement -------------------------------------------
  {
    const sim = fresh("easy");
    const c = sim.crowd;
    // Long open street along z=0: zombie 20 m west of a civilian who sees it (easy civilians notice zombies at 28 m).
    // Easy zombies only spot people at 8 m, so widen their sight for this block: it measures speeds, not balance.
    const easyRules = t.config.RULES.easy;
    const savedSight = easyRules.zombieSight;
    easyRules.zombieSight = [30, 30];
    const civ = c.spawnCivilianAt(-20, 0, 0);
    const zom = c.spawnZombieAt(-40, 0, 0);
    sim.player.x = -30;
    sim.player.z = 8;
    let ts = 1;
    const step = (n) => {
      for (let i = 0; i < n; i++) {
        ts += 0.016;
        c.update(0.016, ts, sim.player, sim.bots);
      }
    };
    step(60); // warm up: sensing, path request, first moves
    check(c.state[civ] === 2, "easy civilian is fleeing after seeing a zombie");
    const z0 = [c.x[zom], c.z[zom]];
    const c0 = [c.x[civ], c.z[civ]];
    let zMax = 0;
    let cMax = 0;
    for (let i = 0; i < 30; i++) {
      step(1);
      zMax = Math.max(zMax, c.speed[zom]);
      cMax = Math.max(cMax, c.speed[civ]);
    }
    const dz = Math.hypot(c.x[zom] - z0[0], c.z[zom] - z0[1]);
    const dc = Math.hypot(c.x[civ] - c0[0], c.z[civ] - c0[1]);
    check(Math.abs(zMax - 2 * cMax) < 1e-3, `zombie speed ${zMax} = 2 x civilian speed ${cMax}`);
    check(Math.abs(zMax - t.config.ZOMBIE_SPEED) < 1e-3, "chasing zombie moves at ZOMBIE_SPEED");
    check(Math.abs(cMax - t.config.CIV_SPEED) < 1e-3, "fleeing civilian moves at CIV_SPEED");
    easyRules.zombieSight = savedSight;
    check(dz > 1.5 * dc, `zombie covers clearly more ground than the fleeing civilian in 0.5 s (${dz.toFixed(2)} vs ${dc.toFixed(2)})`);
  }

  // --- Reinforcements by infection percentage ----------------------------------------------------------------------
  {
    const population = 50;
    const expect = [[9, 0], [10, 1], [19, 1], [20, 2], [30, 3], [40, 4], [50, 4]];
    for (const [infected, bots] of expect) {
      const sim = fresh("medium", 0);
      sim.patientZeroSpawned = true;
      Object.defineProperty(sim, "population", { value: population });
      sim.crowd.everInfected = infected;
      // keep the mission running: one zombie alive
      sim.crowd.spawnZombieAt(60, 0, 0);
      sim.update(0.016, ctl);
      check(sim.bots.length === bots, `${infected}/${population} infected (${(infected / population) * 100}%) -> ${bots} bots (got ${sim.bots.length})`);
      // (The 70% nuke-device helicopter carries cargo, not a squad bot, so it is not counted here.)
      check(sim.helis.filter((h) => !h.cargo).length === bots, "one helicopter per reinforcement");
    }
    // Later infections add more, never exceeding four, even with several updates.
    const sim = fresh("medium", 0);
    Object.defineProperty(sim, "population", { value: population });
    sim.crowd.spawnZombieAt(60, 0, 0);
    for (const infected of [10, 20, 30, 40, 50]) {
      sim.crowd.everInfected = infected;
      sim.update(0.016, ctl);
      sim.update(0.016, ctl);
    }
    check(sim.bots.length === 4, "capped at 4 squad bots");
  }

  // --- Drop point: on the roof when the player is inside a building -----------------------------------------------------
  {
    const sim = fresh("easy", 0);
    const b = map.buildings[5];
    sim.player.x = (b.x0 + b.x1) / 2;
    sim.player.z = (b.z0 + b.z1) / 2;
    sim.player.y = 0;
    const d = sim.dropPoint();
    check(d.roof && Math.abs(d.y - b.floors * b.levelHeight) < 1e-6, "player indoors -> bots rope onto that building's roof");
    sim.player.x = 0;
    sim.player.z = 0;
    const o = sim.dropPoint();
    check(!o.roof && Math.hypot(o.x, o.z) < 20, "player outdoors -> bots rope in close to the player");
  }

  // --- Friendly fire counts against you ----------------------------------------------------------------------------------
  {
    const sim = fresh("medium", 0);
    const c = sim.crowd;
    sim.player.x = 0;
    sim.player.z = 0;
    sim.player.yaw = 0; // facing -z
    const civ = c.spawnCivilianAt(0, 0, -6);
    c.update(0.016, 1, sim.player, sim.bots); // fill the grids
    sim.player.fireCd = 0;
    sim.update(0.016, { ...ctl, fire: true });
    check(c.kind[civ] === 0 || c.civKilled >= 1, "a civilian in the line of fire dies");
    check(c.civKilled === 1, "friendly kill is counted");
  }
} finally {
  await t.server.close();
}
finish("infection");
