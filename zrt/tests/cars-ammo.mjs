// Double starting ammo, ammo crates (indoor rooms + outdoor) with respawn, and solid street cars.
// Run with: node zrt/tests/cars-ammo.mjs
import { loadSim, makeChecker } from "./_load.mjs";

const { check, finish } = makeChecker();
const t = await loadSim();
const { Sim } = await t.load("/zrt/src/sim/sim.ts");
const G = await t.load("/zrt/src/sim/gear.ts");
const Cars = await t.load("/zrt/src/map/cars.ts");
const A = await t.load("/zrt/src/armory.ts");
const { WEAPONS } = await t.load("/src/data.ts");
const map = t.gen.generateMap();
const idle = { mx: 0, mz: 0, jump: false, fire: false, barricade: false };

try {
  // --- Starting reserves are double the old values, grenades unchanged ----------------------------------------------------
  {
    const g = G.makeGear();
    const rifle = g.weapons[0];
    check(rifle.id === "rifle" && rifle.mag === 30 && rifle.reserve === 300, `rifle starts 30 + 300 (got ${rifle.mag} + ${rifle.reserve})`);
    check(g.grenades === 3, "grenades unchanged (3)");
    for (const id of A.PRIMARIES) {
      const gear = G.makeGear([id, "sidearm"]);
      check(
        gear.weapons.every((w) => w.reserve === (w.id === "sidearm" ? Infinity : WEAPONS[w.id].reserve * 2)),
        `${id} + sidearm start with double reserve`,
      );
    }
    const side = G.makeGear(["sidearm"]).weapons[0];
    check(side.reserve === Infinity, "sidearm reserve is unlimited");
    // Resupply refills to the new, higher maximums.
    for (const w of g.weapons) {
      w.mag = 0;
      if (w.id !== "sidearm") w.reserve = 0;
    }
    G.resupply(g);
    check(g.weapons.every((w) => w.mag === WEAPONS[w.id].mag && w.reserve === (w.id === "sidearm" ? Infinity : WEAPONS[w.id].reserve * 2)), "resupply refills to the doubled reserve");
    G.crateRefill(g);
    check(g.weapons.every((w) => w.reserve === (w.id === "sidearm" ? Infinity : WEAPONS[w.id].maxReserve * 2)), "a crate refills to the doubled cap");
  }

  // --- Crates: 12 in rooms (apartment / office / shop backroom), 3 outside, respawn after 60 s --------------------------------
  {
    const indoor = map.ammoCrates.filter((c) => c.indoor);
    const outdoor = map.ammoCrates.filter((c) => !c.indoor);
    check(indoor.length === 12, `12 indoor crates, ~1 in 4 of ${map.buildings.length} buildings (got ${indoor.length})`);
    check(outdoor.length === 3, `3 outdoor crates (got ${outdoor.length})`);
    check(new Set(indoor.map((c) => c.building)).size === indoor.length, "at most one crate per building");
    for (const c of indoor) {
      const room = map.rooms[c.room];
      check(room && ["apartment", "office", "backroom"].includes(room.type), `crate in building ${c.building} sits in an apartment/office/backroom (${room?.type})`);
      check(
        room.building === c.building && c.x > room.x0 && c.x < room.x1 && c.z > room.z0 && c.z < room.z1 && Math.abs(c.y - room.y) < 0.01,
        "crate is inside its room",
      );
      const doors = map.doors.filter((d) => d.building === c.building && Math.abs(d.y - c.y) < 1.5);
      check(doors.every((d) => Math.hypot(d.x - c.x, d.z - c.z) > 1.0), "crate is not in a doorway");
    }
    for (const c of outdoor) {
      check(!map.buildings.some((b) => c.x > b.x0 && c.x < b.x1 && c.z > b.z0 && c.z < b.z1), "outdoor crate is not inside a building");
      check(map.cars.every((car) => !Cars.insideCar(car, c.x, c.z, 2)), "no car within 2 m of an outdoor crate");
    }
    const plazas = map.blocks.filter((b) => b.kind === "plaza");
    check(
      outdoor.filter((c) => plazas.some((p) => c.x > p.x0 && c.x < p.x1 && c.z > p.z0 && c.z < p.z1)).length === 2,
      "two outdoor crates in plazas, one on the street",
    );

    const sim = new Sim({ difficulty: "easy", population: 0, map, seed: 2, ghostPlayer: true });
    sim.patientZeroSpawned = true;
    sim.crowd.spawnZombieAt(150, 0, 150);
    const i = map.ammoCrates.findIndex((c) => !c.indoor);
    const c = map.ammoCrates[i];
    const empty = () =>
      sim.gear.weapons.forEach((w) => {
        w.mag = 0;
        if (w.id !== "sidearm") w.reserve = 0;
      });
    const step = (secs) => {
      for (let k = 0; k < secs * 20; k++) sim.update(0.05, idle);
    };
    empty();
    sim.player.x = c.x;
    sim.player.z = c.z;
    sim.player.y = c.y;
    sim.update(0.1, idle);
    check(
      sim.gear.weapons.every((w) => w.mag === WEAPONS[w.id].mag && w.reserve === (w.id === "sidearm" ? Infinity : WEAPONS[w.id].maxReserve * 2)),
      "an outdoor crate refills every equipped weapon",
    );
    check(!sim.crateReady(i), "crate is spent after pickup");
    sim.player.x = c.x + 30;
    empty();
    step(58);
    check(!sim.crateReady(i), "crate has not respawned after 58 s");
    step(3);
    check(sim.crateReady(i), "crate respawned after 60 s");
    sim.player.x = c.x;
    sim.update(0.1, idle);
    check(
      sim.gear.weapons.every((w) => w.reserve > 0),
      "the respawned crate refills again",
    );
    // An indoor crate works the same way, and the minigun belt is never refilled.
    const ci = map.ammoCrates.findIndex((x) => x.indoor);
    const ic = map.ammoCrates[ci];
    G.equipMinigun(sim.gear);
    sim.gear.weapons[0].mag = 120;
    sim.player.x = ic.x;
    sim.player.z = ic.z;
    sim.player.y = ic.y;
    sim.update(0.1, idle);
    check(!sim.crateReady(ci), "an indoor crate can be picked up");
    check(sim.gear.weapons[0].id === "minigun" && sim.gear.weapons[0].mag === 120, "crates don't refill the minigun belt");
    check(
      sim.gear.saved.weapons.every((w) => w.mag === WEAPONS[w.id].mag),
      "but they do refill the held-aside loadout",
    );
  }

  // --- Cars ----------------------------------------------------------------------------------------------------------------
  {
    const cars = map.cars;
    check(cars.length >= 40 && cars.length <= 70, `40-70 cars on Downtown (got ${cars.length})`);
    check(cars.filter((c) => c.parked).length >= 30 && cars.filter((c) => !c.parked).length >= 8, "mostly kerb-parked, with abandoned cars in the road");
    check(new Set(cars.map((c) => c.color)).size >= 4, "a handful of colours");
    let covered = 0;
    for (const sc of map.streetCenters) {
      for (const axis of [0, 1]) {
        if (cars.some((c) => Math.abs((axis === 0 ? c.x : c.z) - sc) < 8)) covered++;
      }
    }
    check(covered >= 8, `cars on most of the 10 street lines (${covered})`);

    // Never block doors, stairwells, crates or buildings.
    for (const c of cars) {
      const bb = Cars.carAabb(c);
      check(
        !map.buildings.some((b) => bb.x1 > b.x0 - 1 && bb.x0 < b.x1 + 1 && bb.z1 > b.z0 - 1 && bb.z0 < b.z1 + 1),
        "car is clear of every building (and so every stairwell)",
      );
      check(
        map.doors.filter((d) => d.y < 1).every((d) => !Cars.insideCar(c, d.x, d.z, 4)),
        "car is at least 4 m from every ground-floor door",
      );
    }
    // Every front door still connects to the street network for walkers (cars never sit on a nav edge).
    const sim0 = new Sim({ difficulty: "easy", population: 0, map, seed: 4 });
    let allConnected = true;
    for (const b of map.buildings) {
      if (!sim0.nav.findPath(b.frontNode, map.buildings[0].frontNode, false)) allConnected = false;
    }
    check(allConnected, "every front door still has a walking route to every other");
    const nav = map.nav;
    let onEdge = 0;
    for (let a = 0; a < nav.count; a++) {
      for (let k = 0; k < nav.adj[a].length; k += 3) {
        const b = nav.adj[a][k];
        if (b < a || nav.y[a] > 0.5 || nav.y[b] > 0.5) continue;
        for (let s = 0; s <= 10; s++) {
          const px = nav.x[a] + (nav.x[b] - nav.x[a]) * (s / 10);
          const pz = nav.z[a] + (nav.z[b] - nav.z[a]) * (s / 10);
          if (cars.some((c) => Cars.insideCar(c, px, pz, 0))) onEdge++;
        }
      }
    }
    check(onEdge === 0, `no car sits on a walking route (${onEdge} samples)`);

    // Solid: block movement for the player and crowd, and bullets.
    const car = cars.find((c) => c.parked);
    const world = sim0.world;
    const out = { x: 0, z: 0 };
    const sn = Math.sin(car.yaw);
    const cs = Math.cos(car.yaw);
    // Approach from the side, walking straight at the car's centre.
    const sx = car.x + cs * 4;
    const sz = car.z - sn * 4;
    let px = sx;
    let pz = sz;
    for (let k = 0; k < 60; k++) {
      world.moveCircle(px, pz, 0, -cs * 0.1, sn * 0.1, 0.35, out);
      px = out.x;
      pz = out.z;
    }
    check(!Cars.insideCar(car, px, pz, 0), "the player can't walk through a car");
    check(Math.hypot(px - car.x, pz - car.z) < 3.5, "...but walks right up to it");
    check(world.blockedPoint(car.x, 0.8, car.z), "a bullet at body height is blocked by the car");
    check(!world.blockedPoint(car.x, 2.0, car.z), "a bullet above the roof passes");
    const d = world.rayDistance(sx, 1.0, sz, -cs, 0, sn, 10);
    check(d > 1 && d < 5, `a shot at the car stops at its side (${d.toFixed(2)} m)`);
    check(!world.los(sx, 1.0, sz, car.x - cs * 4, 1.0, car.z + sn * 4), "a car breaks line of sight at body height");
    // Civilians and zombies: direct movement stops at the car, never ends up inside.
    const c2 = sim0.crowd;
    const z = c2.spawnZombieAt(sx, 0, sz);
    for (let k = 0; k < 120; k++) c2.moveDirect(z, 1 / 30, 4.8, car.x - cs * 8, car.z + sn * 8, true);
    check(!Cars.insideCar(car, c2.x[z], c2.z[z], 0), "a zombie chasing across a car never enters it");
    check(world.hits(car.x, car.z, 0, 0.19), "the squad-bot collision circle is blocked by a car");
  }
} finally {
  await t.server.close();
}
finish("cars-ammo");
