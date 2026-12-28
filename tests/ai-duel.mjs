import { chromium } from "playwright-core";
import fs from "node:fs";

const url = process.env.DUEL_URL || "http://127.0.0.1:4173/?mode=ai-duel&bots=0&speed=2";
const outDir = process.env.DUEL_OUT || "/tmp/urban-front-duel";
const record = process.env.DUEL_RECORD === "1";
const timeoutMs = Number(process.env.DUEL_TIMEOUT_MS || 4 * 60 * 1000);

fs.mkdirSync(outDir, { recursive: true });

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"],
  headless: true,
});

const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  recordVideo: record ? { dir: outDir, size: { width: 1280, height: 720 } } : undefined,
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (err) => errors.push(err.message));
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(msg.text());
});

const shots = { opening: false, mid: false, death: false };

try {
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__UF__ && window.__UF__.getState()?.running, null, { timeout: 15000 });

  const opening = await page.evaluate(() => window.__UF__.getState());
  assert(opening.aiDuel === true, "duel mode not active");
  assert(opening.bots === 0 && opening.blueBots === 0 && opening.redBots === 0, `bots spawned: ${opening.bots}`);
  assert(opening.bases.length === 7, "expected 7 bases");

  const started = Date.now();
  let lastLog = 0;
  while (Date.now() - started < timeoutMs) {
    const state = await page.evaluate(() => window.__UF__.getState());
    const report = await page.evaluate(() => window.__UF__.getMatchReport());
    if (!state || !report) throw new Error("missing state");
    if (state.bots !== 0) throw new Error(`bots appeared mid-match: ${state.bots}`);

    const dist = Math.hypot((state.blue?.x ?? 0) - (state.red?.x ?? 0), (state.blue?.z ?? 0) - (state.red?.z ?? 0));
    if (!shots.opening && state.time > 4 && (dist < 32 || report.log.some((e) => e.type === "fight"))) {
      await page.screenshot({ path: `${outDir}/opening_clash.png` });
      shots.opening = true;
    }
    if (!shots.mid && state.time > 12 && report.log.some((e) => e.type === "capture")) {
      await page.screenshot({ path: `${outDir}/midgame_capture_duel.png` });
      shots.mid = true;
    }
    if (!shots.death && report.log.some((e) => e.type === "kill")) {
      await page.screenshot({ path: `${outDir}/first_elimination.png` });
      shots.death = true;
    }

    if (state.time - lastLog > 8) {
      lastLog = state.time;
      console.log(
        JSON.stringify({
          t: Number(state.time.toFixed(1)),
          blue: { x: state.blue?.x?.toFixed?.(1), y: state.blue?.y?.toFixed?.(1), z: state.blue?.z?.toFixed?.(1), hp: state.blue?.hp, alive: state.blue?.alive },
          red: { x: state.red?.x?.toFixed?.(1), y: state.red?.y?.toFixed?.(1), z: state.red?.z?.toFixed?.(1), hp: state.red?.hp, alive: state.red?.alive },
          bases: state.bases.map((b) => `${b.id}:${b.owner}`),
          events: report.log.length,
        }),
      );
    }

    if (state.ended) break;
    await page.waitForTimeout(250);
  }

  const finalState = await page.evaluate(() => window.__UF__.getState());
  const report = await page.evaluate(() => window.__UF__.getMatchReport());
  if (!finalState?.ended || !report?.ended) {
    fs.writeFileSync(`${outDir}/stall.json`, JSON.stringify({ finalState, report }, null, 2));
    throw new Error(`duel did not stop at first death; t=${finalState?.time}`);
  }
  assert(report.endReason === "first-death", `expected first-death stop, got ${report.endReason}`);
  assert(report.blue.deaths + report.red.deaths === 1, "expected exactly one commander death");

  if (!shots.opening) await page.screenshot({ path: `${outDir}/opening_clash.png` });
  if (!shots.mid) await page.screenshot({ path: `${outDir}/midgame_capture_duel.png` });
  if (!shots.death) await page.screenshot({ path: `${outDir}/first_elimination.png` });
  await page.waitForSelector("#results:not(.hidden)");
  await page.screenshot({ path: `${outDir}/end_of_match_summary.png` });

  fs.writeFileSync(`${outDir}/match-report.json`, JSON.stringify(report, null, 2));
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exit(1);
  }
  console.log(JSON.stringify({ ok: true, duration: report.duration, lastBlow: report.lastBlow, bots: report.botsSpawned }, null, 2));
} catch (err) {
  console.error(err);
  if (errors.length) console.error(errors.join("\n"));
  process.exitCode = 1;
} finally {
  await context.close();
  await browser.close();
}
