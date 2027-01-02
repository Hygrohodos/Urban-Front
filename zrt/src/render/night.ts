/**
 * Night rendering for ZRT. Reuses Urban Front's night palette (`timeOfDay`), its night sky recipe and its `LampRig`
 * (a few real point lights that hop to the street lamps nearest the player). Everything else is cheap:
 * street lamps are instanced meshes with a glow pool decal, building interiors and windows are emissive materials
 * (see city.ts), and the only real lights are the player's torch, a handful of lamps, one indoor light near the
 * player and (Medium/High) one spot per squad bot. No shadows anywhere.
 */
import * as THREE from "three";
import { LampRig, timeOfDay, type TimeOfDay } from "../../../src/world/lights";
import type { LampDef } from "../../../src/world/env";
import { TORCH_ANGLE, TORCH_RANGE } from "../config";
import type { MapData } from "../map/types";
import type { Quality } from "../settings";
import type { Sim } from "../sim/sim";

export { timeOfDay, type TimeOfDay };

/** Urban Front's night sky gradient with a few stars (copied from its private makeSky). */
export function makeNightSky(): THREE.Mesh {
  const canvas = document.createElement("canvas");
  canvas.width = 16;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createLinearGradient(0, 0, 0, 64);
  grad.addColorStop(0, "#03050c");
  grad.addColorStop(0.42, "#0b1430");
  grad.addColorStop(0.5, "#1c2a4a");
  grad.addColorStop(1, "#141c2c");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 16, 64);
  ctx.fillStyle = "#cfd8ff";
  for (let i = 0; i < 9; i++) ctx.fillRect((i * 7) % 16, (i * 11) % 28, 1, 1);
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(160, 16, 12),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), side: THREE.BackSide, fog: false, depthWrite: false }),
  );
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return mesh;
}

const POLE_H = 5.2;
/** Street lamps sit on the footpath strip, this far from the street centre line. */
const LAMP_OFFSET = 8.7;
const LAMP_STEP = 30;

export interface LampSite extends LampDef {
  /** Pole foot position. */
  px: number;
  pz: number;
}

/** Street lamp sites: both sides of every street, alternating, clear of intersections and doors. Pure: unit-testable. */
export function streetLampSites(map: MapData): LampSite[] {
  const sites: LampSite[] = [];
  const centers = map.streetCenters;
  const half = map.size / 2 - 6;
  const nearCenter = (t: number): boolean => centers.some((c) => Math.abs(t - c) < 14);
  const nearDoor = (x: number, z: number): boolean => map.doors.some((d) => Math.hypot(d.x - x, d.z - z) < 3.2);
  for (const sc of centers) {
    let k = 0;
    for (let t = -half + 12; t <= half - 6; t += LAMP_STEP, k++) {
      if (nearCenter(t)) continue;
      const side = k % 2 ? 1 : -1;
      for (const axis of [0, 1] as const) {
        // axis 0: street runs along x at z = sc; axis 1: along z at x = sc. Offset the second axis by half a step.
        const along = axis === 0 ? t : t + LAMP_STEP / 2;
        if (nearCenter(along) || Math.abs(along) > half) continue;
        const px = axis === 0 ? along : sc + side * LAMP_OFFSET;
        const pz = axis === 0 ? sc + side * LAMP_OFFSET : along;
        if (nearDoor(px, pz)) continue;
        const ax = axis === 0 ? 0 : -side;
        const az = axis === 0 ? -side : 0;
        sites.push({ x: px + ax * 0.9, y: POLE_H - 0.3, z: pz + az * 0.9, color: 0xffe2a0, range: 15, px, pz });
      }
    }
  }
  return sites;
}

/** Street lamps: instanced poles, glowing heads and ground glow pools (the "pools of light" with dark gaps between). */
export class StreetLamps {
  readonly group = new THREE.Group();
  readonly sites: LampSite[];
  readonly lamps: LampDef[];

  constructor(map: MapData) {
    this.sites = streetLampSites(map);
    this.lamps = this.sites;
    const n = this.sites.length;
    const poles = new THREE.InstancedMesh(new THREE.BoxGeometry(0.18, POLE_H, 0.18), new THREE.MeshLambertMaterial({ color: 0x2a3136 }), n);
    const heads = new THREE.InstancedMesh(new THREE.BoxGeometry(0.55, 0.16, 0.55), new THREE.MeshBasicMaterial({ color: 0xfff1c8 }), n);
    const pools = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x8a7a48, transparent: true, opacity: 0.42, depthWrite: false, blending: THREE.AdditiveBlending, fog: true }),
      n,
    );
    const m = new THREE.Matrix4();
    this.sites.forEach((s, i) => {
      poles.setMatrixAt(i, m.makeTranslation(s.px, POLE_H / 2, s.pz));
      heads.setMatrixAt(i, m.makeTranslation(s.x, POLE_H - 0.14, s.z));
      pools.setMatrixAt(i, m.makeScale(7.5, 1, 7.5).setPosition(s.x, 0.06, s.z));
    });
    for (const im of [poles, heads, pools]) {
      im.frustumCulled = false;
      this.group.add(im);
    }
    this.group.visible = false;
  }
}

/** Camera-mounted torch (spot cone, soft edge, TORCH_RANGE reach). Attach with `camera.add(torch.light, torch.light.target)`. */
export function makeTorch(): THREE.SpotLight {
  const l = new THREE.SpotLight(0xfff0cf, 0, TORCH_RANGE, TORCH_ANGLE, 0.6, 1.3);
  l.position.set(0.16, -0.12, -0.2);
  l.target.position.set(0.05, -0.1, -10);
  l.castShadow = false;
  return l;
}
export const TORCH_INTENSITY = 55;

/** Squad torches: a visible beam cone per bot, plus a real spot per bot on Medium/High (Low keeps the beams only). */
export class SquadTorches {
  readonly group = new THREE.Group();
  private beams: THREE.Mesh[] = [];
  private spots: THREE.SpotLight[] = [];
  private up = new THREE.Vector3(0, -1, 0);
  private dir = new THREE.Vector3();

  constructor(count: number, realLights: boolean) {
    const geo = new THREE.CylinderGeometry(0.06, 3.4, 16, 14, 1, true);
    geo.translate(0, -8, 0); // tip at the origin, widening along -Y
    for (let i = 0; i < count; i++) {
      const beam = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({ color: 0xffe8b8, transparent: true, opacity: 0.09, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
      );
      beam.visible = false;
      beam.frustumCulled = false;
      this.beams.push(beam);
      this.group.add(beam);
      if (realLights) {
        const s = new THREE.SpotLight(0xfff0cf, 0, TORCH_RANGE, TORCH_ANGLE, 0.6, 1.3);
        this.group.add(s, s.target);
        this.spots.push(s);
      }
    }
  }

  get beamCount(): number {
    return this.beams.filter((b) => b.visible).length;
  }

  update(sim: Sim): void {
    const bots = sim.bots;
    for (let i = 0; i < this.beams.length; i++) {
      const b = bots[i];
      const on = !!b && b.alive;
      const beam = this.beams[i];
      beam.visible = on;
      const spot = this.spots[i];
      if (spot) spot.intensity = on ? TORCH_INTENSITY * 0.7 : 0;
      if (!on) continue;
      const sx = Math.sin(b.yaw);
      const sz = Math.cos(b.yaw);
      this.dir.set(sx, -0.04, sz).normalize();
      const ox = b.x + sx * 0.5;
      const oy = b.y + 1.35;
      const oz = b.z + sz * 0.5;
      beam.position.set(ox, oy, oz);
      beam.quaternion.setFromUnitVectors(this.up, this.dir);
      if (spot) {
        spot.position.set(ox, oy, oz);
        spot.target.position.set(ox + this.dir.x * 10, oy + this.dir.y * 10, oz + this.dir.z * 10);
      }
    }
  }
}

/** Everything night-only, owned by main.ts. Created once; `enable(false)` makes it inert for day missions. */
export class NightRig {
  readonly sky = makeNightSky();
  readonly street: StreetLamps;
  readonly torch = makeTorch();
  readonly indoor = new THREE.PointLight(0xffd9a0, 0, 10, 1.4);
  private lampRig: LampRig | null = null;
  private squad: SquadTorches | null = null;
  on = false;
  torchOn = true;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    map: MapData,
  ) {
    this.street = new StreetLamps(map);
    this.sky.visible = false;
    scene.add(this.sky, this.street.group, this.indoor);
    camera.add(this.torch, this.torch.target);
  }

  get lampRigLights(): number {
    return this.on ? (this.lampRig ? 1 : 0) : 0;
  }
  get squadBeams(): number {
    return this.squad?.beamCount ?? 0;
  }

  /** Switch night on/off for a new mission. */
  enable(night: boolean, quality: Quality): void {
    this.on = night;
    this.sky.visible = night;
    this.street.group.visible = night;
    if (this.lampRig) {
      this.lampRig.dispose();
      this.lampRig = null;
    }
    if (this.squad) {
      this.scene.remove(this.squad.group);
      this.squad = null;
    }
    this.torch.intensity = 0;
    this.indoor.intensity = 0;
    if (!night) return;
    this.lampRig = new LampRig(this.scene, this.street.lamps, quality === "low" ? 3 : 5);
    this.squad = new SquadTorches(4, quality !== "low");
    this.scene.add(this.squad.group);
    this.torchOn = true;
  }

  setTorch(on: boolean): void {
    this.torchOn = on;
  }

  update(dt: number, sim: Sim, powerOut: boolean[]): void {
    if (!this.on) return;
    const p = sim.player;
    this.sky.position.copy(this.camera.position);
    this.torch.intensity = this.torchOn && p.alive ? TORCH_INTENSITY : 0;
    this.lampRig?.update(dt, this.camera.position.x, this.camera.position.z);
    this.squad?.update(sim);
    // One real light near the player while they are in a powered building (interiors are otherwise emissive only).
    const b = sim.world.buildingAt(p.x, p.z);
    if (b && !powerOut[b.id]) {
      this.indoor.position.set(p.x, p.y + 2.5, p.z);
      this.indoor.intensity = 3;
    } else this.indoor.intensity = 0;
  }
}
