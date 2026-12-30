// Armory & Loadout: buying, persistence, spawn loadout, and every loadout weapon firing and damaging zombies.
// Run with: node zrt/tests/armory.mjs
import { loadSim, makeChecker } from "./_load.mjs";

const { check, finish } = makeChecker();
const t = await loadSim();
const A = await t.load("/zrt/src/armory.ts");
const { Sim } = await t.load("/zrt/src/sim/sim.ts");
const G = await t.load("/zrt/src/sim/gear.ts");
const { WEAPONS, SHOP_WEAPONS } = await t.load("/src/data.ts");
const { KIND_ZOMBIE } = await t.load("/zrt/src/sim/crowd.ts");
const map = t.gen.generateMap();
const mem = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
};

try {
  // Same table and unlock prices as Urban Front; minigun/sniper/rocket are not selectable.
  check(JSON.stringify(A.PRIMARIES) === JSON.stringify(SHOP_WEAPONS), "primaries are Urban Front's shop weapons");
  check(A.PRIMARIES.map((id) => WEAPONS[id].unlockCost).join() === "0,200,400,700,1100", "unlock costs 0/200/400/700/1100");
  check(!A.PRIMARIES.includes("minigun"), "minigun is not in the loadout");
  check(A.defaultArmory().unlocked.join() === "rifle" && A.defaultArmory().loadout === "rifle", "only the rifle is unlocked at start");

  // Buying deducts coins, equips, and persists in ZRT's own key.
  const st = mem();
  const wallet = { coins: 650 };
  const a = A.loadArmory(st);
  check(A.buyWeapon(wallet, a, "carbine"), "buy carbine with 650 coins");
  check(wallet.coins === 450, `carbine costs 200 (left ${wallet.coins})`);
  check(a.loadout === "carbine" && a.unlocked.includes("carbine"), "bought weapon is unlocked and equipped");
  check(A.buyWeapon(wallet, a, "shotgun") && wallet.coins === 50, "shotgun costs 400");
  A.saveArmory(a, st);
  const b = A.loadArmory(st);
  check(b.loadout === "shotgun" && b.unlocked.includes("carbine") && b.unlocked.includes("shotgun"), "unlocks and loadout persist");
  check(st.getItem("zrt-armory-v1") !== null, "saved under ZRT's own key");

  // Can't buy without enough coins, can't re-buy, can't equip a locked weapon, can't buy non-shop weapons.
  const poor = { coins: 699 };
  const c = A.defaultArmory();
  check(!A.buyWeapon(poor, c, "burst") && poor.coins === 699 && !c.unlocked.includes("burst"), "699 coins can't buy the 700 burst gun");
  check(!A.buyWeapon(poor, c, "lmg"), "can't buy LMG");
  check(!A.equipWeapon(c, "lmg") && c.loadout === "rifle", "can't equip a locked weapon");
  check(!A.buyWeapon({ coins: 9999 }, c, "minigun") && !A.buyWeapon({ coins: 9999 }, c, "sniper"), "minigun and sniper can't be bought");
  const rich = { coins: 5000 };
  check(A.buyWeapon(rich, c, "lmg") && !A.buyWeapon(rich, c, "lmg") && rich.coins === 3900, "no double charge");
  check(A.loadArmory(mem()).loadout === "rifle", "empty storage gives defaults");

  // The selected loadout is what spawns, and refills top up every equipped weapon.
  for (const id of A.PRIMARIES) {
    const arm = { unlocked: [...A.PRIMARIES], loadout: id };
    const sim = new Sim({ difficulty: "medium", population: 60, seed: 3, map, loadout: A.loadoutWeapons(arm) });
    check(sim.gear.weapons.map((w) => w.id).join() === `${id},sidearm`, `spawns with ${id} + sidearm`);
    check(sim.gear.weapons.every((w) => w.mag === WEAPONS[w.id].mag && w.reserve === (w.id === "sidearm" ? Infinity : WEAPONS[w.id].reserve * 2)), `${id}: full ammo at spawn (double reserve)`);
    sim.gear.weapons.forEach((w) => {
      w.mag = 0;
      if (w.id !== "sidearm") w.reserve = 0;
    });
    G.resupply(sim.gear);
    check(sim.gear.weapons.every((w) => w.mag === WEAPONS[w.id].mag), `${id}: reinforcement refill tops up every weapon`);
    G.switchWeapon(sim.gear);
    check(G.currentWeapon(sim.gear).id === "sidearm", `${id}: GUN cycles to the sidearm`);

    // Every loadout weapon fires and damages zombies; a head hit kills in one shot.
    for (const slot of [0, 1]) {
      const wid = sim.gear.weapons[slot].id;
      const s2 = new Sim({ difficulty: "medium", population: 60, seed: 5, map, loadout: A.loadoutWeapons(arm) });
      const p = s2.player;
      s2.gear.slot = slot;
      s2.gear.cooldown = 0;
      const zi = s2.crowd.spawnZombieAt(p.x + 6, p.y, p.z);
      s2.crowd.hp[zi] = t.config.ZOMBIE_HP;
      s2.crowd.zomGrid.clear();
      s2.crowd.zomGrid.add(zi, s2.crowd.x[zi], s2.crowd.z[zi]);
      const before = s2.gear.weapons[slot].mag;
      const d = WEAPONS[wid];
      s2.shoot(p.x, p.y + 1.0, p.z, 1, 0, 0, 0, true, d.damage, d.range);
      check(s2.crowd.hp[zi] < t.config.ZOMBIE_HP, `${wid}: body shot damages a zombie`);
      s2.crowd.hp[zi] = t.config.ZOMBIE_HP;
      s2.shoot(p.x, p.y + 1.75, p.z, 1, 0, 0, 0, true, d.damage, d.range);
      check(!(s2.crowd.kind[zi] === KIND_ZOMBIE && s2.crowd.hp[zi] > 0), `${wid}: head shot kills in one hit`);
      const tk = G.tickGear(s2.gear, 0.02, true);
      check(tk.shots === 1 && s2.gear.weapons[slot].mag === before - 1, `${wid}: trigger fires and uses a round`);
    }
  }
} finally {
  await t.server.close();
}
finish("armory");
