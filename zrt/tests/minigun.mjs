// Minigun drop: a supply crate drops exactly once when infection first reaches 50%, never before; picking it up equips
// Urban Front's 300-round minigun; the Armory loadout comes back when the belt is empty. Run: node zrt/tests/minigun.mjs
import { loadSim, makeChecker } from "./_load.mjs";

const { check, finish } = makeChecker();
const t = await loadSim();
const { Sim } = await t.load("/zrt/src/sim/sim.ts");
const { WEAPONS } = await t.load("/src/data.ts");
const gear = await t.load("/zrt/src/sim/gear.ts");
const map = t.gen.generateMap();
const idle = { mx: 0, mz: 0, jump: false, fire: false, barricade: false };

try {
  const mk = (loadout) => {
    const sim = new Sim({ difficulty: "medium", population: 100, map, seed: 5, loadout });
    sim.patientZeroSpawned = true;
    sim.crowd.spawnZombieAt(190, 0, 190); // keep the mission alive and away from the player
    return sim;
  };
  const dropEvents = (sim, n) => {
    let c = 0;
    for (let i = 0; i < n; i++) {
      sim.update(1 / 30, idle);
      c += sim.drainEvents().filter((e) => e.type === "minigun-drop").length;
    }
    return c;
  };

  // The stats are Urban Front's streak minigun.
  const m = WEAPONS.minigun;
  check(m.mag === 300 && m.damage === 30 && m.reload === 0 && m.reserve === 0 && !m.shop, "minigun stats come from Urban Front");
  check(t.config.MINIGUN_DROP_PCT === 50, "drop threshold is 50%");

  // Never before 50%, exactly once at/after.
  const sim = mk();
  sim.crowd.everInfected = 49;
  check(dropEvents(sim, 30) === 0 && !sim.minigunDrop, "no drop at 49%");
  sim.crowd.everInfected = 50;
  check(dropEvents(sim, 3) === 1 && !!sim.minigunDrop, "drop appears when infection reaches 50%");
  const first = sim.minigunDrop;
  sim.crowd.everInfected = 90;
  check(dropEvents(sim, 60) === 0 && sim.minigunDrop === first, "no second drop as infection keeps rising");
  // Infection can't go down, but even if it dipped and crossed again nothing new drops.
  sim.crowd.everInfected = 10;
  dropEvents(sim, 3);
  sim.crowd.everInfected = 60;
  check(dropEvents(sim, 3) === 0, "never re-drops after crossing again");
  // It lands on open ground near the player (outside, spawn is on the street).
  for (let i = 0; i < 400 && !first.landed; i++) sim.update(1 / 30, idle);
  check(first.landed && Math.abs(first.y - first.groundY) < 1e-6, "crate parachutes down and lands");
  check(Math.hypot(first.x - sim.player.x, first.z - sim.player.z) < 25 && !first.roof, "lands near the player on open ground");

  // Inside a building: lands on that building's roof.
  const inB = mk();
  const b = map.buildings[0];
  const room = { x: (b.x0 + b.x1) / 2, z: (b.z0 + b.z1) / 2 };
  inB.player.x = room.x;
  inB.player.z = room.z;
  inB.player.y = b.y ?? 0;
  const drop = inB.world.buildingAt(room.x, room.z) ? inB.dropPoint() : null;
  check(!!drop && drop.roof === true && drop.y > 2, "player inside a building: drop goes to the roof");

  // Pickup equips the minigun with 300 rounds; loadout is kept aside.
  const s2 = mk(["rifle", "sidearm"]);
  s2.crowd.everInfected = 50;
  dropEvents(s2, 3);
  const d2 = s2.minigunDrop;
  for (let i = 0; i < 400 && !d2.landed; i++) s2.update(1 / 30, idle);
  check(!gear.hasMinigun(s2.gear), "not equipped before pickup");
  // A squad bot standing on it does not pick it up.
  s2.player.x = d2.x + 30 > 195 ? d2.x - 30 : d2.x + 30;
  s2.player.z = d2.z;
  s2.player.y = d2.groundY;
  s2.bots.push({ slot: 0, x: d2.x, y: d2.groundY, z: d2.z, alive: true, hp: 100, yaw: 0, speed: 0, phase: 0, fireCd: 0, thinkT: 0, goalT: 0, roping: false });
  s2.update(1 / 30, idle);
  check(!d2.taken && !gear.hasMinigun(s2.gear), "squad bots can't pick it up");
  s2.bots.length = 0;
  s2.player.x = d2.x;
  s2.player.z = d2.z;
  s2.player.y = d2.groundY;
  s2.update(1 / 30, idle);
  const mw = gear.currentWeapon(s2.gear);
  check(d2.taken && gear.hasMinigun(s2.gear) && mw.id === "minigun" && mw.mag === 300 && mw.reserve === 0, "pickup equips the minigun with 300 rounds");
  check(s2.gear.saved.weapons.map((w) => w.id).join() === "rifle,sidearm", "loadout held aside");

  // Rules: no crouch, 60% walk speed, no weapon swap/reload, 0.3 s spin-up.
  const run = (sim, n, ctl) => {
    let top = 0;
    for (let i = 0; i < n; i++) {
      sim.update(1 / 30, ctl);
      top = Math.max(top, sim.player.speed);
    }
    return top;
  };
  const top = run(s2, 60, { ...idle, mz: 1, crouch: true });
  check(!s2.player.crouch, "can't crouch with the minigun");
  check(top > 8.4 * 0.6 - 0.1 && top <= 8.4 * 0.6 + 1e-6, `walk speed is 60% (${top.toFixed(2)})`);
  s2.update(1 / 30, { ...idle, swap: true, reload: true });
  check(gear.currentWeapon(s2.gear).id === "minigun", "no swapping or reloading away");
  s2.player.x = d2.x;
  s2.player.z = d2.z;
  const before = gear.currentWeapon(s2.gear).mag;
  s2.update(1 / 30, { ...idle, fire: true });
  s2.update(1 / 30, { ...idle, fire: true });
  check(gear.currentWeapon(s2.gear).mag === before, "no round leaves before the 0.3 s spin-up");
  for (let i = 0; i < 8; i++) s2.update(1 / 30, { ...idle, fire: true });
  check(gear.currentWeapon(s2.gear).mag < before, "fires after the spin-up");

  // Resupply never touches the belt, but tops up the held loadout.
  gear.resupply(s2.gear);
  check(gear.currentWeapon(s2.gear).mag < 300 && s2.gear.saved.weapons[0].mag === WEAPONS.rifle.mag, "resupply skips the belt");

  // Empty the belt: loadout returns.
  let guard = 0;
  while (gear.hasMinigun(s2.gear) && guard++ < 2000) s2.update(1 / 30, { ...idle, fire: true });
  check(!gear.hasMinigun(s2.gear) && gear.currentWeapon(s2.gear).id === "rifle", `loadout returns when the belt is empty (${guard} ticks)`);
  check(s2.gear.weapons.map((w) => w.id).join() === "rifle,sidearm", "Armory weapons restored");
  check(guard > 300 * 0.06 * 30 * 0.8, "belt lasted a realistic time");

  // Minigun shots: 30 body damage, a head hit still kills outright.
  const s3 = mk();
  const z = s3.crowd.spawnZombieAt(s3.player.x + 6, s3.player.y, s3.player.z);
  s3.crowd.zomGrid.clear();
  s3.crowd.zomGrid.add(z, s3.crowd.x[z], s3.crowd.z[z]);
  s3.crowd.hp[z] = t.config.ZOMBIE_HP;
  s3.shoot(s3.player.x, s3.player.y + 0.9, s3.player.z, 1, 0, 0, 0, true, m.damage, m.range);
  check(Math.abs(s3.crowd.hp[z] - (t.config.ZOMBIE_HP - 30)) < 1e-3, "minigun body hit does 30");
  s3.shoot(s3.player.x, s3.player.y + 1.6, s3.player.z, 1, 0, 0, 0, true, m.damage, m.range);
  check(s3.crowd.kind[z] !== t.crowd.KIND_ZOMBIE, "minigun head hit kills in one round");

  // Dying returns the loadout too.
  const s4 = mk();
  gear.equipMinigun(s4.gear);
  s4.player.hp = 0;
  s4.update(1 / 30, idle);
  check(s4.phase === "lost" && !gear.hasMinigun(s4.gear), "player death returns the loadout");
} catch (e) {
  check(false, "threw: " + (e && e.stack ? e.stack : e));
} finally {
  await t.server.close();
}
finish("minigun");
