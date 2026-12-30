// Headless touch test: tapping SWAP cycles weapon slots. Needs `npm run dev` and Chrome, like the other browser tests.
import { chromium } from "playwright-core";

const url = process.env.GAME_URL || "http://127.0.0.1:4173/";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true });
const failures = [];
const check = (ok, msg) => {
  if (!ok) failures.push(msg);
};

try {
  for (const [name, w, h] of [["landscape", 844, 390], ["portrait", 390, 844]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForFunction(() => window.__UF__?.ready);
    await page.click("#btn-single");
    await page.click("#btn-deploy");
    await page.waitForFunction(() => window.__UF__.getState()?.running, null, { timeout: 8000 });
    const slot = () => page.evaluate(() => window.__UF__.getState().slot);
    const count = await page.evaluate(() => window.__UF__.getState().weapons.length);
    check(count >= 2, `${name}: expected primary + pistol`);
    check((await slot()) === 0, `${name}: starts on slot 0`);
    await page.tap("#btn-swap");
    check((await slot()) === 1, `${name}: SWAP moves to slot 1`);
    const label = await page.textContent("#btn-swap");
    check(Boolean(label && label.length), `${name}: label set`);
    for (let i = 1; i < count; i++) await page.tap("#btn-swap");
    check((await slot()) === 0, `${name}: SWAP wraps back to slot 0`);
    await ctx.close();
  }
} catch (err) {
  failures.push(String(err?.stack ?? err));
} finally {
  await browser.close();
}
if (failures.length) {
  console.error("FAIL\n" + failures.join("\n"));
  process.exit(1);
}
console.log("swap OK");
