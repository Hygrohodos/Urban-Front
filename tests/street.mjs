import { chromium } from "playwright-core";
import fs from "node:fs";

const url = process.env.GAME_URL || "http://127.0.0.1:4173/";
const shotDir = process.env.STREET_SHOTS || "/opt/cursor/artifacts";
const errors = [];

fs.mkdirSync(shotDir, { recursive: true });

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

async function land(page) {
  for (let i = 0; i < 24; i++) {
    const s = await state(page);
    if (s.player.grounded && !s.player.mantling) return s;
    await page.waitForTimeout(50);
  }
  return state(page);
}

async function mountVehicle(page, vehicle, mode) {
  await page.evaluate((v) => {
    window.__UF__.teleport(v.approachX, v.approachZ);
    window.__UF__.face(v.faceYaw);
  }, vehicle);
  await page.waitForTimeout(80);
  if (mode === "mantle") {
    await page.evaluate(() => window.__UF__.climb());
    await page.waitForTimeout(420);
  } else {
    await page.keyboard.down("KeyW");
    await page.waitForTimeout(180);
    await page.evaluate(() => window.__UF__.jump());
    await page.waitForTimeout(280);
    await page.keyboard.up("KeyW");
  }
  const s = await land(page);
  return s;
}

async function run(browser, name, viewport, touch, shots) {
  const context = await browser.newContext({
    viewport,
    hasTouch: touch,
    isMobile: touch,
    deviceScaleFactor: shots ? 2 : 1,
  });
  const page = await context.newPage();
  page.on("pageerror", (err) => errors.push(`${name} pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`${name} console: ${msg.text()}`);
  });
  await deploy(page);

  let s = await state(page);
  assert(s.blueBots === 0 && s.redBots === 0, `${name}: bots spawned before the 10s clock`);
  assert(s.vehicles.length >= 16, `${name}: expected a rich vehicle set, got ${s.vehicles.length}`);
  assert(s.vehicles.some((v) => v.kind === "bus") && s.vehicles.some((v) => v.kind === "cargo" || v.kind === "military"), `${name}: buses and trucks missing`);
  assert(s.smallBuildings.length >= 8, `${name}: small buildings missing`);
  assert(s.smallBuildings.filter((b) => b.ladder).length >= 4, `${name}: 1-story ladders missing`);
  assert(s.fences.length >= 3, `${name}: fence anchors missing`);
  assert(s.drawCalls < 560, `${name}: draw calls too high (${s.drawCalls})`);

  await page.evaluate(() => window.__UF__.teleport(0, 0));
  let plaza = null;
  for (let i = 0; i < 24; i++) {
    await page.waitForTimeout(500);
    s = await state(page);
    plaza = s.bases.find((b) => b.id === "plaza");
    if (plaza.owner === "blue") break;
    if (!s.player.alive) {
      await page.waitForTimeout(4200);
      await page.evaluate(() => window.__UF__.teleport(0, 0));
    }
  }
  assert(plaza?.owner === "blue", `${name}: plaza was not captured, owner=${plaza?.owner} progress=${plaza?.progress} hp=${s.player.hp} alive=${s.player.alive}`);

  const sedan = s.vehicles.find((v) => v.kind === "sedan" || v.kind === "taxi");
  assert(sedan, `${name}: sedan missing`);
  s = await mountVehicle(page, sedan, "jump");
  assert(s.player.y >= sedan.hoodY - 0.08, `${name}: jump did not reach the car, y=${s.player.y.toFixed(2)} roof=${sedan.roofY}`);
  assert(s.player.grounded, `${name}: player not grounded on the car`);

  const bus = s.vehicles.find((v) => v.kind === "bus");
  s = await mountVehicle(page, bus, "mantle");
  assert(s.player.y >= bus.roofY - 0.12, `${name}: mantle did not reach the bus roof, y=${s.player.y.toFixed(2)}`);

  const truck = (await state(page)).vehicles.find((v) => v.kind === "cargo" || v.kind === "military");
  s = await mountVehicle(page, truck, "mantle");
  assert(s.player.y >= truck.roofY - 0.12, `${name}: mantle did not reach the truck roof, y=${s.player.y.toFixed(2)}`);

  const kiosk = (await state(page)).smallBuildings.find((b) => !b.ladder);
  await page.evaluate((b) => {
    window.__UF__.teleport(b.approachX, b.approachZ);
    window.__UF__.face(b.faceYaw);
  }, kiosk);
  await page.waitForTimeout(80);
  await page.evaluate(() => window.__UF__.climb());
  await page.waitForTimeout(420);
  s = await land(page);
  assert(s.player.y >= kiosk.roofY - 0.12, `${name}: mantle did not reach ${kiosk.id}, y=${s.player.y.toFixed(2)}`);

  const shop = (await state(page)).smallBuildings.find((b) => b.ladder);
  const ladder = s.ladders.find((l) => l.id === `ladder-${shop.id}`);
  assert(ladder, `${name}: ladder missing for ${shop.id}`);
  await page.evaluate((lad) => {
    window.__UF__.teleport(lad.x, lad.z + (lad.z >= 0 ? 0.7 : -0.7));
    window.__UF__.face(lad.z >= 0 ? Math.PI : 0);
  }, ladder);
  await page.keyboard.down("KeyW");
  let climbed = false;
  for (let i = 0; i < 32; i++) {
    await page.waitForTimeout(80);
    s = await state(page);
    if (s.player.y >= shop.roofY - 0.12 && s.player.grounded && !s.player.onLadder) {
      climbed = true;
      break;
    }
  }
  await page.keyboard.up("KeyW");
  assert(climbed, `${name}: shop ladder climb failed, y=${s.player.y.toFixed(2)}`);

  const low = (await state(page)).fences.find((f) => f.jumpable);
  await page.evaluate((f) => {
    window.__UF__.teleport(f.approachX, f.approachZ);
    window.__UF__.face(f.faceYaw);
  }, low);
  await page.keyboard.down("KeyW");
  await page.waitForTimeout(120);
  await page.evaluate(() => window.__UF__.jump());
  await page.waitForTimeout(520);
  await page.keyboard.up("KeyW");
  s = await land(page);
  const crossed = Math.hypot(s.player.x - low.crossX, s.player.z - low.crossZ) < 1.6 || (low.faceYaw === 0 ? s.player.z > low.z + 0.4 : s.player.x > low.x + 0.4);
  assert(crossed, `${name}: low fence was not vaulted, at ${s.player.x.toFixed(2)},${s.player.z.toFixed(2)}`);

  const tall = (await state(page)).fences.find((f) => !f.jumpable);
  const blocked = await page.evaluate((f) => window.__UF__.rayBlocked(f.approachX, 1.35, f.approachZ, f.crossX, 1.35, f.crossZ), tall);
  assert(blocked, `${name}: tall fence did not block a chest-height shot`);
  const lowShot = await page.evaluate((f) => window.__UF__.rayBlocked(f.approachX, 0.75, f.approachZ, f.crossX, 0.75, f.crossZ), low);
  assert(lowShot, `${name}: low fence should stop a low shot`);
  const lowClear = await page.evaluate((f) => window.__UF__.rayBlocked(f.approachX, 1.7, f.approachZ, f.crossX, 1.7, f.crossZ), low);
  assert(!lowClear, `${name}: low fence should let a high shot pass`);
  await page.evaluate((f) => {
    window.__UF__.teleport(f.approachX, f.approachZ);
    window.__UF__.face(f.faceYaw);
  }, tall);
  await page.evaluate(() => window.__UF__.jump());
  await page.keyboard.down("KeyW");
  await page.waitForTimeout(640);
  await page.keyboard.up("KeyW");
  s = await land(page);
  const vaultedTall = tall.faceYaw === 0 ? s.player.z > tall.z + 0.35 : s.player.x > tall.x + 0.35;
  assert(!vaultedTall, `${name}: tall fence should stay solid, player crossed to ${s.player.x.toFixed(2)},${s.player.z.toFixed(2)}`);

  await page.evaluate(() => window.__UF__.teleport(0, -18));
  await page.waitForFunction(() => (window.__UF__.getState()?.bots ?? 0) >= 1, null, { timeout: 20000 });
  await page.waitForTimeout(200);
  const start = new Map();
  const moved = new Map();
  for (let i = 0; i < 24; i++) {
    const now = await state(page);
    for (const unit of now.units) {
      if (!unit.alive || unit.kind === "player") continue;
      if (!start.has(unit.id)) start.set(unit.id, { x: unit.x, z: unit.z });
      const origin = start.get(unit.id);
      const dist = Math.hypot(unit.x - origin.x, unit.z - origin.z);
      moved.set(unit.id, Math.max(moved.get(unit.id) || 0, dist));
    }
    await page.waitForTimeout(500);
  }
  s = await state(page);
  const commander = s.units.find((u) => u.kind === "commander");
  assert(commander && (moved.get(commander.id) || 0) > 4, `${name}: commander barely moved (${(moved.get(commander.id) || 0).toFixed(2)})`);
  const liveBots = s.units.filter((u) => u.kind === "bot" && u.alive);
  assert(liveBots.length >= 1, `${name}: bots disappeared`);
  const onBase = (unit) => s.bases.some((b) => Math.hypot(unit.x - b.x, unit.z - b.z) <= (b.radius || 6) + 1.2);
  const stuckBots = liveBots.filter((u) => (moved.get(u.id) || 0) < 2.5 && !onBase(u));
  assert(stuckBots.length <= 1, `${name}: bots stuck around new props: ${stuckBots.map((u) => `${u.id}@${u.x.toFixed(1)},${u.z.toFixed(1)}`).join(",")}`);

  if (shots) {
    const street = s.vehicles.find((v) => v.id === "bus-east-north") || bus;
    await page.evaluate((v) => {
      window.__UF__.teleport(v.x - 7.5, v.z - 8);
      window.__UF__.look(0.7, 0.02);
      window.__UF__.setView(false);
    }, street);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shotDir}/street_vehicles.png` });

    await page.evaluate(() => {
      window.__UF__.teleport(14.2, -18.5);
      window.__UF__.look(1.15, 0.04);
    });
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shotDir}/street_buildings_fences.png` });

    await page.evaluate(() => {
      window.__UF__.teleport(42, 8, 14);
      window.__UF__.look(-1.85, -0.28);
    });
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shotDir}/rooftop_city_layout.png` });

    await page.evaluate((v) => {
      window.__UF__.teleport(v.x, v.z, v.roofY);
      window.__UF__.look(3.14, -0.08);
    }, bus);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shotDir}/bus_roof_vantage.png` });
  }

  await context.close();
  return {
    name,
    vehicles: s.vehicles.length,
    buildings: s.smallBuildings.length,
    drawCalls: s.drawCalls,
    commanderMove: moved.get(commander.id) || 0,
  };
}

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
  headless: true,
});

try {
  const desktop = await run(browser, "desktop", { width: 1280, height: 720 }, false, true);
  const mobile = await run(browser, "mobile", { width: 844, height: 390 }, true, false);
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
