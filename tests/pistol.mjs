// Headless check that the Service Pistol has unlimited reserve. Run with: node tests/pistol.mjs
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
const failures = [];
const check = (ok, msg) => {
  if (!ok) failures.push(msg);
};

try {
  const ammo = await server.ssrLoadModule("/src/ammo.ts");
  const data = await server.ssrLoadModule("/src/data.ts");
  const mag = data.WEAPONS.sidearm.mag;
  check(mag === 12, "pistol magazine is 12");

  // Fire 300 shots with reloads, starting from a low reserve; it must never run dry.
  const pistol = { id: "sidearm", mag, reserve: 0 };
  let fired = 0;
  for (let i = 0; i < 300; i++) {
    if (pistol.mag <= 0) {
      check(ammo.canReload(pistol, mag), `can reload at shot ${i}`);
      ammo.applyReload(pistol, mag);
      check(pistol.mag === mag, "reload fills the magazine");
    }
    pistol.mag--;
    fired++;
  }
  check(fired === 300, "fired all 300 shots");
  check(pistol.reserve === 0, "reserve is never spent");
  check(ammo.reserveText(pistol) === "∞", "HUD shows infinity");
  check(!ammo.canReload({ ...pistol, mag }, mag), "full magazine needs no reload");

  // Other weapons keep normal ammo rules.
  const rifle = { id: "rifle", mag: 0, reserve: 10 };
  check(ammo.canReload(rifle, 30), "rifle can reload with reserve");
  ammo.applyReload(rifle, 30);
  check(rifle.mag === 10 && rifle.reserve === 0, "rifle reload consumes reserve");
  check(!ammo.canReload({ id: "rifle", mag: 0, reserve: 0 }, 30), "rifle cannot reload with no reserve");
  check(ammo.reserveText(rifle) === "0", "rifle shows numeric reserve");
} catch (err) {
  failures.push(String(err?.stack ?? err));
} finally {
  await server.close();
}

if (failures.length) {
  console.error("FAIL\n" + failures.join("\n"));
  process.exit(1);
}
console.log("pistol OK");
