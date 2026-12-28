import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const url = process.env.MATCH_URL || "http://127.0.0.1:4173/?mode=ai-3v3&bots=0&revives=0&speed=2";
const outDir = process.env.MATCH_OUT || "/opt/cursor/artifacts";
const timeoutMs = Number(process.env.MATCH_TIMEOUT_MS || 4 * 60 * 1000);
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"],
  headless: true,
});
const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  recordVideo: { dir: outDir, size: { width: 1280, height: 720 } },
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (err) => errors.push(err.message));
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(msg.text());
});

const shots = { opening: false, pickup: false, fight: false, late: false };

try {
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__UF__?.getState()?.running, null, { timeout: 15000 });
  const opening = await page.evaluate(() => window.__UF__.getState());
  if (!opening.ai3v3) throw new Error("3v3 mode not active");
  if (opening.bots !== 0) throw new Error(`bots spawned: ${opening.bots}`);
  const commanders = opening.units.filter((u) => u.kind === "commander");
  if (commanders.length !== 6) throw new Error(`expected 6 commanders, got ${commanders.length}`);
  await page.screenshot({ path: path.join(outDir, "ai_3v3_opening_close.png") });
  shots.opening = true;

  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    await page.waitForTimeout(700);
    const state = await page.evaluate(() => window.__UF__.getState());
    const report = await page.evaluate(() => window.__UF__.getMatchReport());
    if (!shots.pickup && report.log.some((e) => e.type === "pickup" && /shotgun|sniper|lmg|rocket/.test(e.text))) {
      await page.screenshot({ path: path.join(outDir, "ai_3v3_weapon_pickup_close.png") });
      shots.pickup = true;
    }
    if (!shots.fight && report.log.some((e) => e.type === "kill")) {
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(outDir, "ai_3v3_combat_close.png") });
      shots.fight = true;
    }
    const alive = state.units.filter((u) => u.kind === "commander" && u.alive).length;
    if (!shots.late && alive <= 3 && report.log.some((e) => e.type === "kill")) {
      await page.screenshot({ path: path.join(outDir, "ai_3v3_late_fight_close.png") });
      shots.late = true;
    }
    if (state.ended) break;
  }

  const report = await page.evaluate(() => window.__UF__.getMatchReport());
  if (!report.ended) throw new Error(`3v3 match did not finish in time, t=${report.duration}`);
  await page.waitForSelector("#results:not(.hidden)", { timeout: 5000 });
  await page.screenshot({ path: path.join(outDir, "ai_3v3_match_summary_close.png") });
  fs.writeFileSync(path.join(outDir, "ai_3v3_match_report_close.json"), JSON.stringify(report, null, 2));
  if (errors.length) throw new Error(errors.join("\n"));
  console.log(JSON.stringify({
    ok: true,
    winner: report.winner,
    duration: report.duration,
    endReason: report.endReason,
    botsSpawned: report.botsSpawned,
    commanders: report.commanders,
    shots,
  }, null, 2));
} catch (err) {
  console.error(err);
  if (errors.length) console.error(errors.join("\n"));
  process.exitCode = 1;
} finally {
  const video = page.video();
  await context.close();
  if (video) {
    const src = await video.path();
    const dest = path.join(outDir, "ai_3v3_full_match_close.webm");
    fs.copyFileSync(src, dest);
  }
  await browser.close();
}
