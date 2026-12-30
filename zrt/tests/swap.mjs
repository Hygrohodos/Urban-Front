// SWAP button test: real TouchEvents on #btn-swap change the active weapon; the label names the next weapon;
// the button is locked while the minigun is held and never overlaps other buttons or the ammo readout.
// Skips if no Chromium is launchable. Run: node zrt/tests/swap.mjs
import { createServer } from "vite";
import { chromium } from "playwright-core";

const server = await createServer({ logLevel: "error", server: { port: 4177, host: "127.0.0.1", strictPort: false, hmr: false } });
await server.listen();
const url = `http://127.0.0.1:${server.config.server.port}/zrt/`;
let browser;
try {
  browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
} catch (e) {
  console.log("swap test skipped: no launchable Chromium (" + String(e.message).split("\n")[0] + ")");
  await server.close();
  process.exit(0);
}
const fail = (m) => {
  console.error("swap test FAILED: " + m);
  process.exitCode = 1;
};
const check = (c, m) => c || fail(m);
try {
  for (const size of [{ width: 800, height: 360 }, { width: 915, height: 412 }, { width: 667, height: 375 }]) {
    const tag = `${size.width}x${size.height}`;
    const ctx = await browser.newContext({ viewport: size, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForFunction(() => window.__ZRT__ && window.__ZRT__.ready, null, { timeout: 20000 });
    await page.click("#btn-play");
    await page.waitForFunction(() => window.__ZRT__.sim && window.__ZRT__.sim.phase === "playing", null, { timeout: 90000 });
    const info = () =>
      page.evaluate(() => {
        const g = window.__ZRT__.sim.gear;
        return { id: g.weapons[g.slot].id, n: g.weapons.length, locked: !!g.saved, label: document.getElementById("btn-swap").textContent, ammo: document.getElementById("ammo-gun").textContent };
      });
    const tap = () =>
      page.evaluate(() => {
        const r = document.getElementById("btn-swap").getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        const hit = document.elementFromPoint(x, y);
        const t = new Touch({ identifier: 77, target: hit, clientX: x, clientY: y });
        hit.dispatchEvent(new TouchEvent("touchstart", { touches: [t], targetTouches: [t], changedTouches: [t], bubbles: true, cancelable: true }));
        hit.dispatchEvent(new TouchEvent("touchend", { touches: [], targetTouches: [], changedTouches: [t], bubbles: true, cancelable: true }));
        return hit.id;
      });

    await page.waitForFunction(() => document.getElementById("btn-swap").textContent !== "SWAP", null, { timeout: 15000 }).catch(() => {});
    const a = await info();
    check(a.n >= 2, `${tag}: expected 2+ weapons, got ${a.n}`);
    check(a.id !== "sidearm", `${tag}: should start on the primary (${a.id})`);
    check(/PISTOL/.test(a.label), `${tag}: label should name the pistol (${a.label})`);

    const overlaps = await page.evaluate(() => {
      const me = document.getElementById("btn-swap").getBoundingClientRect();
      const hits = [];
      for (const el of document.querySelectorAll("#touch .touch-btn, #ammo, .top-right, #minimap")) {
        if (el.id === "btn-swap") continue;
        const q = el.getBoundingClientRect();
        if (q.width && me.left < q.right && q.left < me.right && me.top < q.bottom && q.top < me.bottom) hits.push(el.id || el.className);
      }
      if (me.left < 0 || me.right > innerWidth || me.top < 0 || me.bottom > innerHeight) hits.push("offscreen");
      return hits;
    });
    check(overlaps.length === 0, `${tag}: SWAP overlaps ${overlaps.join(", ")}`);

    check((await tap()) === "btn-swap", `${tag}: SWAP is covered by another element`);
    await page.waitForFunction(() => /PIST/i.test(document.getElementById("ammo-gun").textContent), null, { timeout: 15000 }).catch(() => {});
    let b = await info();
    check(b.id === "sidearm", `${tag}: tap should switch to the pistol (${b.id})`);
    check(/PIST/i.test(b.ammo), `${tag}: ammo readout should show the pistol (${b.ammo})`);
    check(b.label !== a.label, `${tag}: label should now name the primary (${b.label})`);

    await page.waitForTimeout(500);
    await tap();
    await page.waitForFunction(() => !/PIST/i.test(document.getElementById("ammo-gun").textContent), null, { timeout: 15000 }).catch(() => {});
    b = await info();
    check(b.id === a.id, `${tag}: second tap should return to ${a.id} (${b.id})`);

    // Minigun locks the button (Urban Front: no swapping while holding it).
    await page.evaluate(async () => {
      const G = await import("/zrt/src/sim/gear.ts");
      G.equipMinigun(window.__ZRT__.sim.gear);
    });
    await page.waitForFunction(() => document.getElementById("btn-swap").textContent === "LOCK", null, { timeout: 15000 }).catch(() => {});
    await tap();
    await page.waitForTimeout(1000);
    const m = await info();
    check(m.locked && m.id === "minigun", `${tag}: minigun should stay equipped after a tap (${m.id})`);
    check(m.label === "LOCK", `${tag}: SWAP should read LOCK with the minigun (${m.label})`);
    check(errors.length === 0, `${tag}: page errors ${errors.join("; ")}`);
    await ctx.close();
  }
} finally {
  await browser.close();
  await server.close();
}
if (!process.exitCode) console.log("swap ok");
