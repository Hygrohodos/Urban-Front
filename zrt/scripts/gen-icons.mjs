// Generates ZRT's PNG app icons into public/zrt/ (no dependencies). Run: node zrt/scripts/gen-icons.mjs
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";

function crc32(buf) {
  let c;
  let crc = ~0;
  for (let i = 0; i < buf.length; i++) {
    c = (crc ^ buf[i]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return ~crc >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b] = pixel((x / size) * 64, (y / size) * 64);
      const o = y * stride + 1 + x * 4;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
// Same artwork as favicon.svg: a green containment ring with crosshair ticks and a red dot, on near-black.
// Shrunk toward the centre so it stays inside the maskable safe zone.
function art(x, y) {
  const k = 0.8;
  const u = (x - 32) / k;
  const v = (y - 32) / k;
  const r = Math.hypot(u, v);
  if (r < 6) return [226, 75, 75];
  if (r > 17 && r < 23) return [93, 206, 160];
  if (r >= 23 && r < 29 && (Math.abs(u) < 2 || Math.abs(v) < 2)) return [93, 206, 160];
  if (r <= 17 && r >= 6 && (Math.abs(u) < 1.2 || Math.abs(v) < 1.2)) return [60, 120, 95];
  return [11, 20, 15];
}
const dir = new URL("../../public/zrt/", import.meta.url);
mkdirSync(dir, { recursive: true });
for (const [name, size] of [["icon-192.png", 192], ["icon-512.png", 512], ["apple-touch-icon.png", 180]]) {
  writeFileSync(new URL(name, dir), png(size, art));
}
