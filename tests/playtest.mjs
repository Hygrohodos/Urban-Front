import { chromium } from "playwright-core";

const url = process.env.GAME_URL || "http://127.0.0.1:4173/";
const errors = [];

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function waitReady(page) {
  await page.waitForFunction(() => window.__UF__ && window.__UF__.ready, null, { timeout: 15000 });
}

async function runViewport(browser, name, viewport, touch) {
  const context = await browser.newContext({
    viewport,
    hasTouch: touch,
    isMobile: touch,
    deviceScaleFactor: touch ? 2 : 1,
  });
  const page = await context.newPage();
  page.on("pageerror", (err) => errors.push(`${name} pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`${name} console: ${msg.text()}`);
  });

  await page.goto(url, { waitUntil: "networkidle" });
  await waitReady(page);
  await page.waitForSelector("#btn-single");
  const title = await page.locator("h1").innerText();
  assert(title.includes("URBAN"), `${name}: menu title missing`);

  await page.click("#btn-armory");
  await page.waitForSelector("#weapon-list .shop-row");
  const weaponRows = await page.locator("#weapon-list .shop-row").count();
  const upgradeRows = await page.locator("#upgrade-list .shop-row").count();
  assert(weaponRows >= 5, `${name}: expected shop weapons`);
  assert(upgradeRows >= 6, `${name}: expected upgrades`);

  await page.evaluate(() => window.__UF__.giveCoins(500));
  await page.evaluate(() => window.__UF__.openArmory());
  const bought = await page.evaluate(() => window.__UF__.buyUpgrade("health"));
  assert(bought, `${name}: upgrade purchase failed`);
  const saved = await page.evaluate(() => window.__UF__.getSave());
  assert(saved.upgrades.health >= 1, `${name}: upgrade not persisted`);
  assert(saved.coins < 500, `${name}: coins not spent`);

  await page.click("#btn-armory-deploy");
  await page.waitForSelector("#hud:not(.hidden)");
  await page.waitForFunction(() => window.__UF__.getState()?.running, null, { timeout: 8000 });

  const canvasBox = await page.locator("#view").boundingBox();
  assert(canvasBox && canvasBox.width > 100, `${name}: canvas missing`);

  if (touch) {
    const touchVisible = await page.locator("#touch").isVisible();
    assert(touchVisible, `${name}: touch HUD hidden`);
    const fire = await page.locator("#btn-fire").boundingBox();
    const stick = await page.locator("#stick-base").boundingBox();
    const aim = await page.locator("#aim-base").boundingBox();
    const reload = await page.locator("#btn-reload").boundingBox();
    const grenade = await page.locator("#btn-grenade").boundingBox();
    const jump = await page.locator("#btn-jump").boundingBox();
    const view = await page.locator("#btn-view").boundingBox();
    assert(fire && stick && aim && reload && grenade && jump && view, `${name}: touch controls missing`);
    assert(fire.y + fire.height <= viewport.height + 2, `${name}: fire button off screen`);
    assert(stick.x >= 0 && stick.y >= 0, `${name}: stick off screen`);
    assert(grenade.y + grenade.height <= stick.y + 4, `${name}: grenade button is not above the left stick`);
    assert(reload.y + reload.height <= aim.y + 2, `${name}: reload is not above the aim stick`);
    assert(view.y < 80, `${name}: camera toggle is not tucked at the top`);
    const gone = await page.locator("#btn-sprint, #btn-crouch, #btn-weapon, #btn-auto, #btn-climb").count();
    assert(gone === 0, `${name}: removed touch buttons are still present`);
    const actionHidden = await page.locator("#btn-action").isHidden();
    assert(actionHidden, `${name}: action button should start hidden`);
    const overlap = !(fire.x + fire.width < stick.x || stick.x + stick.width < fire.x || fire.y + fire.height < stick.y || stick.y + stick.height < fire.y);
    assert(!overlap, `${name}: fire and stick overlap`);
  }

  const before = await page.evaluate(() => window.__UF__.getState());
  assert(before.bases.length === 7, `${name}: expected 7 bases`);
  assert(before.bases.every((b) => (b.id === "blue-hq" || b.id === "red-hq" ? b.locked === false : true)), `${name}: unexpected lock state`);
  const redHq = before.bases.find((b) => b.id === "red-hq");
  const blueHq = before.bases.find((b) => b.id === "blue-hq");
  assert(redHq && blueHq, `${name}: home bases missing`);
  assert(before.blueBots === 0 && before.redBots === 0, `${name}: bots should wait for the 10s spawn clock`);
  const clock = await page.locator("#match-clock").innerText();
  assert(clock === "10:00" || clock === "9:59", `${name}: match clock missing, got ${clock}`);
  const score = await page.locator("#match-score").innerText();
  assert(score.includes("BLUE") && score.includes("RED"), `${name}: live score missing`);

  await page.evaluate(() => window.__UF__.setView(true));
  await page.waitForTimeout(250);
  let state = await page.evaluate(() => window.__UF__.getState());
  assert(state.firstPerson === true, `${name}: first person toggle failed`);
  await page.evaluate(() => window.__UF__.setView(false));
  await page.waitForTimeout(250);
  state = await page.evaluate(() => window.__UF__.getState());
  assert(state.firstPerson === false, `${name}: third person toggle failed`);

  await page.evaluate(() => window.__UF__.teleport(0, 0));
  await page.waitForTimeout(7800);
  state = await page.evaluate(() => window.__UF__.getState());
  const plaza = state.bases.find((b) => b.id === "plaza");
  assert(plaza.owner === "blue", `${name}: plaza was not captured, owner=${plaza.owner} progress=${plaza.progress}`);
  const lockedAfter = state.bases.find((b) => b.id === "blue-hq");
  assert(lockedAfter.locked === true, `${name}: blue HQ should lock after owning another base`);

  await page.waitForTimeout(5000);
  state = await page.evaluate(() => window.__UF__.getState());
  assert(state.blueBots >= 1, `${name}: blue bots did not spawn on the 10s cadence`);
  assert(state.bases.every((b) => (b.liveBots ?? 0) <= 3), `${name}: a base exceeded 3 live bots`);

  await page.evaluate(() => {
    window.__UF__.teleport(-16, -17.4);
    window.__UF__.face(0);
  });
  await page.waitForTimeout(200);
  state = await page.evaluate(() => window.__UF__.getState());
  assert(state.action === "PICK UP COMBAT SHOTGUN", `${name}: shotgun action missing, got ${state.action}`);
  await page.evaluate(() => window.__UF__.action());
  await page.waitForTimeout(200);
  state = await page.evaluate(() => window.__UF__.getState());
  const shotgun = state.pickups.find((p) => p.id === "p-shot");
  assert(shotgun.ready === false, `${name}: shotgun pickup not collected`);
  assert(state.weapon === "shotgun", `${name}: shotgun not equipped, got ${state.weapon}`);

  await page.evaluate(() => {
    window.__UF__.teleport(-16, -48.9, 3.4);
    window.__UF__.face(0);
  });
  await page.waitForTimeout(200);
  state = await page.evaluate(() => window.__UF__.getState());
  assert(state.action === "PICK UP SHIELD", `${name}: shield action missing, got ${state.action}`);
  await page.evaluate(() => window.__UF__.action());
  await page.waitForTimeout(200);
  state = await page.evaluate(() => window.__UF__.getState());
  assert(state.player.shield > 0, `${name}: shield pickup failed`);

  const coins = state.coins;
  assert(coins > saved.coins, `${name}: capture coins not awarded`);

  await page.screenshot({ path: `/tmp/urban-front-${name}.png` });
  await context.close();
  return { name, plaza: plaza.owner, coins, bots: state.blueBots };
}

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
  headless: true,
});

try {
  const desktop = await runViewport(browser, "desktop", { width: 1280, height: 720 }, false);
  const mobileLand = await runViewport(browser, "mobile-land", { width: 844, height: 390 }, true);
  const mobilePort = await runViewport(browser, "mobile-port", { width: 390, height: 844 }, true);
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exit(1);
  }
  console.log(JSON.stringify({ ok: true, desktop, mobileLand, mobilePort }, null, 2));
} catch (err) {
  console.error(err);
  if (errors.length) console.error(errors.join("\n"));
  process.exit(1);
} finally {
  await browser.close();
}
