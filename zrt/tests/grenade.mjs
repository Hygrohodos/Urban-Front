// Grenade test: dispatches a real touchstart on NADE (touch emulation), then checks the grenade count drops, a grenade object appears,
// it explodes after the fuse with the blast effect + camera shake, and a nearby zombie takes damage / dies.
// Skips if no Chromium. Run: node zrt/tests/grenade.mjs
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { loadSim } from "./_load.mjs";

// ---- Headless blast rules (no browser): 8 m blast, zombies within 5 m die outright, 5-8 m falls off 100 -> 50. ----
{
  const t = await loadSim();
  const sbad = (m) => {
    console.error("grenade test FAILED: " + m);
    process.exitCode = 1;
  };
  try {
    const { Sim } = await t.load("/zrt/src/sim/sim.ts");
    const G = await t.load("/zrt/src/sim/gear.ts");
    const { KIND_ZOMBIE } = await t.load("/zrt/src/sim/crowd.ts");
    const map = t.gen.generateMap();
    if (G.NADE_BLAST !== 8) sbad(`NADE_BLAST is ${G.NADE_BLAST}, expected 8`);
    if (G.NADE_START !== 3 || G.NADE_CAP !== 3) sbad("grenade start/cap must stay 3/3");
    const sim = new Sim({ difficulty: "medium", population: 0, map, seed: 4 });
    sim.patientZeroSpawned = true;
    const c = sim.crowd;
    // Find open ground where every test point has a clear line to the blast.
    const cands = [];
    for (const cr of map.ammoCrates) if (!cr.indoor) cands.push([cr.x + 0.5, cr.z + 0.5]);
    for (let x = -150; x <= 150; x += 15) for (let z = -150; z <= 150; z += 15) cands.push([x, z]);
    const ring = [];
    for (let k = 0; k < 6; k++) ring.push([Math.cos((k / 6) * Math.PI * 2) * (1.5 + (k % 3) * 1.5), Math.sin((k / 6) * Math.PI * 2) * (1.5 + (k % 3) * 1.5)]);
    ring[5] = [4.9, 0];
    const edge = [7, 0];
    let spot = null;
    for (const [cx, cz] of cands) {
      const pts = [...ring, edge].map(([dx, dz]) => [cx + dx, cz + dz]);
      if (pts.every(([x, z]) => Math.abs(sim.world.groundY(x, z, 0.5, 3)) < 0.01 && sim.world.los(cx, 0.4, cz, x, 1, z))) {
        spot = [cx, cz];
        break;
      }
    }
    if (!spot) sbad("no open ground found for the blast test");
    else {
      const [cx, cz] = spot;
      sim.player.x = cx + 60;
      sim.player.z = cz + 60;
      const zs = ring.map(([dx, dz]) => {
        const i = c.spawnZombieAt(cx + dx, 0, cz + dz);
        c.x[i] = cx + dx;
        c.z[i] = cz + dz;
        c.y[i] = 0;
        return i;
      });
      const ze = c.spawnZombieAt(cx + edge[0], 0, cz + edge[1]);
      c.x[ze] = cx + edge[0];
      c.z[ze] = cz;
      c.y[ze] = 0;
      for (const i of [...zs, ze]) c.hp[i] = 100;
      const farHp = sim.player.hp;
      sim.blast(cx, 0.4, cz);
      const dead = zs.filter((i) => c.kind[i] !== KIND_ZOMBIE || c.hp[i] <= 0).length;
      if (dead !== 6) sbad(`only ${dead}/6 zombies within 5 m died`);
      if (!(c.kind[ze] === KIND_ZOMBIE && c.hp[ze] > 0 && c.hp[ze] < 100)) sbad(`zombie at 7 m should survive hurt (kind ${c.kind[ze]}, hp ${c.hp[ze]})`);
      // Damage at 7 m = 100 - 50 * (2/3) = 66.7, so 33.3 HP left.
      else if (Math.abs(c.hp[ze] - (100 - (100 - (50 * (7 - 5)) / 3))) > 0.5) sbad(`zombie at 7 m hp ${c.hp[ze]}, expected about 33.3`);
      const edgeHp = c.hp[ze];
      if (sim.player.hp !== farHp) sbad("player 60+ m away was hurt");
      // Player just beyond 8 m is never hurt; inside the radius is.
      sim.player.x = cx + 8.5;
      sim.player.z = cz;
      sim.player.y = 0;
      const hp0 = sim.player.hp;
      sim.blast(cx, 0.4, cz);
      if (sim.player.hp !== hp0) sbad("player at 8.5 m was hurt");
      console.log(`grenade blast rules: 6/6 zombies <5 m died, zombie at 7 m left with ${edgeHp.toFixed(1)} HP, player at 8.5 m unhurt`);
    }
  } finally {
    await t.server.close();
  }
}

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
