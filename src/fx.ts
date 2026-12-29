import * as THREE from "three";

/** Pooled particles and decals, all drawn from code (no image files). */
class Pool {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private col: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private n: number;
  private gravity: number;
  private drag: number;
  private next = 0;

  constructor(n: number, size: number, additive: boolean, opacity: number, gravity: number, drag: number) {
    this.n = n;
    this.gravity = gravity;
    this.drag = drag;
    this.pos = new Float32Array(n * 3).fill(-9999);
    this.col = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(this.col, 3));
    const mat = new THREE.PointsMaterial({
      size,
      vertexColors: true,
      transparent: true,
      opacity,
      depthWrite: false,
      sizeAttenuation: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: number, life: number): void {
    const i = this.next;
    this.next = (this.next + 1) % this.n;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    const c = new THREE.Color(color);
    this.col[i * 3] = c.r;
    this.col[i * 3 + 1] = c.g;
    this.col[i * 3 + 2] = c.b;
    this.life[i] = life;
  }

  update(dt: number): void {
    const k = Math.max(0, 1 - this.drag * dt);
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.pos[i * 3 + 1] = -9999;
        continue;
      }
      this.vel[i * 3 + 1] -= this.gravity * dt;
      this.vel[i * 3] *= k;
      this.vel[i * 3 + 1] *= k;
      this.vel[i * 3 + 2] *= k;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.pos[i * 3 + 1] < 0.02 && this.gravity > 0) {
        this.pos[i * 3 + 1] = 0.02;
        this.vel[i * 3 + 1] *= -0.3;
      }
      // Fade towards black (additive sparks vanish; smoke and debris darken).
      const f = 1 - 2.2 * dt;
      this.col[i * 3] *= f;
      this.col[i * 3 + 1] *= f;
      this.col[i * 3 + 2] *= f;
    }
    (this.points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.points.geometry.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }

  clear(): void {
    this.life.fill(0);
    for (let i = 0; i < this.n; i++) this.pos[i * 3 + 1] = -9999;
  }

  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}

export class Fx {
  readonly group = new THREE.Group();
  private sparks: Pool;
  private dust: Pool;
  private debris: Pool;
  private holes: THREE.Mesh[] = [];
  private scorches: THREE.Mesh[] = [];
  private holeNext = 0;
  private scorchNext = 0;
  private holeGeo = new THREE.CircleGeometry(0.07, 8);
  private holeMat = new THREE.MeshBasicMaterial({ color: 0x0b0b0c, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  private scorchGeo = new THREE.CircleGeometry(1, 20);
  private scorchMat = new THREE.MeshBasicMaterial({ color: 0x0a0908, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  private density: number;

  constructor(density: number) {
    this.density = density;
    this.sparks = new Pool(Math.round(160 * density) + 8, 0.1, true, 1, 9, 0.5);
    this.dust = new Pool(Math.round(140 * density) + 8, 0.95, false, 0.32, -0.25, 1.4);
    this.debris = new Pool(Math.round(120 * density) + 8, 0.16, false, 1, 14, 0.2);
    this.group.add(this.sparks.points, this.dust.points, this.debris.points);
    const holes = Math.max(10, Math.round(48 * density));
    for (let i = 0; i < holes; i++) {
      const m = new THREE.Mesh(this.holeGeo, this.holeMat);
      m.visible = false;
      this.holes.push(m);
      this.group.add(m);
    }
    const scorches = Math.max(4, Math.round(10 * density));
    for (let i = 0; i < scorches; i++) {
      const m = new THREE.Mesh(this.scorchGeo, this.scorchMat);
      m.rotation.x = -Math.PI / 2;
      m.visible = false;
      this.scorches.push(m);
      this.group.add(m);
    }
  }

  /** Bullet impact: dust + sparks and a bullet hole facing back along the shot. */
  impact(end: THREE.Vector3, dir: THREE.Vector3, kind: "wall" | "metal" | "flesh" | "ground"): void {
    const d = this.density;
    const r = () => Math.random() - 0.5;
    if (kind === "flesh") {
      for (let i = 0; i < 3 * d + 1; i++) this.dust.emit(end.x, end.y, end.z, -dir.x * 0.6 + r(), Math.random() * 0.8, -dir.z * 0.6 + r(), 0x7a2a26, 0.5);
      return;
    }
    const sparkCount = Math.round((kind === "metal" ? 7 : 3) * (0.5 + d));
    for (let i = 0; i < sparkCount; i++) {
      this.sparks.emit(end.x, end.y, end.z, -dir.x * 3 + r() * 5, Math.random() * 4 + 0.5, -dir.z * 3 + r() * 5, 0xffc060, 0.25 + Math.random() * 0.2);
    }
    for (let i = 0; i < Math.round(4 * d) + 1; i++) {
      this.dust.emit(end.x, end.y, end.z, -dir.x * 0.8 + r() * 0.8, 0.3 + Math.random() * 0.6, -dir.z * 0.8 + r() * 0.8, 0xa59d90, 0.7 + Math.random() * 0.4);
    }
    if (kind === "wall" || kind === "ground") {
      const m = this.holes[this.holeNext];
      this.holeNext = (this.holeNext + 1) % this.holes.length;
      if (kind === "ground") {
        // Flat on the ground, facing up.
        m.position.set(end.x, end.y + 0.03, end.z);
        m.lookAt(end.x, end.y + 1, end.z);
      } else {
        m.position.copy(end).addScaledVector(dir, -0.03);
        m.lookAt(end.x - dir.x, end.y - dir.y, end.z - dir.z);
      }
      m.visible = true;
    }
  }

  /** Explosion: fire sparks, smoke, flying debris and a ground scorch mark. */
  explosion(x: number, y: number, z: number, radius: number, groundY: number): void {
    const d = this.density;
    const n = Math.round(radius * 5 * d) + 4;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 2 + Math.random() * radius * 1.6;
      this.sparks.emit(x, y + 0.3, z, Math.cos(a) * s, 2 + Math.random() * 6, Math.sin(a) * s, i % 3 ? 0xff9a3a : 0xffe090, 0.4 + Math.random() * 0.5);
    }
    for (let i = 0; i < Math.round(radius * 3 * d) + 3; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = Math.random() * radius * 0.5;
      this.dust.emit(x, y + 0.5, z, Math.cos(a) * s, 1 + Math.random() * 2.4, Math.sin(a) * s, 0x33363a, 1.4 + Math.random() * 1.2);
    }
    for (let i = 0; i < Math.round(radius * 3 * d) + 2; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 2 + Math.random() * radius * 1.2;
      this.debris.emit(x, y + 0.4, z, Math.cos(a) * s, 4 + Math.random() * 6, Math.sin(a) * s, i % 2 ? 0x5a5248 : 0x3c3a36, 1 + Math.random() * 0.6);
    }
    const m = this.scorches[this.scorchNext];
    this.scorchNext = (this.scorchNext + 1) % this.scorches.length;
    m.position.set(x, groundY + 0.045, z);
    m.scale.setScalar(Math.max(0.9, radius * 0.55));
    m.visible = true;
  }

  update(dt: number): void {
    this.sparks.update(dt);
    this.dust.update(dt);
    this.debris.update(dt);
  }

  clear(): void {
    this.sparks.clear();
    this.dust.clear();
    this.debris.clear();
    for (const m of this.holes) m.visible = false;
    for (const m of this.scorches) m.visible = false;
  }

  dispose(): void {
    this.sparks.dispose();
    this.dust.dispose();
    this.debris.dispose();
    this.holeGeo.dispose();
    this.holeMat.dispose();
    this.scorchGeo.dispose();
    this.scorchMat.dispose();
  }
}
