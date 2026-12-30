// Mobile HUD layout check: no overlapping controls, top controls not shielded, aim zone reachable.
// Needs the dev server (npm run dev) and Chrome at /usr/bin/google-chrome, like the other browser tests.
import { chromium } from "playwright-core";

const URL = process.env.URL || "http://127.0.0.1:4173/";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true });
const failures = [];

for (const [name, width, height] of [["landscape", 844, 390], ["portrait", 390, 844]]) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto(URL);
  // Show the in-match HUD without starting a match.
  await page.evaluate(() => {
    for (const id of ["hud", "touch"]) document.getElementById(id)?.classList.remove("hidden");
    for (const el of document.querySelectorAll("section")) if (el.id !== "hud") el.classList.add("hidden");
  });
  const res = await page.evaluate(() => {
    const sel = ["#btn-fire", "#btn-fire-left", "#btn-ads", "#btn-jump", "#btn-crouch", "#btn-reload", "#btn-grenade", "#btn-swap", "#stick-base", "#aim-base", ".vitals"];
    const rects = sel.map((s) => {
      const el = document.querySelector(s);
      const r = el.getBoundingClientRect();
      // The aim-base is hidden at rest; the stick base is checked as drawn.
      return { s, l: r.left, t: r.top, r: r.right, b: r.bottom };
    });
    const overlaps = [];
    for (let i = 0; i < rects.length; i++)
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        if (a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b) overlaps.push(`${a.s} x ${b.s}`);
      }
    const offscreen = rects.filter((a) => a.l < 0 || a.t < 0 || a.r > innerWidth || a.b > innerHeight).map((a) => a.s);
    const hit = (x, y) => document.elementFromPoint(x, y);
    const covered = [];
    for (const s of ["#btn-view", "#btn-auto", "#btn-pause", "#squad-follow"]) {
      const r = document.querySelector(s).getBoundingClientRect();
      const e = hit(r.left + r.width / 2, r.top + r.height / 2);
      if (!e || !(e === document.querySelector(s) || document.querySelector(s).contains(e))) covered.push(s);
    }
    const R = (s) => document.querySelector(s).getBoundingClientRect();
    const layout = [];
    for (const b of document.querySelectorAll(".touch-btn")) {
      if (b.closest(".aim-cluster")) continue;
      if (getComputedStyle(b).position !== "absolute") layout.push(`${b.id || b.className} not position:absolute`);
    }
    const sb = R("#stick-base"), fl = R("#btn-fire-left"), mm = R("#minimap"), tl = R(".tactical-left");
    if (sb.left > 24 || innerHeight - sb.bottom > 24) layout.push("stick-base not in bottom-left corner");
    if (fl.bottom > sb.top) layout.push("fire-left not above stick-base");
    if (fl.top < mm.bottom || fl.top < tl.bottom) layout.push("fire-left overlaps minimap/tactical-left");
    const ab = R("#aim-base"), ff = R("#btn-fire");
    if (getComputedStyle(document.querySelector("#aim-base")).opacity === "0") layout.push("aim-base hidden at rest");
    if (innerWidth - ab.right > 24 || innerHeight - ab.bottom > 24) layout.push("aim-base not in bottom-right corner");
    if (ff.right > ab.left) layout.push("fire not left of aim-base");
    for (const s of ["#btn-jump", "#btn-crouch", "#btn-ads", "#btn-reload", "#btn-grenade"])
      if (R(s).bottom > ab.top) layout.push(`${s} not above aim-base`);
    const mid = hit(innerWidth * 0.7, innerHeight * 0.45);
    return { layout, overlaps, offscreen, covered, aimHit: mid && (mid.id || mid.className) };
  });
  if (res.layout.length) failures.push(`${name}: ${res.layout.join(", ")}`);
  if (res.overlaps.length) failures.push(`${name}: overlapping ${res.overlaps.join(", ")}`);
  if (res.offscreen.length) failures.push(`${name}: off-screen ${res.offscreen.join(", ")}`);
  if (res.covered.length) failures.push(`${name}: covered ${res.covered.join(", ")}`);
  if (res.aimHit !== "aim-zone") failures.push(`${name}: aim area hit-test returned "${res.aimHit}"`);
  await ctx.close();
}
await browser.close();
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("hud-layout ok");
