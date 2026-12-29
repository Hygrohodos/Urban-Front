import * as THREE from "three";

export interface Pose {
  x: number;
  y: number;
  z: number;
  done: boolean;
  kind: TravelKind;
}

export type TravelKind = "ladder" | "zip" | "chute";

interface Travel {
  kind: TravelKind;
  t: number;
  dur: number;
  pts: Array<{ x: number; y: number; z: number }>;
  canopy: THREE.Group | null;
}

/** Zipline ride speed (m/s) and ladder climb speed used by AI and the player. */
export const ZIP_SPEED = 5.5; // halved from 11 (double the ride time); Shipping Docks is the only map with ziplines
export const LADDER_SPEED = 3.4;
/** Steady descent speed under a canopy, and the glide speeds. */
export const CHUTE_FALL = 3.3;
export const CHUTE_GLIDE_MIN = 4.6;
export const CHUTE_GLIDE_MAX = 10.2;

/** A small round canopy with four lines. Origin is at the pilot's head. */
export function makeCanopy(color = 0xd8742a): THREE.Group {
  const group = new THREE.Group();
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(1.6, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide }),
  );
  dome.scale.set(1, 0.62, 1);
  dome.position.y = 2.5;
  group.add(dome);
  const stripe = new THREE.Mesh(
    new THREE.SphereGeometry(1.62, 12, 3, 0, Math.PI * 2, 0.3, 0.35),
    new THREE.MeshLambertMaterial({ color: 0xf2efe6, side: THREE.DoubleSide }),
  );
  stripe.scale.set(1, 0.62, 1);
  stripe.position.y = 2.5;
  group.add(stripe);
  const lineMat = new THREE.MeshBasicMaterial({ color: 0x20262a });
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const line = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 2.5, 3), lineMat);
    line.position.set(sx * 0.7, 1.25, sz * 0.7);
    line.rotation.z = -sx * 0.28;
    line.rotation.x = sz * 0.28;
    group.add(line);
  }
  return group;
}

/**
 * Scripted traversal for AI actors (bots and commanders): ladders up cranes, ziplines between cranes and
 * parachute drops. While an actor is travelling the caller skips its normal AI; the system only supplies poses.
 */
export class AiTraversal {
  private active = new Map<number, Travel>();
  private after = new Map<number, number>();

  constructor(private scene: THREE.Scene) {}

  busy(id: number): boolean {
    return this.active.has(id);
  }

  /** Seconds before this actor may start another traversal. */
  ready(id: number, time: number): boolean {
    return time >= (this.after.get(id) ?? 0);
  }

  hold(id: number, until: number): void {
    this.after.set(id, until);
  }

  private begin(id: number, kind: TravelKind, pts: Travel["pts"], speed: number): void {
    let length = 0;
    for (let i = 1; i < pts.length; i++) length += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y, pts[i].z - pts[i - 1].z);
    this.active.set(id, { kind, t: 0, dur: Math.max(0.4, length / speed), pts, canopy: null });
  }

  startLadder(id: number, path: Travel["pts"]): void {
    this.begin(id, "ladder", path, LADDER_SPEED);
  }

  /** Walk-on, cable ride and step-off as one path at zipline speed. */
  startZip(id: number, path: Travel["pts"]): void {
    this.begin(id, "zip", path, ZIP_SPEED);
  }

  /** Parachute drop from `from` to a ground landing; duration follows the height, glide is a smooth arc. */
  startChute(id: number, from: { x: number; y: number; z: number }, landing: { x: number; y: number; z: number }): void {
    const drop = Math.max(1, from.y - landing.y);
    const dur = drop / CHUTE_FALL + 1.1;
    const canopy = makeCanopy(id % 2 === 0 ? 0xd8742a : 0x3a7ac8);
    canopy.position.set(from.x, from.y, from.z);
    this.scene.add(canopy);
    this.active.set(id, { kind: "chute", t: 0, dur, pts: [from, landing], canopy });
  }

  /** Advance the actor's traversal. Returns its pose, or null when it is not travelling. */
  advance(id: number, dt: number): Pose | null {
    const travel = this.active.get(id);
    if (!travel) return null;
    travel.t = Math.min(1, travel.t + dt / travel.dur);
    const u = travel.t;
    let pose: { x: number; y: number; z: number };
    if (travel.kind === "chute") {
      const [a, b] = travel.pts;
      // Horizontal: eased glide. Vertical: near-constant descent with a short free-fall at the start.
      const h = 1 - (1 - u) * (1 - u);
      const v = u < 0.12 ? u * 0.5 : 0.06 + (u - 0.12) * (0.94 / 0.88);
      pose = { x: a.x + (b.x - a.x) * h, y: a.y + (b.y - a.y) * Math.min(1, v), z: a.z + (b.z - a.z) * h };
      if (travel.canopy) {
        travel.canopy.position.set(pose.x, pose.y, pose.z);
        travel.canopy.rotation.z = Math.sin(u * 14) * 0.06;
        travel.canopy.visible = u > 0.1 && u < 0.97;
      }
    } else {
      const segs = travel.pts.length - 1;
      const f = u * segs;
      const i = Math.min(segs - 1, Math.floor(f));
      const k = f - i;
      const a = travel.pts[i];
      const b = travel.pts[i + 1];
      pose = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k };
    }
    const done = travel.t >= 1;
    if (done) this.finish(id);
    return { ...pose, done, kind: travel.kind };
  }

  private finish(id: number): void {
    const travel = this.active.get(id);
    if (travel?.canopy) {
      travel.canopy.visible = false;
      this.scene.remove(travel.canopy);
      travel.canopy.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          (m.material as THREE.Material).dispose();
        }
      });
    }
    this.active.delete(id);
  }

  cancel(id: number): void {
    this.finish(id);
  }

  /** Drop traversals (and canopies) for actors that are no longer alive. */
  prune(isLive: (id: number) => boolean): void {
    for (const id of [...this.active.keys()]) if (!isLive(id)) this.finish(id);
  }

  clear(): void {
    for (const id of [...this.active.keys()]) this.finish(id);
    this.after.clear();
  }
}

/** Player parachute input -> glide velocity. `forwardInput` is -1..1 (W = 1). */
export function glideSpeed(forwardInput: number): number {
  const t = (Math.max(-1, Math.min(1, forwardInput)) + 1) / 2;
  return CHUTE_GLIDE_MIN + (CHUTE_GLIDE_MAX - CHUTE_GLIDE_MIN) * t;
}
