// Map projection check: canvas x = -worldX, canvas y = -worldZ (true top-down, Blue HQ at the bottom).
// Forward is (sin yaw, cos yaw). The up-pointing arrow (0,-1) rotated clockwise by -yaw must match it.
const tip = (yaw) => {
  const a = -yaw;
  return [Math.sin(a), -Math.cos(a)];
};
const proj = (x, z) => [-x, -z];
const near = (a, b) => Math.abs(a - b) < 1e-9;
let fail = 0;
for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2, 0.7]) {
  const f = proj(Math.sin(yaw), Math.cos(yaw));
  const t = tip(yaw);
  if (!near(f[0], t[0]) || !near(f[1], t[1])) {
    console.error("arrow mismatch at yaw", yaw, f, t);
    fail++;
  }
}
// yaw 0 faces +z = up on the map; turning left (yaw +90deg) must point left (canvas -x).
if (!(tip(Math.PI / 2)[0] < -0.99)) {
  console.error("left turn should point left");
  fail++;
}
if (!(tip(-Math.PI / 2)[0] > 0.99)) {
  console.error("right turn should point right");
  fail++;
}
// World +x is to the left when facing +z, so it must project to canvas-left.
if (!(proj(1, 0)[0] < 0)) {
  console.error("world +x must be canvas-left");
  fail++;
}
if (fail) process.exit(1);
console.log("mapproj ok");
