import { chromium } from "playwright-core";

const url = process.env.GAME_URL || "http://127.0.0.1:4173/";
const errors = [];

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function deploy(page) {
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__UF__?.ready);
  await page.click("#btn-single");
  await page.click("#btn-deploy");
  await page.waitForFunction(() => window.__UF__.getState()?.running);
  await page.waitForTimeout(250);
}

async function state(page) {
  return page.evaluate(() => window.__UF__.getState());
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
  assert(s.forts.length === 7, `${name}: expected 7 forts, got ${s.forts.length}`);
  assert(s.turrets.length === 28, `${name}: expected 28 turrets, got ${s.turrets.length}`);
  assert(s.forts.every((f) => f.corners.length === 4), `${name}: each fort needs 4 corners`);
  assert(s.cars.length >= 12, `${name}: explodable cars missing`);
  assert(s.tanks.filter((t) => t.size === "small").length >= 8, `${name}: small propane tanks missing`);
  assert(s.tanks.filter((t) => t.size === "large").length >= 4, `${name}: large propane tanks missing`);
  assert(s.grenades === 3, `${name}: expected 3 starting grenades`);
  assert(s.turrets.filter((t) => t.baseId === "blue-hq").every((t) => t.owner === "blue"), `${name}: blue HQ turrets`);
  assert(s.turrets.filter((t) => t.baseId === "red-hq").every((t) => t.owner === "red"), `${name}: red HQ turrets`);
  assert(s.turrets.filter((t) => t.baseId === "plaza").every((t) => t.owner === "neutral"), `${name}: plaza turrets should start neutral`);
  assert(s.drawCalls < 560, `${name}: draw calls too high (${s.drawCalls})`);

  if (touch) {
    const stick = await page.locator("#stick-base").boundingBox();
    const nade = await page.locator("#btn-grenade").boundingBox();
    const reload = await page.locator("#btn-reload").boundingBox();
    const aim = await page.locator("#aim-base").boundingBox();
    assert(stick && nade && reload && aim, `${name}: mobile controls missing`);
    assert(nade.y + nade.height <= stick.y + 4, `${name}: grenade button is not above the left stick`);
    assert(reload.y + reload.height <= aim.y + 2, `${name}: reload is not above the aim stick`);
  }

  await page.evaluate(() => window.__UF__.teleport(0, 0));
  let plaza = null;
  for (let i = 0; i < 24; i++) {
    await page.waitForTimeout(400);
    s = await state(page);
    plaza = s.bases.find((b) => b.id === "plaza");
    if (plaza.owner === "blue") break;
    if (!s.player.alive) {
      await page.waitForTimeout(4200);
      await page.evaluate(() => window.__UF__.teleport(0, 0));
    }
  }
  assert(plaza?.owner === "blue", `${name}: plaza was not captured`);
  s = await state(page);
  assert(s.turrets.filter((t) => t.baseId === "plaza").every((t) => t.owner === "blue"), `${name}: plaza turrets did not switch to blue`);

  const turret = s.turrets.find((t) => t.baseId === "blue-hq");
  const corner = s.forts.find((f) => f.baseId === "blue-hq").corners.find((c) => Math.hypot(c.x - turret.x, c.z - turret.z) < 0.2);
  await page.evaluate((deck) => {
    window.__UF__.teleport(deck.deckX, deck.deckZ, deck.y);
    window.__UF__.look(Math.atan2(deck.x - deck.deckX, deck.z - deck.deckZ), 0);
  }, corner);
  await page.waitForTimeout(200);
  s = await state(page);
  assert(s.action === "MAN TURRET", `${name}: man turret action missing, got ${s.action}`);
  await page.evaluate(() => window.__UF__.action());
  await page.waitForTimeout(150);
  s = await state(page);
  assert(s.mannedTurret === turret.id, `${name}: failed to man turret`);
  const mannedShots = s.turrets.find((t) => t.id === turret.id).shots;
  await page.waitForTimeout(700);
  s = await state(page);
  assert(s.turrets.find((t) => t.id === turret.id).shots === mannedShots, `${name}: manned turret fired without the Fire button`);
  await page.evaluate(() => window.__UF__.action());
  await page.waitForTimeout(150);
  s = await state(page);
  assert(!s.mannedTurret, `${name}: failed to exit turret`);

  await page.evaluate((t) => window.__UF__.hurtTurret(t.id, 200), turret);
  s = await state(page);
  assert(s.turrets.find((t) => t.id === turret.id).disabled, `${name}: turret did not disable`);

  const beforeNades = (await state(page)).grenades;
  await page.evaluate(() => {
    window.__UF__.teleport(0, -18);
    window.__UF__.look(0, 0.05);
    window.__UF__.throwGrenade();
  });
  s = await state(page);
  assert(s.grenades === beforeNades - 1, `${name}: grenade was not consumed`);
  await page.waitForTimeout(2300);

  const car = (await state(page)).cars.find((c) => !c.wrecked);
  await page.evaluate((c) => window.__UF__.hurtCar(c.id, 200), car);
  s = await state(page);
  assert(s.cars.find((c) => c.id === car.id).wrecked, `${name}: car did not wreck`);

  const tank = (await state(page)).tanks.find((t) => t.id === "tank-north-lane" && t.alive);
  const chained = (await state(page)).cars.find((c) => c.id === "van-north-cross");
  assert(tank && chained, `${name}: chain-reaction fixtures missing`);
  await page.evaluate((t) => window.__UF__.blowTank(t.id), tank);
  s = await state(page);
  assert(!s.tanks.find((t) => t.id === tank.id).alive, `${name}: propane tank did not explode`);
  const chainedAfter = s.cars.find((c) => c.id === chained.id);
  assert(chainedAfter.hp < chained.hp || chainedAfter.wrecked, `${name}: propane blast did not chain into the nearby van`);

  await page.evaluate(() => window.__UF__.teleport(0, 50));
  await page.waitForTimeout(1800);
  s = await state(page);
  const unmannedRedShots = s.turrets.filter((t) => t.baseId === "red-hq" && !t.manned && t.shots > 0).length;
  assert(unmannedRedShots === 0, `${name}: unmanned red HQ turrets fired, firing=${unmannedRedShots}`);
  const shotsAfter = s.turrets.reduce((n, t) => n + t.shots, 0);

  await context.close();
  return { name, drawCalls: s.drawCalls, cars: s.cars.length, tanks: s.tanks.length, shotsAfter };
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
