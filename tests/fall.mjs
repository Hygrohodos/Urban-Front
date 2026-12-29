// Headless check of the fall-damage threshold and artillery constants. Run with: node tests/fall.mjs
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
const failures = [];
const check = (ok, msg) => {
  if (!ok) failures.push(msg);
};

try {
  const { isLethalFall, LETHAL_FALL_HEIGHT, STORY } = await server.ssrLoadModule("/src/systems/fall.ts");
  const map = await server.ssrLoadModule("/src/map.ts");
  check(STORY === map.ONE_STORY_HEIGHT, "fall STORY matches ONE_STORY_HEIGHT");
  check(LETHAL_FALL_HEIGHT === 2 * map.ONE_STORY_HEIGHT, "lethal height is two stories");
  check(!isLethalFall(10, 4), "6 up to 1.5 stories is not lethal");
  check(!isLethalFall(10, 2.01), "just under two stories is not lethal");
  check(isLethalFall(10, 2), "exactly two stories is lethal");
  check(isLethalFall(10, 0), "crane to ground is lethal");
  check(!isLethalFall(10, 0, true), "parachute/zipline/ladder landings are exempt");

  const m = await server.ssrLoadModule("/src/mortar.ts");
  check(Math.abs(m.ARTILLERY_BLAST_RADIUS - m.MORTAR_BLAST_RADIUS * 1.75) < 1e-9, "artillery radius is 1.75x mortar");
  check(m.MORTAR_BLAST_DAMAGE === 85, "mortar damage is 85");
  check(Math.abs(m.MORTAR_BLAST_RADIUS - 5.4) < 1e-9, "mortar blast radius is 5.4 (3.6 x 1.5)");
  check(Math.abs(m.ARTILLERY_BLAST_RADIUS - 9.45) < 1e-9, "artillery blast radius is 9.45");
  check(m.ARTILLERY_SHELLS === 12 && m.ARTILLERY_SECONDS === 10, "12 shells over 10 seconds");
  const seen = [];
  for (let i = 0; i < 200; i++) {
    const p = m.artilleryScatter(10, -5, m.ARTILLERY_RADIUS, Math.random(), Math.random());
    seen.push(p);
    check(Math.hypot(p.x - 10, p.z + 5) <= m.ARTILLERY_RADIUS + 1e-9, "scatter stays inside the circle");
  }
  check(new Set(seen.map((p) => p.x.toFixed(2))).size > 100, "scatter is spread out");
} finally {
  await server.close();
}

if (failures.length) {
  console.error("FAIL\n- " + failures.join("\n- "));
  process.exit(1);
}
console.log("fall + artillery constants OK");
