import { chromium } from "playwright-core";
import fs from "node:fs";

const out = process.env.HUD_OUT || "/opt/cursor/artifacts";
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
  headless: true,
});

const errors = [];
const context = await browser.newContext({
  viewport: { width: 844, height: 390 },
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 2,
});
const page = await context.newPage();
page.on("pageerror", (err) => errors.push(err.message));
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(msg.text());
});

await page.goto("http://127.0.0.1:4173/", { waitUntil: "networkidle" });
await page.click("#btn-single");
await page.click("#btn-deploy");
await page.waitForFunction(() => window.__UF__?.getState()?.running);
await page.waitForTimeout(400);

const hud = await page.evaluate(() => {
  const box = (id) => {
    const el = document.getElementById(id);
    const hidden = !el || el.classList.contains("hidden") || getComputedStyle(el).display === "none";
    const r = el?.getBoundingClientRect();
    return { hidden, x: r?.x, y: r?.y, w: r?.width, h: r?.height };
  };
  return {
    stick: box("stick-base"),
    aim: box("aim-base"),
    reload: box("btn-reload"),
    fire: box("btn-fire"),
    jump: box("btn-jump"),
    view: box("btn-view"),
    action: box("btn-action"),
    removed: ["btn-sprint", "btn-crouch", "btn-weapon", "btn-auto", "btn-climb"].filter((id) => document.getElementById(id)),
  };
});

await page.screenshot({ path: `${out}/mobile_hud_controls.png` });

await page.evaluate(() => {
  window.__UF__.teleport(-16, -7.4);
  window.__UF__.face(0);
});
await page.waitForTimeout(250);
let state = await page.evaluate(() => window.__UF__.getState());
if (state.action !== "PICK UP COMBAT SHOTGUN") throw new Error(`shotgun action missing: ${state.action}`);
if (await page.locator("#btn-action").isHidden()) throw new Error("action button hidden for shotgun");
await page.screenshot({ path: `${out}/mobile_hud_pickup_action.png` });

const ladder = state.ladders.find((l) => l.id === "ladder--10--34");
if (!ladder) throw new Error("ladder missing");
await page.evaluate((lad) => {
  window.__UF__.teleport(lad.x, lad.z - 0.7);
  window.__UF__.face(0);
}, ladder);
await page.waitForTimeout(250);
state = await page.evaluate(() => window.__UF__.getState());
if (state.action !== "CLIMB LADDER") throw new Error(`ladder action missing: ${state.action}`);
if (await page.locator("#btn-action").isHidden()) throw new Error("action button hidden for ladder");
await page.screenshot({ path: `${out}/mobile_hud_ladder_action.png` });

await page.evaluate(() => {
  window.__UF__.teleport(0, -20);
  window.__UF__.face(0);
});
await page.waitForTimeout(150);
const stick = await page.locator("#stick-base").boundingBox();
const cx = stick.x + stick.width / 2;
const cy = stick.y + stick.height / 2;

async function push(frac, ms) {
  await page.evaluate(() => {
    window.__UF__.teleport(0, -20);
    window.__UF__.face(0);
  });
  await page.waitForTimeout(80);
  const start = await page.evaluate(() => window.__UF__.getState());
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx, cy - stick.height * 0.5 * frac);
  await page.waitForTimeout(ms);
  const end = await page.evaluate(() => window.__UF__.getState());
  await page.mouse.up();
  return Math.hypot(end.player.x - start.player.x, end.player.z - start.player.z);
}

const slow = await push(0.35, 450);
const fast = await push(1, 450);

const street = await browser.newPage({ viewport: { width: 1280, height: 720 } });
street.on("pageerror", (err) => errors.push(err.message));
street.on("console", (msg) => {
  if (msg.type() === "error") errors.push(msg.text());
});
await street.goto("http://127.0.0.1:4173/", { waitUntil: "networkidle" });
await street.click("#btn-single");
await street.click("#btn-deploy");
await street.waitForFunction(() => window.__UF__?.getState()?.running);
await street.evaluate(() => {
  window.__UF__.setView(false);
  window.__UF__.teleport(-12.5, -12.5);
  window.__UF__.look(0.85, 0.02);
});
await street.waitForTimeout(250);
await street.screenshot({ path: `${out}/street_vehicles.png` });
await street.evaluate(() => {
  window.__UF__.teleport(8.5, -22.5);
  window.__UF__.look(2.4, 0.04);
});
await street.waitForTimeout(250);
await street.screenshot({ path: `${out}/street_buildings_fences.png` });
await street.evaluate(() => {
  window.__UF__.teleport(36, 6, 12);
  window.__UF__.look(-1.7, -0.32);
});
await street.waitForTimeout(250);
await street.screenshot({ path: `${out}/rooftop_city_layout.png` });

console.log(JSON.stringify({ hud, slow, fast, analog: slow < fast * 0.72, errors }, null, 2));
await browser.close();
if (errors.length) process.exit(1);
if (!(slow > 0.4 && fast > slow + 0.8)) process.exit(1);
