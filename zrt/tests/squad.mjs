// Reinforcements: helicopter + fast rope outdoors, rooftop drop and stairwell descent when the player is indoors.
// Also the difficulty damage rules (10 / 25 / one bite). Run with: node zrt/tests/squad.mjs
import { loadSim, makeChecker } from "./_load.mjs";

const { check, finish } = makeChecker();
const t = await loadSim();
const { Sim } = await t.load("/zrt/src/sim/sim.ts");
const map = t.gen.generateMap();
const idle = { mx: 0, mz: 0, jump: false, fire: false, barricade: false };

function run(sim, seconds, until) {
  for (let s = 0; s < seconds; s += 1 / 30) {
    sim.update(1 / 30, idle);
    if (until && until()) return s;
  }
  return -1;
}

try {
  // Outdoors: the bot ropes down near the player.
  {
    const sim = new Sim({ difficulty: "medium", population: 0, map, seed: 4 });
    sim.patientZeroSpawned = true;
    sim.crowd.spawnZombieAt(150, 0, 150); // keep the mission alive
    sim.crowd.everInfected = 0;
    Object.defineProperty(sim, "population", { value: 10 });
    sim.crowd.everInfected = 2; // 20%
    sim.update(1 / 30, idle);
    check(sim.helis.length === 1 && sim.bots.length === 1, "20% infected calls one helicopter");
    const bot = sim.bots[0];
    const t0 = run(sim, 60, () => bot.alive);
    check(t0 > 0, `bot lands (after ${t0.toFixed(1)} s)`);
    const d = Math.hypot(bot.x - sim.player.x, bot.z - sim.player.z);
    check(d < 25, `outdoor drop lands close to the player (${d.toFixed(1)} m)`);
    check(!sim.world.buildingAt(bot.x, bot.z), "and not on a building");
    run(sim, 12);
    check(sim.helis.length === 0, "helicopter leaves after the drop");
    const d2 = Math.hypot(bot.x - sim.player.x, bot.z - sim.player.z);
    check(d2 < 12, `bot stays with the player (${d2.toFixed(1)} m)`);
  }

  // Indoors: roof drop, then down the stairwell to the player.
  for (const diff of ["easy", "medium", "hard"]) {
    const sim = new Sim({ difficulty: diff, population: 0, map, seed: 4 });
    sim.patientZeroSpawned = true;
    sim.crowd.spawnZombieAt(150, 0, -150);
    Object.defineProperty(sim, "population", { value: 10 });
    const b = map.buildings.find((x) => x.floors >= 3);
    const lobby = map.rooms.find((r) => r.building === b.id && r.type === "lobby" && r.level === 0);
    sim.player.x = (lobby.x0 + lobby.x1) / 2;
    sim.player.z = (lobby.z0 + lobby.z1) / 2;
    sim.crowd.everInfected = 2;
    sim.update(1 / 30, idle);
    const bot = sim.bots[0];
    const h = sim.helis[0];
    const roofY = b.floors * b.levelHeight;
    check(Math.abs(h.groundY - roofY) < 1e-6, `${diff}: helicopter drops onto the roof of the player's building`);
    let wasOnRoof = false;
    const t1 = run(sim, 240, () => {
      if (bot.alive && Math.abs(bot.y - roofY) < 0.5) wasOnRoof = true;
      return bot.alive && wasOnRoof && Math.hypot(bot.x - sim.player.x, bot.z - sim.player.z) < 8 && Math.abs(bot.y - sim.player.y) < 1.5;
    });
    check(wasOnRoof, `${diff}: bot landed on the roof`);
    check(t1 > 0, `${diff}: bot came down the stairwell and reached the player (${t1 > 0 ? t1.toFixed(0) + " s" : "never"}; at ${bot.x.toFixed(1)},${bot.y.toFixed(1)},${bot.z.toFixed(1)})`);
  }

  // Bite damage by difficulty.
  for (const [diff, expectHp, expectAlive] of [["easy", 90, true], ["medium", 75, true], ["hard", 0, false]]) {
    // Stop after the first bite lands and check its effect.
    const sim2 = new Sim({ difficulty: diff, population: 0, map, seed: 4 });
    sim2.patientZeroSpawned = true;
    sim2.crowd.spawnZombieAt(0.8, 0, 0);
    sim2.player.x = 0;
    sim2.player.z = 0;
    let bites = 0;
    const orig = sim2.crowd.hooks.bite;
    sim2.crowd.hooks.bite = (tg, zi) => {
      bites++;
      orig(tg, zi);
    };
    for (let i = 0; i < 60 && bites < 1; i++) sim2.update(1 / 30, idle);
    check(sim2.player.hp === expectHp || (!expectAlive && sim2.player.hp <= 0), `${diff}: first bite leaves ${expectHp} hp (got ${sim2.player.hp})`);
    check(sim2.player.alive === expectAlive, `${diff}: player alive after one bite = ${expectAlive}`);
    if (diff === "hard") {
      sim2.update(1 / 30, idle);
      check(sim2.phase === "lost" && sim2.result && !sim2.result.survived && sim2.result.stars === 0, "hard: one bite fails the mission");
    }
  }

  // Hard: a bitten squad bot turns into a zombie.
  {
    const sim = new Sim({ difficulty: "hard", population: 0, map, seed: 4 });
    sim.patientZeroSpawned = true;
    sim.player.x = -150;
    sim.player.z = -150;
    sim.crowd.spawnZombieAt(150, 0, 150);
    Object.defineProperty(sim, "population", { value: 10 });
    sim.crowd.everInfected = 2;
    sim.update(1 / 30, idle);
    const bot = sim.bots[0];
    run(sim, 60, () => bot.alive);
    const before = sim.crowd.zombies;
    sim.crowd.hooks.bite(-2, 0);
    check(!bot.alive && sim.crowd.zombies === before + 1, "hard: a bitten bot becomes a zombie");
  }
} finally {
  await t.server.close();
}
finish("squad");
