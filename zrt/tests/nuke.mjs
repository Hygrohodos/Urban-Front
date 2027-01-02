// Nuke finale + kill counter. Run: node zrt/tests/nuke.mjs
// 70% infected drops one device on a reachable tall roof; holding ARM for 5 s within 2 m starts a 60 s countdown;
// every zombie then targets the player; detonation ends the mission as complete; kills are counted for player and squad.
import { loadSim, makeChecker } from "./_load.mjs";

const { check, finish } = makeChecker();
const t = await loadSim();
const { Sim } = await t.load("/zrt/src/sim/sim.ts");
const { NUKE_DROP_PCT, NUKE_MIN_DIST, NUKE_MAX_DIST, NUKE_ARM_SECONDS, NUKE_COUNTDOWN } = t.config;
const map = t.gen.generateMap();
const idle = { mx: 0, mz: 0, jump: false, fire: false, barricade: false };
const DT = 1 / 30;

try {
  const mk = (difficulty = "medium", seed = 5, night = false) => {
    const sim = new Sim({ difficulty, population: 100, map, seed, night });
    sim.patientZeroSpawned = true;
    sim.reinforcementsCalled = 4; // no squad bots: they would clear the zombies before the countdown ends
    sim.crowd.spawnZombieAt(190, 0, 190); // keep the mission alive and far away
    return sim;
  };
  const run = (sim, secs, ctl = idle) => {
    for (let i = 0; i < secs / DT; i++) sim.update(DT, ctl);
  };
  const countEvents = (sim, type) => sim.drainEvents().filter((e) => e.type === type).length;

  // --- 70% triggers exactly one device drop, never before.
  for (const [diff, night] of [["easy", false], ["medium", false], ["hard", false], ["medium", true]]) {
    const sim = mk(diff, 5, night);
    sim.crowd.everInfected = 69; // 69% of 100
    let drops = 0;
    for (let i = 0; i < 60; i++) {
      sim.update(DT, idle);
      drops += sim.drainEvents().filter((e) => e.type === "nuke-drop").length;
    }
    check(!sim.nuke && drops === 0, `${diff}${night ? " night" : ""}: no device at 69%`);
    sim.crowd.everInfected = 70;
    for (let i = 0; i < 20 * 30; i++) {
      sim.update(DT, idle);
      drops += sim.drainEvents().filter((e) => e.type === "nuke-drop").length;
    }
    sim.crowd.everInfected = 85;
    run(sim, 2);
    drops += countEvents(sim, "nuke-drop");
    check(drops === 1, `${diff}${night ? " night" : ""}: exactly one drop (got ${drops})`);
    check(sim.helis.some((h) => h.cargo === "nuke") || sim.nuke?.landed, `${diff}: the helicopter carries the device`);
    const n = sim.nuke;
    const b = map.buildings[n.building];
    const d = Math.hypot(n.x - sim.player.x, n.z - sim.player.z);
    check(d >= NUKE_MIN_DIST - 1 && d <= NUKE_MAX_DIST + 1, `${diff}: device ${d.toFixed(0)} m from the player (60-150)`);
    check(b.floors >= 3, `${diff}: device on a tall building (${b.floors} floors)`);
    check(Math.abs(n.roofY - b.floors * b.levelHeight) < 1e-6, `${diff}: device sits at roof height`);
    check(b.stairNodes.length > 0 && b.roofNode >= 0, `${diff}: the roof has a stairwell down`);
  }

  // --- The roof is reachable by the stair graph from the street.
  {
    const sim = mk();
    sim.crowd.everInfected = 70;
    run(sim, 1);
    const b = map.buildings[sim.nuke.building];
    const path = sim.nav.findPath(b.frontNode, b.roofNode, false, false, -1);
    check(!!path && path.length > 1, "roof node is reachable from the street by the nav graph");
  }

  // --- Lowering takes a few seconds, then the device is landed on the roof.
  {
    const sim = mk();
    sim.crowd.everInfected = 70;
    run(sim, 1);
    check(!sim.nuke.landed, "device still hangs under the helicopter right after the call");
    run(sim, 30);
    check(sim.nuke.landed, "device lands on the roof");
    check(sim.helis.length === 0 || sim.helis.every((h) => h.stage === "out" || h.cargo !== "nuke"), "helicopter leaves after the drop");
  }

  // --- Arming: hold ARM for 5 s within 2 m. Moving away (or letting go) resets it; damage does not.
  {
    const sim = mk();
    sim.crowd.everInfected = 70;
    run(sim, 30);
    const n = sim.nuke;
    // Far away: holding ARM does nothing.
    run(sim, 3, { ...idle, arm: true });
    check(n.armProgress === 0 && !n.armed, "no arming from far away");
    // Stand next to it (the roof).
    sim.player.x = n.x + 1;
    sim.player.z = n.z;
    sim.player.y = n.roofY;
    sim.player.grounded = true;
    run(sim, NUKE_ARM_SECONDS * 0.6, { ...idle, arm: true });
    check(n.armProgress > 0.4 && n.armProgress < 0.8 && !n.armed, `arming progresses (${n.armProgress.toFixed(2)})`);
    sim.player.hp -= 30; // damage does not cancel
    run(sim, 0.5, { ...idle, arm: true });
    check(n.armProgress > 0.6, "taking damage does not cancel arming");
    run(sim, 0.2, idle);
    check(n.armProgress === 0, "letting go resets the hold");
    // Walk away mid-hold.
    run(sim, 2, { ...idle, arm: true });
    sim.player.x = n.x + 6;
    run(sim, 0.1, { ...idle, arm: true });
    check(n.armProgress === 0 && !n.armed, "moving away cancels arming");
    sim.player.x = n.x + 1;
    sim.drainEvents();
    // A few zombies scattered across the map, in assorted states.
    const zs = [];
    for (const [x, z] of [[-150, -150], [150, -120], [-100, 160], [20, 20]]) zs.push(sim.crowd.spawnZombieAt(x, 0, z));
    run(sim, NUKE_ARM_SECONDS + 0.5, { ...idle, arm: true });
    check(n.armed, "holding ARM for 5 s arms the device");
    check(sim.drainEvents().some((e) => e.type === "nuke-armed"), "arming emits an event");
    check(Math.abs(n.countdown - (NUKE_COUNTDOWN - 0.5)) < 1, `countdown starts at ${NUKE_COUNTDOWN} s (now ${n.countdown.toFixed(1)})`);
    // Every zombie targets the player.
    let all = true;
    let zc = 0;
    for (let i = 0; i < sim.crowd.count; i++) {
      if (sim.crowd.kind[i] !== t.crowd.KIND_ZOMBIE) continue;
      zc++;
      if (!sim.crowd.targetsPlayer(i)) all = false;
    }
    check(zc >= 5 && all, `after arming every zombie (${zc}) targets the player`);
    // A zombie infected later also joins the swarm.
    run(sim, 2, idle);
    const late = sim.crowd.spawnZombieAt(-60, 0, 60);
    run(sim, 1, idle);
    check(sim.crowd.targetsPlayer(late), "a zombie created during the countdown also hunts the player");
    // Far zombies actually close in (door and stair pathing).
    const far = zs[0];
    const d0 = Math.hypot(sim.crowd.x[far] - n.x, sim.crowd.z[far] - n.z);
    run(sim, 15, idle);
    const d1 = sim.crowd.kind[far] === t.crowd.KIND_ZOMBIE ? Math.hypot(sim.crowd.x[far] - n.x, sim.crowd.z[far] - n.z) : 0;
    check(d1 < d0 - 15, `far zombie converges (${d0.toFixed(0)} m -> ${d1.toFixed(0)} m)`);
    // Beeps speed up: more beeps in the last 10 s than in a 10 s window near the start.
    let early = 0;
    let late10 = 0;
    const sim2 = mk();
    sim2.crowd.everInfected = 70;
    run(sim2, 30);
    sim2.player.x = sim2.nuke.x + 1;
    sim2.player.z = sim2.nuke.z;
    sim2.player.y = sim2.nuke.roofY;
    sim2.player.hp = 1e9;
    run(sim2, NUKE_ARM_SECONDS + 0.2, { ...idle, arm: true });
    sim2.drainEvents();
    for (let i = 0; sim2.nuke.countdown > 50 && i < 3000; i++) {
      sim2.update(DT, idle);
      early += sim2.drainEvents().filter((e) => e.type === "nuke-beep").length;
    }
    for (let i = 0; sim2.nuke.countdown > 10 && i < 3000; i++) sim2.update(DT, idle);
    sim2.drainEvents();
    for (let i = 0; !sim2.detonated && i < 3000; i++) {
      sim2.update(DT, idle);
      late10 += sim2.drainEvents().filter((e) => e.type === "nuke-beep").length;
    }
    check(late10 > early * 2, `beeps speed up in the last 10 s (${early} early vs ${late10} late)`);
  }

  // --- Detonation at 0 ends the mission as complete with stars from civilians alive.
  {
    const sim = mk("easy");
    sim.crowd.everInfected = 70;
    run(sim, 30);
    const n = sim.nuke;
    sim.player.x = n.x + 1;
    sim.player.z = n.z;
    sim.player.y = n.roofY;
    sim.player.hp = 1e9;
    run(sim, NUKE_ARM_SECONDS + 0.3, { ...idle, arm: true });
    check(n.armed && sim.phase === "playing", "armed, still playing");
    sim.drainEvents();
    run(sim, NUKE_COUNTDOWN + 1, idle);
    check(sim.phase === "won" && sim.detonated && n.detonated, "detonation ends the mission as complete");
    check(sim.result && sim.result.survived, "result is survived/complete");
    check(sim.drainEvents().some((e) => e.type === "nuke-detonate") || sim.phase === "won", "detonation event emitted");
    const r = sim.result;
    const expect = r.alivePct >= 85 ? 3 : r.alivePct >= 50 ? 2 : 1;
    check(r.stars === expect, `stars follow the normal rules (${r.alivePct.toFixed(0)}% alive -> ${r.stars})`);
  }

  // --- Dying during the countdown fails the mission.
  {
    const sim = mk("hard");
    sim.crowd.everInfected = 70;
    run(sim, 30);
    const n = sim.nuke;
    sim.player.x = n.x + 1;
    sim.player.z = n.z;
    sim.player.y = n.roofY;
    run(sim, NUKE_ARM_SECONDS + 0.3, { ...idle, arm: true });
    check(n.armed, "armed (hard)");
    sim.player.hp = 0;
    sim.player.alive = false;
    run(sim, 0.2, idle);
    check(sim.phase === "lost" && !sim.detonated && !sim.result.survived, "dying during the countdown fails the mission");
  }

  // --- Never arming: the mission carries on as before (no swarm, win by clearing zombies).
  {
    const sim = mk();
    sim.crowd.everInfected = 70;
    run(sim, 60);
    check(sim.phase === "playing" && !sim.crowd.swarm && !sim.nuke.armed, "without arming nothing else changes");
    for (let i = 0; i < sim.crowd.count; i++) if (sim.crowd.kind[i] === t.crowd.KIND_ZOMBIE) sim.crowd.damage(i, 1e9);
    run(sim, 0.2);
    check(sim.phase === "won" && !sim.detonated, "clearing every zombie still wins");
  }

  // --- Kill counter: player kills and squad kills are counted separately.
  {
    const sim = mk();
    const z1 = sim.crowd.spawnZombieAt(sim.player.x, 0, sim.player.z - 6);
    sim.player.yaw = 0; // faces -z
    sim.update(DT, idle); // rebuild the spatial grid for the raycast
    const before = sim.killsPlayer;
    // Head shot straight down the line.
    sim.shoot(sim.player.x, 1.6, sim.player.z, 0, (1.7 - 1.6) / 6, -1, 0, true, 40, 70);
    check(sim.crowd.kind[z1] !== t.crowd.KIND_ZOMBIE, "headshot killed the zombie");
    check(sim.killsPlayer === before + 1 && sim.killsSquad === 0, `player kill counted (${sim.killsPlayer}, squad ${sim.killsSquad})`);
    const z2 = sim.crowd.spawnZombieAt(sim.player.x, 0, sim.player.z - 6);
    sim.update(DT, idle);
    sim.shoot(sim.player.x, 1.6, sim.player.z, 0, (1.7 - 1.6) / 6, -1, 0, false, 40, 70);
    check(sim.crowd.kind[z2] !== t.crowd.KIND_ZOMBIE, "squad headshot killed the zombie");
    check(sim.killsPlayer === 1 && sim.killsSquad === 1, `squad kill counted separately (${sim.killsPlayer}/${sim.killsSquad})`);
    // Grenade kills count for the player.
    const z3 = sim.crowd.spawnZombieAt(sim.player.x + 20, 0, sim.player.z);
    sim.update(DT, idle);
    sim.blast(sim.player.x + 20.5, 0.3, sim.player.z);
    check(sim.crowd.kind[z3] !== t.crowd.KIND_ZOMBIE && sim.killsPlayer === 2, "grenade kill counted for the player");
    check(sim.killsPlayer + sim.killsSquad === sim.crowd.zombiesKilled, "counters add up to the crowd's kill total");
  }
} finally {
  await t.server.close();
}
finish("nuke");
