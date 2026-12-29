// Headshots + movement: a head hit kills a zombie in one round for every weapon (each shotgun pellet too), a body hit
// does the weapon's normal damage, the player's top speed is 8.4 m/s with no sprint, and the HUD has no RUN button.
// Run with: node zrt/tests/headshot.mjs
import { readFileSync } from "node:fs";
import { loadSim, makeChecker } from "./_load.mjs";

const { check, finish } = makeChecker();
const t = await loadSim();
const { Sim } = await t.load("/zrt/src/sim/sim.ts");
const { WEAPONS } = await t.load("/src/data.ts");
const { KIND_ZOMBIE } = await t.load("/zrt/src/sim/crowd.ts");
const map = t.gen.generateMap();

try {
  const mk = () => {
    const sim = new Sim({ difficulty: "medium", population: 0, map, seed: 4 });
    sim.patientZeroSpawned = true;
    return sim;
  };
  const sim = mk();
  const zy = sim.player.y;
  const zx = sim.player.x + 6;
  const zz = sim.player.z;
  const crowd = sim.crowd;
  const fireAt = (h, weapon, byPlayer = true) => {
    const zi = crowd.spawnZombieAt(zx, zy, zz);
    check(zi >= 0 && crowd.kind[zi] === KIND_ZOMBIE, "zombie spawned");
    crowd.hp[zi] = t.config.ZOMBIE_HP;
    // The spatial grids are rebuilt each update; register the fresh zombie by hand so the ray can find it.
    crowd.zomGrid.clear();
    crowd.zomGrid.add(zi, crowd.x[zi], crowd.z[zi]);
    const dmg = weapon ? WEAPONS[weapon].damage : undefined;
    const hit = sim.shoot(zx - 6, zy + h, zz, 1, 0, 0, 0, byPlayer, dmg, 30);
    return { zi, hit, dmg };
  };

  check(t.config.HEAD_HEIGHT > 1 && t.config.HEAD_HEIGHT < 1.8, "head threshold sits in the top of the body");
  for (const id of Object.keys(WEAPONS)) {
    const def = WEAPONS[id];
    // Head: dies from a single round/pellet, whatever its damage or ZOMBIE_HP.
    const head = fireAt(1.6, id);
    check(head.hit === head.zi && crowd.kind[head.zi] !== KIND_ZOMBIE, `${id}: one head hit kills a zombie`);
    // Body: normal damage only.
    const body = fireAt(0.9, id);
    const hpLeft = crowd.hp[body.zi];
    if (def.damage >= t.config.ZOMBIE_HP) check(crowd.kind[body.zi] !== KIND_ZOMBIE, `${id}: body hit this strong still kills`);
    else {
      check(crowd.kind[body.zi] === KIND_ZOMBIE, `${id}: one body hit does not kill`);
      check(Math.abs(hpLeft - (t.config.ZOMBIE_HP - def.damage)) < 1e-3, `${id}: body hit does ${def.damage} damage (hp ${hpLeft})`);
    }
    crowd.damage(body.zi, 1e6);
  }
  // Squad bot rounds (default bot damage) also one-shot on the head.
  const bh = fireAt(1.6, null, false);
  check(crowd.kind[bh.zi] !== KIND_ZOMBIE, "squad-bot head hit kills a zombie");
  // Shotgun: every pellet is a head hit.
  const pellets = WEAPONS.shotgun.pellets;
  let killed = 0;
  for (let i = 0; i < pellets; i++) {
    const r = fireAt(1.6, "shotgun");
    if (crowd.kind[r.zi] !== KIND_ZOMBIE) killed++;
  }
  check(killed === pellets, `each shotgun pellet kills on a head hit (${killed}/${pellets})`);

  // Player top speed with no sprint input.
  check(t.config.PLAYER_SPEED === 8.4, "PLAYER_SPEED is 8.4");
  check(Math.abs(t.config.ZOMBIE_SPEED - 2 * t.config.CIV_SPEED) < 1e-9 && t.config.ZOMBIE_SPEED === 4.8 && t.config.CIV_SPEED === 2.4, "zombies stay 2x civilians");
  const s2 = mk();
  s2.crowd.spawnZombieAt(190, 0, 190); // keep the mission alive
  let top = 0;
  for (let i = 0; i < 90; i++) {
    s2.update(1 / 30, { mx: 0, mz: 1, jump: false, fire: false, barricade: false });
    top = Math.max(top, s2.player.speed);
  }
  check(top > 8.3 && top <= 8.4 + 1e-6, `full push reaches 8.4 m/s (top ${top.toFixed(2)})`);
  const s3 = mk();
  s3.crowd.spawnZombieAt(190, 0, 190);
  let half = 0;
  for (let i = 0; i < 90; i++) {
    s3.update(1 / 30, { mx: 0, mz: 0.5, jump: false, fire: false, barricade: false });
    half = Math.max(half, s3.player.speed);
  }
  check(half < 4.3, `half push walks slower (${half.toFixed(2)})`);

  // HUD / source: no RUN button and no sprint plumbing.
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  check(!html.includes("btn-sprint"), "no btn-sprint in the HUD");
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  check(!/sprint|ShiftLeft/i.test(main), "no sprint binding in main.ts");
  const simSrc = readFileSync(new URL("../src/sim/sim.ts", import.meta.url), "utf8");
  check(!/SPRINT_MULT|ctl\.sprint/.test(simSrc), "no SPRINT_MULT / ctl.sprint in the sim");
} catch (e) {
  check(false, "threw: " + (e && e.stack ? e.stack : e));
} finally {
  await t.server.close();
}
finish("headshot");
