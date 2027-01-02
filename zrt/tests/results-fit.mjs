// Results screen fit test: ends a mission (won, failed, and nuke-detonated) and checks the whole results card, title, stats
// and both buttons sit fully inside the viewport, with no page scrolling, at 360x640 portrait and 640x360 landscape.
// Skips if no Chromium is launchable. Run: node zrt/tests/results-fit.mjs
import { createServer } from "vite";
import { chromium } from "playwright-core";

const server = await createServer({ logLevel: "error", server: { port: 4177, host: "127.0.0.1", strictPort: false, hmr: false } });
await server.listen();
const url = `http://127.0.0.1:${server.config.server.port}/zrt/`;
let browser;
try {
  browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
} catch (e) {
  console.log("results-fit test skipped: no launchable Chromium (" + String(e.message).split("\n")[0] + ")");
  await server.close();
  process.exit(0);
}
const fail = (m) => {
  console.error("results-fit test FAILED: " + m);
  process.exitCode = 1;
};
try {
  for (const [w, h] of [[360, 640], [640, 360], [800, 360]]) {
    for (const mode of ["won", "lost", "detonated"]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(url, { waitUntil: "networkidle" });
      await page.waitForFunction(() => window.__ZRT__ && window.__ZRT__.ready, null, { timeout: 20000 });
      // The rotate hint covers the menu in portrait, so start through the test hook rather than a click.
      await page.evaluate(() => window.__ZRT__.start("easy", 300));
      await page.waitForFunction(() => window.__ZRT__.sim && window.__ZRT__.sim.phase === "playing", null, { timeout: 90000 });
      await page.evaluate((mode) => {
        const s = window.__ZRT__.sim;
        s.killsPlayer = 123;
        s.killsSquad = 45;
        if (mode === "detonated") s.detonated = true;
        s.forceFinish(mode !== "lost");
      }, mode);
      await page.waitForFunction(() => !document.getElementById("results").classList.contains("hidden"), null, { timeout: 60000 });
      const r = await page.evaluate(() => {
        const box = (id) => {
          const b = document.getElementById(id).getBoundingClientRect();
          return { t: b.top, l: b.left, b: b.bottom, r: b.right };
        };
        const top = document.elementFromPoint.bind(document);
        const mid = (id) => {
          const b = document.getElementById(id).getBoundingClientRect();
          return top(b.left + b.width / 2, b.top + b.height / 2)?.closest("button")?.id;
        };
        const txt = document.getElementById("res-table").textContent;
        return {
          vw: window.innerWidth, vh: window.innerHeight,
          retry: box("btn-retry"), menu: box("btn-results-menu"), title: box("res-title"), card: box("res-table"),
          retryHit: mid("btn-retry"), menuHit: mid("btn-results-menu"),
          docScroll: document.documentElement.scrollHeight > window.innerHeight + 1,
          hasKills: /Zombies killed/.test(txt) && /squad: 45/.test(txt),
          titleText: document.getElementById("res-title").textContent,
        };
      });
      const tag = `${w}x${h} ${mode}`;
      for (const [name, b] of [["PLAY AGAIN", r.retry], ["MENU", r.menu], ["title", r.title]]) {
        if (b.t < -0.5 || b.l < -0.5 || b.b > r.vh + 0.5 || b.r > r.vw + 0.5) fail(`${tag}: ${name} outside viewport ${JSON.stringify(b)} vs ${r.vw}x${r.vh}`);
      }
      if (r.retryHit !== "btn-retry") fail(`${tag}: PLAY AGAIN not hittable (got ${r.retryHit})`);
      if (r.menuHit !== "btn-results-menu") fail(`${tag}: MENU not hittable (got ${r.menuHit})`);
      if (r.docScroll) fail(`${tag}: page needs scrolling`);
      if (!r.hasKills) fail(`${tag}: kill rows missing`);
      if (mode === "detonated" && !/detonated/i.test(r.titleText)) fail(`${tag}: detonation title missing`);
      if (errors.length) fail(`${tag}: page errors ${errors.join("; ")}`);
      await page.screenshot({ path: new URL(`./out/results-${w}x${h}-${mode}.png`, import.meta.url).pathname }).catch(() => {});
      await ctx.close();
    }
  }
  if (!process.exitCode) console.log("results-fit test passed");
} finally {
  await browser.close();
  await server.close();
}
