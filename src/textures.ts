import * as THREE from "three";

/**
 * Procedural weathered-urban textures. Every texture is a small tiled canvas (128-256 px) that is generated once
 * and cached, so there are no image files and the bundle barely grows. Materials multiply the texture by their
 * vertex/material colour, so each map keeps its existing palette and just gains grime and detail.
 * In headless (node) runs there is no `document`, so every lookup returns null and materials stay flat.
 */
export type TexKind = "asphalt" | "concrete" | "brick" | "panel" | "corrugated" | "steel" | "sandbag" | "wood" | "grass" | "dirt" | "rust";

/** World metres covered by one texture tile. */
export const TEX_TILE: Record<TexKind, number> = {
  asphalt: 8,
  concrete: 4,
  brick: 3,
  panel: 4,
  corrugated: 3,
  steel: 3,
  sandbag: 1.6,
  wood: 1.6,
  grass: 5,
  dirt: 5,
  rust: 2.4,
};

const SIZE: Record<TexKind, number> = {
  asphalt: 256,
  concrete: 256,
  brick: 128,
  panel: 128,
  corrugated: 128,
  steel: 128,
  sandbag: 128,
  wood: 128,
  grass: 256,
  dirt: 256,
  rust: 128,
};

const cache = new Map<TexKind, THREE.CanvasTexture | null>();
const canvases = new Map<TexKind, HTMLCanvasElement>();
const pbrCache = new Map<TexKind, { normal: THREE.CanvasTexture; rough: THREE.CanvasTexture } | null>();

/** When true, batched boxes and ground planes use MeshStandardMaterial with generated normal/roughness maps. */
let pbrOn = false;
export function setPbr(on: boolean): void {
  pbrOn = on;
}
export function pbrEnabled(): boolean {
  return pbrOn && typeof document !== "undefined";
}

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

type Ctx = CanvasRenderingContext2D;

function speckle(c: Ctx, n: number, size: number, r: () => number, dark: number, light: number): void {
  for (let i = 0; i < n; i++) {
    const v = r();
    c.fillStyle = v < 0.5 ? `rgba(0,0,0,${r() * dark})` : `rgba(255,255,255,${r() * light})`;
    c.fillRect(r() * size, r() * size, 1 + r() * 1.6, 1 + r() * 1.6);
  }
}

function grime(c: Ctx, size: number, r: () => number, count: number, alpha: number): void {
  for (let i = 0; i < count; i++) {
    const x = r() * size;
    const y = r() * size;
    const rad = size * (0.08 + r() * 0.18);
    const g = c.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, `rgba(20,16,10,${alpha})`);
    g.addColorStop(1, "rgba(20,16,10,0)");
    c.fillStyle = g;
    c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
}

function paintTexture(kind: TexKind, c: Ctx, s: number): void {
  const r = rng(kind.length * 7919 + s);
  switch (kind) {
    case "asphalt": {
      c.fillStyle = "#b8bcc2";
      c.fillRect(0, 0, s, s);
      speckle(c, 2600, s, r, 0.55, 0.3);
      grime(c, s, r, 9, 0.16);
      // Hairline cracks.
      c.strokeStyle = "rgba(10,10,12,0.35)";
      c.lineWidth = 1;
      for (let i = 0; i < 3; i++) {
        c.beginPath();
        let x = r() * s;
        let y = r() * s;
        c.moveTo(x, y);
        for (let k = 0; k < 6; k++) {
          x += (r() - 0.5) * 40;
          y += (r() - 0.2) * 30;
          c.lineTo(x, y);
        }
        c.stroke();
      }
      break;
    }
    case "grass": {
      c.fillStyle = "#b9c6a4";
      c.fillRect(0, 0, s, s);
      speckle(c, 3600, s, r, 0.4, 0.3);
      for (let i = 0; i < 900; i++) {
        c.strokeStyle = `rgba(${r() < 0.5 ? "40,70,24" : "190,210,150"},${0.1 + r() * 0.18})`;
        c.lineWidth = 1;
        const x = r() * s;
        const y = r() * s;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x + (r() - 0.5) * 4, y - 3 - r() * 5);
        c.stroke();
      }
      grime(c, s, r, 8, 0.1);
      break;
    }
    case "dirt": {
      c.fillStyle = "#c2b49c";
      c.fillRect(0, 0, s, s);
      speckle(c, 4200, s, r, 0.5, 0.4);
      for (let i = 0; i < 260; i++) {
        const g = 90 + r() * 110;
        c.fillStyle = `rgba(${g},${g * 0.95},${g * 0.85},${0.25 + r() * 0.3})`;
        c.beginPath();
        c.arc(r() * s, r() * s, 0.8 + r() * 1.8, 0, Math.PI * 2);
        c.fill();
      }
      grime(c, s, r, 9, 0.14);
      break;
    }
    case "rust": {
      c.fillStyle = "#c7b8a8";
      c.fillRect(0, 0, s, s);
      for (let x = 0; x < s; x += s / 16) {
        c.fillStyle = "rgba(0,0,0,0.16)";
        c.fillRect(x, 0, 2, s);
        c.fillStyle = "rgba(255,255,255,0.1)";
        c.fillRect(x + 3, 0, 2, s);
      }
      for (let i = 0; i < 28; i++) {
        const x = r() * s;
        const y = r() * s;
        const rad = 4 + r() * 16;
        const g = c.createRadialGradient(x, y, 0, x, y, rad);
        g.addColorStop(0, "rgba(140,64,22,0.55)");
        g.addColorStop(1, "rgba(140,64,22,0)");
        c.fillStyle = g;
        c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
      }
      for (let i = 0; i < 14; i++) {
        c.fillStyle = `rgba(90,40,14,${0.2 + r() * 0.25})`;
        c.fillRect(r() * s, r() * s, 1 + r() * 2, 6 + r() * 26);
      }
      speckle(c, 900, s, r, 0.4, 0.2);
      break;
    }
    case "concrete": {
      c.fillStyle = "#cfcac0";
      c.fillRect(0, 0, s, s);
      speckle(c, 1800, s, r, 0.35, 0.3);
      grime(c, s, r, 7, 0.12);
      // Slab joints.
      c.strokeStyle = "rgba(30,28,24,0.55)";
      c.lineWidth = 2;
      c.strokeRect(0, 0, s, s);
      c.beginPath();
      c.moveTo(s / 2, 0);
      c.lineTo(s / 2, s);
      c.moveTo(0, s / 2);
      c.lineTo(s, s / 2);
      c.stroke();
      break;
    }
    case "brick": {
      c.fillStyle = "#4a3a32";
      c.fillRect(0, 0, s, s);
      const bh = s / 12;
      const bw = s / 5;
      for (let row = 0; row < 12; row++) {
        const off = row % 2 ? bw / 2 : 0;
        for (let col = -1; col < 6; col++) {
          const shade = 190 + r() * 60;
          c.fillStyle = `rgb(${shade},${shade * 0.78},${shade * 0.68})`;
          c.fillRect(col * bw + off + 1, row * bh + 1, bw - 2, bh - 2);
        }
      }
      speckle(c, 700, s, r, 0.4, 0.15);
      grime(c, s, r, 5, 0.2);
      break;
    }
    case "panel": {
      c.fillStyle = "#c9ccce";
      c.fillRect(0, 0, s, s);
      speckle(c, 700, s, r, 0.3, 0.2);
      c.strokeStyle = "rgba(20,24,28,0.5)";
      c.lineWidth = 2;
      c.strokeRect(1, 1, s - 2, s - 2);
      c.beginPath();
      c.moveTo(s / 2, 0);
      c.lineTo(s / 2, s);
      c.stroke();
      // Rain streaks under the joints.
      for (let i = 0; i < 10; i++) {
        c.fillStyle = `rgba(20,20,20,${0.05 + r() * 0.08})`;
        c.fillRect(r() * s, 0, 1 + r() * 2, s * (0.3 + r() * 0.7));
      }
      break;
    }
    case "corrugated": {
      for (let x = 0; x < s; x += 8) {
        const g = c.createLinearGradient(x, 0, x + 8, 0);
        g.addColorStop(0, "#9aa0a6");
        g.addColorStop(0.5, "#e0e4e8");
        g.addColorStop(1, "#8a9096");
        c.fillStyle = g;
        c.fillRect(x, 0, 8, s);
      }
      grime(c, s, r, 6, 0.18);
      speckle(c, 400, s, r, 0.3, 0.1);
      break;
    }
    case "steel": {
      // Ribbed shipping-container / rail-car panelling.
      for (let x = 0; x < s; x += 16) {
        const g = c.createLinearGradient(x, 0, x + 16, 0);
        g.addColorStop(0, "#a8a8a8");
        g.addColorStop(0.45, "#f0f0f0");
        g.addColorStop(0.55, "#d8d8d8");
        g.addColorStop(1, "#8c8c8c");
        c.fillStyle = g;
        c.fillRect(x, 0, 16, s);
      }
      c.fillStyle = "rgba(0,0,0,0.35)";
      c.fillRect(0, 0, s, 4);
      c.fillRect(0, s - 4, s, 4);
      grime(c, s, r, 8, 0.2);
      // Rust blooms.
      for (let i = 0; i < 6; i++) {
        c.fillStyle = `rgba(120,60,20,${0.1 + r() * 0.15})`;
        c.fillRect(r() * s, r() * s, 3 + r() * 10, 2 + r() * 6);
      }
      speckle(c, 500, s, r, 0.3, 0.1);
      break;
    }
    case "sandbag": {
      c.fillStyle = "#6a5c42";
      c.fillRect(0, 0, s, s);
      const bh = s / 6;
      const bw = s / 3;
      for (let row = 0; row < 6; row++) {
        const off = row % 2 ? bw / 2 : 0;
        for (let col = -1; col < 4; col++) {
          const x = col * bw + off + 2;
          const y = row * bh + 2;
          const g = c.createLinearGradient(x, y, x, y + bh);
          const v = 200 + r() * 40;
          g.addColorStop(0, `rgb(${v},${v * 0.9},${v * 0.7})`);
          g.addColorStop(1, `rgb(${v * 0.62},${v * 0.55},${v * 0.42})`);
          c.fillStyle = g;
          c.beginPath();
          c.roundRect(x, y, bw - 4, bh - 4, 6);
          c.fill();
          // Woven cross-hatch.
          c.strokeStyle = "rgba(60,48,28,0.22)";
          c.lineWidth = 1;
          for (let k = 4; k < bw - 4; k += 5) {
            c.beginPath();
            c.moveTo(x + k, y + 2);
            c.lineTo(x + k - 3, y + bh - 6);
            c.stroke();
          }
        }
      }
      break;
    }
    case "wood": {
      c.fillStyle = "#b09070";
      c.fillRect(0, 0, s, s);
      const plank = s / 4;
      for (let i = 0; i < 4; i++) {
        c.fillStyle = `rgba(${r() < 0.5 ? "0,0,0" : "255,255,255"},${0.06 + r() * 0.1})`;
        c.fillRect(0, i * plank, s, plank);
        c.fillStyle = "rgba(30,20,10,0.55)";
        c.fillRect(0, i * plank, s, 2);
        for (let g = 0; g < 14; g++) {
          c.fillStyle = `rgba(40,26,12,${0.1 + r() * 0.15})`;
          c.fillRect(r() * s, i * plank + 3 + r() * (plank - 6), 12 + r() * 40, 1);
        }
      }
      // Corner bracing.
      c.strokeStyle = "rgba(30,20,10,0.5)";
      c.lineWidth = 3;
      c.strokeRect(2, 2, s - 4, s - 4);
      break;
    }
  }
}

/** Cached tiled texture, or null when there is no DOM (headless tests). */
export function getTexture(kind: TexKind): THREE.CanvasTexture | null {
  if (cache.has(kind)) return cache.get(kind) ?? null;
  if (typeof document === "undefined") {
    cache.set(kind, null);
    return null;
  }
  const size = SIZE[kind];
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    cache.set(kind, null);
    return null;
  }
  paintTexture(kind, ctx, size);
  canvases.set(kind, canvas);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 2;
  cache.set(kind, tex);
  return tex;
}

const ROUGH_BASE: Record<TexKind, number> = {
  asphalt: 0.95,
  concrete: 0.9,
  brick: 0.88,
  panel: 0.8,
  corrugated: 0.55,
  steel: 0.5,
  sandbag: 1,
  wood: 0.82,
  grass: 1,
  dirt: 0.97,
  rust: 0.7,
};

/** Normal + roughness maps derived from the colour canvas (luminance as height), cached per kind. */
export function getPbrMaps(kind: TexKind): { normal: THREE.CanvasTexture; rough: THREE.CanvasTexture } | null {
  if (pbrCache.has(kind)) return pbrCache.get(kind) ?? null;
  getTexture(kind);
  const src = canvases.get(kind);
  const sctx = src?.getContext("2d");
  if (!src || !sctx) {
    pbrCache.set(kind, null);
    return null;
  }
  const n = src.width;
  const data = sctx.getImageData(0, 0, n, n).data;
  const h = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) h[i] = (data[i * 4] * 0.3 + data[i * 4 + 1] * 0.59 + data[i * 4 + 2] * 0.11) / 255;
  const nc = document.createElement("canvas");
  nc.width = nc.height = n;
  const rc = document.createElement("canvas");
  rc.width = rc.height = n;
  const nctx = nc.getContext("2d")!;
  const rctx = rc.getContext("2d")!;
  const nimg = nctx.createImageData(n, n);
  const rimg = rctx.createImageData(n, n);
  const at = (x: number, y: number) => h[((y + n) % n) * n + ((x + n) % n)];
  const strength = 2.6;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * n + x) * 4;
      nimg.data[i] = ((-dx / len) * 0.5 + 0.5) * 255;
      nimg.data[i + 1] = ((dy / len) * 0.5 + 0.5) * 255;
      nimg.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      nimg.data[i + 3] = 255;
      // Grimier (darker) texels are rougher; lighter ones a touch smoother.
      const r = Math.max(0.3, Math.min(1, ROUGH_BASE[kind] + (0.5 - at(x, y)) * 0.3));
      rimg.data[i] = rimg.data[i + 1] = rimg.data[i + 2] = r * 255;
      rimg.data[i + 3] = 255;
    }
  }
  nctx.putImageData(nimg, 0, 0);
  rctx.putImageData(rimg, 0, 0);
  const make = (c: HTMLCanvasElement) => {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  };
  const out = { normal: make(nc), rough: make(rc) };
  pbrCache.set(kind, out);
  return out;
}

/** Surface material for a texture kind: PBR when enabled, flat Lambert otherwise. */
export function surfaceMaterial(kind: TexKind | null, color: number, emissive = 0, emissiveIntensity = 0): THREE.Material {
  const map = kind ? getTexture(kind) : null;
  if (pbrEnabled()) {
    const maps = kind ? getPbrMaps(kind) : null;
    const mat = new THREE.MeshStandardMaterial({
      color,
      map,
      emissive,
      emissiveIntensity,
      roughness: kind ? 1 : 0.85,
      metalness: kind === "steel" || kind === "corrugated" ? 0.35 : 0,
    });
    if (maps) {
      mat.normalMap = maps.normal;
      mat.normalScale.set(0.8, 0.8);
      mat.roughnessMap = maps.rough;
    }
    return mat;
  }
  return new THREE.MeshLambertMaterial({ color, map, emissive, emissiveIntensity });
}

/** Scales the UVs of a box so one texture tile covers `TEX_TILE[kind]` world metres on every face. */
export function tileBoxUVs(geo: THREE.BoxGeometry, w: number, h: number, d: number, kind: TexKind): void {
  const uv = geo.attributes.uv;
  const t = TEX_TILE[kind];
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z; four vertices each.
  const dims: Array<[number, number]> = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, uv.getX(i) * (dims[f][0] / t), uv.getY(i) * (dims[f][1] / t));
    }
  }
  uv.needsUpdate = true;
}

/** Flat ground/road plane lying in XZ whose texture tiles in world metres. */
export function texturedPlane(w: number, d: number, color: number, kind: TexKind): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(w, d);
  const t = TEX_TILE[kind];
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (w / t), uv.getY(i) * (d / t));
  const mesh = new THREE.Mesh(geo, surfaceMaterial(kind, color));
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  return mesh;
}

/** Picks a texture for a batched box from its size and colour. Returns null for trim, glass and lamps. */
export function classifyBox(w: number, h: number, d: number, color: number, emissive: number): TexKind | null {
  if (emissive) return null;
  const r = (color >> 16) & 255;
  const g = (color >> 8) & 255;
  const b = color & 255;
  const lum = (r + g + b) / 3;
  if (color === 0xb7a27a) return "sandbag";
  if (color === 0x6b5a3e) return "wood";
  const big = Math.max(w, d);
  // Green slabs read as lawn, tan ones as bare dirt, rust-orange metal boxes as weathered paint.
  if (h <= 0.3 && Math.min(w, d) >= 2.5 && g > r + 8 && g > b + 8) return "grass";
  if (h <= 0.3 && Math.min(w, d) >= 2.5 && r > b + 24 && r > g && lum > 90) return "dirt";
  if (h >= 1 && big < 3.5 && r > g + 28 && g >= b && r > 110) return "rust";
  // Flat slabs: dark ones read as tarmac, lighter ones as pavement.
  if (h <= 0.3 && Math.min(w, d) >= 2.5) return lum < 90 ? "asphalt" : "concrete";
  // Tall walls and building shells.
  if (h >= 2.4 && big >= 3.5 && lum > 55) {
    if (r > b + 12 && r > 85) return "brick";
    return h >= 6 ? "panel" : "concrete";
  }
  if (h >= 2.2 && big >= 5 && lum > 55) return "corrugated";
  return null;
}
