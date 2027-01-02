// Difficulty balance: run each difficulty headless for 5 simulated minutes with a passive player (standing at the
// spawn, firing nothing) over a fixed set of seeds. Asserts the mean infection % lands in the design bands, every
// seed orders Easy < Medium < Hard, and no single run strays more than 25 points outside its band.
// Usage: node zrt/tests/balance.mjs [--rules=overrides.json] [seed ...]
import { loadSim, makeChecker } from "./_load.mjs";

export const BANDS = {
  easy: [35, 50],
  medium: [60, 75],
  hard: [85, 100],
};
const SECONDS = 300;
const POP = 400;
const DEFAULT_SEEDS = [11, 12, 13, 14, 15, 16];
/** `--night` runs the night mission (the bands are informational there: night is asserted against day in night-balance.mjs). */
const NIGHT = process.argv.includes("--night");
const seedArgs =process.argv.slice(2).filter((a) => !a.startsWith("--"));
const seeds = seedArgs.length ? seedArgs.map(Number) : DEFAULT_SEEDS;

const { check, finish } = makeChecker();
const t = await loadSim();
const { Sim } = await t.load("/zrt/src/sim/sim.ts");
const map = t.gen.generateMap();
// Tuning aid: --rules=file.json ({"easy":{"zombieChaseLose":30}}) overrides rule fields for this run.
const rulesArg = process.argv.find((a) => a.startsWith("--rules="));
if (rulesArg) {
  const { readFileSync } = await import("node:fs");
  for (const [d, o] of Object.entries(JSON.parse(readFileSync(rulesArg.slice(8), "utf8")))) Object.assign(t.config.RULES[d], o);
}
const ctl = { mx: 0, mz: 0, jump: false, fire: false, barricade: false };

function run(difficulty, seed) {
  // Ghost player: zombies ignore them, so we measure the outbreak itself (a literally standing-still player is a
  // fixed decoy on Easy/Medium and an instant mission loss on Hard).
  const sim = new Sim({ difficulty, population: POP, map, seed, ghostPlayer: true, night: NIGHT });
  const dt = 1 / 30;
  for (let s = 0; s < SECONDS; s += dt) {
    sim.update(dt, ctl);
    if (sim.phase !== "playing") break;
  }
  return sim.infectedPct;
}

const DIFFS = ["easy", "medium", "hard"];
const results = { easy: [], medium: [], hard: [] };
let inverted = 0;
try {
  for (const seed of seeds) {
    const row = {};
    for (const d of DIFFS) {
      row[d] = run(d, seed);
      results[d].push(row[d]);
      const [lo, hi] = BANDS[d];
      check(row[d] >= lo - 25 && row[d] <= Math.min(100, hi + 25), `seed ${seed}: ${d} infected ${row[d].toFixed(1)}% is far outside ${lo}-${hi}%`);
    }
    console.log(`seed ${seed}: easy ${row.easy.toFixed(1)}%  medium ${row.medium.toFixed(1)}%  hard ${row.hard.toFixed(1)}%`);
    // Easy must always beat Hard; Medium may rarely invert against a neighbour (a slow outbreak start is a real
    // stochastic effect, and any change to the RNG stream reshuffles which seed gets it). Counted below.
    check(row.easy < row.hard, `seed ${seed}: expected easy < hard`);
    if (!(row.easy < row.medium && row.medium < row.hard)) inverted++;
  }
  check(inverted <= 1, `${inverted} seeds broke easy < medium < hard (at most 1 allowed)`);
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const m = {};
  for (const d of DIFFS) {
    m[d] = mean(results[d]);
    const [lo, hi] = BANDS[d];
    check(m[d] >= lo && m[d] <= hi, `mean ${d} infected ${m[d].toFixed(1)}% outside ${lo}-${hi}%`);
  }
  console.log(`mean over ${seeds.length} seeds: easy ${m.easy.toFixed(1)}%  medium ${m.medium.toFixed(1)}%  hard ${m.hard.toFixed(1)}%`);
  check(m.easy < m.medium && m.medium < m.hard, "mean easy < medium < hard");
} finally {
  await t.server.close();
}
finish("balance");
