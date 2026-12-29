import * as THREE from "three";
import type { CityMap } from "./map";

/** Max range as a fraction of the full map width (the distance across the whole map). */
export const MORTAR_RANGE_FRACTION = 0.6;
/** Flight time at zero range and at max range, in seconds; it scales linearly in between. */
export const MORTAR_FLIGHT_MIN = 2.0;
export const MORTAR_FLIGHT_MAX = 4.0;
/** The pit only reloads once the previous round has landed and exploded, this many seconds later. */
export const MORTAR_RELOAD_AFTER_IMPACT = 2.0;
/** How close (and facing) the player must stand to use the pit. */
export const MORTAR_USE_RANGE = 3.4;
/** Blast spec: identical to a small propane tank. */
export const MORTAR_BLAST_RADIUS = 3.6;
export const MORTAR_BLAST_DAMAGE = 52;

export type MortarPhase = "ready" | "flight" | "reloading";

export interface MortarShell {
  mesh: THREE.Object3D;
  sx: number;
  sy: number;
  sz: number;
  tx: number;
  tz: number;
  t: number;
  duration: number;
  peak: number;
}

export interface MortarState {
  id: string;
  baseId: string;
  faction: "blue" | "red";
  x: number;
  y: number;
  z: number;
  tube: THREE.Group;
  phase: MortarPhase;
  /** Seconds left in the post-impact reload. */
  reload: number;
  aimX: number;
  aimZ: number;
  shell: MortarShell | null;
  shots: number;
}

export function mortarMaxRange(mapHalf: number): number {
  return mapHalf * 2 * MORTAR_RANGE_FRACTION;
}

export function mortarFlightTime(dist: number, maxRange: number): number {
  const f = Math.max(0, Math.min(1, dist / maxRange));
  return MORTAR_FLIGHT_MIN + (MORTAR_FLIGHT_MAX - MORTAR_FLIGHT_MIN) * f;
}

/** Clamp a target to the circle of radius `max` around the pit. */
export function clampToRange(px: number, pz: number, x: number, z: number, max: number): { x: number; z: number } {
  const dx = x - px;
  const dz = z - pz;
  const d = Math.hypot(dx, dz);
  if (d <= max) return { x, z };
  return { x: px + (dx / d) * max, z: pz + (dz / d) * max };
}

/** Mortar tube mounted on a base plate and bipod. The group yaws toward the target. */
export function makeMortarTube(): THREE.Group {
  const root = new THREE.Group();
  const steel = new THREE.MeshLambertMaterial({ color: 0x4a5258 });
  const dark = new THREE.MeshLambertMaterial({ color: 0x2c3338 });
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.55, 0.1, 10), dark);
  plate.position.y = 0.12;
  const pivot = new THREE.Group();
  pivot.position.set(0, 0.2, 0);
  // Tilt 62 degrees from horizontal toward +z.
  pivot.rotation.x = Math.PI / 2 - 1.08;
  const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 1.3, 10), steel);
  tube.position.y = 0.65;
  const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.12, 0.1, 10), dark);
  muzzle.position.y = 1.3;
  pivot.add(tube, muzzle);
  const legA = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.8), dark);
  legA.position.set(0.28, 0.5, 0.2);
  legA.rotation.set(0.5, 0, -0.35);
  const legB = legA.clone();
  legB.position.x = -0.28;
  legB.rotation.z = 0.35;
  root.add(plate, pivot, legA, legB);
  return root;
}

/** Muzzle position and unit-yaw direction for a given target. */
export function muzzleOf(m: MortarState, yaw: number): { x: number; y: number; z: number } {
  return { x: m.x + Math.sin(yaw) * 0.55, y: m.y + 1.25, z: m.z + Math.cos(yaw) * 0.55 };
}

/** Arc height scales with range so shots always lob well over rooftops. */
export function shellPeak(dist: number): number {
  return 9 + dist * 0.28;
}

export function shellPosition(shell: MortarShell, out: { x: number; y: number; z: number }): void {
  const s = Math.min(1, shell.t / shell.duration);
  out.x = shell.sx + (shell.tx - shell.sx) * s;
  out.z = shell.sz + (shell.tz - shell.sz) * s;
  out.y = shell.sy + (0.2 - shell.sy) * s + shell.peak * 4 * s * (1 - s);
}

export interface OverlayUnit {
  x: number;
  z: number;
  color: string;
  r: number;
}

/**
 * Enlarged top-down map shown while manning a mortar. Dragging anywhere on the map (mouse or touch) moves the
 * targeting reticle; it is clamped to the circular range boundary around the pit.
 */
export class MortarOverlay {
  private readonly root = document.getElementById("mortar-ui") as HTMLElement;
  private readonly canvas = document.getElementById("mortar-map") as HTMLCanvasElement;
  private readonly status = document.getElementById("mortar-status") as HTMLElement;
  private readonly info = document.getElementById("mortar-info") as HTMLElement;
  private readonly fireBtn = document.getElementById("mortar-fire") as HTMLButtonElement;
  private readonly exitBtn = document.getElementById("mortar-exit") as HTMLButtonElement;
  private dragging = false;
  private touchId = -1;
  private pit: { x: number; z: number } | null = null;
  private artillery = false;
  private maxRange = 1;
  private half = 62;
  onAim: (x: number, z: number) => void = () => {};
  onFire: () => void = () => {};
  onExit: () => void = () => {};

  constructor() {
    const c = this.canvas;
    const r = this.root;
    // Native touch (non-passive) drives the reticle on phones; the whole overlay swallows touches so the HUD sticks
    // underneath never see them. Tapping or dragging anywhere on the map aims. Mouse is a separate fallback.
    const swallow = (e: TouchEvent) => {
      if (this.visible) e.preventDefault();
    };
    r.addEventListener("touchstart", swallow, { passive: false });
    r.addEventListener("touchmove", swallow, { passive: false });
    r.addEventListener("touchend", swallow, { passive: false });
    c.addEventListener(
      "touchstart",
      (e) => {
        e.preventDefault();
        const t = e.changedTouches[0];
        if (!t || this.touchId >= 0) return;
        this.touchId = t.identifier;
        this.aimAt(t.clientX, t.clientY);
      },
      { passive: false },
    );
    const track = (end: boolean) => (e: TouchEvent) => {
      if (this.touchId < 0) return;
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier !== this.touchId) continue;
        e.preventDefault();
        if (end) this.touchId = -1;
        else this.aimAt(t.clientX, t.clientY);
      }
    };
    window.addEventListener("touchmove", track(false), { passive: false });
    window.addEventListener("touchend", track(true), { passive: false });
    window.addEventListener("touchcancel", track(true), { passive: false });
    c.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "mouse") return;
      e.preventDefault();
      this.dragging = true;
      this.aimAt(e.clientX, e.clientY);
    });
    window.addEventListener("pointermove", (e) => {
      if (e.pointerType === "mouse" && this.dragging) this.aimAt(e.clientX, e.clientY);
    });
    window.addEventListener("pointerup", (e) => {
      if (e.pointerType === "mouse") this.dragging = false;
    });
    // FIRE / EXIT respond to touch immediately, de-duplicated against the synthesized click.
    const press = (btn: HTMLButtonElement, fn: () => void) => {
      let last = 0;
      const go = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        const now = performance.now();
        if (now - last < 350) return;
        last = now;
        if (!btn.disabled) fn();
      };
      btn.addEventListener("touchstart", go, { passive: false });
      btn.addEventListener("click", go);
    };
    press(this.fireBtn, () => this.onFire());
    press(this.exitBtn, () => this.onExit());
  }

  get visible(): boolean {
    return !this.root.classList.contains("hidden");
  }

  open(pit: { x: number; z: number }, maxRange: number, half: number): void {
    this.pit = pit;
    this.artillery = false;
    this.maxRange = maxRange;
    this.half = half;
    this.setLabels("MORTAR", "FIRE", "EXIT");
    this.root.classList.remove("hidden");
  }

  /** Artillery targeting: same map, reticle anywhere on the map with the barrage circle around it. */
  openArtillery(half: number): void {
    this.pit = null;
    this.artillery = true;
    this.half = half;
    this.setLabels("ARTILLERY BARRAGE", "FIRE ARTILLERY", "CANCEL");
    this.status.textContent = "TARGET";
    this.status.dataset.phase = "ready";
    this.info.textContent = "Drag the reticle anywhere, then FIRE ARTILLERY";
    this.fireBtn.disabled = false;
    this.root.classList.remove("hidden");
  }

  private setLabels(title: string, fire: string, exit: string): void {
    const t = this.root.querySelector(".mortar-title");
    if (t) t.textContent = title;
    this.fireBtn.textContent = fire;
    this.exitBtn.textContent = exit;
  }

  close(): void {
    this.dragging = false;
    this.touchId = -1;
    this.artillery = false;
    this.root.classList.add("hidden");
  }

  private worldFrom(clientX: number, clientY: number): { x: number; z: number } {
    const rect = this.canvas.getBoundingClientRect();
    const u = (clientX - rect.left) / rect.width;
    const v = (clientY - rect.top) / rect.height;
    const span = this.span();
    return { x: (0.5 - u) * span, z: (0.5 - v) * span };
  }

  private span(): number {
    return this.half * 2 + 6;
  }

  private aimAt(clientX: number, clientY: number): void {
    const w = this.worldFrom(clientX, clientY);
    this.onAim(w.x, w.z);
  }

  /** Update buttons and text. `eta` is seconds until the round in flight lands. */
  setStatus(phase: MortarPhase, reload: number, dist: number, flight: number, eta: number): void {
    const label = phase === "flight" ? "IN FLIGHT" : phase === "reloading" ? "RELOADING" : "READY";
    this.status.textContent = label;
    this.status.dataset.phase = phase;
    const detail =
      phase === "flight" ? `Impact in ${eta.toFixed(1)}s`
      : phase === "reloading" ? `Ready in ${reload.toFixed(1)}s`
      : "Drag the reticle, then FIRE";
    this.info.textContent = `${detail} · Range ${dist.toFixed(0)}m / ${this.maxRange.toFixed(0)}m · Flight ${flight.toFixed(1)}s`;
    this.fireBtn.disabled = phase !== "ready";
  }

  draw(
    city: CityMap,
    aim: { x: number; z: number },
    shell: { x: number; z: number } | null,
    units: OverlayUnit[],
    bases: Array<{ x: number; z: number; color: string; name: string }>,
    facing: { x: number; z: number; yaw: number } | null = null,
  ): void {
    if (!this.pit && !this.artillery) return;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    const size = this.canvas.width;
    const scale = size / this.span();
    const tx = (x: number) => size / 2 - x * scale; // x mirrored: true top-down view, same as the minimap
    const tz = (z: number) => size / 2 - z * scale;
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = "#1b2128";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#2b3138";
    ctx.fillRect(tx(city.half), tz(city.half), city.half * 2 * scale, city.half * 2 * scale);
    ctx.fillStyle = "#4a525b";
    for (const r of city.roads) ctx.fillRect(tx(r.x + r.w / 2), tz(r.z + r.d / 2), r.w * scale, r.d * scale);
    ctx.fillStyle = "#6b6258";
    for (const s of city.shells) ctx.fillRect(tx(s.maxX), tz(s.maxZ), (s.maxX - s.minX) * scale, (s.maxZ - s.minZ) * scale);
    for (const b of city.smallBuildings) ctx.fillRect(tx(b.x) - 2, tz(b.z) - 2, 4, 4);

    for (const base of bases) {
      ctx.strokeStyle = base.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(tx(base.x), tz(base.z), 5.2 * scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = base.color;
      ctx.font = "11px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(base.name, tx(base.x), tz(base.z) - 5.8 * scale - 3);
    }
    for (const u of units) {
      ctx.fillStyle = u.color;
      ctx.beginPath();
      ctx.arc(tx(u.x), tz(u.z), u.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player direction triangle: the tip points where the player faces (forward = sin/cos yaw, map y = -z).
    if (facing) {
      ctx.save();
      ctx.translate(tx(facing.x), tz(facing.z));
      ctx.rotate(-facing.yaw); // forward (sin,cos yaw) on the x/z-negated canvas
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#0c1218";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, -11);
      ctx.lineTo(7, 8);
      ctx.lineTo(-7, 8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    if (this.pit) {
      // 60% range boundary.
      ctx.save();
      ctx.setLineDash([10, 7]);
      ctx.strokeStyle = "#ffcf5a";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(tx(this.pit.x), tz(this.pit.z), this.maxRange * scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Pit marker and line to the reticle.
      ctx.strokeStyle = "rgba(255,255,255,0.45)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(tx(this.pit.x), tz(this.pit.z));
      ctx.lineTo(tx(aim.x), tz(aim.z));
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(tx(this.pit.x), tz(this.pit.z), 5, 0, Math.PI * 2);
      ctx.fill();
    }

    if (shell) {
      ctx.fillStyle = "#ffe08a";
      ctx.beginPath();
      ctx.arc(tx(shell.x), tz(shell.z), 5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Reticle: blast radius ring plus crosshair.
    const ax = tx(aim.x);
    const az = tz(aim.z);
    ctx.strokeStyle = "#ff5a4a";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    if (this.artillery) {
      // Barrage circle (two bases across), dashed, with a faint fill.
      ctx.save();
      ctx.setLineDash([8, 6]);
      ctx.fillStyle = "rgba(255,90,74,0.14)";
      ctx.beginPath();
      ctx.arc(ax, az, ARTILLERY_RADIUS * scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(ax, az, (this.artillery ? ARTILLERY_BLAST_RADIUS : MORTAR_BLAST_RADIUS) * scale, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ax, az, 14, 0, Math.PI * 2);
    ctx.moveTo(ax - 22, az);
    ctx.lineTo(ax + 22, az);
    ctx.moveTo(ax, az - 22);
    ctx.lineTo(ax, az + 22);
    ctx.stroke();
  }
}

/** Artillery Barrage streak: mortar shells with a wider blast, 12 over 10s inside a two-base-wide circle. */
export const ARTILLERY_BLAST_RADIUS = MORTAR_BLAST_RADIUS * 1.75;
export const ARTILLERY_SHELLS = 12;
export const ARTILLERY_SECONDS = 10;
/** Target circle radius: two base capture diameters across (a capture ring has radius ~5.2). */
export const ARTILLERY_RADIUS = 10.4;

/** A random point inside the barrage circle from two uniform [0,1) samples (area-uniform). */
export function artilleryScatter(cx: number, cz: number, radius: number, u: number, v: number): { x: number; z: number } {
  const r = Math.sqrt(u) * radius;
  const a = v * Math.PI * 2;
  return { x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r };
}
