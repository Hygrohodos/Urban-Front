import { chromium } from "playwright-core";

const url = process.env.GAME_URL || "http://127.0.0.1:4173/";
const errors = [];

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function state(page) {
  return page.evaluate(() => window.__UF__.getState());
}

async function deploy(page) {
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__UF__?.ready);
  await page.click("#btn-single");
  await page.click("#btn-deploy");
  await page.waitForFunction(() => window.__UF__.getState()?.running);
  await page.waitForTimeout(250);
}

function shotSum(s, pred = () => true) {
  return s.turrets.filter(pred).reduce((n, t) => n + t.shots, 0);
}

async function standAtRedHqEdge(page) {
  await page.evaluate(() => window.__UF__.teleport(0, 49.2, 0));
}

async function waitForMannedShot(page, name) {
  let manned = null;
  for (let i = 0; i < 48; i++) {
    await page.waitForTimeout(250);
    const s = await state(page);
    manned = s.turrets.find((t) => t.baseId === "red-hq" && t.manned && t.gunnerId && t.shots >= 2);
    if (manned) return { s, manned };
  }
  throw new Error(`${name}: no bot or commander manned and fired a red HQ turret`);
}

async function run(browser, name, viewport, touch) {
  const context = await browser.newContext({
    viewport,
    hasTouch: touch,
    isMobile: touch,
  });
  const page = await context.newPage();
  page.on("pageerror", (err) => errors.push(`${name} pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`${name} console: ${msg.text()}`);
  });
  await deploy(page);

  let s = await state(page);
  assert(s.turrets.length === 28, `${name}: expected 28 turrets`);
  assert(s.turrets.every((t) => !t.manned && t.shots === 0), `${name}: turrets should start idle`);

  const plaza = s.turrets.find((t) => t.baseId === "plaza");
  const idleYaw = plaza.yaw;
  await page.evaluate((t) => {
    window.__UF__.teleport(t.x, t.z - 2.1, t.y);
    window.__UF__.face(0);
  }, plaza);
  await page.waitForTimeout(1800);
  s = await state(page);
  const plazaAfter = s.turrets.find((t) => t.id === plaza.id);
  assert(plazaAfter.shots === 0, `${name}: unmanned plaza turret fired ${plazaAfter.shots} shots`);
  assert(Math.abs(plazaAfter.yaw - idleYaw) < 0.001, `${name}: unmanned turret rotated on its own`);
  assert(shotSum(s, (t) => !t.manned) === 0, `${name}: an unmanned turret fired while the player stood nearby`);
  if (name === "desktop") await page.screenshot({ path: "/tmp/uf-unmanned-idle-turret.png" });

  await standAtRedHqEdge(page);
  let waited = await waitForMannedShot(page, name);
  s = waited.s;
  let manned = waited.manned;
  const gunner = s.units.find((u) => u.id === manned.gunnerId);
  assert(gunner && (gunner.kind === "bot" || gunner.kind === "commander"), `${name}: red turret gunner was not a bot or commander`);
  assert(s.bases.find((b) => b.id === "red-hq").owner === "red", `${name}: red HQ was captured during the manning check`);
  if (name === "desktop") {
    await page.evaluate((t) => {
      window.__UF__.teleport(t.x + 3.6, t.z - 2.2, 0);
      window.__UF__.look(Math.atan2(-3.6, 2.2), -0.08);
    }, manned);
    await page.waitForTimeout(180);
    await page.screenshot({ path: "/tmp/uf-ai-manned-turret.png" });
    await standAtRedHqEdge(page);
  }

  await page.evaluate(() => window.__UF__.teleport(0, -20, 0));
  await page.waitForTimeout(700);
  s = await state(page);
  const left = s.turrets.find((t) => t.id === manned.id);
  assert(!left.manned && left.gunnerId == null, `${name}: turret stayed manned after the defender left the threat`);
  const shotsAfterLeave = left.shots;
  await page.waitForTimeout(800);
  s = await state(page);
  assert(s.turrets.find((t) => t.id === manned.id).shots === shotsAfterLeave, `${name}: turret kept firing after the gunner left`);

  await standAtRedHqEdge(page);
  waited = await waitForMannedShot(page, name);
  manned = waited.manned;
  const shotsAtKill = manned.shots;
  const killedId = manned.gunnerId;
  await page.evaluate((id) => window.__UF__.hurtUnit(id, 400), killedId);
  await page.waitForTimeout(250);
  s = await state(page);
  const afterDeath = s.turrets.find((t) => t.id === manned.id);
  assert(afterDeath.gunnerId !== killedId, `${name}: dead gunner stayed on the turret`);
  assert(!s.units.find((u) => u.id === killedId)?.alive, `${name}: turret gunner survived the hit`);
  let frozen = afterDeath.shots;
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(150);
    s = await state(page);
    const now = s.turrets.find((t) => t.id === manned.id);
    if (!now.manned) {
      assert(now.shots === frozen, `${name}: unmanned turret fired after the gunner died`);
      frozen = now.shots;
    } else {
      frozen = now.shots;
      assert(now.gunnerId !== killedId, `${name}: dead gunner kept firing`);
    }
  }
  assert(shotsAtKill >= 2, `${name}: manned turret never fired before the gunner died`);

  await page.evaluate(() => window.__UF__.teleport(0, -43.4, 0));
  await page.waitForTimeout(200);
  s = await state(page);
  const blue = s.turrets.find((t) => t.baseId === "blue-hq" && !t.manned && !t.disabled);
  const blueCorner = s.forts.find((f) => f.baseId === "blue-hq").corners.find((c) => Math.hypot(c.x - blue.x, c.z - blue.z) < 0.2);
  await page.evaluate((corner) => {
    window.__UF__.teleport(corner.deckX, corner.deckZ, corner.y);
    window.__UF__.look(Math.atan2(corner.x - corner.deckX, corner.z - corner.deckZ), 0);
  }, blueCorner);
  await page.waitForTimeout(220);
  s = await state(page);
  assert(s.action === "MAN TURRET", `${name}: man turret action missing, got ${s.action}`);
  if (touch) await page.locator("#btn-action").dispatchEvent("pointerdown");
  else await page.evaluate(() => window.__UF__.action());
  await page.waitForTimeout(180);
  s = await state(page);
  assert(s.mannedTurret === blue.id, `${name}: player failed to man turret`);
  const beforeHold = s.turrets.find((t) => t.id === blue.id).shots;
  await page.evaluate(() => window.__UF__.look(0.8, 0.05));
  await page.waitForTimeout(700);
  s = await state(page);
  const held = s.turrets.find((t) => t.id === blue.id);
  assert(held.shots === beforeHold, `${name}: player turret auto-fired without Fire`);
  assert(Math.abs(held.yaw - 0.8) < 0.05, `${name}: player aim did not rotate the turret`);
  await page.evaluate(() => window.__UF__.holdFire(true));
  await page.waitForTimeout(450);
  await page.evaluate(() => window.__UF__.holdFire(false));
  s = await state(page);
  const fired = s.turrets.find((t) => t.id === blue.id).shots;
  assert(fired > beforeHold, `${name}: player turret did not fire while Fire was held`);
  if (name === "desktop") await page.screenshot({ path: "/tmp/uf-player-manned-turret.png" });
  if (touch) await page.locator("#btn-action").dispatchEvent("pointerdown");
  else await page.evaluate(() => window.__UF__.action());
  await page.waitForTimeout(180);
  s = await state(page);
  assert(!s.mannedTurret, `${name}: player failed to exit turret`);
  const afterExit = s.turrets.find((t) => t.id === blue.id);
  assert(!afterExit.manned, `${name}: turret stayed manned after exit`);
  await page.evaluate(() => window.__UF__.holdFire(true));
  await page.waitForTimeout(350);
  await page.evaluate(() => window.__UF__.holdFire(false));
  s = await state(page);
  assert(s.turrets.find((t) => t.id === blue.id).shots === fired, `${name}: turret kept firing after the player exited`);

  await context.close();
  return {
    name,
    idleShots: plazaAfter.shots,
    playerShots: fired,
    aiGunner: gunner.kind,
    aiShots: manned.shots,
  };
}

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
  headless: true,
});

try {
  const desktop = await run(browser, "desktop", { width: 1280, height: 720 }, false);
  const mobile = await run(browser, "mobile", { width: 844, height: 390 }, true);
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exit(1);
  }
  console.log(JSON.stringify({ ok: true, desktop, mobile }, null, 2));
} catch (err) {
  console.error(err);
  if (errors.length) console.error(errors.join("\n"));
  process.exit(1);
} finally {
  await browser.close();
}
