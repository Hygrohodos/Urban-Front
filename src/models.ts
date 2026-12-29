import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { gunSpec, reloadDrop, reloadPump } from "./guns";
import type { GunPart, GunTag } from "./guns";
import type { Faction, WeaponId } from "./types";

export interface SoldierAnim {
  rig: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  phase: number;
  speed: number;
  aim: number;
  lean: number;
  crouchK: number;
  deadT: number;
  reloadT: number;
  lastX: number;
  lastY: number;
  lastZ: number;
}

export interface SoldierModel {
  root: THREE.Group;
  body: THREE.Mesh;
  gun: THREE.Group;
  flash: THREE.Mesh;
  anim: SoldierAnim;
  gunBody: THREE.Mesh;
  gunMag: THREE.Mesh;
  gunPump: THREE.Mesh;
  /** Rotating barrel cluster (minigun only). */
  gunSpin: THREE.Mesh;
  gunId: WeaponId | null;
}

function mat(color: number, emissive = 0x000000): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial({ color, emissive, emissiveIntensity: emissive ? 0.4 : 0 });
}

function paint(geo: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const painted = geo.index ? geo.toNonIndexed() : geo;
  const tone = new THREE.Color(color);
  const colors = new Float32Array(painted.attributes.position.count * 3);
  for (let i = 0; i < painted.attributes.position.count; i++) {
    colors[i * 3] = tone.r;
    colors[i * 3 + 1] = tone.g;
    colors[i * 3 + 2] = tone.b;
  }
  painted.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return painted;
}

function mergedMesh(parts: Array<{ geo: THREE.BufferGeometry; color: number; x?: number; y?: number; z?: number }>): THREE.Mesh {
  const geos = parts.map((part) => {
    const geo = paint(part.geo, part.color);
    geo.translate(part.x ?? 0, part.y ?? 0, part.z ?? 0);
    return geo;
  });
  const merged = mergeGeometries(geos, false);
  if (!merged) throw new Error("Could not merge prop geometry");
  return new THREE.Mesh(merged, new THREE.MeshLambertMaterial({ vertexColors: true }));
}

type Part = { geo: THREE.BufferGeometry; color: number; x?: number; y?: number; z?: number };
const box = (w: number, h: number, d: number, color: number, x = 0, y = 0, z = 0): Part => ({ geo: new THREE.BoxGeometry(w, h, d), color, x, y, z });

/** Merged vertex-coloured segment geometry; soldiers of the same kind share these. */
function segment(parts: Part[]): THREE.BufferGeometry {
  const geos = parts.map((part) => {
    const geo = paint(part.geo, part.color);
    geo.translate(part.x ?? 0, part.y ?? 0, part.z ?? 0);
    return geo;
  });
  const merged = mergeGeometries(geos, false);
  if (!merged) throw new Error("Could not merge soldier geometry");
  return merged;
}

interface SoldierGeos {
  torso: THREE.BufferGeometry;
  head: THREE.BufferGeometry;
  leg: THREE.BufferGeometry;
  arm: THREE.BufferGeometry;
}
const soldierGeos = new Map<string, SoldierGeos>();
let soldierMat: THREE.MeshLambertMaterial | null = null;

function buildSoldierGeos(faction: Faction, commander: boolean): SoldierGeos {
  const blue = faction === "blue";
  const cloth = blue ? 0x2f6fdb : faction === "red" ? 0xc43c3c : 0x8a9096;
  const dark = blue ? 0x1b3f86 : 0x7a2424;
  const vest = blue ? 0x22314a : 0x4a2a28;
  const helmet = blue ? 0x16356e : 0x6e1c1c;
  const rank = blue ? 0xd4b15a : 0xe8e0c8; // shoulder stripes and badges: gold for Blue, bone for Red
  const cap = blue ? 0x1d4ea8 : 0x9a1f1f;
  const pad = 0x2a2e32;
  const k = commander ? 1.12 : 1;
  // Torso is modelled around the hip pivot (y = 0 at y = 0.78 above the feet).
  const torso: Part[] = [
    box(0.58, 0.62, 0.34, cloth, 0, 0.36, 0),
    box(0.64 * k, 0.5, 0.4, vest, 0, 0.42, 0.01), // armoured vest plate carrier
    box(0.4, 0.22, 0.06, pad, 0, 0.5, 0.23), // front plate
    box(0.16, 0.16, 0.08, 0x3a3a30, -0.2, 0.2, 0.22), // magazine pouches
    box(0.16, 0.16, 0.08, 0x3a3a30, 0, 0.2, 0.22),
    box(0.16, 0.16, 0.08, 0x3a3a30, 0.2, 0.2, 0.22),
    box(0.22, 0.1, 0.34, pad, -0.38 * k, 0.68, 0), // shoulder pads
    box(0.22, 0.1, 0.34, pad, 0.38 * k, 0.68, 0),
    box(0.42, 0.46, 0.2, dark, 0, 0.42, -0.29), // backpack
    box(0.34, 0.12, 0.22, 0x3a3a30, 0, 0.1, -0.28), // lower pouch
    box(0.5, 0.12, 0.36, 0x23272b, 0, 0.04, 0), // belt
    box(0.14, 0.2, 0.1, 0x2b2f2a, 0.3, -0.04, 0.12), // hip holster
    box(0.2, 0.06, 0.04, cloth, -0.3, 0.52, 0.24), // team patch (uniform colour)
    box(0.5, 0.1, 0.38, dark, 0, 0.74, 0), // collar / neck gaiter
    box(0.3, 0.14, 0.06, 0x3a3f33, 0, 0.62, -0.4), // rolled mat on the pack
    box(0.06, 0.34, 0.06, 0x23272b, -0.14, 0.6, 0.22), // plate-carrier straps
    box(0.06, 0.34, 0.06, 0x23272b, 0.14, 0.6, 0.22),
  ];
  if (commander) {
    torso.push(
      box(0.22, 0.04, 0.36, rank, -0.38 * k, 0.74, 0), // shoulder stripes
      box(0.22, 0.04, 0.36, rank, 0.38 * k, 0.74, 0),
      box(0.5, 0.05, 0.05, rank, 0, 0.62, 0.24), // chest bar
      box(0.34, 0.5, 0.06, cap, 0, 0.42, -0.4), // heavier rig: command panel on the pack
      box(0.03, 0.62, 0.03, 0x1a1f24, blue ? 0.16 : -0.16, 0.95, -0.34), // radio antenna (side marks the faction)
      box(0.1, 0.14, 0.08, 0x1a1f24, blue ? 0.16 : -0.16, 0.5, -0.36), // radio set
    );
  }
  const head: Part[] = [box(0.3, 0.3, 0.3, 0xd7b496, 0, 0.17, 0)]; // neck pivot at y = 1.5
  if (commander) {
    head.push(
      box(0.4, 0.14, 0.4, cap, 0, 0.4, 0), // peaked cap crown
      box(0.34, 0.03, 0.18, 0x15181b, 0, 0.33, 0.27), // peak
      box(0.07, 0.07, 0.03, rank, 0, 0.42, 0.21), // badge
      box(0.32, 0.07, 0.04, 0x0d1a24, 0, 0.2, 0.16), // shades
    );
  } else {
    head.push(
      box(0.4, 0.14, 0.42, helmet, 0, 0.37, 0), // tactical helmet
      box(0.36, 0.1, 0.36, helmet, 0, 0.47, 0),
      box(0.42, 0.06, 0.1, 0x23272b, 0, 0.3, -0.18), // rear skirt
      box(0.32, 0.1, 0.05, 0x0d1a24, 0, 0.22, 0.17), // visor
      box(0.05, 0.06, 0.1, 0x23272b, 0.2, 0.38, 0.05), // helmet rail
      box(0.3, 0.05, 0.04, 0x3a3f33, 0, 0.45, 0.2), // helmet cover band
      box(0.06, 0.12, 0.06, 0x23272b, -0.16, 0.1, 0.12), // chin strap
      box(0.06, 0.12, 0.06, 0x23272b, 0.16, 0.1, 0.12),
      box(0.14, 0.05, 0.06, 0x23272b, 0, 0.5, 0.12), // NVG mount
    );
  }
  const leg: Part[] = [
    box(0.21, 0.62, 0.24, dark, 0, -0.31, 0),
    box(0.23, 0.14, 0.1, pad, 0, -0.4, 0.14), // knee pad
    box(0.23, 0.16, 0.34, 0x1b1c1e, 0, -0.7, 0.05), // boot
    box(0.25, 0.1, 0.26, pad, 0, -0.03, 0), // thigh armour plate
    box(0.22, 0.16, 0.08, pad, 0, -0.56, 0.1), // shin guard
    box(0.25, 0.05, 0.26, 0x3a3a30, 0, -0.18, 0), // cargo strap
  ];
  const arm: Part[] = [
    box(0.15, 0.5, 0.15, cloth, 0, -0.25, 0),
    box(0.17, 0.1, 0.17, pad, 0, -0.22, 0.03), // elbow pad
    box(0.16, 0.12, 0.16, 0x1b1c1e, 0, -0.56, 0), // glove
  ];
  return { torso: segment(torso), head: segment(head), leg: segment(leg), arm: segment(arm) };
}

export function makeSoldier(faction: Faction, commander = false): SoldierModel {
  const key = `${faction}:${commander}`;
  let geos = soldierGeos.get(key);
  if (!geos) {
    geos = buildSoldierGeos(faction, commander);
    soldierGeos.set(key, geos);
  }
  soldierMat ??= new THREE.MeshLambertMaterial({ vertexColors: true });
  const part = (geo: THREE.BufferGeometry) => new THREE.Mesh(geo, soldierMat!);

  const root = new THREE.Group();
  // Everything that animates sits under `rig`, so a death fall can tip the whole body about the feet.
  const rig = new THREE.Group();
  root.add(rig);

  const torso = new THREE.Group();
  torso.position.y = 0.78;
  const body = part(geos.torso);
  torso.add(body);
  const head = new THREE.Group();
  head.position.y = 0.72; // neck, relative to the torso pivot
  head.add(part(geos.head));
  torso.add(head);
  const armL = new THREE.Group();
  const armR = new THREE.Group();
  armL.position.set(-0.4, 0.68, 0.02);
  armR.position.set(0.4, 0.68, 0.02);
  armL.add(part(geos.arm));
  armR.add(part(geos.arm));
  torso.add(armL, armR);
  const legL = new THREE.Group();
  const legR = new THREE.Group();
  legL.position.set(-0.14, 0.78, 0);
  legR.position.set(0.14, 0.78, 0);
  legL.add(part(geos.leg));
  legR.add(part(geos.leg));
  rig.add(torso, legL, legR);

  if (commander) root.scale.setScalar(1.12);

  const gun = new THREE.Group();
  const empty = new THREE.BufferGeometry();
  const gunBody = part(empty);
  const gunMag = part(empty);
  const gunPump = part(empty);
  const gunSpin = part(empty);
  gun.add(gunBody, gunMag, gunPump, gunSpin);
  gun.position.set(0.28, 1.2, 0.2);
  root.add(gun);

  const flash = new THREE.Mesh(new THREE.SphereGeometry(0.12, 6, 6), new THREE.MeshBasicMaterial({ color: 0xffe08a }));
  flash.position.set(0.28, 1.22, 0.85);
  flash.visible = false;
  root.add(flash);

  const anim: SoldierAnim = { rig, torso, head, legL, legR, armL, armR, phase: 0, speed: 0, aim: 0.45, lean: 0, crouchK: 0, deadT: 0, reloadT: 0, lastX: NaN, lastY: 0, lastZ: 0 };
  const model: SoldierModel = { root, body, gun, flash, anim, gunBody, gunMag, gunPump, gunSpin, gunId: null };
  setSoldierWeapon(model, "rifle");
  return model;
}

interface SoldierGun {
  body: THREE.BufferGeometry;
  mag: THREE.BufferGeometry | null;
  pump: THREE.BufferGeometry | null;
  spin: THREE.BufferGeometry | null;
}
const soldierGunGeos = new Map<WeaponId, SoldierGun>();

function soldierGun(id: WeaponId): SoldierGun {
  let g = soldierGunGeos.get(id);
  if (!g) {
    const spec = gunSpec(id);
    const pick = (tag?: GunTag) => spec.parts.filter((q: GunPart) => q.tag === tag).map((q) => box(q.w, q.h, q.d, q.c, q.x, q.y, q.z));
    const mag = pick("mag");
    const pump = pick("pump");
    const spin = pick("spin");
    g = {
      body: segment(pick(undefined)),
      mag: mag.length ? segment(mag) : null,
      pump: pump.length ? segment(pump) : null,
      spin: spin.length ? segment(spin) : null,
    };
    soldierGunGeos.set(id, g);
  }
  return g;
}

/** Swap the weapon a soldier model holds (3rd person, bots, kill-cam replays). Cheap when unchanged. */
export function setSoldierWeapon(model: SoldierModel, id: WeaponId): void {
  if (model.gunId === id) return;
  model.gunId = id;
  const g = soldierGun(id);
  model.gunBody.geometry = g.body;
  if (g.mag) model.gunMag.geometry = g.mag;
  model.gunMag.visible = Boolean(g.mag);
  if (g.pump) model.gunPump.geometry = g.pump;
  model.gunPump.visible = Boolean(g.pump);
  if (g.spin) model.gunSpin.geometry = g.spin;
  model.gunSpin.visible = Boolean(g.spin);
  model.gunSpin.rotation.z = 0;
  model.flash.position.set(0.28, 1.21, 0.2 + gunSpec(id).muzzle);
}

/** Magazine drops out and is seated again; pump / bolt cycles. `frac` is reload progress 0..1. */
function applyGunReload(mag: THREE.Object3D | null | undefined, pump: THREE.Object3D | null | undefined, frac: number): void {
  const d = reloadDrop(frac);
  mag?.position.set(0, -0.28 * d, -0.06 * d);
  if (mag) mag.rotation.x = 0.5 * d;
  pump?.position.set(0, 0, -0.2 * reloadPump(frac));
}

export interface SoldierPose {
  x: number;
  y: number;
  z: number;
  alive: boolean;
  crouch: boolean;
  sprint: boolean;
  /** 0..1: how raised the weapon should be (1 = shouldered, ~0.45 = low ready). */
  aim: number;
  reloading: boolean;
  /** 0..1 progress through the current reload (drives the magazine / pump animation). */
  reloadFrac?: number;
  /** Minigun barrel rotation angle (radians). */
  spin?: number;
  weapon?: WeaponId;
}

/** Seconds a corpse stays visible while it falls. */
export const DEATH_FALL = 0.55;
export const CORPSE_LINGER = 2.4;

/**
 * Procedural body animation: stride scaled to real movement speed, sprint lean, smoothly raised weapon,
 * reload arm motion, eased crouch and a falling death. Speed is derived from position deltas, so it works
 * for every kind of mover (bots, commanders, the player, parachute and zipline rides).
 */
export function animateSoldier(model: SoldierModel, dt: number, p: SoldierPose): void {
  const a = model.anim;
  const k = (rate: number) => 1 - Math.exp(-rate * dt);
  if (!p.alive) {
    a.deadT += dt;
    const t = Math.min(1, a.deadT / DEATH_FALL);
    const ease = t * t * (3 - 2 * t);
    a.rig.rotation.x = -ease * 1.42;
    a.rig.position.set(0, 0.14 * ease, -0.25 * ease);
    a.torso.rotation.x = 0;
    a.legL.rotation.x = a.legR.rotation.x = ease * 0.3;
    a.armL.rotation.x = a.armR.rotation.x = -0.4 * ease;
    model.gun.visible = false;
    model.flash.visible = false;
    model.root.visible = a.deadT < CORPSE_LINGER;
    a.lastX = NaN;
    return;
  }
  a.deadT = 0;
  if (p.weapon) setSoldierWeapon(model, p.weapon);
  model.gun.visible = true;
  applyGunReload(model.gunMag, model.gunPump, p.reloading ? (p.reloadFrac ?? 0) : 0);
  if (p.spin !== undefined) model.gunSpin.rotation.z = p.spin;
  a.rig.rotation.x = 0;
  a.rig.position.set(0, 0, 0);

  let speed = 0;
  if (!Number.isNaN(a.lastX) && dt > 0) {
    const raw = Math.hypot(p.x - a.lastX, p.z - a.lastZ) / dt;
    speed = raw > 22 ? 0 : raw; // ignore teleports (respawn, zipline end)
  }
  a.lastX = p.x;
  a.lastY = p.y;
  a.lastZ = p.z;
  a.speed += (speed - a.speed) * k(12);

  const amp = Math.min(1, a.speed / 4.2);
  a.phase += dt * (2.2 + a.speed * 1.45);
  const swing = Math.sin(a.phase);
  const stride = 0.8 * amp * (p.crouch ? 0.6 : 1);
  a.legL.rotation.x = swing * stride;
  a.legR.rotation.x = -swing * stride;

  a.aim += (p.aim - a.aim) * k(9);
  a.reloadT = p.reloading ? a.reloadT + dt : 0;
  // Idle: slow breathing / weight shift that fades out as the soldier starts moving.
  const idle = 1 - amp;
  const breathe = Math.sin(a.phase * 0.5) * 0.02 * idle;
  const bob = Math.sin(a.phase * 2) * 0.03 * amp + breathe;
  // Weapon arms: low-ready to shouldered, with a small step bob. The support arm drops to the mag on reload.
  a.armR.rotation.x = -0.55 - a.aim * 0.8 + bob;
  a.armR.rotation.z = -0.3 * a.aim;
  const reloadDip = p.reloading ? 0.5 + 0.4 * Math.sin(a.reloadT * 9) : 0;
  a.armL.rotation.x = -0.5 - a.aim * 0.85 + reloadDip - bob;
  a.armL.rotation.z = 0.5 * a.aim * (p.reloading ? 0.4 : 1);

  const leanTarget = p.sprint && a.speed > 4 ? 0.24 : 0.04 * amp;
  a.lean += (leanTarget - a.lean) * k(8);
  a.torso.rotation.x = a.lean;
  a.torso.position.y = 0.78 + Math.abs(Math.sin(a.phase)) * 0.025 * amp + breathe * 0.6;
  a.head.rotation.x = -a.lean * 0.7;

  a.crouchK += ((p.crouch ? 1 : 0) - a.crouchK) * k(11);
}

const vmMats = new Map<number, THREE.MeshLambertMaterial>();
function vmMat(color: number): THREE.MeshLambertMaterial {
  let m = vmMats.get(color);
  if (!m) {
    m = mat(color);
    vmMats.set(color, m);
  }
  return m;
}
const VM_SCALE = 0.6;
const vmGeos = new Map<string, THREE.BoxGeometry>();
function vmBox(w: number, h: number, d: number): THREE.BoxGeometry {
  const key = [w, h, d].join("|");
  let g = vmGeos.get(key);
  if (!g) {
    g = new THREE.BoxGeometry(w, h, d);
    vmGeos.set(key, g);
  }
  return g;
}

/** First-person viewmodel. Weapon parts live under "vm-rig" (flipped so the barrel points down -z). */
export function makeViewmodel(id: WeaponId = "rifle"): THREE.Group {
  const root = new THREE.Group();
  root.position.set(0.2, -0.16, -0.48);
  root.rotation.y = 0.08;
  setViewmodelWeapon(root, id);
  return root;
}

export function setViewmodelWeapon(root: THREE.Group, id: WeaponId): void {
  root.userData.weapon = id;
  root.clear(); // geometries and materials are shared caches, so there is nothing to dispose
  const spec = gunSpec(id);
  const rig = new THREE.Group();
  rig.name = "vm-rig";
  rig.rotation.y = Math.PI;
  rig.scale.setScalar(VM_SCALE);
  const mag = new THREE.Group();
  mag.name = "vm-mag";
  const pump = new THREE.Group();
  pump.name = "vm-pump";
  const spin = new THREE.Group();
  spin.name = "vm-spin";
  for (const p of spec.parts) {
    const mesh = new THREE.Mesh(vmBox(p.w, p.h, p.d), vmMat(p.c));
    mesh.position.set(p.x, p.y, p.z);
    (p.tag === "mag" ? mag : p.tag === "pump" ? pump : p.tag === "spin" ? spin : rig).add(mesh);
  }
  const hand = new THREE.Mesh(vmBox(0.13, 0.12, 0.17), vmMat(0xc9a48a));
  hand.position.set(0, -0.1, spec.hand);
  const sleeve = new THREE.Mesh(vmBox(0.15, 0.14, 0.3), vmMat(0x2b3a52));
  sleeve.position.set(0.02, -0.14, spec.hand - 0.22);
  const flash = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 6), new THREE.MeshBasicMaterial({ color: 0xffe08a }));
  flash.name = "muzzle-flash";
  flash.position.set(0, 0.01, spec.muzzle + 0.04);
  flash.visible = false;
  rig.add(mag, pump, spin, hand, sleeve, flash);
  root.add(rig);
}

/**
 * Pose the viewmodel: `ads` (0..1) slides the sight line to the screen centre; `reload` (0..1, or -1 when not
 * reloading) tilts and lowers the gun while the magazine drops out and is seated again, or the pump cycles.
 */
export function poseViewmodel(root: THREE.Group, ads: number, reload: number, spinAngle = 0): void {
  const spinGroup = root.getObjectByName("vm-spin");
  if (spinGroup) spinGroup.rotation.z = spinAngle;
  const spec = gunSpec((root.userData.weapon as WeaponId) ?? "rifle");
  const hipY = -0.16;
  const adsY = -spec.sight * VM_SCALE - 0.005;
  const r = reload >= 0 ? Math.min(1, reload) : 0;
  const lower = reload >= 0 ? Math.sin(r * Math.PI) : 0;
  const d = reloadDrop(r);
  root.position.set(0.2 * (1 - ads), hipY + (adsY - hipY) * ads - 0.07 * lower, -0.48 + 0.04 * lower);
  root.rotation.set(0.35 * lower, 0.08 * (1 - ads), -0.25 * lower - 0.1 * d);
  applyGunReload(root.getObjectByName("vm-mag"), root.getObjectByName("vm-pump"), r);
}

export interface TurretModel {
  root: THREE.Group;
  head: THREE.Group;
  flash: THREE.Mesh;
  light: THREE.Mesh;
  smoke: THREE.Mesh;
}

export const TURRET_BARREL_Y = 1.28;

export function makeTurret(): TurretModel {
  const root = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 0.28, 8), mat(0x3a4148));
  base.position.y = 0.14;
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, 0.96, 8), mat(0x2a3136));
  stem.position.y = 0.76;
  root.add(base, stem);

  const head = new THREE.Group();
  head.position.y = 1.28;
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.28, 0.62), mat(0x242b31));
  const shield = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.62, 0.08), mat(0x4a545c));
  shield.position.set(0, 0.08, 0.28);
  const barrelL = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.78, 6), mat(0x1a1f24));
  const barrelR = barrelL.clone();
  barrelL.rotation.x = Math.PI / 2;
  barrelR.rotation.x = Math.PI / 2;
  barrelL.position.set(-0.1, 0.02, 0.62);
  barrelR.position.set(0.1, 0.02, 0.62);
  const ammo = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 0.28), mat(0x3a3328));
  ammo.position.set(0.32, -0.02, -0.08);
  head.add(body, shield, barrelL, barrelR, ammo);

  const flash = new THREE.Mesh(
    new THREE.SphereGeometry(0.11, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xffe08a }),
  );
  flash.position.set(0, 0.16, 1.05);
  flash.visible = false;
  head.add(flash);

  const light = new THREE.Mesh(
    new THREE.SphereGeometry(0.09, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xe2b15a }),
  );
  light.position.set(0, 0.28, -0.22);
  head.add(light);

  const smoke = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0x6a7076, transparent: true, opacity: 0.0 }),
  );
  smoke.position.set(0, 0.55, 0);
  smoke.visible = false;
  head.add(smoke);

  root.add(head);
  return { root, head, flash, light, smoke };
}

export function makeFlag(color: number): THREE.Group {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 4.2, 6), mat(0xd9dee4));
  pole.position.y = 2.1;
  const flag = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.7, 0.05), mat(color, color));
  flag.position.set(0.7, 3.5, 0);
  flag.name = "flag";
  g.add(pole, flag);
  return g;
}

function addCarWheels(group: THREE.Group, alongZ: boolean, length: number, width: number, color: number): void {
  const inset = Math.min(1.15, length * 0.32);
  const side = width * 0.42;
  const spots: Array<[number, number]> = alongZ
    ? [
        [-side, -inset],
        [side, -inset],
        [-side, inset],
        [side, inset],
      ]
    : [
        [-inset, -side],
        [inset, -side],
        [-inset, side],
        [inset, side],
      ];
  group.add(
    mergedMesh(
      spots.map(([wx, wz]) => ({
        geo: new THREE.BoxGeometry(alongZ ? 0.28 : 0.62, 0.52, alongZ ? 0.62 : 0.28),
        color,
        x: wx,
        y: 0.32,
        z: wz,
      })),
    ),
  );
}

export function makeStreetCar(kind: string, color: number, alongZ: boolean): { intact: THREE.Group; wreck: THREE.Group } {
  const spec = kind === "van" ? { w: 2.12, len: 5.05, roof: 1.82, body: 0.92, hood: 1.12 } : { w: 2.02, len: 4.25, roof: 1.46, body: 0.72, hood: 1.02 };
  const bw = alongZ ? spec.w : spec.len;
  const bd = alongZ ? spec.len : spec.w;
  const intact = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(bw * 0.96, spec.body, bd * 0.96), mat(color));
  body.position.y = spec.body * 0.55 + 0.28;
  const hoodLen = kind === "van" ? 1.15 : 1.35;
  const hoodShift = spec.len / 2 - hoodLen / 2 - 0.08;
  const hood = new THREE.Mesh(
    new THREE.BoxGeometry(alongZ ? spec.w * 0.9 : hoodLen, spec.hood - 0.2, alongZ ? hoodLen : spec.w * 0.9),
    mat(color),
  );
  hood.position.set(alongZ ? 0 : hoodShift, spec.hood / 2 + 0.08, alongZ ? hoodShift : 0);
  const cabinShift = kind === "van" ? -0.35 : -0.15;
  const cabinLen = kind === "van" ? 2.5 : 2.05;
  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(alongZ ? spec.w * 0.82 : cabinLen, spec.roof - spec.body, alongZ ? cabinLen : spec.w * 0.82),
    mat(color),
  );
  cabin.position.set(alongZ ? 0 : cabinShift, (spec.body + spec.roof) / 2, alongZ ? cabinShift : 0);
  const glass = new THREE.Mesh(
    new THREE.BoxGeometry(alongZ ? spec.w * 0.68 : cabinLen * 0.72, 0.32, alongZ ? cabinLen * 0.72 : spec.w * 0.68),
    mat(0x1a242e),
  );
  glass.position.copy(cabin.position);
  glass.position.y += 0.12;
  intact.add(body, hood, cabin, glass);
  addCarWheels(intact, alongZ, spec.len, spec.w, 0x1a1d20);
  if (kind === "taxi") {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.18, 0.28), mat(0xd8c27a, 0xd8c27a));
    lamp.position.set(alongZ ? 0 : cabinShift, spec.roof + 0.12, alongZ ? cabinShift : 0);
    intact.add(lamp);
  }

  const wreck = new THREE.Group();
  const husk = new THREE.Mesh(new THREE.BoxGeometry(bw * 0.94, spec.body * 0.62, bd * 0.94), mat(0x1a1c1e));
  husk.position.y = spec.body * 0.38 + 0.18;
  const cabinChar = new THREE.Mesh(
    new THREE.BoxGeometry(alongZ ? spec.w * 0.7 : cabinLen * 0.78, 0.34, alongZ ? cabinLen * 0.78 : spec.w * 0.7),
    mat(0x2a211c),
  );
  cabinChar.position.set(alongZ ? 0 : cabinShift, spec.body * 0.72 + 0.16, alongZ ? cabinShift : 0);
  const hoodChar = new THREE.Mesh(
    new THREE.BoxGeometry(alongZ ? spec.w * 0.78 : hoodLen * 0.82, 0.16, alongZ ? hoodLen * 0.82 : spec.w * 0.78),
    mat(0x241c18),
  );
  hoodChar.position.set(alongZ ? 0 : hoodShift, spec.hood * 0.42, alongZ ? hoodShift : 0);
  wreck.add(husk, cabinChar, hoodChar);
  addCarWheels(wreck, alongZ, spec.len, spec.w, 0x121416);
  wreck.visible = false;
  return { intact, wreck };
}

export function makePropaneTank(size: "small" | "large"): THREE.Group {
  const g = new THREE.Group();
  const radius = size === "large" ? 0.78 : 0.3;
  const height = size === "large" ? 1.7 : 0.86;
  g.add(
    mergedMesh([
      {
        geo: new THREE.CylinderGeometry(radius, radius, height, 10),
        color: size === "large" ? 0xe8e2d6 : 0xc43c3c,
        y: height / 2,
      },
      {
        geo: new THREE.CylinderGeometry(radius + 0.02, radius + 0.02, height * 0.22, 10),
        color: size === "large" ? 0xc43c3c : 0xf2f0ea,
        y: height * 0.55,
      },
      {
        geo: new THREE.CylinderGeometry(radius * 0.28, radius * 0.34, 0.16, 8),
        color: 0x8d969e,
        y: height + 0.06,
      },
    ]),
  );
  return g;
}

export function makeGrenadeMesh(): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.SphereGeometry(0.19, 8, 6),
    new THREE.MeshLambertMaterial({ color: 0x8fbf4a, emissive: 0x4d7220 }),
  );
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.195, 0.195, 0.045, 8), mat(0xf0d56a, 0x6a5420));
  const lever = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.035), mat(0xe8eef2));
  lever.position.set(0.07, 0.14, 0);
  g.add(body, band, lever);
  return g;
}

export function makeResupplyStation(): THREE.Group {
  const g = new THREE.Group();
  const crate = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.62, 0.62), mat(0x3f4a32));
  crate.position.y = 0.31;
  const lid = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.08, 0.66), mat(0x2c3424));
  lid.position.y = 0.66;
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.08, 0.08), mat(0xd8c27a, 0x6a5420));
  stripe.position.set(0, 0.42, 0.32);
  const rack = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.28, 0.18), mat(0x6b5a3e));
  rack.position.set(0, 0.86, 0);
  for (let i = -1; i <= 1; i++) {
    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.26, 0.08), mat(0xc4b48a));
    mag.position.set(i * 0.18, 1.08, 0);
    g.add(mag);
  }
  const icon = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.16),
    new THREE.MeshLambertMaterial({ color: 0xf0d56a, emissive: 0x8a6a18, emissiveIntensity: 0.7 }),
  );
  icon.position.y = 1.42;
  icon.name = "glow";
  g.add(crate, lid, stripe, rack, icon);
  return g;
}

export function makeMedicStation(): THREE.Group {
  const g = new THREE.Group();
  const cabinet = new THREE.Mesh(new THREE.BoxGeometry(0.78, 1.05, 0.42), mat(0xf2f5f4));
  cabinet.position.y = 0.54;
  const panel = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.72, 0.04), mat(0xe4ece8));
  panel.position.set(0, 0.58, 0.22);
  const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.42, 0.05), mat(0xd23b3b, 0x6a1010));
  crossV.position.set(0, 0.62, 0.25);
  const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.05), mat(0xd23b3b, 0x6a1010));
  crossH.position.set(0, 0.62, 0.25);
  const crossBackV = crossV.clone();
  crossBackV.position.z = -0.25;
  const crossBackH = crossH.clone();
  crossBackH.position.z = -0.25;
  const trim = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.08, 0.46), mat(0x3f9a72));
  trim.position.y = 1.08;
  const icon = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.14),
    new THREE.MeshLambertMaterial({ color: 0x7dcea0, emissive: 0x1f6a48, emissiveIntensity: 0.65 }),
  );
  icon.position.y = 1.38;
  icon.name = "glow";
  g.add(cabinet, panel, crossV, crossH, crossBackV, crossBackH, trim, icon);
  return g;
}

export function makePickupMesh(kind: string): THREE.Group {
  const g = new THREE.Group();
  const color =
    kind === "shield" ? 0x5ec8ff : kind === "medkit" ? 0x5dcea0 : kind === "rocket" ? 0xe2b15a : kind === "grenade" ? 0x7dcea0 : 0xd0d7de;
  const crate = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.45, 0.5), mat(0x3a3328));
  crate.position.y = 0.28;
  const glow = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.22),
    new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 0.9 }),
  );
  glow.position.y = 0.85;
  glow.name = "glow";
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.05, 0.12, 2.4, 6),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.28 }),
  );
  beam.position.y = 1.4;
  g.add(crate, glow, beam);
  return g;
}
