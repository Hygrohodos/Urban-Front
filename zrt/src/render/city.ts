/** Builds the Downtown scene: merged low-poly buildings, streets, props and instanced doors. */
import * as THREE from "three";
import { BARRICADE_HP } from "../config";
import type { Building, MapData, RenderBox } from "../map/types";
import { makeStreetCar } from "../../../src/models";

function windowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const g = c.getContext("2d")!;
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = "#4b5d70";
  g.fillRect(12, 16, 40, 28);
  g.fillStyle = "#6e8296";
  g.fillRect(12, 16, 40, 6);
  g.fillStyle = "#d9d9d9";
  g.fillRect(30, 16, 4, 28);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 2;
  return t;
}

/** Night emissive map for the same 4 m x 3.2 m tiling: warm lit window panes on black. */
function windowGlowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const g = c.getContext("2d")!;
  g.fillStyle = "#000000";
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = "#ffd98a";
  g.fillRect(12, 16, 40, 28);
  g.fillStyle = "#e9b25c";
  g.fillRect(30, 16, 4, 28);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const FACES: { n: [number, number, number]; v: [number, number, number][] }[] = [
  { n: [1, 0, 0], v: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]] },
  { n: [-1, 0, 0], v: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]] },
  { n: [0, 1, 0], v: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]] },
  { n: [0, -1, 0], v: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
  { n: [0, 0, 1], v: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
  { n: [0, 0, -1], v: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]] },
];

/** Merge axis-aligned boxes into one vertex-coloured geometry. `uv` tiles a window texture per 4 m x 3.2 m. */
export function boxesGeometry(boxes: RenderBox[], uv: boolean): THREE.BufferGeometry {
  const n = boxes.length;
  const pos = new Float32Array(n * 72);
  const nor = new Float32Array(n * 72);
  const col = new Float32Array(n * 72);
  const uvs = new Float32Array(n * 48);
  const idx = new Uint32Array(n * 36);
  const c = new THREE.Color();
  let p = 0;
  let u = 0;
  let ii = 0;
  let vBase = 0;
  for (const b of boxes) {
    c.setHex(b.color);
    const sx = b.x1 - b.x0;
    const sy = b.y1 - b.y0;
    const sz = b.z1 - b.z0;
    for (const f of FACES) {
      for (let k = 0; k < 4; k++) {
        const vx = f.v[k][0];
        const vy = f.v[k][1];
        const vz = f.v[k][2];
        pos[p] = b.x0 + vx * sx;
        pos[p + 1] = b.y0 + vy * sy;
        pos[p + 2] = b.z0 + vz * sz;
        nor[p] = f.n[0];
        nor[p + 1] = f.n[1];
        nor[p + 2] = f.n[2];
        col[p] = c.r;
        col[p + 1] = c.g;
        col[p + 2] = c.b;
        p += 3;
        if (uv) {
          const wx = pos[p - 3];
          const wy = pos[p - 2];
          const wz = pos[p - 1];
          if (f.n[1] !== 0) {
            uvs[u++] = 0.01;
            uvs[u++] = 0.01;
          } else {
            uvs[u++] = (f.n[0] !== 0 ? wz : wx) * 0.25;
            uvs[u++] = wy / 3.2;
          }
        } else u += 2;
      }
      idx[ii++] = vBase;
      idx[ii++] = vBase + 1;
      idx[ii++] = vBase + 2;
      idx[ii++] = vBase;
      idx[ii++] = vBase + 2;
      idx[ii++] = vBase + 3;
      vBase += 4;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  if (uv) g.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return g;
}

interface BuildingView {
  b: Building;
  ext: THREE.Mesh | null;
  inner: THREE.Mesh | null;
  cx: number;
  cz: number;
  /** Seconds of power flicker left (0 = steady). */
  flicker: number;
  /** Whether the lit materials are currently applied. */
  lit: boolean;
}

/** How long a building flickers before it stays dark. */
export const FLICKER_S = 0.9;

export class CityView {
  readonly group = new THREE.Group();
  private views: BuildingView[] = [];
  private doorMesh: THREE.InstancedMesh;
  private plankMesh: THREE.InstancedMesh;
  private lastOpen: Float32Array;
  private lastBar: Float32Array;
  private tmp = new THREE.Matrix4();
  private leaf = new THREE.Matrix4();
  private rot = new THREE.Matrix4();
  private zero = new THREE.Matrix4().makeScale(0, 0, 0);
  private extLit!: THREE.MeshLambertMaterial;
  private extDark!: THREE.MeshLambertMaterial;
  private innerLit!: THREE.MeshLambertMaterial;
  private innerDark!: THREE.MeshLambertMaterial;
  private night = false;
  private flickerClock = 0;

  /** Night: every building's windows and interior are lit. Day: all plain. */
  setNight(night: boolean): void {
    this.night = night;
    for (const v of this.views) {
      v.flicker = 0;
      this.applyLit(v, night);
    }
  }

  private applyLit(v: BuildingView, lit: boolean): void {
    v.lit = lit;
    if (v.ext) v.ext.material = lit ? this.extLit : this.extDark;
    if (v.inner) v.inner.material = lit ? this.innerLit : this.innerDark;
  }

  /** Whether building `id` currently shows lit windows/interior (false while dark or in a flicker's off beat). */
  isLit(id: number): boolean {
    return this.views[id]?.lit ?? false;
  }

  /** The building loses power: a short flicker, then dark for the rest of the mission. */
  powerOut(id: number): void {
    const v = this.views[id];
    if (!v) return;
    if (!this.night) {
      this.applyLit(v, false);
      return;
    }
    v.flicker = FLICKER_S;
  }

  /** Advance power flicker animations. `out[id]` = the sim's powerOut flags. */
  updateLights(dt: number, out: boolean[]): void {
    this.flickerClock += dt;
    for (const v of this.views) {
      if (!this.night) continue;
      if (v.flicker > 0) {
        v.flicker = Math.max(0, v.flicker - dt);
        // Irregular on/off beats, then off for good.
        const on = v.flicker > 0 && Math.sin(this.flickerClock * 47 + v.b.id) + Math.sin(this.flickerClock * 19) > -0.2;
        if (on !== v.lit) this.applyLit(v, on);
      } else if (out[v.b.id] && v.lit) this.applyLit(v, false);
      else if (!out[v.b.id] && !v.lit) this.applyLit(v, true);
    }
  }

  constructor(private readonly map: MapData) {
    const g = this.group;
    // Ground and street surfaces.
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.MeshLambertMaterial({ color: 0x40454b }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.04;
    g.add(ground);
    const blockBoxes: RenderBox[] = [];
    for (const bl of map.blocks) {
      const color = bl.kind === "park" ? 0x4f7d3e : bl.kind === "plaza" ? 0xbab5a6 : 0x8f8f89;
      blockBoxes.push({ x0: bl.x0 - 2, x1: bl.x1 + 2, z0: bl.z0 - 2, z1: bl.z1 + 2, y0: -0.05, y1: 0.0, color: bl.kind === "buildings" ? 0x8f8f89 : color });
      if (bl.kind !== "buildings") blockBoxes.push({ x0: bl.x0, x1: bl.x1, z0: bl.z0, z1: bl.z1, y0: -0.05, y1: 0.02, color });
    }
    g.add(new THREE.Mesh(boxesGeometry(blockBoxes, false), new THREE.MeshLambertMaterial({ vertexColors: true })));
    // Lane markings.
    const dashes: RenderBox[] = [];
    for (const sc of map.streetCenters) {
      for (let t = -196; t < 196; t += 8) {
        dashes.push({ x0: t, x1: t + 3.5, z0: sc - 0.1, z1: sc + 0.1, y0: 0.0, y1: 0.03, color: 0xe5d27a });
        dashes.push({ x0: sc - 0.1, x1: sc + 0.1, z0: t, z1: t + 3.5, y0: 0.0, y1: 0.03, color: 0xe5d27a });
      }
    }
    g.add(new THREE.Mesh(boxesGeometry(dashes, false), new THREE.MeshLambertMaterial({ vertexColors: true })));

    // Trees and benches.
    const trunk: RenderBox[] = [];
    for (const t of map.trees) {
      trunk.push({ x0: t.x - 0.25, x1: t.x + 0.25, z0: t.z - 0.25, z1: t.z + 0.25, y0: 0, y1: 2.2, color: 0x6b4a2f });
      trunk.push({ x0: t.x - 1.6, x1: t.x + 1.6, z0: t.z - 1.6, z1: t.z + 1.6, y0: 2.2, y1: 4.8, color: 0x3f7a35 });
      trunk.push({ x0: t.x - 0.9, x1: t.x + 0.9, z0: t.z - 0.9, z1: t.z + 0.9, y0: 4.8, y1: 5.8, color: 0x4a8a3c });
    }
    for (const p of map.props) {
      trunk.push({ x0: p.x - p.w / 2, x1: p.x + p.w / 2, z0: p.z - p.d / 2, z1: p.z + p.d / 2, y0: 0, y1: p.h, color: p.color });
    }
    g.add(new THREE.Mesh(boxesGeometry(trunk, false), new THREE.MeshLambertMaterial({ vertexColors: true })));

    // Buildings.
    const winTex = windowTexture();
    const extMat = new THREE.MeshLambertMaterial({ vertexColors: true, map: winTex });
    const plainMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.extDark = extMat;
    this.innerDark = plainMat;
    // Night "lit" variants: lit windows via an emissive map, and a baked warm glow on the interior (no real lights per room).
    this.extLit = new THREE.MeshLambertMaterial({ vertexColors: true, map: winTex, emissive: 0xffffff, emissiveMap: windowGlowTexture(), emissiveIntensity: 0.95 });
    this.innerLit = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x6a5836, emissiveIntensity: 1 });
    for (const b of map.buildings) {
      const bg = new THREE.Group();
      let ext: THREE.Mesh | null = null;
      if (b.render.ext.length) {
        ext = new THREE.Mesh(boxesGeometry(b.render.ext, true), extMat);
        bg.add(ext);
      }
      if (b.render.plain.length) bg.add(new THREE.Mesh(boxesGeometry(b.render.plain, false), plainMat));
      let inner: THREE.Mesh | null = null;
      if (b.render.inner.length) {
        inner = new THREE.Mesh(boxesGeometry(b.render.inner, false), plainMat);
        bg.add(inner);
      }
      g.add(bg);
      this.views.push({ b, ext, inner, cx: (b.x0 + b.x1) / 2, cz: (b.z0 + b.z1) / 2, flicker: 0, lit: false });
    }

    // Doors (instanced) and barricade planks.
    const nd = map.doors.length;
    const doorGeo = new THREE.BoxGeometry(1, 1, 1);
    this.doorMesh = new THREE.InstancedMesh(doorGeo, new THREE.MeshLambertMaterial({ color: 0x7a5233 }), nd);
    this.doorMesh.frustumCulled = false;
    this.plankMesh = new THREE.InstancedMesh(doorGeo, new THREE.MeshLambertMaterial({ color: 0xb08a54 }), nd * 3);
    this.plankMesh.frustumCulled = false;
    this.lastOpen = new Float32Array(nd).fill(-1);
    this.lastBar = new Float32Array(nd).fill(-1);
    g.add(this.doorMesh, this.plankMesh);

    // Cars: Urban Front's makeStreetCar model (same placement, collider and colours as before).
    // The model's long axis is along +z, so rotating by yaw points it along (sin yaw, cos yaw).
    map.cars.forEach((c, i) => {
      const car = makeStreetCar(i % 7 === 3 ? "van" : "sedan", c.color, true).intact;
      car.position.set(c.x, 0, c.z);
      car.rotation.y = c.yaw;
      car.name = "street-car";
      g.add(car);
    });
    this.updateDoors(true);
  }

  private doorMatrix(i: number): void {
    const d = this.map.doors[i];
    const open = d.openT * (Math.PI / 2) * 0.95;
    const h = d.front ? 2.4 : 2.3;
    if (d.axis === 0) {
      this.rot.makeRotationY(-open);
      this.rot.setPosition(d.x - d.w / 2, d.y, d.z);
    } else {
      this.rot.makeRotationY(-Math.PI / 2 - open);
      this.rot.setPosition(d.x, d.y, d.z - d.w / 2);
    }
    this.leaf.makeScale(d.w - 0.04, h, 0.07);
    this.leaf.setPosition(d.w / 2, h / 2, 0);
    this.tmp.multiplyMatrices(this.rot, this.leaf);
    this.doorMesh.setMatrixAt(i, this.tmp);
  }

  /** Sync door leaves and barricade planks to the sim. Only touches doors whose state changed. */
  updateDoors(force = false): void {
    const doors = this.map.doors;
    let doorDirty = false;
    let plankDirty = false;
    for (let i = 0; i < doors.length; i++) {
      const d = doors[i];
      if (force || d.openT !== this.lastOpen[i]) {
        this.lastOpen[i] = d.openT;
        this.doorMatrix(i);
        doorDirty = true;
      }
      const bar = d.barricadeHp > 0 ? 1 : d.barricadeProgress;
      // Damage stage 0-3 (cracked planks): a barricade under attack snaps and sags as its HP drops.
      const dmg = d.barricadeHp > 0 ? Math.min(3, Math.floor((1 - d.barricadeHp / BARRICADE_HP) * 4)) : 0;
      const key = bar + dmg * 10;
      if (force || key !== this.lastBar[i]) {
        this.lastBar[i] = key;
        const planks = bar >= 1 ? 3 : Math.ceil(bar * 3 - 1e-6);
        for (let k = 0; k < 3; k++) {
          if (k < planks) {
            const broken = dmg > k; // planks snap from the top down
            const w = (d.w + 0.5) * (broken ? 0.55 : 1);
            const sag = broken ? -0.12 * dmg : 0;
            const off = broken ? (k % 2 ? 0.35 : -0.35) : 0;
            this.leaf.makeScale(d.axis === 0 ? w : 0.14, 0.22, d.axis === 0 ? 0.14 : w);
            this.leaf.setPosition(d.x + (d.axis === 0 ? off : 0), d.y + 0.55 + k * 0.6 + sag, d.z + (d.axis === 0 ? 0.12 : off));
            this.plankMesh.setMatrixAt(i * 3 + k, this.leaf);
          } else this.plankMesh.setMatrixAt(i * 3 + k, this.zero);
        }
        plankDirty = true;
      }
    }
    if (doorDirty) this.doorMesh.instanceMatrix.needsUpdate = true;
    if (plankDirty) this.plankMesh.instanceMatrix.needsUpdate = true;
  }

  /** Show interiors only near the player (and always for the building the player stands in). */
  updateDetail(px: number, pz: number, radius: number): void {
    for (const v of this.views) {
      if (!v.inner) continue;
      const inside = px >= v.b.x0 - 1 && px <= v.b.x1 + 1 && pz >= v.b.z0 - 1 && pz <= v.b.z1 + 1;
      const near = Math.hypot(v.cx - px, v.cz - pz) < radius + v.b.size * 0.5;
      v.inner.visible = inside || near;
    }
  }
}
