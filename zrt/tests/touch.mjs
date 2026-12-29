// Touch controls test: dispatches real TouchEvents (touchstart/move/end, tracked by identifier) on the stick and look zones and
// the HUD buttons, and checks the player input changes. Also checks no invisible overlay covers the zones during play.
// Needs a Chromium that playwright-core can launch (skips with a notice if none is installed). Run: node zrt/tests/touch.mjs
import { createServer } from "vite";
import { chromium } from "playwright-core";

const server = await createServer({ logLevel: "error", server: { port: 4176, host: "127.0.0.1", strictPort: false, hmr: false } });
await server.listen();
const url = `http://127.0.0.1:${server.config.server.port}/zrt/`;
let browser;
try {
  browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
} catch (e) {
  console.log("touch test skipped: no launchable Chromium (" + String(e.message).split("\n")[0] + ")");
  await server.close();
  process.exit(0);
}
const errors = [];
const fail = (m) => {
  console.error("touch test FAILED: " + m);
  process.exitCode = 1;
};
const check = (cond, m) => cond || fail(m);
try {
  const ctx = await browser.newContext({ viewport: { width: 667, height: 375 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__ZRT__ && window.__ZRT__.ready, null, { timeout: 20000 });
  check(await page.evaluate(() => document.documentElement.classList.contains("touch-device")), "touch-device class not set");
  await page.click("#btn-play");
  await page.waitForFunction(() => window.__ZRT__.sim && window.__ZRT__.sim.phase === "playing", null, { timeout: 90000 });

  // Dispatch a TouchEvent on the element under (x, y), exactly as the browser would target it.
  const fire = (type, id, x, y) =>
    page.evaluate(
      ([type, id, x, y]) => {
        const target = type === "touchstart" ? document.elementFromPoint(x, y) : window;
        const t = new Touch({ identifier: id, target: type === "touchstart" ? target : document.body, clientX: x, clientY: y });
        const live = type === "touchend" || type === "touchcancel" ? [] : [t];
        const ev = new TouchEvent(type, { touches: live, targetTouches: live, changedTouches: [t], bubbles: true, cancelable: true });
        target.dispatchEvent(ev);
        return { target: target === window ? "window" : target.id || target.className, prevented: ev.defaultPrevented };
      },
      [type, id, x, y],
    );
  const state = () =>
    page.evaluate(() => {
      const z = window.__ZRT__;
      return { sx: z.input.stickX, sz: z.input.stickZ, fire: z.input.fireBtn, aimX: z.joys.aim.x, aimY: z.joys.aim.y, aimOn: z.joys.aim.active, stickOn: z.joys.stick.active, yaw: z.sim.player.yaw, jump: z.input.jumpQueued, nade: z.input.nadeQueued, reload: z.input.reloadQueued, bar: z.input.barBtn };
    });

  // 1. No overlay: the zones are what a finger hits at rest.
  const hit = (x, y) => page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id, [x, y]);
  check((await hit(80, 280)) === "stick-zone", "stick zone is covered by another element at (80,280): " + (await hit(80, 280)));
  check((await hit(400, 180)) === "aim-zone", "look zone is covered by another element at (400,180): " + (await hit(400, 180)));
  const ringsVisible = await page.evaluate(() => ["stick-base", "aim-base"].every((id) => getComputedStyle(document.getElementById(id)).display !== "none"));
  check(ringsVisible, "joystick rings are not visible at rest");

  // 2. Move stick: floats under the touch-down point, then deflects the input.
  const a = await fire("touchstart", 11, 100, 280);
  check(a.target === "stick-zone" && a.prevented, "stick touchstart not handled (target " + a.target + ")");
  let s = await state();
  check(s.stickOn && s.sx === 0 && s.sz === 0, "stick should be active and centred on touch-down");
  const ring = await page.evaluate(() => {
    const r = document.getElementById("stick-base").getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  });
  check(Math.abs(ring[0] - 100) < 2 && Math.abs(ring[1] - 280) < 2, "ring did not re-centre under the touch: " + ring);
  await fire("touchmove", 11, 160, 230);
  s = await state();
  check(s.sx > 0.5 && s.sz > 0.5, `stick move did not change input (${s.sx}, ${s.sz})`);

  // 3. Multi-touch: aim stick while the move stick is held; look stick turns the player.
  await fire("touchstart", 12, 450, 150);
  const yaw0 = (await state()).yaw;
  await fire("touchmove", 12, 520, 150);
  s = await state();
  check(s.aimOn && s.aimX > 0.5, "aim stick did not deflect on touchmove");
  check(s.stickOn && s.sx > 0.5, "move stick was lost when the aim touch began");
  await page.waitForFunction((y) => window.__ZRT__.sim.player.yaw !== y, yaw0, { timeout: 10000 });
  check((await state()).yaw < yaw0, "pushing the aim stick right should turn the player right (yaw decreases)");

  // 4. FIRE button at the same time (third finger), then release everything.
  const fb = await page.evaluate(() => {
    const r = document.getElementById("btn-fire").getBoundingClientRect();
    return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];
  });
  const f = await fire("touchstart", 13, fb[0], fb[1]);
  check(f.target === "btn-fire" && f.prevented, "FIRE touchstart not handled (target " + f.target + ")");
  s = await state();
  check(s.fire && s.stickOn && s.aimOn, "move + aim + fire should be active at the same time");
  await fire("touchend", 13, fb[0], fb[1]);
  check(!(await state()).fire, "FIRE should release on touchend");
  await fire("touchend", 12, 520, 150);
  s = await state();
  check(!s.aimOn && s.aimX === 0, "aim stick should reset on touchend");
  check(s.stickOn && s.sx > 0.5, "ending the aim touch must not end the move stick");
  await fire("touchend", 11, 160, 230);
  s = await state();
  check(!s.stickOn && s.sx === 0 && s.sz === 0, "move stick should reset on touchend");

  // 5. Other buttons respond to touchstart.
  for (const [id, key] of [["btn-jump", "jump"], ["btn-nade", "nade"], ["btn-reload", "reload"]]) {
    const p = await page.evaluate((id) => {
      const r = document.getElementById(id).getBoundingClientRect();
      return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];
    }, id);
    // The game loop consumes queued flags every frame, so read the flag synchronously with the dispatch.
    const got = await page.evaluate(
      ([id, key, x, y]) => {
        const el = document.elementFromPoint(x, y);
        const t = new Touch({ identifier: 40, target: el, clientX: x, clientY: y });
        el.dispatchEvent(new TouchEvent("touchstart", { touches: [t], targetTouches: [t], changedTouches: [t], bubbles: true, cancelable: true }));
        const z = window.__ZRT__.input;
        const v = { jump: z.jumpQueued, nade: z.nadeQueued, reload: z.reloadQueued }[key];
        window.dispatchEvent(new TouchEvent("touchend", { touches: [], targetTouches: [], changedTouches: [t], bubbles: true, cancelable: true }));
        return { hit: el.id, v };
      },
      [id, key, p[0], p[1]],
    );
    check(got.hit === id && got.v, `${id} did not react to touch (hit ${got.hit})`);
  }

  // 6. Menus/results never leave an invisible full-screen layer over the zones during play.
  const blockers = await page.evaluate(() =>
    [...document.querySelectorAll("body *")]
      .filter((el) => {
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.pointerEvents === "none" || cs.visibility === "hidden") return false;
        if (["stick-zone", "aim-zone", "hud", "app", "view", "pings", "touch"].includes(el.id) || el === document.body) return false;
        const r = el.getBoundingClientRect();
        return r.width > innerWidth * 0.5 && r.height > innerHeight * 0.5;
      })
      .map((el) => el.id || el.className),
  );
  check(blockers.length === 0, "large event-taking layers over the play area: " + blockers.join(","));
  if (errors.length) fail(errors.join("\n"));
} finally {
  await browser.close();
  await server.close();
}
if (!process.exitCode) console.log("touch ok");
