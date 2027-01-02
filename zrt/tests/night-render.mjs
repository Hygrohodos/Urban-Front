// Night rendering in a real browser (touch emulation): Day/Night choice, torch spotlight + TORCH button, lit windows,
// street lamps, squad torch beams, power cut flicker to dark. Also measures FPS on Low (software GL, so only a relative number).
// Skips if no Chromium can be launched. Run with: node zrt/tests/night-render.mjs [screenshot-dir]
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { loadSim, makeChecker } from "./_load.mjs";

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const { check, finish } = makeChecker();

// Pure part: street lamp sites cover every street, stay off intersections and doors.
{
  const t = await loadSim();
  try {
    const { streetLampSites } = await t.load("/zrt/src/render/night.ts").catch(() => ({}));
    if (streetLampSites) {
      const map = t.gen.generateMap();
      const sites = streetLampSites(map);
      check(sites.length >= 60, `street lamps along every street (${sites.length})`);
      check(sites.every((s) => !map.doors.some((d) => Math.hypot(d.x - s.px, d.z - s.pz) < 3.2)), "no lamp pole on a doorway");
      // Pools of light with dark gaps: no two lamps on the same street closer than 12 m.
      let minGap = Infinity;
      for (let i = 0; i < sites.length; i++) for (let j = i + 1; j < sites.length; j++) minGap = Math.min(minGap, Math.hypot(sites[i].px - sites[j].px, sites[i].pz - sites[j].pz));
      check(minGap >= 12, `lamps leave dark gaps (closest pair ${minGap.toFixed(1)} m)`);
    }
  } finally {
    await t.server.close();
  }
}

const server = await createServer({ logLevel: "error", server: { port: 4177, host: "127.0.0.1", strictPort: false, hmr: false } });
await server.listen();
const url = `http://127.0.0.1:${server.config.server.port}/zrt/`;
let browser;
try {
  browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
} catch (e) {
  console.log("night-render browser part skipped: no launchable Chromium (" + String(e.message).split("\n")[0] + ")");
  await server.close();
  finish("night-render");
  process.exit(0);
}
try {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 360 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__ZRT__ && window.__ZRT__.ready, null, { timeout: 20000 });
  // Menu: Day/Night choice exists, fits the phone, and Night is selectable.
  const fits = await page.evaluate(() => {
    const r = document.querySelector(".menu-card").getBoundingClientRect();
    return r.top >= -1 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1;
  });
  check(fits, "menu with the Day/Night row fits 800x360");
  check((await page.locator("[data-tod]").count()) === 2, "Day and Night buttons on the mission setup");
  await page.click("[data-tod=night]");
  check(await page.evaluate(() => document.querySelector("[data-tod=night]").classList.contains("on")), "Night choice is highlighted");
  await page.click("[data-difficulty=easy]");
  await page.click("#btn-play");
  await page.waitForFunction(() => window.__ZRT__.sim && window.__ZRT__.sim.night, null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  const st = await page.evaluate(() => window.__ZRT__.nightState());
  check(st.on && st.skyVisible, "night rig active with the night sky");
  check(st.torchOn && st.torchIntensity > 1, `torch is on by default at night (${st.torchIntensity})`);
  check(st.lamps >= 60, `street lamps built (${st.lamps})`);
  check(!(await page.evaluate(() => document.getElementById("btn-torch").classList.contains("hidden"))), "TORCH button visible at night");
  check(await page.evaluate(() => window.__ZRT__.litBuildings(0) && window.__ZRT__.litBuildings(20)), "buildings are lit at night");
  // TORCH button by real touch.
  const tapTorch = () =>
    page.evaluate(() => {
      const el = document.getElementById("btn-torch");
      const r = el.getBoundingClientRect();
      const t = new Touch({ identifier: 77, target: el, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 });
      el.dispatchEvent(new TouchEvent("touchstart", { touches: [t], changedTouches: [t], targetTouches: [t], bubbles: true, cancelable: true }));
      window.dispatchEvent(new TouchEvent("touchend", { touches: [], changedTouches: [t], bubbles: true, cancelable: true }));
    });
  await tapTorch();
  await page.waitForTimeout(300);
  check(!(await page.evaluate(() => window.__ZRT__.nightState().torchOn)), "tapping TORCH turns the torch off");
  await tapTorch();
  await page.waitForTimeout(300);
  check((await page.evaluate(() => window.__ZRT__.nightState().torchIntensity)) > 1, "tapping TORCH again turns it back on");
  if (shots) await page.screenshot({ path: `${shots}/night-street.png` });

  // Squad torches: force reinforcements and look for beams.
  await page.evaluate(() => {
    const s = window.__ZRT__.sim;
    s.crowd.everInfected = Math.ceil(s.population * 0.45);
  });
  await page.waitForFunction(() => window.__ZRT__.sim.bots.some((b) => b.alive), null, { timeout: 90000 });
  await page.waitForTimeout(800);
  check((await page.evaluate(() => window.__ZRT__.nightState().squadBeams)) >= 1, "squad members carry visible torch beams");
  if (shots) await page.screenshot({ path: `${shots}/night-squad.png` });

  // Power cut: the building goes dark (after the flicker), other buildings stay lit; the sim flag is permanent.
  await page.evaluate(() => {
    window.__ZRT__.sim.cutPower(5);
  });
  // The flicker runs on render frames (software GL is slow), so wait for the condition rather than a fixed time.
  await page.waitForFunction(() => !window.__ZRT__.litBuildings(5), null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(500);
  const pc = await page.evaluate(() => ({ dark: !window.__ZRT__.litBuildings(5), other: window.__ZRT__.litBuildings(6), flag: window.__ZRT__.sim.powerOut[5] }));
  check(pc.dark, "power-cut building's lights and windows go dark");
  check(pc.other, "other buildings stay lit");
  check(pc.flag, "power stays out");
  if (shots) await page.screenshot({ path: `${shots}/night-powercut.png` });

  // FPS on Low at night (software rendering: a relative figure only).
  const fps = await page.evaluate(
    () =>
      new Promise((res) => {
        let n = 0;
        const t0 = performance.now();
        const f = () => {
          n++;
          if (performance.now() - t0 > 4000) res(n / 4);
          else requestAnimationFrame(f);
        };
        requestAnimationFrame(f);
      }),
  );
  console.log(`night FPS (software GL, 800x360): ${fps.toFixed(1)}`);
  check(errors.length === 0, "no page errors: " + errors.join("; "));
} finally {
  await browser.close();
  await server.close();
}
finish("night-render");
