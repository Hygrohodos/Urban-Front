import * as THREE from "three";
import type { MeshBatch } from "../batch";
import type { AABB } from "../types";
import { env, type LampDef } from "./env";

const POLE = 0x2a3136;

/**
 * Street light: a pole, an arm and a lamp head. At night the head glows and a soft pool of light lands on the
 * road; the lamp is also recorded so the night rig can drive a few real point lights near the player.
 * `armX/armZ` is the unit axis direction the arm reaches toward the street.
 */
export function addStreetLight(
  batch: MeshBatch,
  colliders: AABB[],
  lamps: LampDef[],
  x: number,
  z: number,
  armX: number,
  armZ: number,
  height = 5.2,
): void {
  batch.box(x, height / 2, z, 0.18, height, 0.18, POLE);
  const hx = x + armX * 0.9;
  const hz = z + armZ * 0.9;
  batch.box(x + armX * 0.45, height - 0.05, z + armZ * 0.45, armX ? 0.9 : 0.12, 0.1, armZ ? 0.9 : 0.12, POLE);
  if (env.night) {
    batch.box(hx, height - 0.14, hz, 0.55, 0.16, 0.55, 0xfff1c8, 0xffe49a);
    batch.box(hx, 0.05, hz, 6.4, 0.012, 6.4, 0x6b6446, 0x3a3420);
  } else {
    batch.box(hx, height - 0.14, hz, 0.5, 0.14, 0.5, 0xb9b39e);
  }
  colliders.push({ minX: x - 0.2, maxX: x + 0.2, minZ: z - 0.2, maxZ: z + 0.2, minY: 0, maxY: height });
  lamps.push({ x: hx, y: height - 0.3, z: hz, color: 0xffe2a0, range: 15 });
}

/** Floodlight on a mast or crane deck. Lit and registered as a lamp at night. */
export function addFloodlight(batch: MeshBatch, lamps: LampDef[], x: number, y: number, z: number, facingX: number, facingZ: number): void {
  batch.box(x, y, z, 0.9, 0.5, 0.35, env.night ? 0xfafcff : 0x8d969e, env.night ? 0xdfe9ff : 0);
  if (env.night) lamps.push({ x: x + facingX * 1.5, y: y - 0.5, z: z + facingZ * 1.5, color: 0xdde8ff, range: 26 });
}

/** Headlights, tail lights and a pool of light ahead of a vehicle at night. `dirSign` is its forward sign. */
export function addHeadlights(batch: MeshBatch, x: number, z: number, alongZ: boolean, length: number, width: number, dirSign: number): void {
  if (!env.night) return;
  const front = length / 2 + 0.02;
  for (const side of [-1, 1]) {
    const lx = alongZ ? x + side * width * 0.32 : x + dirSign * front;
    const lz = alongZ ? z + dirSign * front : z + side * width * 0.32;
    batch.box(lx, 0.62, lz, alongZ ? 0.34 : 0.06, 0.22, alongZ ? 0.06 : 0.34, 0xfffbe6, 0xfff2c0);
    const bx = alongZ ? lx : x - dirSign * front;
    const bz = alongZ ? z - dirSign * front : lz;
    batch.box(bx, 0.62, bz, alongZ ? 0.3 : 0.06, 0.18, alongZ ? 0.06 : 0.3, 0xb01818, 0xb01818);
  }
  const px = alongZ ? x : x + dirSign * (front + 2.2);
  const pz = alongZ ? z + dirSign * (front + 2.2) : z;
  batch.box(px, 0.045, pz, alongZ ? width * 0.9 : 4, 0.01, alongZ ? 4 : width * 0.9, 0x6b6446, 0x4a4228);
}

export interface TimeOfDay {
  background: number;
  fog: number;
  fogNear: number;
  fogFar: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sun: number;
  sunIntensity: number;
}

export function timeOfDay(night: boolean): TimeOfDay {
  return night
    ? // Night: deep blue shadows and a short, dense fog so floodlights, lamps and lit windows pop against the dark.
      { background: 0x060a14, fog: 0x0a1020, fogNear: 22, fogFar: 92, hemiSky: 0x40578a, hemiGround: 0x15151e, hemiIntensity: 0.5, sun: 0x8fa6d8, sunIntensity: 0.22 }
    : // Day: warm low sun, cooler sky fill and a hazy urban fog for depth.
      { background: 0x9aa8b2, fog: 0xa9b0b2, fogNear: 38, fogFar: 135, hemiSky: 0xdbe8f6, hemiGround: 0x6a5a48, hemiIntensity: 1.0, sun: 0xffe4bc, sunIntensity: 1.65 };
}

/**
 * Pool of real point lights that hop to the lamps nearest the player, so night looks lit without
 * hundreds of lights. Re-assigned a few times a second.
 */
export class LampRig {
  private lights: THREE.PointLight[] = [];
  private timer = 0;

  constructor(
    private scene: THREE.Scene,
    private lamps: LampDef[],
    count = 5,
  ) {
    for (let i = 0; i < count; i++) {
      const light = new THREE.PointLight(0xffe2a0, 0, 16, 1.6);
      light.visible = false;
      scene.add(light);
      this.lights.push(light);
    }
  }

  update(dt: number, px: number, pz: number, force = false): void {
    this.timer -= dt;
    if (this.timer > 0 && !force) return;
    this.timer = 0.4;
    const ranked = this.lamps
      .map((lamp) => ({ lamp, d: (lamp.x - px) ** 2 + (lamp.z - pz) ** 2 }))
      .sort((a, b) => a.d - b.d)
      .slice(0, this.lights.length);
    this.lights.forEach((light, i) => {
      const hit = ranked[i];
      if (!hit) {
        light.visible = false;
        return;
      }
      light.visible = true;
      light.position.set(hit.lamp.x, hit.lamp.y, hit.lamp.z);
      light.color.setHex(hit.lamp.color);
      light.distance = hit.lamp.range;
      light.intensity = 3.2;
    });
  }

  dispose(): void {
    for (const light of this.lights) this.scene.remove(light);
  }
}
