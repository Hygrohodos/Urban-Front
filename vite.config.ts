import { defineConfig, type Plugin } from "vite";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

type Bundle = Record<string, { type: "chunk" | "asset"; code?: string; source?: string | Uint8Array; imports?: string[]; dynamicImports?: string[]; isEntry?: boolean; facadeModuleId?: string | null; viteMetadata?: { importedCss?: Set<string>; importedAssets?: Set<string> } }>;

const text = (item: Bundle[string]): string =>
  item.type === "chunk" ? (item.code ?? "") : typeof item.source === "string" ? item.source : Buffer.from(item.source ?? "").toString("utf8");

/** Every bundle file an entry needs: its chunk graph plus assets (css, images) its html or chunks mention by name. */
function filesFor(bundle: Bundle, htmlName: string): Set<string> {
  const out = new Set<string>();
  // Entry chunks of html pages carry the html file as their facade module.
  const entry = Object.entries(bundle).find(
    ([, v]) => v.type === "chunk" && v.isEntry && (v.facadeModuleId ?? "").split("\\").join("/").endsWith(htmlName === "index.html" ? "/index.html" : "/" + htmlName) && ((v.facadeModuleId ?? "").includes("/zrt/") === (htmlName !== "index.html")),
  );
  const visit = (name: string): void => {
    const item = bundle[name];
    if (!item || out.has(name)) return;
    out.add(name);
    for (const i of [...(item.imports ?? []), ...(item.dynamicImports ?? [])]) visit(i);
    // Vite records the css/assets each chunk pulls in.
    for (const a of [...(item.viteMetadata?.importedCss ?? []), ...(item.viteMetadata?.importedAssets ?? [])]) out.add(a);
  };
  if (entry) visit(entry[0]);
  const haystack = [bundle[htmlName] ? text(bundle[htmlName]) : "", ...[...out].map((n) => text(bundle[n]))].join("\n");
  for (const [name, item] of Object.entries(bundle)) {
    if (item.type === "asset" && !name.endsWith(".html") && !name.endsWith("sw.js") && haystack.includes(basename(name))) out.add(name);
  }
  return out;
}

/** Emit sw.js with a precache list of every built file plus everything in public/. (Urban Front, scope = site root.) */
function offlinePrecache(): Plugin {
  let publicDir = "";
  return {
    name: "urban-front-offline-precache",
    apply: "build",
    configResolved(cfg) {
      publicDir = cfg.publicDir;
    },
    generateBundle(_opts, bundle) {
      // ZRT ships as its own app under zrt/: keep its files out of Urban Front's precache.
      const b = bundle as unknown as Bundle;
      const zrtOnly =filesFor(b, "zrt/index.html", "/zrt/src/main.ts");
      for (const keep of filesFor(b, "index.html", "/src/main.ts")) zrtOnly.delete(keep);
      const hash = createHash("sha256");
      const files: string[] = [];
      for (const [name, item] of Object.entries(bundle)) {
        if (name.startsWith("zrt/") || zrtOnly.has(name)) continue;
        files.push(name);
        hash.update(name).update(item.type === "chunk" ? item.code : item.source);
      }
      for (const f of walk(publicDir)) {
        const rel = relative(publicDir, f).split("\\").join("/");
        if (rel.startsWith("zrt/")) continue;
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

/** Zombie Response Team: its own installable offline PWA at <site>/zrt/ with its own service worker (scope zrt/). */
function zrtOfflinePrecache(): Plugin {
  let publicDir = "";
  return {
    name: "zrt-offline-precache",
    apply: "build",
    configResolved(cfg) {
      publicDir = cfg.publicDir;
    },
    generateBundle(_opts, bundle) {
      const b = bundle as unknown as Bundle;
      const mine = filesFor(b, "zrt/index.html");
      const hash = createHash("sha256");
      const urls = ["./", "./index.html"];
      for (const name of [...mine].sort()) {
        hash.update(name).update(text(b[name]));
        urls.push("../" + name);
      }
      hash.update(text(b["zrt/index.html"] ?? { type: "asset", source: "" }));
      const zrtPublic = join(publicDir, "zrt");
      if (existsSync(zrtPublic)) {
        for (const f of walk(zrtPublic).sort()) {
          const rel = relative(zrtPublic, f).split("\\").join("/");
          urls.push("./" + rel);
          hash.update(rel).update(readFileSync(f));
        }
      }
      const sw = readFileSync(join(import.meta.dirname, "zrt/sw.template.js"), "utf8")
        .replace("__VERSION__", hash.digest("hex").slice(0, 12))
        .replace("__PRECACHE__", JSON.stringify(urls));
      this.emitFile({ type: "asset", fileName: "zrt/sw.js", source: sw });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [offlinePrecache(), zrtOfflinePrecache()],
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
    rollupOptions: {
      // Multi-page build: Urban Front at the site root, ZRT at /zrt/.
      input: {
        main: join(import.meta.dirname, "index.html"),
        zrt: join(import.meta.dirname, "zrt/index.html"),
      },
    },
  },
});
