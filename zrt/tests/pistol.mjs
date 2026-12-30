// The Service Pistol is the free, unlimited-reserve secondary in every loadout.
// Run with: node zrt/tests/pistol.mjs
import { loadSim, makeChecker } from "./_load.mjs";

const { check, finish } = makeChecker();
const t = await loadSim();
const G = await t.load("/zrt/src/sim/gear.ts");
const A = await t.load("/zrt/src/armory.ts");
const { WEAPONS } = await t.load("/src/data.ts");

try {
  const pistol = WEAPONS.sidearm;
  check(pistol.damage === 22 && pistol.mag === 12 && !pistol.automatic, "pistol is Urban Front's Service Pistol (22 dmg, semi-auto, 12 rounds)");

  // Always the secondary, free and never removed: default loadout, every primary, even a loadout that forgot it.
  const loadouts = [undefined, ["rifle"], ["shotgun", "rifle"]];
  for (const id of A.PRIMARIES) loadouts.push(A.loadoutWeapons({ unlocked: [...A.PRIMARIES], loadout: id }));
  for (const loadout of loadouts) {
    const g = G.makeGear(loadout);
    const last = g.weapons[g.weapons.length - 1];
    check(last.id === "sidearm" && last.reserve === Infinity && last.mag === 12, `pistol is the secondary (${g.weapons.map((w) => w.id).join(",")})`);
    check(g.weapons.filter((w) => w.id === "sidearm").length === 1, "exactly one pistol");
  }

  // 150+ shots with reloads: never runs dry, reserve never moves.
  const g = G.makeGear(["rifle", "sidearm"]);
  G.switchWeapon(g, 1);
  let shots = 0;
  let reloads = 0;
  for (let i = 0; i < 60 * 300 && shots < 150; i++) {
    const r = G.tickGear(g, 1 / 60, i % 12 < 6); // pulse the trigger: semi-auto needs a fresh pull
    shots += r.shots;
    if (r.reloaded) reloads++;
  }
  const w = G.currentWeapon(g);
  check(w.id === "sidearm", "swap button reaches the pistol");
  check(shots >= 150, `fired ${shots} pistol shots`);
  check(reloads >= 10, `reloaded ${reloads} times`);
  check(w.reserve === Infinity, "pistol reserve never goes down");

  // Resupply and crates leave the reserve alone and top up the magazine.
  w.mag = 0;
  G.resupply(g);
  check(w.mag === 12 && w.reserve === Infinity, "resupply keeps the pistol reserve unlimited");
  G.crateRefill(g);
  check(w.reserve === Infinity, "crate keeps the pistol reserve unlimited");

  // After the minigun belt, the loadout (with the pistol) is back.
  const m = G.makeGear(["rifle", "sidearm"]);
  G.equipMinigun(m);
  G.endMinigun(m);
  check(m.weapons.some((x) => x.id === "sidearm" && x.reserve === Infinity), "pistol is back after the minigun belt");
} finally {
  await t.server.close();
}
finish("pistol");
