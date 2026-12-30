// Player gear: Urban Front's weapon table drives magazines, reloads, rate of fire and damage; ammo is finite and is
// resupplied when reinforcements land and from ammo crates; grenades follow Urban Front's throw numbers.
// Run with: node zrt/tests/gear.mjs
import { loadSim, makeChecker } from "./_load.mjs";

const { check, finish } = makeChecker();
const t = await loadSim();
const { Sim } = await t.load("/zrt/src/sim/sim.ts");
const gearMod = await t.load("/zrt/src/sim/gear.ts");
const { WEAPONS } = await t.load("/src/data.ts");
const map = t.gen.generateMap();
const idle = { mx: 0, mz: 0, jump: false, fire: false, barricade: false };

try {
  // --- Weapon stats come from Urban Front's table; rate of fire and magazine are respected -------------------------------
  {
    const g = gearMod.makeGear();
    const rifle = WEAPONS.rifle;
    check(gearMod.currentWeapon(g).id === "rifle", "starts with the service rifle");
    check(gearMod.currentWeapon(g).mag === rifle.mag && gearMod.currentWeapon(g).reserve === rifle.reserve, "magazine and reserve match Urban Front's rifle");
    let shots = 0;
    for (let i = 0; i < 100; i++) shots += gearMod.tickGear(g, 0.01, true).shots; // 1 s of held trigger
    const expected = (rifle.rpm / 60) | 0;
    check(Math.abs(shots - expected) <= 1, `rifle fires ~${expected} rounds in 1 s (rpm ${rifle.rpm}), got ${shots}`);
    check(gearMod.currentWeapon(g).mag === rifle.mag - shots, "each shot uses one round");
    // Empty the magazine: it must auto-reload, take the reload time, and pull from the reserve.
    let guard = 0;
    while (gearMod.currentWeapon(g).mag > 0 && guard++ < 5000) gearMod.tickGear(g, 0.01, true);
    check(g.reload > 0, "an empty magazine starts a reload");
    const resBefore = gearMod.currentWeapon(g).reserve;
    let rt = 0;
    while (g.reload > 0 && rt < 10) {
      gearMod.tickGear(g, 0.01, false);
      rt += 0.01;
    }
    check(Math.abs(rt - rifle.reload) < 0.05, `reload takes ${rifle.reload}s (took ${rt.toFixed(2)})`);
    check(gearMod.currentWeapon(g).mag === rifle.mag && gearMod.currentWeapon(g).reserve === resBefore - rifle.mag, "reload moves rounds from reserve to magazine");
    // Semi-auto weapons need a fresh pull per shot.
    const s = gearMod.makeGear();
    gearMod.switchWeapon(s, 1);
    check(gearMod.currentWeapon(s).id === "shotgun", "weapon switching selects the shotgun");
    s.cooldown = 0;
    let n = 0;
    for (let i = 0; i < 300; i++) n += gearMod.tickGear(s, 0.01, true).shots; // held for 3 s
    check(n === 1, `a held trigger fires a semi-auto shotgun once (${n})`);
  }

  // --- Ammo is finite -------------------------------------------------------------------------------------------------
  {
    const sim = new Sim({ difficulty: "easy", population: 0, map, seed: 2, ghostPlayer: true });
    sim.patientZeroSpawned = true;
    sim.crowd.spawnZombieAt(150, 0, 150); // keep the mission alive
    const total0 = gearMod.totalAmmo(sim.gear);
    let fired = 0;
    for (let i = 0; i < 60 * 120; i++) {
      sim.update(1 / 60, { ...idle, fire: true });
      // Stay away from the crates: they would refill us.
      sim.player.x = map.playerSpawn.x;
      sim.player.z = map.playerSpawn.z;
    }
    const left = gearMod.totalAmmo(sim.gear);
    for (const w of sim.gear.weapons) fired += 0 * w.mag;
    check(left < total0, "firing uses up ammo");
    check(sim.gear.weapons[0].mag === 0 && sim.gear.weapons[0].reserve === 0, "the rifle runs completely dry: no infinite ammo");
  }

  // --- Resupply when reinforcements land ------------------------------------------------------------------------------------
  {
    const sim = new Sim({ difficulty: "medium", population: 10, map, seed: 2, ghostPlayer: true });
    sim.patientZeroSpawned = true;
    sim.crowd.spawnZombieAt(150, 0, 150);
    for (const w of sim.gear.weapons) {
      w.mag = 1;
      w.reserve = 0;
    }
    sim.gear.grenades = 0;
    sim.crowd.everInfected = 3; // 30% of 10 -> one reinforcement
    let landed = false;
    for (let i = 0; i < 60 * 40 && !landed; i++) {
      sim.update(1 / 60, idle);
      landed = sim.bots.some((b) => b.alive);
    }
    check(landed, "reinforcement landed");
    const r = sim.gear.weapons[0];
    check(r.mag === WEAPONS.rifle.mag && r.reserve === WEAPONS.rifle.reserve, "landing refills the rifle completely");
    check(sim.gear.weapons.every((w) => w.mag === WEAPONS[w.id].mag && w.reserve === (w.id === "sidearm" ? Infinity : WEAPONS[w.id].reserve)), "landing refills every weapon");
    check(sim.gear.grenades >= 3, "landing restores grenades");
  }

  // --- Ammo crates -------------------------------------------------------------------------------------------------------
  {
    check(map.ammoCrates.length >= 4 && map.ammoCrates.length <= 12, `a few buildings hold ammo crates (${map.ammoCrates.length})`);
    const sim = new Sim({ difficulty: "easy", population: 0, map, seed: 2, ghostPlayer: true });
    sim.patientZeroSpawned = true;
    sim.crowd.spawnZombieAt(150, 0, 150);
    const c = map.ammoCrates[0];
    for (const w of sim.gear.weapons) {
      w.mag = 0;
      w.reserve = 0;
    }
    sim.player.x = c.x;
    sim.player.z = c.z;
    sim.player.y = c.y;
    sim.update(1 / 60, idle);
    check(sim.gear.weapons.every((w) => w.mag === WEAPONS[w.id].mag && w.reserve === (w.id === "sidearm" ? Infinity : WEAPONS[w.id].maxReserve)), "walking over a crate refills every weapon");
    check(!sim.crateReady(0), "the crate is spent after a pickup");
  }

  // --- Grenades: Urban Front's throw numbers; blast kills zombies, civilians in the blast count as friendly fire -----------
  {
    const sim = new Sim({ difficulty: "easy", population: 0, map, seed: 2, ghostPlayer: true });
    sim.patientZeroSpawned = true;
    const c = sim.crowd;
    sim.player.x = 0;
    sim.player.z = 0;
    sim.player.yaw = 0; // facing -z
    sim.player.pitch = 0.35;
    const zoms = [c.spawnZombieAt(0, 0, -16), c.spawnZombieAt(1.2, 0, -16.5)];
    const civ = c.spawnCivilianAt(-1.5, 0, -16);
    c.update(0.016, 1, sim.player, sim.bots);
    const before = sim.gear.grenades;
    sim.update(1 / 60, { ...idle, grenade: true });
    check(sim.gear.grenades === before - 1 && sim.grenades.length === 1, "throwing uses one grenade");
    const g0 = sim.grenades[0];
    check(Math.abs(Math.hypot(g0.vx, g0.vz) - gearMod.NADE_THROW * Math.cos(0.35)) < 0.3, "throw speed matches Urban Front's 13.5 m/s");
    for (let i = 0; i < 60 * 4; i++) sim.update(1 / 60, idle);
    check(sim.grenades.length === 0, "the grenade detonated after its fuse");
    // It lands somewhere along the throw line; whatever it caught, the counters must stay consistent.
    check(c.civAlive + c.everInfected + c.civKilled === 1, "population conserved after a blast");
    void zoms;
    void civ;
    // Direct blast: zombie and civilian at the blast point both die.
    const sim2 = new Sim({ difficulty: "easy", population: 0, map, seed: 2, ghostPlayer: true });
    sim2.patientZeroSpawned = true;
    const c2 = sim2.crowd;
    sim2.player.x = 0;
    sim2.player.z = 30;
    const z = c2.spawnZombieAt(0, 0, 0);
    const v = c2.spawnCivilianAt(1.5, 0, 0);
    c2.update(0.016, 1, sim2.player, sim2.bots);
    sim2.blast(0, 0.2, 0);
    // Urban Front's grenade does 74 damage at the centre; a zombie has 100 HP, so one blast wounds and two kill.
    check(c2.hp[z] <= 100 - 60, `a blast badly wounds a zombie (hp ${c2.hp[z]})`);
    check(c2.kind[v] === 0 && c2.civKilled === 1, "blast kills a civilian and counts as friendly fire");
    sim2.blast(0, 0.2, 0);
    check(c2.kind[z] === 0, "a second blast kills the zombie");
  }

  // --- Service pistol: always carried, unlimited reserve, swap reaches it --------------------------------------------------
  {
    const g = gearMod.makeGear();
    check(g.weapons.some((w) => w.id === "sidearm"), "the loadout always includes the pistol");
    check(WEAPONS.sidearm.damage === 22 && WEAPONS.sidearm.mag === 12 && !WEAPONS.sidearm.automatic, "pistol is Urban Front's: 22 damage, 12 rounds, semi-auto");
    const pi = g.weapons.findIndex((w) => w.id === "sidearm");
    let seen = false;
    for (let i = 0; i < g.weapons.length; i++) {
      gearMod.switchWeapon(g);
      if (gearMod.currentWeapon(g).id === "sidearm") seen = true;
    }
    check(seen, "the swap cycle reaches the pistol");
    gearMod.switchWeapon(g, pi);
    check(gearMod.currentWeapon(g).reserve === Infinity, "pistol reserve is unlimited (HUD shows 12 / ∞)");
    let shots = 0;
    let trig = false;
    for (let i = 0; i < 60 * 120 && shots < 150; i++) {
      trig = !trig; // pull and release so the semi-auto fires every time
      shots += gearMod.tickGear(g, 1 / 60, trig).shots;
    }
    check(shots >= 150, `pistol fired ${shots} rounds with reloads and never ran dry`);
    check(gearMod.currentWeapon(g).reserve === Infinity, "reloading never lowers the pistol reserve");
    gearMod.resupply(g);
    check(gearMod.currentWeapon(g).reserve === Infinity, "resupply keeps it unlimited");
    gearMod.currentWeapon(g).reserve = 0;
    gearMod.crateRefill(g);
    check(gearMod.currentWeapon(g).reserve === Infinity, "a crate never caps the pistol reserve");
  }
} finally {
  await t.server.close();
}
finish("gear");
