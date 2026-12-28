import { defineConfig, type Plugin } from "vite";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** Emit sw.js with a precache list of every built file plus everything in public/. */
function offlinePrecache(): Plugin {
  let publicDir = "";
  return {
    name: "urban-front-offline-precache",
    apply: "build",
    configResolved(cfg) {
      publicDir = cfg.publicDir;
    },
    generateBundle(_opts, bundle) {
      const hash = createHash("sha256");
      const files: string[] = [];
      for (const [name, item] of Object.entries(bundle)) {
        files.push(name);
        hash.update(name).update(item.type === "chunk" ? item.code : item.source);
      }
      for (const f of walk(publicDir)) {
        const rel = relative(publicDir, f).split("\\").join("/");
        files.push(rel);
        hash.update(rel).update(readFileSync(f));
      }
      files.sort();
      // "./" resolves to index.html at the app root; URLs are relative to the SW scope.
      // index.html is emitted by Vite's HTML plugin, so list it explicitly.
      const urls = ["./", "./index.html", ...files.filter((f) => f !== "index.html").map((f) => "./" + f)];
      const sw = readFileSync(join(import.meta.dirname, "scripts/sw.template.js"), "utf8")
        .replace("__VERSION__", hash.digest("hex").slice(0, 12))
        .replace("__PRECACHE__", JSON.stringify(urls));
      this.emitFile({ type: "asset", fileName: "sw.js", source: sw });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [offlinePrecache()],
  server: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
  },
  build: {
    target: "es2022",
    assetsInlineLimit: 0,
  },
});
