// HUD layout parity: ZRT's touch HUD must share Urban Front's CSS position rules (src/style.css), and, if a Chromium is
// available, render both HUDs at 800x360 and 915x412 and compare the bounding boxes. Run: node zrt/tests/hud-layout.mjs
import { readFileSync } from "node:fs";
import { createServer } from "vite";

const root = new URL("../../", import.meta.url);
const ufCss = readFileSync(new URL("src/style.css", root), "utf8");
const zrtCss = readFileSync(new URL("zrt/src/style.css", root), "utf8");

let failed = false;
const fail = (m) => {
  console.error("hud-layout FAILED: " + m);
  failed = true;
};

/** Tiny CSS reader: returns { base: Map<selector, Map<prop, value>>, short: same, for (orientation: landscape) and (max-height: 500px) }. */
function parse(css) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = { base: new Map(), short: new Map() };
  const put = (bucket, sel, body) => {
    for (const s of sel.split(",").map((x) => x.trim()).filter(Boolean)) {
      const props = bucket.get(s) ?? new Map();
      for (const d of body.split(";")) {
        const i = d.indexOf(":");
        if (i < 0) continue;
        props.set(d.slice(0, i).trim(), d.slice(i + 1).trim().replace(/\s+/g, " "));
      }
      bucket.set(s, props);
    }
  };
  let i = 0;
  const readBlock = (from) => {
    let depth = 1;
    let j = from;
    while (j < css.length && depth > 0) {
      if (css[j] === "{") depth++;
      else if (css[j] === "}") depth--;
      j++;
    }
    return [css.slice(from, j - 1), j];
  };
  const walk = (text, bucketFor) => {
    let k = 0;
    while (k < text.length) {
      const open = text.indexOf("{", k);
      if (open < 0) break;
      const head = text.slice(k, open).trim();
      let depth = 1;
      let j = open + 1;
      while (j < text.length && depth > 0) {
        if (text[j] === "{") depth++;
        else if (text[j] === "}") depth--;
        j++;
      }
      const body = text.slice(open + 1, j - 1);
      if (head.startsWith("@media")) {
        const short = /max-height:\s*500px/.test(head) && /landscape/.test(head);
        if (short) walk(body, () => out.short);
      } else if (!head.startsWith("@")) put(bucketFor(), head, body);
      k = j;
    }
  };
  void i;
  void readBlock;
  walk(css, () => out.base);
  return out;
}
const uf = parse(ufCss);
const zrt = parse(zrtCss);

const POS = ["position", "left", "right", "top", "bottom", "width", "height", "z-index"];
// [Urban Front selector, ZRT selector] pairs that must resolve to identical position/size rules.
const PAIRS = [
  [".stick-zone", ".stick-zone"],
  [".aim-zone", ".aim-zone"],
  [".stick-base", ".stick-base"],
  [".aim-base", ".aim-base"],
  [".stick-knob", ".stick-knob"],
  [".touch-btn.fire", ".touch-btn.fire"],
  [".touch-btn.fire-left", ".touch-btn.fire-left"],
  [".touch-btn.jump", ".touch-btn.jump"],
  [".touch-btn.crouch", ".touch-btn.crouch"],
  [".touch-btn.ads", ".touch-btn.ads"],
  [".touch-btn.reload", ".touch-btn.reload"],
  [".touch-btn.grenade", ".touch-btn.grenade"],
  [".aim-cluster", ".aim-cluster"],
];
for (const bucket of ["base", "short"]) {
  for (const [a, b] of PAIRS) {
    const ua = uf[bucket].get(a);
    const zb = zrt[bucket].get(b);
    if (!ua) continue;
    for (const p of POS) {
      if (!ua.has(p)) continue;
      const zv = zb?.get(p);
      if (zv !== ua.get(p)) fail(`${bucket} ${a} { ${p} } Urban Front "${ua.get(p)}" vs ZRT "${zv}"`);
    }
  }
}
// The old workaround must be gone.
if (/right:\s*27%/.test(zrtCss)) fail("the right: 27% aim-ring workaround is still present");

// ---------------------------------------------------------------- rendered comparison (optional)
let browser;
let server;
try {
  const { chromium } = await import("playwright-core");
  try {
    browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  } catch (e) {
    console.log("hud-layout: rendered comparison skipped (" + String(e.message).split("\n")[0] + ")");
  }
  if (browser) {
    server = await createServer({ logLevel: "error", server: { port: 4177, host: "127.0.0.1", strictPort: false, hmr: false } });
    await server.listen();
    const base = `http://127.0.0.1:${server.config.server.port}`;
    // [Urban Front id, ZRT id]
    const IDS = [
      ["stick-zone", "stick-zone"], ["aim-zone", "aim-zone"], ["stick-base", "stick-base"], ["aim-base", "aim-base"],
      ["btn-fire", "btn-fire"], ["btn-fire-left", "btn-fire-left"], ["btn-jump", "btn-jump"], ["btn-crouch", "btn-crouch"],
      ["btn-ads", "btn-ads"], ["btn-reload", "btn-reload"], ["btn-grenade", "btn-nade"],
    ];
    const measure = async (url, ids, size) => {
      const ctx = await browser.newContext({ viewport: size, hasTouch: true, isMobile: true });
      const page = await ctx.newPage();
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#touch", { state: "attached", timeout: 20000 });
      const rects = await page.evaluate((ids) => {
        // Show the HUD without starting a match: only layout is compared.
        for (const id of ["hud", "touch"]) document.getElementById(id)?.classList.remove("hidden");
        const out = {};
        for (const id of ids) {
          const r = document.getElementById(id).getBoundingClientRect();
          out[id] = [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10);
        }
        return out;
      }, ids);
      await ctx.close();
      return rects;
    };
    for (const size of [{ width: 800, height: 360 }, { width: 915, height: 412 }]) {
      const a = await measure(base + "/", IDS.map((x) => x[0]), size);
      const b = await measure(base + "/zrt/", IDS.map((x) => x[1]), size);
      for (const [ia, ib] of IDS) {
        const same = a[ia].every((v, k) => Math.abs(v - b[ib][k]) <= 1);
        if (!same) fail(`${size.width}x${size.height} ${ia}: Urban Front ${a[ia]} vs ZRT ${b[ib]}`);
      }
      // ZRT's extra buttons must not overlap any shared HUD element.
      const ctx = await browser.newContext({ viewport: size, hasTouch: true, isMobile: true });
      const page = await ctx.newPage();
      await page.goto(base + "/zrt/", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#touch", { state: "attached", timeout: 20000 });
      const overlaps = await page.evaluate(() => {
        for (const id of ["hud", "touch", "btn-barricade"]) document.getElementById(id).classList.remove("hidden");
        const btns = [...document.querySelectorAll("#touch .touch-btn")];
        const hits = [];
        for (let i = 0; i < btns.length; i++)
          for (let j = i + 1; j < btns.length; j++) {
            const p = btns[i].getBoundingClientRect();
            const q = btns[j].getBoundingClientRect();
            if (p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom) hits.push(btns[i].id + "/" + btns[j].id);
          }
        return hits;
      });
      if (overlaps.length) fail(`${size.width}x${size.height} overlapping buttons: ${overlaps.join(", ")}`);
      await ctx.close();
    }
  }
} finally {
  await browser?.close();
  await server?.close();
}
if (!failed) console.log("hud-layout ok");
else process.exitCode = 1;
