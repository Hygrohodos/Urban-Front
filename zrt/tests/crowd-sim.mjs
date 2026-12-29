// Soak test: 400 civilians + patient zero for a few simulated minutes. Checks sanity (no NaN, nobody inside walls
// or underground, counts add up) and reports the CPU cost per update. Run with: node zrt/tests/crowd-sim.mjs [difficulty] [seconds]
import { loadSim, makeChecker } from "./_load.mjs";

const { check, finish } = makeChecker();
const t = await loadSim();
const { Sim } = await t.load("/zrt/src/sim/sim.ts");
const { KIND_CIV, KIND_ZOMBIE } = await t.load("/zrt/src/sim/crowd.ts");
const difficulty = process.argv[2] || "medium";
const seconds = Number(process.argv[3] || 150);
const map = t.gen.generateMap();
const ctl = { mx: 0, mz: 0, jump: false, fire: false, barricade: false };

try {
  const t0 = performance.now();
  const sim = new Sim({ difficulty, population: 400, map, seed: 5 });
  console.log(`built world + ${sim.population} civilians in ${(performance.now() - t0).toFixed(0)} ms`);
  const c = sim.crowd;
  const dt = 1 / 30;
  let worst = 0;
  let total = 0;
  let frames = 0;
  sim.player.hp = 1e9; // observe the crowd, not the player
  for (let s = 0; s < seconds; s += dt) {
    const a = performance.now();
    sim.update(dt, ctl);
    const ms = performance.now() - a;
    worst = Math.max(worst, ms);
    total += ms;
    frames++;
    if (sim.phase !== "playing") break;
  }
  console.log(`${seconds}s simulated: avg ${(total / frames).toFixed(2)} ms/update, worst ${worst.toFixed(1)} ms; zombies=${c.zombies} civilians=${c.civAlive} infected=${sim.infectedPct.toFixed(1)}% bots=${sim.bots.length}`);
  check(sim.patientZeroSpawned, "patient zero appeared");
  check(c.everInfected >= 1, "someone got infected");
  let bad = 0;
  let zombies = 0;
  let civs = 0;
  for (let i = 0; i < c.count; i++) {
    if (c.kind[i] === 0) continue;
    if (![c.x[i], c.y[i], c.z[i]].every(Number.isFinite)) bad++;
    if (c.kind[i] === KIND_ZOMBIE) zombies++;
    if (c.kind[i] === KIND_CIV) civs++;
    if (c.kind[i] !== 3 && (c.y[i] < -3.4 || c.y[i] > 20 || Math.abs(c.x[i]) > 201 || Math.abs(c.z[i]) > 201)) bad++;
  }
  check(bad === 0, `${bad} actors with NaN / out-of-range positions`);
  check(zombies === c.zombies && civs === c.civAlive, `counters match actors (zombies ${zombies}/${c.zombies}, civs ${civs}/${c.civAlive})`);
  check(c.civAlive + c.everInfected + c.civKilled === sim.population, "population is conserved: alive + infected + killed = total");
  check(worst < 60, `worst update under 60 ms in node (${worst.toFixed(1)})`);
} finally {
  await t.server.close();
}
finish("crowd-sim");
