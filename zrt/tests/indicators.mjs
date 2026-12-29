// Direction-indicator mapping and per-difficulty filtering.
import { loadSim, makeChecker } from "./_load.mjs";

const { server, load } = await loadSim();
const I = await load("/zrt/src/sim/indicators.ts");
const { check, finish } = makeChecker();

const P = { x: 0, z: 0, yaw: 0 }; // yaw 0 faces -z
const bin = (p, yaw = 0) => I.binOf(I.relBearing(0, 0, yaw, p.x, p.z));
check(bin({ x: 0, z: -10 }) === 0, "front -> top");
check(bin({ x: 10, z: 0 }) === 2, "right -> 2");
check(bin({ x: 0, z: 10 }) === 4, "behind -> bottom");
check(bin({ x: -10, z: 0 }) === 6, "left -> 6");
check(bin({ x: 10, z: -10 }) === 1, "front-right diagonal -> 1");
check(bin({ x: -10, z: 10 }) === 5, "back-left diagonal -> 5");
check(bin({ x: 0, z: -10 }, Math.PI / 2) === 2, "after turning left 90deg the old front is on the right");
check(bin({ x: -10, z: 0 }, Math.PI / 2) === 0, "yaw +90deg faces -x");

const M = 400;
const zs = [{ x: 0, z: -30 }, { x: 3, z: -40 }, { x: 0, z: 150 }];
check(I.buildIndicators("easy", M, P, zs).length === 2, "easy tracks all, same-direction zombies merge");
const med = I.buildIndicators("medium", M, P, zs);
check(med.length === 1 && med[0].bin === 0, "medium: only within 20% of map (80 m)");
check(I.buildIndicators("hard", M, P, zs, [{ x: 0, z: 10 }]).length === 0, "hard: none");
const near = I.buildIndicators("easy", M, P, [{ x: 0, z: -5 }])[0].strength;
const far = I.buildIndicators("easy", M, P, [{ x: 0, z: -150 }])[0].strength;
check(near > far, "closer zombie is stronger");
const fl = I.buildIndicators("medium", M, P, [], [{ x: 20, z: 0 }, { x: 0, z: 300 }]);
check(fl.length === 1 && fl[0].bin === 2 && fl[0].flash, "tag flash only within earshot");
const many = Array.from({ length: 200 }, (_, i) => ({ x: Math.cos(i) * 50, z: Math.sin(i) * 50 }));
check(I.buildIndicators("easy", M, P, many).length <= 8, "max 8 segments");

const C = await load("/zrt/src/config.ts");
check(C.minimapShowsZombies("easy"), "easy shows zombie dots on the minimap");
check(!C.minimapShowsZombies("medium") && !C.minimapShowsZombies("hard"), "medium/hard show no minimap zombie dots");

await server.close();
finish("indicators");
