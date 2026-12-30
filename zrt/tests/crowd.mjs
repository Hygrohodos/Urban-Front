// Crowd realism: calm civilians keep to the footpaths (never the road centre line), they wobble / vary speed, and
// zombies never stack: 30 zombies chasing one target keep their spacing. Usage: node zrt/tests/crowd.mjs
import { loadSim, makeChecker } from "./_load.mjs";

const { check, finish } = makeChecker();
const t = await loadSim();
const { Crowd, KIND_CIV, KIND_ZOMBIE, C_FLEE } = await t.load("/zrt/src/sim/crowd.ts");
const { World } = t.world;
const { Nav } = t.nav;
const foot = await t.load("/zrt/src/map/footpath.ts");
const map = t.gen.generateMap();
const dt = 1 / 30;

try {
  // ---- map: footpath graph exists, calm routes never touch the road lattice.
  const nav = map.nav;
  let road = 0;
  let walk = 0;
  for (let i = 0; i < nav.count; i++) {
    if (nav.lane[i] === 1) road++;
    if (nav.lane[i] === 2) walk++;
  }
  check(road > 0 && walk > 100, `footpath graph present (road ${road}, footpath ${walk})`);
  {
    const world = new World(map);
    const n = new Nav(world);
    const a = n.walkOutdoor[0];
    const b = n.walkOutdoor[n.walkOutdoor.length - 1];
    const p = n.findPath(a, b, false, true);
    check(p && p.length > 2, "a calm route exists between far-apart footpath nodes");
    check(p && [...p].every((k) => nav.lane[k] !== 1), "calm routes never use the road centre-line lattice");
    // Crossings: any footpath edge that spans the street must be square to it and join two corner nodes.
    let badCross = 0;
    for (let a2 = 0; a2 < nav.count; a2++) {
      if (nav.lane[a2] !== 2) continue;
      for (let k = 0; k < nav.adj[a2].length; k += 3) {
        const b2 = nav.adj[a2][k];
        if (nav.lane[b2] !== 2) continue;
        const dx = Math.abs(nav.x[a2] - nav.x[b2]);
        const dz = Math.abs(nav.z[a2] - nav.z[b2]);
        if (dx > 0.5 && dz > 0.5 && Math.min(dx, dz) > 1.5) badCross++; // diagonal footpath edges are not allowed
      }
    }
    check(badCross === 0, `${badCross} diagonal footpath edges (crossings must be square to the road)`);
  }

  // ---- 60 s calm: civilians on footpath tiles.
  {
    const world = new World(map);
    const crowd = new Crowd(world, new Nav(world), "medium", 600, 7);
    crowd.spawnCivilians(400);
    const player = { x: 0, y: 0, z: 0, alive: true };
    let outdoorSamples = 0;
    let onPath = 0;
    let centre = 0;
    let wobble = new Set();
    let speeds = new Set();
    let paused = 0;
    let time = 0;
    const inBuilding = (x, z) => map.buildings.some((b) => x > b.x0 - 0.2 && x < b.x1 + 0.2 && z > b.z0 - 0.2 && z < b.z1 + 0.2);
    for (let s = 0; s < 60; s += dt) {
      time += dt;
      crowd.update(dt, time, player, []);
      if (s < 10) continue; // let everyone get started
      if (Math.round(s / dt) % 15 !== 0) continue;
      for (let i = 0; i < crowd.count; i++) {
        if (crowd.kind[i] !== KIND_CIV) continue;
        if (crowd.y[i] > 0.6 || inBuilding(crowd.x[i], crowd.z[i])) continue;
        outdoorSamples++;
        if (foot.onFootpath(crowd.x[i], crowd.z[i], map.blocks)) onPath++;
        // Distance to the nearest street centre line (on a straight section).
        const dx = Math.min(...foot.STREET_CENTERS.map((c) => Math.abs(crowd.x[i] - c)));
        const dz = Math.min(...foot.STREET_CENTERS.map((c) => Math.abs(crowd.z[i] - c)));
        if (Math.min(dx, dz) < 3 && !foot.onFootpath(crowd.x[i], crowd.z[i]) && !map.blocks.some((b) => b.kind !== "buildings" && crowd.x[i] > b.x0 && crowd.x[i] < b.x1 && crowd.z[i] > b.z0 && crowd.z[i] < b.z1)) centre++;
      }
    }
    for (let i = 0; i < crowd.count; i++) {
      if (crowd.kind[i] !== KIND_CIV) continue;
      wobble.add(crowd.lat[i].toFixed(2));
      speeds.add(crowd.spd[i].toFixed(2));
      if (crowd.pause[i] > 0) paused++;
    }
    const pct = (100 * onPath) / Math.max(1, outdoorSamples);
    console.log(`calm 60 s: ${outdoorSamples} outdoor samples, ${pct.toFixed(1)}% on footpaths, ${centre} on a road centre line`);
    check(outdoorSamples > 500, `enough outdoor samples (${outdoorSamples})`);
    check(pct >= 80, `>= 80% of calm civilian samples on footpath tiles (got ${pct.toFixed(1)}%)`);
    check(centre <= outdoorSamples * 0.01, `civilians do not walk the road centre line (${centre} samples)`);
    check(wobble.size > 50 && speeds.size > 20, "walkers have individual lateral offsets and speeds");
    console.log(`  distinct lateral offsets ${wobble.size}, paces ${speeds.size}, paused now ${paused}`);
  }

  // ---- fleeing civilians may cut across the road (panic is chaotic), calm ones do not.
  {
    const world = new World(map);
    const crowd = new Crowd(world, new Nav(world), "medium", 500, 3);
    crowd.spawnCivilians(350);
    for (let k = 0; k < 6; k++) crowd.spawnZombieAt(-90 + k * 36, 0, -94 + (k % 2) * 4);
    const player = { x: 150, y: 0, z: 150, alive: true };
    let time = 0;
    let fleeOff = 0;
    let fleeOn = 0;
    for (let s = 0; s < 25; s += dt) {
      time += dt;
      crowd.update(dt, time, player, []);
      if (Math.round(s / dt) % 10 !== 0) continue;
      for (let i = 0; i < crowd.count; i++) {
        if (crowd.kind[i] !== KIND_CIV || crowd.state[i] !== C_FLEE || crowd.y[i] > 0.5) continue;
        if (foot.onFootpath(crowd.x[i], crowd.z[i], map.blocks)) fleeOn++;
        else fleeOff++;
      }
    }
    console.log("fleeing samples: " + fleeOn + " on footpaths, " + fleeOff + " off them");
    check(fleeOff > 0, "fleeing civilians are free to cut across the road");
  }

  // ---- 30 zombies chasing one target never stack.
  for (const diff of ["hard", "easy"]) {
    const world = new World(map);
    const crowd = new Crowd(world, new Nav(world), diff, 200, 9);
    const plaza = map.blocks.find((b) => b.kind === "plaza");
    const cx = (plaza.x0 + plaza.x1) / 2;
    const cz = (plaza.z0 + plaza.z1) / 2;
    const target = { x: cx, y: 0, z: cz, alive: true };
    for (let k = 0; k < 30; k++) {
      const ang = (k / 30) * Math.PI * 2;
      const r = (diff === "easy" ? 4.5 : 14) + (k % 3) * 1.2;
      crowd.spawnZombieAt(cx + Math.cos(ang) * r, 0, cz + Math.sin(ang) * r);
    }
    let time = 0;
    let minD = Infinity;
    let minLate = Infinity;
    let chasing = 0;
    const speedBefore = [];
    for (let s = 0; s < 10; s += dt) {
      time += dt;
      crowd.update(dt, time, target, []);
      let m = Infinity;
      for (let i = 0; i < crowd.count; i++) {
        if (crowd.kind[i] !== KIND_ZOMBIE) continue;
        for (let j = i + 1; j < crowd.count; j++) {
          if (crowd.kind[j] !== KIND_ZOMBIE) continue;
          m = Math.min(m, Math.hypot(crowd.x[i] - crowd.x[j], crowd.z[i] - crowd.z[j]));
        }
      }
      minD = Math.min(minD, m);
      if (s > 3) minLate = Math.min(minLate, m);
    }
    for (let i = 0; i < crowd.count; i++) if (crowd.kind[i] === KIND_ZOMBIE && crowd.state[i] === 1) chasing++;
    let near = 0;
    for (let i = 0; i < crowd.count; i++) if (crowd.kind[i] === KIND_ZOMBIE && Math.hypot(crowd.x[i] - cx, crowd.z[i] - cz) < 4) near++;
    console.log(`${diff}: 30 zombies, ${chasing} chasing, ${near} within 4 m; closest pair ever ${minD.toFixed(2)} m, after 3 s ${minLate.toFixed(2)} m`);
    check(minD >= 0.5, `${diff}: no two zombies within 0.5 m (closest ${minD.toFixed(2)} m)`);
    check(chasing >= 20, `${diff}: most zombies are chasing the target (${chasing})`);
    check(near >= 20, `${diff}: the pack actually converged on the target (${near} within 4 m)`);
    void speedBefore;
  }

  // ---- speed: separation does not change the 2x rule (steering keeps the unit step).
  {
    const world = new World(map);
    const crowd = new Crowd(world, new Nav(world), "hard", 50, 4);
    const plaza = map.blocks.find((b) => b.kind === "plaza");
    const cx = (plaza.x0 + plaza.x1) / 2;
    const cz = (plaza.z0 + plaza.z1) / 2;
    const z = crowd.spawnZombieAt(cx - 20, 0, cz);
    const target = { x: cx + 5, y: 0, z: cz, alive: true };
    let time = 0;
    const x0 = crowd.x[z];
    for (let s = 0; s < 2; s += dt) {
      time += dt;
      crowd.update(dt, time, target, []);
    }
    const v = Math.abs(crowd.x[z] - x0) / 2;
    check(v > 4.5 && v < 5.0, `a lone chasing zombie still runs at ~4.8 m/s (got ${v.toFixed(2)})`);
  }
} finally {
  await t.server.close();
}
finish("crowd");
