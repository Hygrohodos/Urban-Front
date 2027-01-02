// Runs every ZRT test in sequence. Usage: npm run test:zrt
import { spawnSync } from "node:child_process";

const tests = ["rules", "infection", "gear", "stairwell", "barricade", "squad", "squad-model", "crowd-sim", "crowd","balance", "smoke", "touch", "results-fit", "hud-layout", "fire", "indicators", "headshot", "armory", "minigun", "cars-ammo", "pistol", "grenade", "doors", "zombie-ai", "night", "night-render", "night-balance", "nuke"];
let failed = 0;
for (const name of tests) {
  const r = spawnSync(process.execPath, [new URL(`./${name}.mjs`, import.meta.url).pathname], { stdio: "inherit" });
  if (r.status !== 0) {
    failed++;
    console.error(`-> ${name} failed`);
  }
}
if (failed) {
  console.error(`${failed} ZRT test file(s) failed`);
  process.exit(1);
}
console.log("all ZRT tests passed");
