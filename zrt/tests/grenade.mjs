// Grenade test: at 800x360 and 915x412 touch landscape, dispatches real TouchEvents on NADE and checks that a grenade object appears,
// the count drops, it explodes after the fuse (explosion effect spawned), a zombie beside it dies, and NADE is disabled at 0.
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
  for (const [w, h] of [
    [800, 360],
    [915, 412],
  ]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForFunction(() => window.__ZRT__ && window.__ZRT__.ready, null, { timeout: 20000 });
    await page.click("#btn-play");
    await page.waitForFunction(() => window.__ZRT__.sim && window.__ZRT__.sim.phase === "playing", null, { timeout: 90000 });
    await page.waitForTimeout(600);
    const tag = `${w}x${h}`;

    const tap = (id) =>
      page.evaluate((id) => {
        const el = document.getElementById(id);
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        const target = document.elementFromPoint(x, y);
        const mk = (type, list) => {
          const t = new Touch({ identifier: 77, target, clientX: x, clientY: y });
          return new TouchEvent(type, { touches: list ? [t] : [], targetTouches: list ? [t] : [], changedTouches: [t], bubbles: true, cancelable: true });
        };
        target.dispatchEvent(mk("touchstart", true));
        window.dispatchEvent(mk("touchend", false));
        return target.id;
      }, id);

    // Open ground ahead, one zombie a bit hurt, everything else out of the blast.
    await page.evaluate(() => {
      const z = window.__ZRT__;
      const s = z.sim;
      const p = s.player;
      p.pitch = 0;
      p.hp = 100;
      for (let k = 0; k < 16; k++) {
        const dx = -Math.sin(p.yaw);
        const dz = -Math.cos(p.yaw);
        if (s.world.rayDistance(p.x, p.y + 1.6, p.z, dx, 0, dz, 14) >= 13.9) break;
        p.yaw += Math.PI / 8;
      }
      const c = s.crowd;
      for (let i = 0; i < c.count; i++) if (c.kind[i] === 2) c.kind[i] = 0;
      s.gear.grenades = 2;
      z.__zi = c.spawnZombieAt(p.x, p.y, p.z);
      c.hp[z.__zi] = 50;
      // Park the zombie right beside the grenade while it flies, so the blast catches it wherever it comes to rest.
      z.__follow = setInterval(() => {
        const n = s.grenades[0];
        if (!n) return;
        c.x[z.__zi] = n.x + 0.8;
        c.z[z.__zi] = n.z;
        c.y[z.__zi] = n.y - 0.2;
        c.hp[z.__zi] = Math.min(c.hp[z.__zi], 50);
      }, 16);
    });
    const hit = await tap("btn-nade");
    check(hit === "btn-nade", `${tag}: touch on NADE landed on "${hit}"`);
    await page.waitForFunction(() => window.__ZRT__.sim.grenades.length > 0, null, { timeout: 3000 }).catch(() => {});
    const thrown = await page.evaluate(() => ({ live: window.__ZRT__.sim.grenades.length, left: window.__ZRT__.sim.gear.grenades, queued: window.__ZRT__.input.nadeQueued }));
    check(thrown.live === 1, `${tag}: no live grenade after tapping NADE (${JSON.stringify(thrown)})`);
    check(thrown.left === 1, `${tag}: grenade count did not drop (${thrown.left})`);
    await page.waitForTimeout(100);
    check((await page.evaluate(() => window.__ZRT__.nadeMeshesVisible)) === 1, `${tag}: no grenade mesh drawn`);
    await page.waitForFunction(() => window.__ZRT__.blastsSpawned > 0, null, { timeout: 90000 }).catch(() => {});
    const after = await page.evaluate(() => {
      const z = window.__ZRT__;
      clearInterval(z.__follow);
      const c = z.sim.crowd;
      return { blasts: z.blastsSpawned, live: z.sim.grenades.length, meshes: z.nadeMeshesVisible, hp: c.hp[z.__zi], kind: c.kind[z.__zi] };
    });
    check(after.blasts === 1, `${tag}: grenade never exploded visually (blasts ${after.blasts})`);
    check(after.live === 0 && after.meshes === 0, `${tag}: grenade still live after the blast`);
    check(after.hp <= 0 || after.kind !== 2, `${tag}: zombie beside the blast survived (hp ${after.hp})`);

    // Count hits 0: NADE does nothing and is flagged disabled.
    await page.evaluate(() => (window.__ZRT__.sim.gear.grenades = 1));
    await tap("btn-nade");
    await page.waitForFunction(() => window.__ZRT__.sim.gear.grenades === 0, null, { timeout: 10000 }).catch(() => {});
    check((await page.evaluate(() => window.__ZRT__.sim.gear.grenades)) === 0, `${tag}: second throw failed`);
    await page.waitForFunction(() => document.getElementById("btn-nade").classList.contains("empty"), null, { timeout: 5000 }).catch(() => {});
    check(await page.evaluate(() => document.getElementById("btn-nade").classList.contains("empty")), `${tag}: NADE not shown disabled at 0`);
    // Let that grenade finish (the sim runs slowly under software rendering), then tap NADE again with none left.
    await page.waitForFunction(() => window.__ZRT__.sim.grenades.length === 0, null, { timeout: 90000 }).catch(() => {});
    await tap("btn-nade");
    await page.waitForTimeout(500);
    check((await page.evaluate(() => window.__ZRT__.sim.grenades.length)) === 0, `${tag}: threw a grenade with none left`);
    await ctx.close();
  }
  check(errors.length === 0, errors.join("; "));
} finally {
  await browser.close();
  await server.close();
}
if (!process.exitCode) console.log("grenade ok");
