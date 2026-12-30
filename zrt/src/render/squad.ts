/**
 * Squad rendering: every squad member (initial squad, helicopter / fast-rope reinforcements, roof landings) is drawn
 * with Urban Front's own blue-team soldier model (`makeSoldier("blue")`: uniform, vest, helmet, pads, backpack) and
 * holds a rifle from Urban Front's held-weapon meshes in its rifle-ready pose. This is the ONLY render path for
 * bots; they are never written into the instanced civilian / friendly meshes in people.ts.
 */
import * as THREE from "three";
import { animateSoldier, makeSoldier, setSoldierWeapon, type SoldierModel } from "../../../src/models";
import type { Bot, Sim } from "../sim/sim";

/** Seconds the muzzle flash stays lit after a shot. */
export const FLASH_S = 0.07;
/** Seconds the weapon stays shouldered after firing before dropping back to low-ready. */
const AIM_HOLD_S = 0.9;

interface Entry {
  model: SoldierModel;
  flashT: number;
  aimT: number;
}

export class SquadView {
  readonly group = new THREE.Group();
  private entries = new Map<Bot, Entry>();
  private bySlot = new Map<number, Bot>();

  /** Number of squad soldier models currently in the scene. */
  get count(): number {
    return this.entries.size;
  }

  modelFor(bot: Bot): SoldierModel | undefined {
    return this.entries.get(bot)?.model;
  }

  /** A bot fired (sim "shot" event carrying its crowd slot): light the muzzle flash and shoulder the weapon. */
  fired(slot: number): void {
    const bot = this.bySlot.get(slot);
    const e = bot && this.entries.get(bot);
    if (!e) return;
    e.flashT = FLASH_S;
    e.aimT = AIM_HOLD_S;
  }

  update(sim: Sim, dt: number): void {
    const seen = new Set<Bot>();
    this.bySlot.clear();
    for (const b of sim.bots) {
      this.bySlot.set(b.slot, b);
      let e = this.entries.get(b);
      if (!e) {
        const model = makeSoldier("blue");
        setSoldierWeapon(model, "rifle");
        e = { model, flashT: 0, aimT: 0 };
        this.entries.set(b, e);
        this.group.add(model.root);
      }
      seen.add(b);
      const m = e.model;
      // A bot still on the rope (not yet alive) is drawn too, hanging from the helicopter.
      const live = b.alive || b.roping;
      m.root.position.set(b.x, b.y, b.z);
      m.root.rotation.y = b.yaw;
      e.aimT = Math.max(0, e.aimT - dt);
      e.flashT = Math.max(0, e.flashT - dt);
      animateSoldier(m, dt, {
        x: b.x,
        y: b.y,
        z: b.z,
        alive: live,
        crouch: false,
        sprint: b.speed > 5,
        aim: e.aimT > 0 ? 1 : 0.7,
        reloading: false,
        weapon: "rifle",
      });
      m.flash.visible = live && e.flashT > 0;
    }
    for (const [b, e] of this.entries) {
      if (seen.has(b)) continue;
      this.group.remove(e.model.root);
      this.entries.delete(b);
    }
  }
}
