// Fire + screen-cover test: at 800x360 and 915x412 touch landscape, dispatches real TouchEvents on FIRE (btn-fire, btn-fire-left),
// checks shots are fired, ammo drops and a zombie in front takes damage, and that nothing big covers the screen during play.
// Screenshots go to zrt/tests/out/ (git-ignored). Skips if no Chromium. Run: node zrt/tests/fire.mjs
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const server = await createServer({ logLevel: "error", server: { port: 4177, host: "127.0.0.1", strictPort: false, hmr: false } });
await server.listen();
const url = `http://127.0.0.1:${server.config.server.port}/zrt/`;
let browser;
try {
  browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
} catch (e) {
  console.log("fire test skipped: no launchable Chromium (" + String(e.message).split("\n")[0] + ")");
  await server.close();
  process.exit(0);
}
mkdirSync(new URL("./out/", import.meta.url), { recursive: true });
const fail = (m) => {
  console.error("fire test FAILED: " + m);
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
    await page.waitForTimeout(800);
    const tag = `${w}x${h}`;

    // Nothing may cover the screen: no visible element other than the canvas/touch layers spans > 40% of the viewport area.
    const big = await page.evaluate(() => {
      const vw = innerWidth;
      const vh = innerHeight;
      const out = [];
      for (const el of document.querySelectorAll("body *")) {
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden" || +cs.opacity === 0) continue;
        if (["canvas", "html", "body"].includes(el.tagName.toLowerCase()) || el.id === "app") continue;
        const bg = cs.backgroundColor;
        const painted = (bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") || cs.backgroundImage !== "none" || (el.textContent || "").trim().length > 0 && el.children.length === 0;
        if (!painted) continue;
        const r = el.getBoundingClientRect();
        if (r.width * r.height > 0.25 * vw * vh) out.push(`${el.tagName}#${el.id}.${el.className} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
      return out;
    });
    check(big.length === 0, `${tag}: large element covers the screen: ${big.join(" | ")}`);
    await page.screenshot({ path: new URL(`./out/play-${tag}.png`, import.meta.url).pathname });

    // Put a zombie 8 m ahead in the open and aim at it.
    const setup = () =>
      page.evaluate(() => {
        const z = window.__ZRT__;
        const s = z.sim;
        const p = s.player;
        const c = s.crowd;
        p.pitch = 0;
        // Headshots kill the lone zombie in one round, which would end the mission and freeze the sim: keep a distant
        // decoy zombie alive and make sure the mission is still running.
        if (!z.__decoy) z.__decoy = c.spawnZombieAt(195, 0, 195);
        s.phase = "playing";
        s.result = null;
        // Face an open direction (no wall within 12 m).
        for (let k = 0; k < 16; k++) {
          const dx = -Math.sin(p.yaw);
          const dz = -Math.cos(p.yaw);
          if (s.world.rayDistance(p.x, p.y + 1.6, p.z, dx, 0, dz, 12) >= 11.9) break;
          p.yaw += Math.PI / 8;
        }
        let zi = -1;
        for (let i = 0; i < c.count; i++) if (c.kind[i] === 2 && i !== z.__decoy) zi = i;
        if (zi < 0) zi = c.spawnZombieAt(p.x, p.y, p.z);
        z.__zi = zi;
        c.x[zi] = p.x - Math.sin(p.yaw) * 6;
        c.z[zi] = p.z - Math.cos(p.yaw) * 6;
        c.y[zi] = p.y;
        c.hp[zi] = 100;
        // Move every other actor within 12 m out of the way so a stray civilian or zombie can't soak up the shots.
        for (let i = 0; i < c.count; i++) {
          if (i === zi) continue;
          if (Math.hypot(c.x[i] - p.x, c.z[i] - p.z) < 12) c.x[i] += 150 * (c.x[i] < 0 ? 1 : -1);
        }
        return { zi };
      });
    const touch = (type, id, x, y) =>
      page.evaluate(
        ([type, id, x, y]) => {
          const target = type === "touchstart" ? document.elementFromPoint(x, y) : window;
          const t = new Touch({ identifier: id, target: type === "touchstart" ? target : document.body, clientX: x, clientY: y });
          const live = type === "touchend" ? [] : [t];
          const ev = new TouchEvent(type, { touches: live, targetTouches: live, changedTouches: [t], bubbles: true, cancelable: true });
          target.dispatchEvent(ev);
          return target === window ? "window" : target.id || target.className;
        },
        [type, id, x, y],
      );
    const center = (id) => page.evaluate((id) => {
      const r = document.getElementById(id).getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    }, id);
    const readState = () =>
      page.evaluate(() => {
        const z = window.__ZRT__;
        const c = z.sim.crowd;
        const g = z.sim.gear;
        const wp = g.weapons[g.slot];
        return { fireBtn: z.input.fireBtn, hp: c.hp[z.__zi], alive: c.kind[z.__zi], killed: c.zombiesKilled, mag: wp ? wp.mag : null, shots: z.sim.events ? 0 : 0 };
      });

    for (const id of ["btn-fire", "btn-fire-left"]) {
      await page.evaluate(() => (window.__ZRT__.sim.player.alive = true));
      await setup();
      // Keep the zombie from moving/biting during the burst.
      await page.evaluate(() => {
        const z = window.__ZRT__;
        z.sim.player.hp = 100;
      });
      const [cx, cy] = await center(id);
      const before = await readState();
      const hitEl = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id, [cx, cy]);
      check(hitEl === id, `${tag}: ${id} is covered by "${hitEl}" at its centre`);
      const tgt = await touch("touchstart", 21, cx, cy);
      check(tgt === id, `${tag}: touchstart on ${id} hit "${tgt}"`);
      await page.waitForTimeout(150);
      const mid = await readState();
      check(mid.fireBtn === true, `${tag}: input.fireBtn not set while holding ${id}`);
      // Software rendering can be slow: hold until a few rounds have left the barrel (up to 4 s) instead of a fixed delay.
      for (let k = 0; k < 40; k++) {
        const cur = await readState();
        if (cur.mag <= before.mag - 4 || cur.hp < before.hp || cur.killed > before.killed) break;
        await page.waitForTimeout(100);
      }
      await touch("touchend", 21, cx, cy);
      await page.waitForTimeout(100);
      const after = await readState();
      check(after.fireBtn === false, `${tag}: input.fireBtn stuck after releasing ${id}`);
      check(after.mag < before.mag, `${tag}: ${id} did not consume ammo (mag ${before.mag} -> ${after.mag})`);
      check(after.hp < before.hp || after.alive !== 2 || after.killed > before.killed, `${tag}: ${id} fired but the zombie took no damage (hp ${before.hp} -> ${after.hp}, mid ${JSON.stringify(mid)}, after ${JSON.stringify(after)})`);
      await page.waitForTimeout(100);
    }
    // Auto-fire: no button held; a zombie under the crosshair is shot, a civilian is not.
    await page.evaluate(() => {
      const z = window.__ZRT__;
      z.sim.player.hp = 100;
      z.sim.gear.weapons[z.sim.gear.slot].mag = 30;
    });
    check(await page.evaluate(() => document.getElementById("btn-auto").classList.contains("on")), `${tag}: AUTO should default on for touch devices`);
    await setup();
    const a0 = await readState();
    // Software rendering can be slow: wait (up to 4 s) for the first auto-fired round instead of a fixed delay.
    for (let k = 0; k < 40; k++) {
      await page.waitForTimeout(100);
      if ((await readState()).mag < a0.mag) break;
    }
    const a1 = await readState();
    check(a1.fireBtn === false, `${tag}: auto-fire test must not hold FIRE`);
    check(a1.mag < a0.mag && (a1.hp < a0.hp || a1.alive !== 2), `${tag}: auto-fire did not shoot the zombie under the crosshair (mag ${a0.mag}->${a1.mag}, hp ${a0.hp}->${a1.hp})`);
    // Toggle off via the AUTO button (real touch): no more shots at the same target.
    const [ax, ay] = await center("btn-auto");
    await touch("touchstart", 31, ax, ay);
    await touch("touchend", 31, ax, ay);
    check(await page.evaluate(() => !document.getElementById("btn-auto").classList.contains("on")), `${tag}: AUTO button did not toggle off`);
    await setup();
    const b0 = await readState();
    await page.waitForTimeout(500);
    const b1 = await readState();
    check(b1.mag === b0.mag, `${tag}: shots fired with auto-fire off and no FIRE held`);
    await touch("touchstart", 32, ax, ay);
    await touch("touchend", 32, ax, ay);
    // A civilian in the crosshair is never auto-shot.
    const civ = await page.evaluate(() => {
      const z = window.__ZRT__;
      const s = z.sim;
      const c = s.crowd;
      for (let i = 0; i < c.count; i++) if (c.kind[i] === 2) c.hp[i] = 0, (c.kind[i] = 0);
      let ci = -1;
      for (let i = 0; i < c.count; i++) if (c.kind[i] === 1) ci = i;
      const p = s.player;
      c.x[ci] = p.x - Math.sin(p.yaw) * 6;
      c.z[ci] = p.z - Math.cos(p.yaw) * 6;
      c.y[ci] = p.y;
      return s.autoFireTarget();
    });
    check(civ === false, `${tag}: auto-fire targets a civilian`);
    await ctx.close();
  }
  check(errors.length === 0, errors.join("; "));
} finally {
  await browser.close();
  await server.close();
}
if (!process.exitCode) console.log("fire ok");
