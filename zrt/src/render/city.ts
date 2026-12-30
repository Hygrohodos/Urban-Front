/** Builds the Downtown scene: merged low-poly buildings, streets, props and instanced doors. */
import * as THREE from "three";
import type { Building, MapData, RenderBox } from "../map/types";
import { CAR_L, CAR_W } from "../map/cars";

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
  inner: THREE.Mesh | null;
  cx: number;
  cz: number;
}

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
    for (const b of map.buildings) {
      const bg = new THREE.Group();
      if (b.render.ext.length) bg.add(new THREE.Mesh(boxesGeometry(b.render.ext, true), extMat));
      if (b.render.plain.length) bg.add(new THREE.Mesh(boxesGeometry(b.render.plain, false), plainMat));
      let inner: THREE.Mesh | null = null;
      if (b.render.inner.length) {
        inner = new THREE.Mesh(boxesGeometry(b.render.inner, false), plainMat);
        bg.add(inner);
      }
      g.add(bg);
      this.views.push({ b, inner, cx: (b.x0 + b.x1) / 2, cz: (b.z0 + b.z1) / 2 });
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

    // Cars: two instanced boxes (body + cabin) with per-instance colour; 2 draw calls for the whole street.
    const nc = map.cars.length;
    if (nc > 0) {
      const body = new THREE.InstancedMesh(doorGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), nc);
      const cabin = new THREE.InstancedMesh(doorGeo, new THREE.MeshLambertMaterial({ color: 0x9fb4c4 }), nc);
      const m = new THREE.Matrix4();
      const r = new THREE.Matrix4();
      const sc = new THREE.Matrix4();
      const col = new THREE.Color();
      map.cars.forEach((c, i) => {
        r.makeRotationY(c.yaw);
        sc.makeScale(CAR_W, 0.8, CAR_L);
        m.multiplyMatrices(r, sc);
        m.setPosition(c.x, 0.4, c.z);
        body.setMatrixAt(i, m);
        body.setColorAt(i, col.setHex(c.color));
        sc.makeScale(CAR_W - 0.1, 0.6, CAR_L * 0.5);
        m.multiplyMatrices(r, sc);
        m.setPosition(c.x, 1.1, c.z);
        cabin.setMatrixAt(i, m);
      });
      body.frustumCulled = false;
      cabin.frustumCulled = false;
      g.add(body, cabin);
    }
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
      if (force || bar !== this.lastBar[i]) {
        this.lastBar[i] = bar;
        const planks = bar >= 1 ? 3 : Math.ceil(bar * 3 - 1e-6);
        for (let k = 0; k < 3; k++) {
          if (k < planks) {
            const w = d.w + 0.5;
            this.leaf.makeScale(d.axis === 0 ? w : 0.14, 0.22, d.axis === 0 ? 0.14 : w);
            this.leaf.setPosition(d.x, d.y + 0.55 + k * 0.6, d.z + (d.axis === 0 ? 0.12 : 0));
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
