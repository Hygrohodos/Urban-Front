// Pure rule checks: speeds, star thresholds, coin reduction, reinforcement steps, marker ranges.
// Run with: node zrt/tests/rules.mjs
import { loadSim, makeChecker } from "./_load.mjs";

const { check, finish } = makeChecker();
const t = await loadSim();
try {
  const c = t.config;

  // Zombies are exactly twice as fast as civilians (constants and hunting-vs-fleeing speeds).
  check(c.ZOMBIE_SPEED === c.CIV_SPEED * 2, "ZOMBIE_SPEED is 2x CIV_SPEED");
  check(c.speedOf("zombie", "run") === 2 * c.speedOf("civilian", "run"), "zombie run speed is 2x civilian run speed");
  check(c.speedOf("zombie", "run") > c.speedOf("civilian", "run"), "zombies outrun fleeing civilians");

  // Stars: 1 survive, 2 at 50%+, 3 at 85%+ civilians alive.
  check(c.starsFor(false, 1) === 0, "failed mission = 0 stars");
  check(c.starsFor(true, 0) === 1, "survived with nobody left = 1 star");
  check(c.starsFor(true, 0.4999) === 1, "49.99% alive = 1 star");
  check(c.starsFor(true, 0.5) === 2, "50% alive = 2 stars");
  check(c.starsFor(true, 0.8499) === 2, "84.99% alive = 2 stars");
  check(c.starsFor(true, 0.85) === 3, "85% alive = 3 stars");
  check(c.starsFor(true, 1) === 3, "100% alive = 3 stars");

  // Coins: base reduced 1% per 1% infected.
  check(c.coinsFor(200, 0) === 200, "0% infected = full reward");
  check(c.coinsFor(200, 1) === 198, "1% infected = -1%");
  check(c.coinsFor(200, 10) === 180, "10% infected = -10%");
  check(c.coinsFor(200, 50) === 100, "50% infected = half");
  check(c.coinsFor(200, 100) === 0, "100% infected = nothing");
  check(c.coinsFor(200, 250) === 0, "never negative");
  check(c.coinsFor(1000, 37) === 630, "37% of 1000");

  // Reinforcements: one per 20% infected, max 4.
  const steps = [[0, 0], [19.99, 0], [20, 1], [39.9, 1], [40, 2], [60, 3], [79.9, 3], [80, 4], [100, 4]];
  for (const [pct, n] of steps) check(c.reinforcementsFor(pct) === n, `${pct}% infected -> ${n} reinforcements (got ${c.reinforcementsFor(pct)})`);

  // Zombie pings by difficulty.
  check(c.markerVisible("easy", 399), "easy pings every zombie");
  check(c.markerVisible("medium", 79.9) && !c.markerVisible("medium", 80.1), "medium pings within 20% of the 400 m map (80 m)");
  check(!c.markerVisible("hard", 1), "hard has no pings");

  // Damage rules.
  check(c.RULES.easy.zombieDamage === 10 && c.RULES.medium.zombieDamage === 25 && c.RULES.hard.zombieDamage === Infinity, "bite damage 10 / 25 / instant");

  // Result breakdown.
  const r = c.missionResult(true, 400, 80, 4, 300);
  check(r.infectedPct === 20, "20% infected");
  check(r.civiliansAlive === 316, "316 alive");
  check(r.stars === 2, "79% alive = 2 stars");
  check(r.infectionPenalty === 40 && r.friendlyFirePenalty === 12 && r.coins === 148, `coins 200 -20% -4 friendly kills*3 = 148 (got ${r.coins})`);
  check(c.missionResult(false, 400, 80, 0, 10).coins === 0 && c.missionResult(false, 400, 80, 0, 10).stars === 0, "failed mission pays nothing");
} finally {
  await t.server.close();
}
finish("rules");
