/**
 * Instanced low-poly people. One shared geometry (torso, head, two legs, two arms as six boxes) and a tiny vertex
 * shader that swings the limbs from a per-instance phase, so a walk cycle costs nothing on the CPU.
 *
 * Three instanced meshes share the geometry: civilians, zombies (arms out, green head) and friendlies
 * (player + squad, rifle-ready pose).
 */
import * as THREE from "three";
import { CIV_SPEED } from "../config";
import { KIND_CIV, KIND_ZOMBIE, type Crowd } from "../sim/crowd";
import type { Sim } from "../sim/sim";

const PART_TORSO = 0;
const PART_HEAD = 1;
const PART_LEG_L = 2;
const PART_LEG_R = 3;
const PART_ARM_L = 4;
const PART_ARM_R = 5;

function personGeometry(): THREE.BufferGeometry {
  const boxes: { c: [number, number, number]; s: [number, number, number]; part: number; color: number }[] = [
    { c: [-0.1, 0.4, 0], s: [0.17, 0.8, 0.2], part: PART_LEG_L, color: 0x33384a },
    { c: [0.1, 0.4, 0], s: [0.17, 0.8, 0.2], part: PART_LEG_R, color: 0x33384a },
    { c: [0, 1.1, 0], s: [0.42, 0.6, 0.24], part: PART_TORSO, color: 0xffffff },
    { c: [-0.28, 1.12, 0], s: [0.13, 0.55, 0.15], part: PART_ARM_L, color: 0xffffff },
    { c: [0.28, 1.12, 0], s: [0.13, 0.55, 0.15], part: PART_ARM_R, color: 0xffffff },
    { c: [0, 1.58, 0], s: [0.23, 0.25, 0.23], part: PART_HEAD, color: 0xe0b48f },
  ];
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const part: number[] = [];
  const idx: number[] = [];
  const faces: [number[], number[][]][] = [
    [[1, 0, 0], [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]]],
    [[-1, 0, 0], [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]]],
    [[0, 1, 0], [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]]],
    [[0, -1, 0], [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]]],
    [[0, 0, 1], [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]],
    [[0, 0, -1], [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]]],
  ];
  const c = new THREE.Color();
  let base = 0;
  for (const b of boxes) {
    c.setHex(b.color);
    for (const [n, vs] of faces) {
      for (const v of vs) {
        pos.push(b.c[0] + (v[0] * b.s[0]) / 2, b.c[1] + (v[1] * b.s[1]) / 2, b.c[2] + (v[2] * b.s[2]) / 2);
        nor.push(n[0], n[1], n[2]);
        col.push(c.r, c.g, c.b);
        part.push(b.part);
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      base += 4;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("aPart", new THREE.Float32BufferAttribute(part, 1));
  g.setIndex(idx);
  return g;
}

/** mode: 0 civilian, 1 zombie, 2 friendly (aiming pose) */
function personMaterial(mode: number): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uMode = { value: mode };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aPart;\nattribute vec2 aAnim;\nuniform float uMode;")
      .replace(
        "#include <begin_vertex>",
        `vec3 transformed = vec3(position);
        float sw = sin(aAnim.x) * aAnim.y;
        if (aPart > 1.5) {
          vec3 pivot = vec3(0.0);
          float ang = 0.0;
          if (aPart < 2.5) { pivot = vec3(-0.1, 0.8, 0.0); ang = sw * 0.85; }
          else if (aPart < 3.5) { pivot = vec3(0.1, 0.8, 0.0); ang = -sw * 0.85; }
          else if (aPart < 4.5) { pivot = vec3(-0.28, 1.38, 0.0); ang = -sw * 0.7; if (uMode > 0.5) ang = (uMode > 1.5 ? -1.35 : -1.45 + sw * 0.1); }
          else { pivot = vec3(0.28, 1.38, 0.0); ang = sw * 0.7; if (uMode > 0.5) ang = (uMode > 1.5 ? -1.5 : -1.45 - sw * 0.1); }
          float cs = cos(ang); float sn = sin(ang);
          vec3 p = transformed - pivot;
          transformed = pivot + vec3(p.x, p.y * cs - p.z * sn, p.y * sn + p.z * cs);
        }`,
      )
      .replace(
        "#include <color_vertex>",
        `vec3 baseCol = color.rgb;
        #ifdef USE_INSTANCING_COLOR
          float tintMask = (aPart < 0.5 || aPart > 3.5) ? 1.0 : 0.0;
          baseCol = mix(baseCol, baseCol * instanceColor.xyz, tintMask);
        #endif
        if (uMode > 0.5 && uMode < 1.5 && aPart > 0.5 && aPart < 1.5) baseCol = vec3(0.45, 0.78, 0.38);
        vColor = vec4(baseCol, 1.0);`,
      );
  };
  return m;
}

const CIV_COLORS = [0xd9534f, 0x4f8ad9, 0xe0b94a, 0x58b368, 0xb36bd1, 0xeeeeee, 0xe08a3c, 0x45b5b0];
const ZOMBIE_COLORS = [0x6c5a4a, 0x55604a, 0x4a4f5c, 0x5e4a4a];
const FRIEND_COLORS = [0x2f6df0, 0x2f9bf0, 0x2fc0f0, 0x6f8bf0, 0x2f50c0];

export class PeopleView {
  readonly group = new THREE.Group();
  private civ: THREE.InstancedMesh;
  private zom: THREE.InstancedMesh;
  private fri: THREE.InstancedMesh;
  private civAnim: THREE.InstancedBufferAttribute;
  private zomAnim: THREE.InstancedBufferAttribute;
  private friAnim: THREE.InstancedBufferAttribute;
  private heliGroup: THREE.Group[] = [];
  private ropes: THREE.Mesh[] = [];
  private tracers: { line: THREE.Line; life: number }[] = [];
  private tracerIdx = 0;
  drawn = 0;

  constructor(capacity: number) {
    const geo = personGeometry();
    const mk = (mode: number, cap: number): [THREE.InstancedMesh, THREE.InstancedBufferAttribute] => {
      const g = geo.clone();
      const anim = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2);
      anim.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute("aAnim", anim);
      const m = new THREE.InstancedMesh(g, personMaterial(mode), cap);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.setColorAt(0, new THREE.Color(0xffffff));
      m.instanceColor!.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.count = 0;
      this.group.add(m);
      return [m, anim];
    };
    [this.civ, this.civAnim] = mk(0, capacity);
    [this.zom, this.zomAnim] = mk(1, capacity);
    [this.fri, this.friAnim] = mk(2, 8);

    // Helicopters (up to 4) and fast ropes.
    for (let i = 0; i < 4; i++) {
      const h = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.2, 6), new THREE.MeshLambertMaterial({ color: 0x2d3640 }));
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.6, 5), new THREE.MeshLambertMaterial({ color: 0x2d3640 }));
      tail.position.set(0, 0.4, -5);
      const rotor = new THREE.Mesh(new THREE.BoxGeometry(11, 0.08, 0.35), new THREE.MeshLambertMaterial({ color: 0x1a1d22 }));
      rotor.position.y = 1.4;
      rotor.name = "rotor";
      h.add(body, tail, rotor);
      h.visible = false;
      this.group.add(h);
      this.heliGroup.push(h);
      const rope = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1, 0.05), new THREE.MeshBasicMaterial({ color: 0xd8d0b8 }));
      rope.visible = false;
      this.group.add(rope);
      this.ropes.push(rope);
    }
    for (let i = 0; i < 10; i++) {
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
      const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xffe9a0, transparent: true }));
      line.visible = false;
      line.frustumCulled = false;
      this.group.add(line);
      this.tracers.push({ line, life: 0 });
    }
  }

  addTracer(from: THREE.Vector3, to: THREE.Vector3): void {
    const t = this.tracers[this.tracerIdx++ % this.tracers.length];
    const pos = t.line.geometry.attributes.position as THREE.BufferAttribute;
    pos.setXYZ(0, from.x, from.y, from.z);
    pos.setXYZ(1, to.x, to.y, to.z);
    pos.needsUpdate = true;
    t.life = 0.07;
    t.line.visible = true;
  }

  private writeInstance(mesh: THREE.InstancedMesh, anim: THREE.InstancedBufferAttribute, n: number, x: number, y: number, z: number, yaw: number, scale: number, phase: number, amp: number, color: THREE.Color): void {
    const a = mesh.instanceMatrix.array as Float32Array;
    const c = Math.cos(yaw) * scale;
    const s = Math.sin(yaw) * scale;
    const o = n * 16;
    a[o] = c; a[o + 1] = 0; a[o + 2] = -s; a[o + 3] = 0;
    a[o + 4] = 0; a[o + 5] = scale; a[o + 6] = 0; a[o + 7] = 0;
    a[o + 8] = s; a[o + 9] = 0; a[o + 10] = c; a[o + 11] = 0;
    a[o + 12] = x; a[o + 13] = y; a[o + 14] = z; a[o + 15] = 1;
    const ca = mesh.instanceColor!.array as Float32Array;
    ca[n * 3] = color.r;
    ca[n * 3 + 1] = color.g;
    ca[n * 3 + 2] = color.b;
    const aa = anim.array as Float32Array;
    aa[n * 2] = phase;
    aa[n * 2 + 1] = amp;
  }

  private col = new THREE.Color();

  update(sim: Sim, camX: number, camZ: number, radius: number, hideSelf: boolean, dt: number): void {
    const c: Crowd = sim.crowd;
    const r2 = radius * radius;
    let nc = 0;
    let nz = 0;
    for (let i = 0; i < c.count; i++) {
      const k = c.kind[i];
      if (k !== KIND_CIV && k !== KIND_ZOMBIE) continue;
      const dx = c.x[i] - camX;
      const dz = c.z[i] - camZ;
      if (dx * dx + dz * dz > r2) continue;
      const scale = 0.94 + ((i * 37) % 13) / 100;
      const amp = Math.min(1, c.speed[i] / (CIV_SPEED * 1.2));
      if (k === KIND_CIV) {
        this.col.setHex(CIV_COLORS[c.tint[i] & 7]);
        this.writeInstance(this.civ, this.civAnim, nc++, c.x[i], c.y[i], c.z[i], c.yaw[i], scale, c.phase[i], amp, this.col);
      } else {
        this.col.setHex(ZOMBIE_COLORS[c.tint[i] & 3]);
        this.writeInstance(this.zom, this.zomAnim, nz++, c.x[i], c.y[i], c.z[i], c.yaw[i], scale, c.phase[i], Math.min(1, c.speed[i] / 4), this.col);
      }
    }
    this.civ.count = nc;
    this.zom.count = nz;
    this.drawn = nc + nz;
    // Friendlies: player first, then bots.
    let nf = 0;
    const p = sim.player;
    if (!hideSelf && p.alive) {
      this.col.setHex(0x3a8f4a);
      this.writeInstance(this.fri, this.friAnim, nf++, p.x, p.y, p.z, p.yaw + Math.PI, 1, p.phase, Math.min(1, p.speed / 4), this.col);
    }
    sim.bots.forEach((b, bi) => {
      if ((!b.alive && !b.roping) || nf >= 8) return;
      this.col.setHex(FRIEND_COLORS[bi % FRIEND_COLORS.length]);
      this.writeInstance(this.fri, this.friAnim, nf++, b.x, b.y, b.z, b.yaw, 1, b.phase, Math.min(1, b.speed / 4), this.col);
    });
    this.fri.count = nf;
    for (const m of [this.civ, this.zom, this.fri]) {
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor!.needsUpdate = true;
    }
    for (const a of [this.civAnim, this.zomAnim, this.friAnim]) a.needsUpdate = true;

    // Helicopters.
    this.heliGroup.forEach((g, i) => {
      const h = sim.helis[i];
      g.visible = !!h;
      this.ropes[i].visible = false;
      if (!h) return;
      g.position.set(h.x, h.y, h.z);
      g.rotation.y = h.yaw;
      const rotor = g.getObjectByName("rotor");
      if (rotor) rotor.rotation.y += dt * 40;
      if (h.stage === "drop") {
        const rope = this.ropes[i];
        rope.visible = true;
        const len = Math.max(0.1, h.y - h.groundY);
        rope.scale.y = len;
        rope.position.set(h.tx, h.groundY + len / 2, h.tz);
      }
    });
    for (const t of this.tracers) {
      if (t.life > 0) {
        t.life -= dt;
        (t.line.material as THREE.LineBasicMaterial).opacity = Math.max(0, t.life / 0.07);
        if (t.life <= 0) t.line.visible = false;
      }
    }
  }
}
