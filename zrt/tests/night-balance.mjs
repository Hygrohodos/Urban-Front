// Night balance: 5 simulated minutes per difficulty with a passive (ghost) player, day vs night, same seeds.
// Night mean infection must land within +/-8 points of day on every difficulty, and stay ordered Easy < Medium < Hard.
// Run with: node zrt/tests/night-balance.mjs
import { loadSim, makeChecker } from "./_load.mjs";

const SECONDS = 300;
const SEEDS = [11, 12, 13, 14, 15, 16];
const { check, finish } = makeChecker();
const t = await loadSim();
const { Sim } = await t.load("/zrt/src/sim/sim.ts");
const map = t.gen.generateMap();
const ctl = { mx: 0, mz: 0, jump: false, fire: false, barricade: false };
const run = (difficulty, seed, night) => {
  const sim = new Sim({ difficulty, population: 400, map, seed, ghostPlayer: true, night });
  for (let s = 0; s < SECONDS; s += 1 / 30) {
    sim.update(1 / 30, ctl);
    if (sim.phase !== "playing") break;
  }
  return sim.infectedPct;
};
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
try {
  const day = {};
  const night = {};
  for (const d of ["easy", "medium", "hard"]) {
    day[d] = mean(SEEDS.map((s) => run(d, s, false)));
    night[d] = mean(SEEDS.map((s) => run(d, s, true)));
    console.log(`${d}: day ${day[d].toFixed(1)}%  night ${night[d].toFixed(1)}%  (diff ${(night[d] - day[d]).toFixed(1)})`);
    check(Math.abs(night[d] - day[d]) <= 8, `${d}: night ${night[d].toFixed(1)}% must be within 8 points of day ${day[d].toFixed(1)}%`);
  }
  check(night.easy < night.medium && night.medium < night.hard, "night: easy < medium < hard");
} finally {
  await t.server.close();
}
finish("night-balance");
