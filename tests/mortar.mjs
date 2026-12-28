// Browser playtest for the manned HQ mortar pits. Needs the dev server (npm run dev) and Chrome, like the other
// browser tests. Run with: node tests/mortar.mjs
import { chromium } from "playwright-core";

const url = process.env.GAME_URL || "http://127.0.0.1:4173/";
const errors = [];

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

const state = (page) => page.evaluate(() => window.__UF__.getState());

async function run(browser, name, viewport, touch) {
  const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch });
  const page = await context.newPage();
  page.on("pageerror", (err) => errors.push(`${name}: ${err.message}`));
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__UF__?.ready);
  await page.click("#btn-single");
  await page.click("#btn-deploy");
  await page.waitForFunction(() => window.__UF__.getState()?.running);
  await page.waitForTimeout(250);

  let s = await state(page);
  assert(s.mortars.length === 2, `${name}: expected a mortar pit at each HQ`);
  const pit = s.mortars.find((m) => m.baseId === "blue-hq");
  const redPit = s.mortars.find((m) => m.baseId === "red-hq");
  assert(pit && redPit, `${name}: missing HQ mortar pit`);

  // Stand beside the blue pit facing it: the Action button offers USE MORTAR.
  await page.evaluate((p) => {
    window.__UF__.teleport(p.x, p.z + 2.4);
    window.__UF__.face(Math.PI);
  }, pit);
  await page.waitForTimeout(200);
  s = await state(page);
  assert(s.action === "USE MORTAR", `${name}: expected USE MORTAR, got "${s.action}"`);
  assert(await page.evaluate(() => window.__UF__.useMortar()), `${name}: could not man the mortar`);
  await page.waitForTimeout(150);
  assert(await page.locator("#mortar-ui").isVisible(), `${name}: mortar overlay not visible`);
  assert(await page.locator("#mortar-fire").isEnabled(), `${name}: FIRE should be enabled when READY`);

  // Drag the reticle far outside the range: it must clamp to 60% of the map width.
  const box = await page.locator("#mortar-map").boundingBox();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + 2, { steps: 6 });
  await page.mouse.up();
  s = await state(page);
  const m = s.mortars.find((x) => x.baseId === "blue-hq");
  const range = Math.hypot(m.aimX - m.x, m.aimZ - m.z);
  assert(range <= m.maxRange + 1e-6, `${name}: reticle left the range circle (${range} > ${m.maxRange})`);

  // Fire at a short target: flight time is 2-4s, then 2s reload after impact.
  await page.evaluate((p) => window.__UF__.aimMortar(p.x, p.z + 30), pit);
  await page.click("#mortar-fire");
  await page.waitForTimeout(100);
  s = await state(page);
  const flying = s.mortars.find((x) => x.baseId === "blue-hq");
  assert(flying.phase === "flight" && flying.flight.duration >= 2 && flying.flight.duration <= 4, `${name}: bad flight ${JSON.stringify(flying)}`);
  assert(await page.locator("#mortar-fire").isDisabled(), `${name}: FIRE must be disabled in flight`);
  await page.waitForTimeout(flying.flight.duration * 1000 + 250);
  s = await state(page);
  const reloading = s.mortars.find((x) => x.baseId === "blue-hq");
  assert(reloading.phase === "reloading" && reloading.reload > 1.0, `${name}: expected RELOADING after impact, got ${reloading.phase}`);
  await page.waitForTimeout(2200);
  s = await state(page);
  assert(s.mortars.find((x) => x.baseId === "blue-hq").phase === "ready", `${name}: mortar did not return to READY`);

  // Exit with the EXIT button.
  await page.click("#mortar-exit");
  assert(!(await page.locator("#mortar-ui").isVisible()), `${name}: overlay still open after EXIT`);

  // The red pit is never manned by AI.
  await page.waitForTimeout(3000);
  s = await state(page);
  assert(s.mortars.find((x) => x.baseId === "red-hq").shots === 0, `${name}: AI fired the red mortar`);
  await context.close();
  return { name, ok: true };
}

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
  headless: true,
});
try {
  const desktop = await run(browser, "desktop", { width: 1280, height: 720 }, false);
  const mobile = await run(browser, "mobile", { width: 844, height: 390 }, true);
  if (errors.length) throw new Error(errors.join("\n"));
  console.log(JSON.stringify({ ok: true, desktop, mobile }, null, 2));
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await browser.close();
}
