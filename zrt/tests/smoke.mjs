// Browser smoke test: menus fit a phone screen, the game boots, plays a few seconds and shows the HUD without errors.
// Needs a Chromium that playwright-core can launch (skips with a notice if none is installed).
// Run with: node zrt/tests/smoke.mjs [screenshot-dir]
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const server = await createServer({ logLevel: "error", server: { port: 4175, host: "127.0.0.1", strictPort: false, hmr: false } });
await server.listen();
const url = `http://127.0.0.1:${server.config.server.port}/zrt/`;
let browser;
try {
  browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
} catch (e) {
  console.log("smoke skipped: no launchable Chromium (" + String(e.message).split("\n")[0] + ")");
  await server.close();
  process.exit(0);
}
const errors = [];
const fail = (m) => {
  console.error("smoke FAILED: " + m);
  process.exitCode = 1;
};
try {
  const ctx = await browser.newContext({ viewport: { width: 667, height: 375 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => m.type() === "error" && errors.push("console: " + m.text()));
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__ZRT__ && window.__ZRT__.ready, null, { timeout: 20000 });
  const fits = async (sel) =>
    page.evaluate((s) => {
      const r = document.querySelector(s).getBoundingClientRect();
      return r.top >= -1 && r.left >= -1 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1;
    }, sel);
  if (!(await fits(".menu-card"))) fail("main menu overflows a 667x375 phone");
  if (shots) await page.screenshot({ path: `${shots}/menu.png` });
  await page.click("#btn-settings");
  if (!(await fits(".settings-card"))) fail("settings overflows a 667x375 phone");
  await page.check("#stress-toggle");
  if (!(await fits(".settings-card"))) fail("settings (stress on) overflows a 667x375 phone");
  if (shots) await page.screenshot({ path: `${shots}/settings.png` });
  await page.click("#btn-settings-back");
  await page.click("[data-difficulty=easy]");
  await page.click("#btn-play");
  // Software GL runs at a few fps and the sim clamps dt, so wait for patient zero rather than a fixed time.
  await page.waitForFunction(() => window.__ZRT__.sim && window.__ZRT__.sim.patientZeroSpawned, null, { timeout: 90000 });
  await page.waitForTimeout(1500);
  const state = await page.evaluate(() => {
    const s = window.__ZRT__.sim;
    return { phase: s.phase, civ: s.civilians, zombies: s.zombies, pz: s.patientZeroSpawned, hud: !document.getElementById("hud").classList.contains("hidden") };
  });
  console.log("in game:", JSON.stringify(state));
  if (!state.hud) fail("HUD not visible");
  if (!state.pz || state.zombies < 1) fail("patient zero did not appear");
  if (shots) await page.screenshot({ path: `${shots}/game.png` });
  // Step inside a building (teleport) and look around: interior, doors, third person.
  const place = async (kind, level, yaw, third) => {
    await page.evaluate(
      ([kind, level, yaw, third]) => {
        const s = window.__ZRT__.sim;
        const room = s.map.rooms.find((r) => r.type === kind && r.level === level && r.building === 3);
        s.player.x = (room.x0 + room.x1) / 2;
        s.player.z = (room.z0 + room.z1) / 2;
        s.player.y = room.y;
        s.player.yaw = yaw;
        s.player.pitch = -0.1;
        window.__ZRT__.third = third;
      },
      [kind, level, yaw, third],
    );
    await page.waitForTimeout(1200);
  };
  await place("lobby", 0, 0, false);
  if (shots) await page.screenshot({ path: `${shots}/lobby.png` });
  await place("corridor", 1, 1.57, false);
  if (shots) await page.screenshot({ path: `${shots}/corridor.png` });
  await page.touchscreen.tap(60, 60); // (pause button area is elsewhere; just make sure taps do not throw)
  if (errors.length) fail(errors.join("\n"));
} finally {
  await browser.close();
  await server.close();
}
if (!process.exitCode) console.log("smoke ok");
