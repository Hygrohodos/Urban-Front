// Headless check of the coin economy constants and caps. Run with: node tests/coins.mjs
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
const failures = [];
const check = (ok, msg) => {
  if (!ok) failures.push(msg);
};

try {
  const c = await server.ssrLoadModule("/src/coins.ts");
  const data = await server.ssrLoadModule("/src/data.ts");
  check(c.COIN_BOT_KILL === 1 && c.BOT_KILL_COIN_CAP === 10, "bot kill 1 coin, max 10 from bot kills");
  check(c.COIN_COMMANDER_KILL === 2, "commander kill 2");
  check(c.COIN_CAPTURE === 5 && c.COIN_HOME_CAPTURE === 8, "capture 5, home base 8");
  check(c.COIN_VICTORY === 12 && c.COIN_DEFEAT === 1, "victory 12, defeat 1");
  const caps = [0, 1, 2, 3, 4, 5].map((l) => c.matchCoinCap(l));
  check(JSON.stringify(caps) === JSON.stringify([50, 60, 70, 80, 90, 100]), `cap per level is 50..100 (got ${caps})`);
  check(c.matchCoinCap(-3) === 50, "negative level clamps to base cap");

  const SECONDS = 600;
  check(c.earlyWinBonus(SECONDS, SECONDS) === 0 && c.earlyWinBonus(SECONDS + 5, SECONDS) === 0, "no bonus on the timer");
  check(c.earlyWinBonus(0, SECONDS) === c.EARLY_WIN_BONUS_MAX, "full bonus at time zero");
  check(c.earlyWinBonus(300, SECONDS) === c.EARLY_WIN_BONUS_MAX / 2, "half bonus at half time");

  // A generous timer win: 10 bot kills, 6 commander kills, 4 captures, victory. Multiplier applied per award.
  for (let level = 0; level <= 5; level++) {
    const mult = 1 + level * 0.1;
    const raw = 10 + 6 * c.COIN_COMMANDER_KILL + 4 * c.COIN_CAPTURE + c.COIN_VICTORY;
    const timerWin = Math.min(Math.round(raw * mult), c.nonBonusCoinCap(level));
    check(timerWin < c.matchCoinCap(level) * 0.9, `level ${level}: a timer win (${timerWin}) stays well below the cap ${c.matchCoinCap(level)}`);
    check(c.nonBonusCoinCap(level) < c.matchCoinCap(level), `level ${level}: non-bonus coins cannot fill the cap`);
    // A fast win with the same actions plus HQ capture reaches the cap.
    const fast = Math.round((raw + c.COIN_HOME_CAPTURE + c.earlyWinBonus(120, SECONDS)) * mult);
    check(fast >= c.matchCoinCap(level), `level ${level}: an early win (${fast}) can reach the cap ${c.matchCoinCap(level)}`);
  }

  const upgrade = data.UPGRADES.find((u) => u.id === "coins");
  check(upgrade && /cap/i.test(upgrade.blurb), "Coin Multiplier blurb mentions the cap");
} finally {
  await server.close();
}

if (failures.length) {
  console.error(`coins: ${failures.length} failure(s)`);
  for (const f of failures) console.error(" - " + f);
  process.exit(1);
}
console.log("coins: ok");
