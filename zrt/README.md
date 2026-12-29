# Zombie Response Team (ZRT) — phase 1

A separate game that shares Urban Front's `three` / Vite / TypeScript setup. Built to `dist/zrt/`, served at
`https://hygrohodos.github.io/urban-front-play/zrt/` as its own installable offline PWA (service worker scope `zrt/`,
caches prefixed `zrt-`).

```
zrt/src/config.ts      rules + tuning (speeds, difficulty, stars, coins, reinforcements)
zrt/src/map/gen.ts     Downtown generator (48 buildings, rooms, doors, stairwells, nav graph)
zrt/src/map/world.ts   collision, ground height, line of sight
zrt/src/sim/crowd.ts   civilians + zombies (instant infection, spatial grid, LOD AI)
zrt/src/sim/sim.ts     player, squad bots, helicopters, barricades, scoring
zrt/src/render/*       instanced people, city meshes, positional audio
zrt/tests/*.mjs        node tests (npm run test:zrt)
```

Dev: `npm run dev`, open `http://127.0.0.1:4173/zrt/` (add `?stress=1` for the FPS/crowd-size panel).
