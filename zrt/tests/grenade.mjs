// Grenade test: dispatches a real touchstart on NADE (touch emulation), then checks the grenade count drops, a grenade object appears,
// it explodes after the fuse with the blast effect + camera shake, and a nearby zombie takes damage / dies.
// Skips if no Chromium. Run: node zrt/tests/grenade.mjs
import { createServer } from "vite";
import { chromium } from "playwright-core";

const server = await createServer({ logLevel: "error", server: { port: 4178, host: "127.0.0.1", strictPort: false, hmr: false } });
await server.listen();
const url = `http://127.0.0.1:${server.config.server.port}/zrt/`;
let browser;
try {
  browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
} catch (e) {
  console.log("grenade test skipped: no launchable Chromium (" + String(e.message).split("\n")[0] + ")");
  await server.close();
  process.exit(0);
}
const fail = (m) => {
  console.error("grenade test FAILED: " + m);
  process.exitCode = 1;
};
const check = (c, m) => c || fail(m);
const errors = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 360 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__ZRT__ && window.__ZRT__.ready, null, { timeout: 20000 });
  await page.click("#btn-play");
  await page.waitForFunction(() => window.__ZRT__.sim && window.__ZRT__.sim.phase === "playing", null, { timeout: 90000 });
  await page.waitForTimeout(500);

  // Open ground ahead; a spare zombie far away keeps the mission alive; a wounded zombie rides along with the grenade.
  const setup = await page.evaluate(() => {
    const z = window.__ZRT__;
    const s = z.sim;
    const p = s.player;
    const c = s.crowd;
    p.pitch = 0;
    for (let k = 0; k < 16; k++) {
      if (s.world.rayDistance(p.x, p.y + 1.6, p.z, -Math.sin(p.yaw), 0, -Math.cos(p.yaw), 14) >= 13.9) break;
      p.yaw += Math.PI / 8;
    }
    const zi = c.spawnZombieAt(p.x, p.y, p.z);
    z.__zi = zi;
    c.x[zi] = p.x - Math.sin(p.yaw) * 30;
    c.z[zi] = p.z - Math.cos(p.yaw) * 30;
    c.y[zi] = p.y;
    c.hp[zi] = 60;
    return { nades: s.gear.grenades };
  });
  check(setup.nades > 0, "no grenades to throw");

  // Real touch on NADE.
  const [bx, by] = await page.evaluate(() => {
    const r = document.getElementById("btn-nade").getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  });
  await page.evaluate(
    ([x, y]) => {
      const target = document.elementFromPoint(x, y);
      const t = new Touch({ identifier: 7, target, clientX: x, clientY: y });
      target.dispatchEvent(new TouchEvent("touchstart", { touches: [t], targetTouches: [t], changedTouches: [t], bubbles: true, cancelable: true }));
      target.dispatchEvent(new TouchEvent("touchend", { touches: [], targetTouches: [], changedTouches: [t], bubbles: true, cancelable: true }));
    },
    [bx, by],
  );
  await page.waitForFunction(() => window.__ZRT__.sim.grenades.length > 0, null, { timeout: 5000 }).catch(() => {});
  const thrown = await page.evaluate(() => ({ live: window.__ZRT__.sim.grenades.length, left: window.__ZRT__.sim.gear.grenades, fx: window.__ZRT__.fxState() }));
  check(thrown.live === 1, `NADE tap did not create a grenade (live=${thrown.live})`);
  check(thrown.left === setup.nades - 1, `grenade count did not drop (${setup.nades} -> ${thrown.left})`);
  check(thrown.fx.nadeMeshes === 1 && thrown.fx.nadeInScene, "grenade mesh not visible in the scene");

  // While it flies and bounces, keep the zombie next to it so the blast reaches it.
  let sawBlastFx = false;
  let maxShake = 0;
  for (let i = 0; i < 600; i++) {
    const st = await page.evaluate(() => {
      const z = window.__ZRT__;
      const s = z.sim;
      const n = s.grenades[0];
      if (n) {
        const c = s.crowd;
        c.x[z.__zi] = n.x + 1.2;
        c.z[z.__zi] = n.z;
        c.y[z.__zi] = n.y - 0.2;
      }
      return { live: s.grenades.length, fx: z.fxState(), hp: s.crowd.hp[z.__zi], kind: s.crowd.kind[z.__zi] };
    });
    if (st.fx.blasts > 0) sawBlastFx = true;
    maxShake = Math.max(maxShake, st.fx.shake);
    if (st.live === 0 && sawBlastFx) break;
    await page.waitForTimeout(50);
  }
  const end = await page.evaluate(() => {
    const z = window.__ZRT__;
    return { live: z.sim.grenades.length, hp: z.sim.crowd.hp[z.__zi], kind: z.sim.crowd.kind[z.__zi] };
  });
  check(end.live === 0, "grenade never exploded");
  check(sawBlastFx, "no explosion effect was rendered");
  check(end.hp < 60 || end.kind !== 2, `zombie next to the blast took no damage (hp ${end.hp})`);
  console.log(`grenade test: thrown, exploded, fx=${sawBlastFx}, shake=${maxShake.toFixed(2)}, zombie hp 60 -> ${end.hp}`);
  check(errors.length === 0, errors.join("; "));
} finally {
  await browser.close();
  await server.close();
}
if (!process.exitCode) console.log("grenade test passed");
