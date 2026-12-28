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
  await page.waitForTimeout(200);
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

  const before = await state(page);
  assert(before.oneStoryHeight === 4, `${name}: missing one-story height`);
  assert(Math.abs(before.jumpHeight - 2) < 0.001, `${name}: jump height should be half a story`);

  await page.evaluate(() => window.__UF__.setView(true));
  await page.waitForTimeout(80);
  let s = await state(page);
  assert(s.firstPerson === true, `${name}: first person did not snap on`);
  assert(Math.abs(s.camera.y - (s.player.y + 1.62)) < 0.08, `${name}: first-person camera y ${s.camera.y} player ${s.player.y}`);
  const fpDist = Math.hypot(s.camera.x - s.player.x, s.camera.z - s.player.z);
  assert(fpDist < 0.15, `${name}: first-person camera did not snap to the player, dist ${fpDist}`);

  await page.evaluate(() => window.__UF__.setView(false));
  await page.waitForTimeout(80);
  s = await state(page);
  const tpDist = Math.hypot(s.camera.x - s.player.x, s.camera.z - s.player.z);
  assert(s.firstPerson === false && tpDist > 3.5, `${name}: third-person camera did not snap back, dist ${tpDist}`);

  await page.evaluate(() => {
    window.__UF__.teleport(0, -20);
    window.__UF__.face(0);
  });
  await page.waitForTimeout(80);
  const walkStart = await state(page);
  await page.keyboard.down("KeyW");
  await page.waitForTimeout(500);
  await page.keyboard.up("KeyW");
  const walkEnd = await state(page);
  const walkDist = Math.hypot(walkEnd.player.x - walkStart.player.x, walkEnd.player.z - walkStart.player.z);
  assert(walkDist > 3.0, `${name}: normal movement too slow, ${walkDist.toFixed(2)}`);

  await page.evaluate(() => {
    window.__UF__.teleport(0, -20);
    window.__UF__.face(0);
    window.__UF__.setSprint(true);
  });
  await page.keyboard.down("ShiftLeft");
  await page.keyboard.down("KeyW");
  await page.waitForTimeout(500);
  const sprintMid = await state(page);
  await page.keyboard.up("KeyW");
  await page.keyboard.up("ShiftLeft");
  await page.evaluate(() => window.__UF__.setSprint(false));
  const sprintDist = Math.hypot(sprintMid.player.x - 0, sprintMid.player.z - -20);
  assert(sprintMid.player.sprinting || sprintDist > walkDist + 0.6, `${name}: sprint did not outpace walking (${sprintDist.toFixed(2)} vs ${walkDist.toFixed(2)})`);
  assert(sprintDist > walkDist + 0.5, `${name}: sprint boost too small`);

  await page.evaluate(() => {
    window.__UF__.teleport(0, -12);
    window.__UF__.face(0);
  });
  await page.waitForTimeout(80);
  const jumpStart = (await state(page)).player.y;
  await page.evaluate(() => window.__UF__.jump());
  let peak = jumpStart;
  for (let i = 0; i < 18; i++) {
    await page.waitForTimeout(40);
    const y = (await state(page)).player.y;
    peak = Math.max(peak, y);
  }
  const rise = peak - jumpStart;
  assert(rise > 1.88 && rise < 2.15, `${name}: jump rise ${rise.toFixed(2)} was not about half a story`);
  await page.waitForTimeout(400);
  s = await state(page);
  assert(s.player.grounded, `${name}: player did not land after jump`);

  // 3/4-story ledge at (6.2, -28), top = 3.0
  await page.evaluate(() => {
    window.__UF__.teleport(6.2, -29.7);
    window.__UF__.face(0);
  });
  await page.waitForTimeout(100);
  await page.evaluate(() => window.__UF__.climb());
  await page.waitForTimeout(500);
  s = await state(page);
  assert(s.player.y > 2.7, `${name}: mantle did not reach the 3/4-story ledge, y=${s.player.y.toFixed(2)}`);

  const ladder = (await state(page)).ladders.find((l) => l.id === "ladder--10--34" || (Math.abs(l.roofX + 10) < 0.2 && Math.abs(l.top - 4) < 0.05));
  assert(ladder, `${name}: one-story ladder missing`);
  await page.evaluate((lad) => {
    window.__UF__.teleport(lad.x, lad.z - 0.55);
    window.__UF__.face(0);
  }, ladder);
  await page.keyboard.down("KeyW");
  let climbed = false;
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(80);
    s = await state(page);
    if (s.player.y >= 3.9 && s.player.grounded && !s.player.onLadder) {
      climbed = true;
      break;
    }
  }
  await page.keyboard.up("KeyW");
  assert(climbed, `${name}: ladder climb failed, y=${s.player.y.toFixed(2)} onLadder=${s.player.onLadder}`);
  await page.waitForTimeout(200);
  s = await state(page);
  assert(s.player.y >= 3.9 && s.player.grounded, `${name}: player did not stay on the rooftop, y=${s.player.y.toFixed(2)}`);

  if (touch) {
    assert(await page.locator("#btn-jump").isVisible(), `${name}: JMP button missing`);
    assert(await page.locator("#aim-base").isVisible(), `${name}: aim stick missing`);
    assert(await page.locator("#btn-reload").isVisible(), `${name}: reload button missing`);
  }

  await page.screenshot({ path: `/tmp/uf-vert-${name}.png` });
  await context.close();
  return { name, walkDist, sprintDist, rise, roofY: s.player.y };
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
