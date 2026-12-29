// Shared helper: load the pure TypeScript sim modules through Vite's SSR loader (no browser needed).
import { createServer } from "vite";

export async function loadSim() {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
    logLevel: "error",
    configFile: false,
    optimizeDeps: { noDiscovery: true },
  });
  const load = (p) => server.ssrLoadModule(p);
  return {
    server,
    config: await load("/zrt/src/config.ts"),
    gen: await load("/zrt/src/map/gen.ts"),
    world: await load("/zrt/src/map/world.ts"),
    nav: await load("/zrt/src/sim/nav.ts"),
    crowd: await load("/zrt/src/sim/crowd.ts").catch(() => null),
    sim: await load("/zrt/src/sim/sim.ts").catch(() => null),
    load,
  };
}

export function makeChecker() {
  const failures = [];
  return {
    check(ok, msg) {
      if (!ok) failures.push(msg);
    },
    finish(name) {
      if (failures.length) {
        console.error(`${name} FAILED:\n - ${failures.join("\n - ")}`);
        process.exit(1);
      }
      console.log(`${name} ok`);
    },
  };
}
