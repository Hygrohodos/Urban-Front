# Urban Front

Private game project.

Coding is done by Claude Code through the `@claude` GitHub workflow, not by writing code in chat.

**Build queue:** [Issue #1 — Permanent Claude Build Queue](https://github.com/Hygrohodos/Urban-Front/issues/1)

Post a self-contained spec as a comment on Issue #1 and include `@claude`. Claude works on a feature branch and opens a pull request with a short summary and playtest instructions. Follow-up tweaks can be posted as `@claude` comments on that pull request.

## Maps and time of day

Pick a map and Day or Night on the start screen (or preselect with `?map=residential|mainstreet|docks&time=night`).

- `src/maps/` — map builders (`residential` lives in `src/map.ts`), `buildMap(id, night)` registry.
- `src/forts.ts` — `STANDARD_FORT`, the single capturable ground-base fort used by every map.
- `src/world/` — night lighting (`lights.ts`), build-time env flag, interior-rooms builder.
- `src/systems/traversal.ts` — AI ladders, ziplines and parachute drops, plus the canopy mesh.
- `node tests/maps.mjs` — headless checks for all maps (day = night geometry, bases, forts, pickups, traversal).
