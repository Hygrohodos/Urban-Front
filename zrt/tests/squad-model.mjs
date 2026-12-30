// Squad and reinforcement actors must be drawn with Urban Front's blue soldier model, holding a rifle, and never with
// ZRT's civilian instanced mesh. Run with: node zrt/tests/squad-model.mjs
import { readFileSync } from "node:fs";
import { loadSim, makeChecker } from "./_load.mjs";

const { check, finish } = makeChecker();
const t = await loadSim();
try {
  const { Sim } = await t.load("/zrt/src/sim/sim.ts");
  const { SquadView } = await t.load("/zrt/src/render/squad.ts");
  const { makeSoldier } = await t.load("/src/models.ts");
  const map = t.gen.generateMap();
  const idle = { mx: 0, mz: 0, jump: false, fire: false, barricade: false };

  // Reference: Urban Front's blue soldier (vertex-coloured parts, gun group with a body mesh).
  const ref = makeSoldier("blue");
  const refTorso = ref.body.geometry.attributes.position.count;

  const sim = new Sim({ difficulty: "easy", population: 0, map, seed: 4 });
  sim.patientZeroSpawned = true;
  sim.crowd.spawnZombieAt(150, 0, 150);
  Object.defineProperty(sim, "population", { value: 10 });
  sim.crowd.everInfected = 8; // 80%: four reinforcements
  const view = new SquadView();
  const checkAll = (label) => {
    view.update(sim, 1 / 30);
    check(view.count === sim.bots.length, `${label}: one soldier model per bot (${view.count}/${sim.bots.length})`);
    for (const b of sim.bots) {
      const m = view.modelFor(b);
      if (!m) {
        check(false, `${label}: bot has no soldier model`);
        continue;
      }
      check(m.body.geometry.attributes.position.count === refTorso, `${label}: torso geometry is Urban Front's blue soldier`);
      check(m.body.material.vertexColors === true, `${label}: soldier material`);
      check(m.gun.parent === m.root, `${label}: weapon attached to the soldier`);
      check(m.gunId === "rifle" && m.gunBody.geometry.attributes.position?.count > 0, `${label}: held rifle has real geometry`);
      check(m.flash && m.flash.parent === m.root, `${label}: muzzle flash attached`);
      check(m.root.visible && m.gun.visible, `${label}: visible with weapon shown`);
      check(view.group.children.includes(m.root), `${label}: model is in the scene group`);
    }
  };
  for (let s = 0; s < 70; s += 1 / 30) {
    sim.update(1 / 30, idle);
    if (s % 1 < 1 / 30) checkAll(`t=${s.toFixed(0)}s`); // roping, landing and alive stages
  }
  check(sim.bots.length >= 2, "several reinforcements were spawned");
  check(sim.bots.some((b) => b.alive), "some bots landed");

  // Muzzle flash on the shot event, then it goes out.
  const b = sim.bots.find((x) => x.alive);
  const m = view.modelFor(b);
  view.fired(b.slot);
  view.update(sim, 1 / 60);
  check(m.flash.visible, "muzzle flash shows when the bot fires");
  view.update(sim, 0.2);
  check(!m.flash.visible, "muzzle flash goes out again");

  // A real bot shot carries the bot's slot so the renderer can flash the right soldier.
  const sim2 = new Sim({ difficulty: "easy", population: 0, map, seed: 4 });
  sim2.patientZeroSpawned = true;
  sim2.crowd.spawnZombieAt(150, 0, 150); // keeps the mission alive
  Object.defineProperty(sim2, "population", { value: 10 });
  sim2.crowd.everInfected = 2;
  let slotShots = 0;
  for (let s = 0; s < 80; s += 1 / 30) {
    sim2.update(1 / 30, idle);
    const bot = sim2.bots[0];
    if (bot?.alive && s > 25 && s % 4 < 1 / 30) sim2.crowd.spawnZombieAt(bot.x + 6, bot.y, bot.z);
    for (const e of sim2.drainEvents()) if (e.type === "shot" && e.slot === bot?.slot) slotShots++;
  }
  check(slotShots > 0, `bot shot events carry the bot slot (${slotShots})`);

  // Source guard: no code path may draw bots through the civilian/friendly instanced meshes.
  const people = readFileSync(new URL("../src/render/people.ts", import.meta.url), "utf8");
  check(!/sim\.bots/.test(people.replace(/\/\/.*$/gm, "")), "people.ts (civilian mesh) never touches sim.bots");
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  check(/squad\.update\(sim/.test(main) && /new SquadView\(/.test(main), "main.ts renders the squad through SquadView");
  const squadSrc = readFileSync(new URL("../src/render/squad.ts", import.meta.url), "utf8");
  check(/makeSoldier\("blue"\)/.test(squadSrc) && !/people/.test(squadSrc.replace(/\/\*[\s\S]*?\*\//, "")), "squad.ts uses makeSoldier(\"blue\"), not people.ts");
} finally {
  await t.server.close();
}
finish("squad-model");
