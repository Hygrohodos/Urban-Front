import * as THREE from "three";
import { NUKE_ARM_RANGE, NUKE_SLOWMO_SECONDS, DEFAULT_POPULATION, MAX_ACTORS, RULES, minimapShowsZombies, STRESS_MAX, STRESS_MIN, DIFFICULTIES, type Difficulty } from "./config";
import { generateMap } from "./map/gen";
import { CityView } from "./render/city";
import { PeopleView } from "./render/people";
import { SquadView } from "./render/squad";
import { ZrtAudio } from "./render/audio";
import { Sim, EYE, EYE_CROUCH, type Controls } from "./sim/sim";
import { buildIndicators, relBearing, IND_BINS, TAG_FLASH_S } from "./sim/indicators";
import { KIND_ZOMBIE } from "./sim/crowd";
import { currentWeapon, NADE_BLAST } from "./sim/gear";
import { QUALITIES, loadSettings, qualityParams, saveSettings, type Quality } from "./settings";
import { WEAPONS } from "../../src/data";
import { PRIMARIES, buyWeapon, equipWeapon, loadArmory, loadoutWeapons, saveArmory, statBars } from "./armory";
import { gunSpec } from "../../src/guns";
import type { WeaponId } from "../../src/types";
import { makeGrenadeMesh, makeResupplyStation } from "../../src/models";
import { Fx } from "../../src/fx";
import { NightRig, timeOfDay } from "./render/night";

declare global {
  interface Window {
    __ZRT__?: unknown;
  }
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const settings = loadSettings();
const armory = loadArmory();
// Phones: any of coarse pointer, ontouchstart or maxTouchPoints counts (some Android browsers report (pointer: coarse) false).
const touch = matchMedia("(pointer: coarse)").matches || "ontouchstart" in window || (navigator.maxTouchPoints ?? 0) > 0;
document.documentElement.classList.toggle("touch-device", touch);

// ------------------------------------------------------------------ renderer + scene
const canvas = $<HTMLCanvasElement>("view");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: settings.quality !== "low", powerPreference: "high-performance" });
const scene = new THREE.Scene();
const SKY = 0xa8c0d2;
scene.background = new THREE.Color(SKY);
scene.fog = new THREE.Fog(SKY, 50, 250);
const camera = new THREE.PerspectiveCamera(72, 1, 0.1, 420);
camera.rotation.order = "YXZ";
const hemi = new THREE.HemisphereLight(0xe4efff, 0x59564e, 1.35);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff0d8, 1.6);
sun.position.set(90, 160, 50);
scene.add(sun);

const map = generateMap();
const city = new CityView(map);
scene.add(city.group);
scene.add(camera);
const nightRig = new NightRig(scene, camera, map);

/** Day or night lighting for the next mission (and the menu backdrop): Urban Front's night palette, sky and ambient light. */
function applyTimeOfDay(night: boolean): void {
  if (night) {
    const tod = timeOfDay(true);
    scene.background = new THREE.Color(tod.background);
    scene.fog = new THREE.Fog(tod.fog, tod.fogNear, tod.fogFar);
    hemi.color.setHex(tod.hemiSky);
    hemi.groundColor.setHex(tod.hemiGround);
    hemi.intensity = tod.hemiIntensity;
    sun.color.setHex(tod.sun);
    sun.intensity = tod.sunIntensity;
  } else {
    scene.background = new THREE.Color(SKY);
    scene.fog = new THREE.Fog(SKY, 50, qualityParams(settings.quality).fogFar);
    hemi.color.setHex(0xe4efff);
    hemi.groundColor.setHex(0x59564e);
    hemi.intensity = 1.35;
    sun.color.setHex(0xfff0d8);
    sun.intensity = 1.6;
  }
  city.setNight(night);
  nightRig.enable(night, settings.quality);
  $("btn-torch").classList.toggle("hidden", !night);
  $("btn-torch").classList.toggle("on", night);
}
const people = new PeopleView(MAX_ACTORS);
scene.add(people.group);
const squad = new SquadView();
scene.add(squad.group);
const audio = new ZrtAudio();

// First-person viewmodel: Urban Front's procedural gun designs (src/guns.ts), one group per weapon, child of the camera.
const gunMats = new Map<number, THREE.MeshLambertMaterial>();
function gunMat(c: number): THREE.MeshLambertMaterial {
  let m = gunMats.get(c);
  if (!m) gunMats.set(c, (m = new THREE.MeshLambertMaterial({ color: c })));
  return m;
}
const gunModels = new Map<WeaponId, THREE.Group>();
function gunModel(id: WeaponId): THREE.Group {
  let g = gunModels.get(id);
  if (g) return g;
  const spec = gunSpec(id);
  g = new THREE.Group();
  const mags: THREE.Mesh[] = [];
  // Minigun barrel cluster: "spin" parts live in a pivot group on the barrel axis so they orbit it.
  const spinPivot = new THREE.Group();
  spinPivot.position.set(0, -0.01, 0);
  let hasSpin = false;
  for (const p of spec.parts) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(p.w, p.h, p.d), gunMat(p.c));
    m.position.set(p.x, p.y, p.z);
    if (p.tag === "spin") {
      m.position.y += 0.01;
      spinPivot.add(m);
      hasSpin = true;
      continue;
    }
    if (p.tag === "mag") {
      m.userData.baseY = p.y;
      mags.push(m);
    }
    g.add(m);
  }
  g.userData.mags = mags;
  if (hasSpin) {
    g.add(spinPivot);
    g.userData.spin = spinPivot;
  }
  g.rotation.y = Math.PI; // Urban Front guns point down +z; the camera looks down -z.
  gunModels.set(id, g);
  return g;
}
const viewmodel = new THREE.Group();
viewmodel.position.set(0.18, -0.2, -0.45);
camera.add(viewmodel);
let viewGun: WeaponId | null = null;
function setViewGun(id: WeaponId): void {
  if (viewGun === id) return;
  if (viewGun) viewmodel.remove(gunModel(viewGun));
  viewGun = id;
  viewmodel.add(gunModel(id));
}
scene.add(camera);
// Muzzle flash and recoil kick on every player shot; the crosshair flashes red on a zombie hit.
let kick = 0;
const flash = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.22), new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.9, depthTest: false }));
flash.position.set(0, 0.02, -0.95);
flash.renderOrder = 10;
flash.visible = false;
viewmodel.add(flash);
let hitTimer = 0;
let minigunAngle = 0;

// Ammo crates (one in every sixth building) and live grenades.
const crateMeshes: THREE.Group[] = [];
for (const c of map.ammoCrates) {
  const m = makeResupplyStation(); // Urban Front's resupply point model
  m.position.set(c.x, c.y, c.z);
  scene.add(m);
  crateMeshes.push(m);
}
// Minigun supply drop: crate under a parachute with a tall beacon column until picked up.
const dropGroup = new THREE.Group();
dropGroup.visible = false;
{
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.55, 0.65), new THREE.MeshLambertMaterial({ color: 0x8a2b2b }));
  box.position.y = 0.28;
  const band = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.1, 0.67), new THREE.MeshBasicMaterial({ color: 0xffd23a }));
  band.position.y = 0.3;
  const chute = new THREE.Mesh(new THREE.ConeGeometry(1.8, 1.1, 10, 1, true), new THREE.MeshLambertMaterial({ color: 0xf2f2f2, side: THREE.DoubleSide }));
  chute.position.y = 3;
  chute.name = "chute";
  const beacon = new THREE.Mesh(
    new THREE.CylinderGeometry(0.25, 0.25, 60, 8, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffd23a, transparent: true, opacity: 0.35, depthWrite: false }),
  );
  beacon.position.y = 30;
  dropGroup.add(box, band, chute, beacon);
  scene.add(dropGroup);
}
// Nuclear device (70% finale): a hazard-striped case on the roof with a tall orange beacon and a smoke column.
const nukeGroup = new THREE.Group();
nukeGroup.visible = false;
const nukeLamp = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff3a2a }));
{
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.9, 0.9), new THREE.MeshLambertMaterial({ color: 0x4a5058 }));
  body.position.y = 0.45;
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.16, 0.94), new THREE.MeshBasicMaterial({ color: 0xffd23a }));
  stripe.position.y = 0.55;
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.5, 12), new THREE.MeshLambertMaterial({ color: 0x8fd14a }));
  drum.position.y = 1.15;
  nukeLamp.position.set(0.5, 1.0, 0.3);
  const beacon = new THREE.Mesh(
    new THREE.CylinderGeometry(0.35, 0.35, 120, 8, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xff8a2a, transparent: true, opacity: 0.38, depthWrite: false }),
  );
  beacon.position.y = 60;
  const smoke = new THREE.Mesh(
    new THREE.ConeGeometry(2.4, 26, 10, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x777777, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide }),
  );
  smoke.position.y = 14;
  smoke.name = "smoke";
  nukeGroup.add(body, stripe, drum, nukeLamp, beacon, smoke);
  scene.add(nukeGroup);
}
// Urban Front's grenade model, spin, explosion particles/fireball and camera shake.
const nadeMeshes: THREE.Group[] = [];
const fx = new Fx(settings.quality === "high" ? 1 : settings.quality === "medium" ? 0.7 : 0.35);
scene.add(fx.group);
const splinterDir = new THREE.Vector3();
const splinterAt = new THREE.Vector3();
interface BlastFx {
  fire: THREE.Mesh;
  core: THREE.Mesh;
  smoke: THREE.Mesh;
  life: number;
}
const blastFx: BlastFx[] = [];
let shake = 0;
let throwKick = 0;
const NADE_FX_RADIUS = NADE_BLAST;
function spawnBlast(x: number, y: number, z: number, px: number, py: number, pz: number): void {
  const r = NADE_FX_RADIUS;
  const gy = Math.max(0, sim ? sim.world.groundY(x, z, y, 3) : 0);
  fx.explosion(x, y, z, r, gy);
  const fire = new THREE.Mesh(
    new THREE.SphereGeometry(Math.max(1.05, r * 0.38), 10, 8),
    new THREE.MeshBasicMaterial({ color: 0xffb15a, transparent: true, opacity: 0.88 }),
  );
  fire.position.set(x, y + 0.4, z);
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(Math.max(0.55, r * 0.2), 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xfff1b0, transparent: true, opacity: 0.92 }),
  );
  core.position.set(x, y + 0.6, z);
  const smoke = new THREE.Mesh(
    new THREE.SphereGeometry(Math.max(0.7, r * 0.26), 8, 6),
    new THREE.MeshBasicMaterial({ color: 0x3a3d42, transparent: true, opacity: 0.55 }),
  );
  smoke.position.set(x, y + 1.1, z);
  scene.add(fire, core, smoke);
  blastFx.push({ fire, core, smoke, life: 0.62 });
  const d = Math.hypot(px - x, py + 1.2 - y, pz - z);
  const amp = Math.max(0, 1 - d / 42) * Math.min(1.3, 0.45 + r * 0.14);
  shake = Math.min(1.4, Math.max(shake, amp));
}
function updateBlastFx(dt: number): void {
  fx.update(dt);
  for (const b of blastFx) {
    b.life -= dt;
    const t = 1 - Math.max(0, b.life) / 0.62;
    b.fire.scale.setScalar(0.72 + t * 1.15);
    b.core.scale.setScalar(0.85 + t * 0.7);
    b.smoke.scale.setScalar(0.8 + t * 1.6);
    b.smoke.position.y += dt * 1.6;
    (b.fire.material as THREE.MeshBasicMaterial).opacity = 0.88 * (1 - t);
    (b.core.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.92 * (1 - t * 1.15));
    (b.smoke.material as THREE.MeshBasicMaterial).opacity = 0.55 * (1 - t * 0.7);
  }
  for (let i = blastFx.length - 1; i >= 0; i--) {
    const b = blastFx[i];
    if (b.life > 0) continue;
    scene.remove(b.fire, b.core, b.smoke);
    for (const m of [b.fire, b.core, b.smoke]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    blastFx.splice(i, 1);
  }
  shake *= Math.exp(-5.5 * dt);
  if (shake < 0.01) shake = 0;
  throwKick = Math.max(0, throwKick - dt * 4);
}

function applyQuality(): void {
  const qp = qualityParams(settings.quality);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, qp.pixelRatio));
  if (!settings.night) (scene.fog as THREE.Fog).far = qp.fogFar; // night keeps Urban Front's dense short fog
  camera.far = qp.fogFar + 60;
  camera.updateProjectionMatrix();
  resize();
}
function resize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  const pc = $<HTMLCanvasElement>("pings");
  pc.width = w;
  pc.height = h;
}
window.addEventListener("resize", resize);

// ------------------------------------------------------------------ game state
let sim: Sim | null = null;
let running = false;
let paused = false;
let thirdPerson = false;
let resultsAt = 0;
let lastPz = false;
let lastReinf = 0;
let lastKilled = 0;
let lastNukeDrop = false;
/** performance.now() of the detonation (drives the white flash and the slow-mo), 0 = none. */
let nukeAt = 0;

const ctl: Controls = { mx: 0, mz: 0, jump: false, fire: false, barricade: false };
const input = {
  stickX: 0,
  stickZ: 0,
  keys: new Set<string>(),
  fireBtn: false,
  mouseFire: false,
  jumpQueued: false,
  barBtn: false,
  armBtn: false,
  reloadQueued: false,
  swapQueued: false,
  nadeQueued: false,
  adsOn: false,
  crouchOn: false,
};

function show(id: string, on: boolean): void {
  $(id).classList.toggle("hidden", !on);
  // The portrait "rotate" hint must never sit on top of the results buttons.
  if (id === "results") document.documentElement.classList.toggle("results-open", on);
}

function startGame(): void {
  const pop = settings.stress ? settings.population : 300 + Math.floor(Math.random() * 201);
  sim = new Sim({ difficulty: settings.difficulty, population: Math.min(pop, MAX_ACTORS - 8), seed: (Math.random() * 1e9) | 0, map, loadout: loadoutWeapons(armory), night: settings.night });
  applyTimeOfDay(settings.night);
  sim.player.yaw = Math.random() * Math.PI * 2;
  city.updateDoors(true);
  running = true;
  paused = false;
  resultsAt = 0;
  lastPz = false;
  lastReinf = 0;
  lastKilled = 0;
  lastNukeDrop = false;
  nukeAt = 0;
  $("nuke-flash").style.opacity = "0";
  input.armBtn = false;
  show("menu", false);
  show("results", false);
  show("pause", false);
  show("settings", false);
  show("hud", true);
  show("stress", settings.stress);
  $("btn-barricade").classList.add("hidden");
  audio.resume(qualityParams(settings.quality).hrtf);
  toast(`${settings.night ? "Night, " : ""}${RULES[settings.difficulty].label}: find and eliminate every zombie`);
  const lock = !touch;
  if (lock) canvas.requestPointerLock?.();
}

function toMenu(): void {
  running = false;
  sim = null;
  show("hud", false);
  show("results", false);
  show("pause", false);
  show("menu", true);
  refreshMenu();
  if (document.pointerLockElement) document.exitPointerLock();
}

function setPaused(p: boolean): void {
  if (!running || !sim || sim.phase !== "playing") return;
  paused = p;
  show("pause", p);
  if (p) {
    endJoy("stick");
    endJoy("aim");
  }
  if (p && document.pointerLockElement) document.exitPointerLock();
}

// ------------------------------------------------------------------ menu / settings UI
function refreshMenu(): void {
  $("menu-coins").textContent = String(settings.coins);
  const best = settings.bestStars[settings.difficulty];
  $("menu-stars").textContent = best ? "★".repeat(best) : "-";
  document.querySelectorAll<HTMLElement>("[data-difficulty]").forEach((b) => b.classList.toggle("on", b.dataset.difficulty === settings.difficulty));
  document.querySelectorAll<HTMLElement>("[data-tod]").forEach((b) => b.classList.toggle("on", (b.dataset.tod === "night") === settings.night));
  $("difficulty-blurb").textContent = RULES[settings.difficulty].blurb;
}
function refreshSettings(): void {
  document.querySelectorAll<HTMLElement>("[data-quality]").forEach((b) => b.classList.toggle("on", b.dataset.quality === settings.quality));
  ($("sens-range") as HTMLInputElement).value = String(settings.sensitivity);
  $("sens-val").textContent = `${settings.sensitivity.toFixed(2)}x`;
  ($("stress-toggle") as HTMLInputElement).checked = settings.stress;
  ($("pop-range") as HTMLInputElement).value = String(settings.population);
  $("pop-val").textContent = String(settings.population);
  $("pop-row").classList.toggle("hidden", !settings.stress);
}

function renderArmory(): void {
  $("armory-coins").textContent = String(settings.coins);
  const list = $("weapon-list");
  list.innerHTML = "";
  for (const id of PRIMARIES) {
    const def = WEAPONS[id];
    const owned = armory.unlocked.includes(id);
    const row = document.createElement("div");
    row.className = `shop-row${armory.loadout === id ? " selected" : ""}`;
    const bars = statBars(id)
      .map((b) => `<span class="stat"><em>${b.label}</em><i><b style="width:${Math.round(b.v * 100)}%"></b></i></span>`)
      .join("");
    row.innerHTML = `<div><strong>${def.name}</strong><p>${owned ? "Unlocked" : `${def.unlockCost} coins`} · ${def.damage}${def.pellets > 1 ? `x${def.pellets}` : ""} dmg · ${def.mag} mag</p><div class="stats">${bars}</div></div>`;
    const btn = document.createElement("button");
    btn.className = "btn";
    btn.type = "button";
    btn.dataset.weapon = id;
    if (!owned) {
      btn.textContent = "Unlock";
      btn.disabled = settings.coins < def.unlockCost;
      btn.addEventListener("click", () => {
        if (buyWeapon(settings, armory, id)) {
          saveSettings(settings);
          saveArmory(armory);
          renderArmory();
        }
      });
    } else {
      btn.textContent = armory.loadout === id ? "Equipped" : "Equip";
      btn.disabled = armory.loadout === id;
      btn.addEventListener("click", () => {
        if (equipWeapon(armory, id)) {
          saveArmory(armory);
          renderArmory();
        }
      });
    }
    row.appendChild(btn);
    list.appendChild(row);
  }
}
$("btn-armory").addEventListener("click", () => {
  renderArmory();
  show("menu", false);
  show("armory", true);
});
$("btn-armory-back").addEventListener("click", () => {
  show("armory", false);
  show("menu", true);
  refreshMenu();
});
$("btn-armory-deploy").addEventListener("click", () => {
  show("armory", false);
  startGame();
});
$("btn-play").addEventListener("click", startGame);
$("btn-settings").addEventListener("click", () => {
  refreshSettings();
  show("menu", false);
  show("settings", true);
});
$("btn-settings-back").addEventListener("click", () => {
  show("settings", false);
  show("menu", true);
});
document.querySelectorAll<HTMLElement>("[data-difficulty]").forEach((b) =>
  b.addEventListener("click", () => {
    const d = b.dataset.difficulty as Difficulty;
    if (!DIFFICULTIES.includes(d)) return;
    settings.difficulty = d;
    saveSettings(settings);
    refreshMenu();
  }),
);
document.querySelectorAll<HTMLElement>("[data-tod]").forEach((b) =>
  b.addEventListener("click", () => {
    settings.night = b.dataset.tod === "night";
    saveSettings(settings);
    refreshMenu();
    if (!sim) applyTimeOfDay(settings.night); // the menu backdrop previews the choice
  }),
);
document.querySelectorAll<HTMLElement>("[data-quality]").forEach((b) =>
  b.addEventListener("click", () => {
    const q = b.dataset.quality as Quality;
    if (!QUALITIES.includes(q)) return;
    settings.quality = q;
    saveSettings(settings);
    applyQuality();
    refreshSettings();
  }),
);
$("sens-range").addEventListener("input", (e) => {
  settings.sensitivity = Number((e.target as HTMLInputElement).value);
  saveSettings(settings);
  refreshSettings();
});
$("stress-toggle").addEventListener("change", (e) => {
  settings.stress = (e.target as HTMLInputElement).checked;
  saveSettings(settings);
  refreshSettings();
});
$("pop-range").addEventListener("input", (e) => {
  settings.population = Number((e.target as HTMLInputElement).value);
  saveSettings(settings);
  refreshSettings();
});
$("btn-resume").addEventListener("click", () => {
  setPaused(false);
  if (!touch) canvas.requestPointerLock?.();
});
$("btn-quit").addEventListener("click", toMenu);
$("btn-retry").addEventListener("click", startGame);
$("btn-results-menu").addEventListener("click", toMenu);
const stressPop = $<HTMLInputElement>("stress-pop");
stressPop.min = String(STRESS_MIN);
stressPop.max = String(STRESS_MAX);
stressPop.addEventListener("input", () => ($("stress-pop-val").textContent = stressPop.value));
stressPop.addEventListener("change", () => {
  settings.population = Number(stressPop.value);
  saveSettings(settings);
  startGame();
});

// ------------------------------------------------------------------ input
const stickZone = $("stick-zone");
const lookZone = $("aim-zone");

// Joysticks: native Touch Events tracked by Touch.identifier (same as Urban Front); pointer events are mouse-only.
// st.id: -1 idle, otherwise Touch.identifier.
type Joy = { x: number; y: number; active: boolean; id: number; cx: number; cy: number };
const idleJoy = (): Joy => ({ x: 0, y: 0, active: false, id: -1, cx: 0, cy: 0 });
const joys: Record<"stick" | "aim", Joy> = { stick: idleJoy(), aim: idleJoy() };
const joyEls = {
  stick: { base: $("stick-base"), knob: $("stick-knob") },
  aim: { base: $("aim-base"), knob: $("aim-knob") },
};

/** Re-centre the ring under the touch-down point (kept inside the screen). */
function floatJoy(kind: "stick" | "aim", clientX: number, clientY: number): void {
  const st = joys[kind];
  const { base, knob } = joyEls[kind];
  base.style.transition = "none";
  base.style.transform = "translate(0, 0)";
  const rest = base.getBoundingClientRect();
  const r = rest.width / 2;
  const pad = 6;
  const cx = Math.max(r + pad, Math.min(window.innerWidth - r - pad, clientX));
  const cy = Math.max(r + pad, Math.min(window.innerHeight - r - pad, clientY));
  st.cx = cx;
  st.cy = cy;
  base.style.transform = `translate(${cx - (rest.left + r)}px, ${cy - (rest.top + r)}px)`;
  knob.style.transition = "none";
}
/** Offset from the floating centre, clamped to radius 1; the finger may be anywhere on screen. */
function moveJoy(kind: "stick" | "aim", clientX: number, clientY: number): void {
  const st = joys[kind];
  const radius = joyEls[kind].base.offsetWidth / 2 || 56;
  let dx = (clientX - st.cx) / radius;
  let dy = (clientY - st.cy) / radius;
  const len = Math.hypot(dx, dy) || 1;
  if (len > 1) {
    dx /= len;
    dy /= len;
  }
  st.x = dx;
  st.y = dy;
  joyEls[kind].knob.style.transform = `translate(${dx * 28}px, ${dy * 28}px)`;
  syncJoyInput();
}
function endJoy(kind: "stick" | "aim"): void {
  joys[kind] = idleJoy();
  const { base, knob } = joyEls[kind];
  base.style.transition = "transform 0.15s ease-out";
  base.style.transform = "translate(0, 0)";
  knob.style.transition = "transform 0.12s ease-out";
  knob.style.transform = "translate(0, 0)";
  syncJoyInput();
}
function syncJoyInput(): void {
  const s = joys.stick;
  input.stickX = Math.abs(s.x) < 0.08 ? 0 : s.x;
  input.stickZ = Math.abs(s.y) < 0.08 ? 0 : -s.y;
}
function touchStart(e: TouchEvent, kind: "stick" | "aim"): void {
  e.preventDefault();
  const t = e.changedTouches[0];
  const st = joys[kind];
  if (!t || st.active) return;
  st.active = true;
  st.id = t.identifier;
  floatJoy(kind, t.clientX, t.clientY);
  moveJoy(kind, t.clientX, t.clientY);
}
stickZone.addEventListener("touchstart", (e) => touchStart(e, "stick"), { passive: false });
lookZone.addEventListener("touchstart", (e) => touchStart(e, "aim"), { passive: false });
const touchTrack = (end: boolean) => (e: TouchEvent) => {
  for (const kind of ["stick", "aim"] as const) {
    const st = joys[kind];
    if (!st.active || st.id < 0) continue;
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier !== st.id) continue;
      e.preventDefault();
      if (end) endJoy(kind);
      else moveJoy(kind, t.clientX, t.clientY);
    }
  }
};
window.addEventListener("touchmove", touchTrack(false), { passive: false });
window.addEventListener("touchend", touchTrack(true), { passive: false });
window.addEventListener("touchcancel", touchTrack(true), { passive: false });
// Block browser scroll / pull-to-refresh / pinch while fingers are on the game.
for (const el of [stickZone, lookZone, canvas, $("hud")]) {
  el.addEventListener("touchmove", (e) => e.cancelable && e.preventDefault(), { passive: false });
}
document.addEventListener("gesturestart", (e) => e.preventDefault());

// Mouse (desktop): the look zone grabs pointer lock and fires. Pointer events are mouse-only.
lookZone.addEventListener("pointerdown", (e) => {
  if (e.pointerType !== "mouse") return;
  if (!document.pointerLockElement) canvas.requestPointerLock?.();
  else input.mouseFire = true;
});
lookZone.addEventListener("pointerup", (e) => {
  if (e.pointerType === "mouse") input.mouseFire = false;
});
function look(dx: number, dy: number, k: number): void {
  if (!sim || !running || paused) return;
  sim.player.yaw -= dx * k * settings.sensitivity;
  sim.player.pitch = Math.max(-1.35, Math.min(1.35, sim.player.pitch - dy * k * settings.sensitivity));
}
/** Aim-stick turn rate (Urban Front: 2.5 / 1.7 rad/s at full deflection), scaled by sensitivity and ADS. */
function applyAimStick(dt: number): void {
  if (!sim || !running || paused || !joys.aim.active) return;
  const k = settings.sensitivity * (input.adsOn || rightMouse ? 0.45 : 1);
  sim.player.yaw -= joys.aim.x * 2.5 * dt * k;
  sim.player.pitch = Math.max(-1.35, Math.min(1.35, sim.player.pitch - joys.aim.y * 1.7 * dt * k));
}
window.addEventListener("mousemove", (e) => {
  if (document.pointerLockElement === canvas) look(e.movementX, e.movementY, 0.0024);
});
document.addEventListener("pointerlockchange", () => {
  if (!document.pointerLockElement && running && sim?.phase === "playing" && !paused && !touch) setPaused(true);
});

/** Buttons: Touch.identifier tracked touchstart (passive:false) for phones, pointer events for the mouse only. */
function bindButton(id: string, down: () => void, up?: () => void, drag?: boolean): void {
  const el = $(id);
  let tid = -1;
  let lx = 0;
  let ly = 0;
  const press = (): void => {
    el.classList.add("active");
    down();
  };
  const release = (): void => {
    el.classList.remove("active");
    up?.();
  };
  el.addEventListener(
    "touchstart",
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      const t = e.changedTouches[0];
      if (!t || tid >= 0) return;
      tid = t.identifier;
      lx = t.clientX;
      ly = t.clientY;
      press();
    },
    { passive: false },
  );
  const track = (end: boolean) => (e: TouchEvent) => {
    if (tid < 0) return;
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier !== tid) continue;
      e.preventDefault();
      if (end) {
        tid = -1;
        release();
      } else {
        // FIRE is draggable like Urban Front: sliding the firing finger turns the camera.
        if (drag) look(t.clientX - lx, t.clientY - ly, 0.0042);
        lx = t.clientX;
        ly = t.clientY;
      }
    }
  };
  window.addEventListener("touchmove", track(false), { passive: false });
  window.addEventListener("touchend", track(true), { passive: false });
  window.addEventListener("touchcancel", track(true), { passive: false });
  el.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse") return;
    e.preventDefault();
    press();
  });
  el.addEventListener("pointerup", (e) => {
    if (e.pointerType === "mouse") release();
  });
  el.addEventListener("pointerleave", (e) => {
    if (e.pointerType === "mouse" && el.classList.contains("active")) release();
  });
}
function holdButton(id: string, set: (on: boolean) => void, drag = false): void {
  bindButton(id, () => set(true), () => set(false), drag);
}
function tapButton(id: string, fn: () => void): void {
  bindButton(id, fn);
}
let fireHeld = 0;
const setFire = (on: boolean): void => {
  fireHeld = Math.max(0, fireHeld + (on ? 1 : -1));
  input.fireBtn = fireHeld > 0;
};
holdButton("btn-fire", setFire, true);
holdButton("btn-fire-left", setFire, true);
holdButton("btn-barricade", (on) => (input.barBtn = on));
holdButton("btn-arm", (on) => (input.armBtn = on));
const toggleTorch = (): void => {
  if (!nightRig.on) return;
  nightRig.setTorch(!nightRig.torchOn);
  $("btn-torch").classList.toggle("on", nightRig.torchOn);
};
tapButton("btn-torch", toggleTorch);
tapButton("btn-reload", () => (input.reloadQueued = true));
tapButton("btn-swap", () => (input.swapQueued = true));
tapButton("btn-nade", () => (input.nadeQueued = true));
tapButton("btn-ads", () => {
  input.adsOn = !input.adsOn;
  $("btn-ads").classList.toggle("on", input.adsOn);
});
tapButton("btn-crouch", () => {
  input.crouchOn = !input.crouchOn;
  $("btn-crouch").classList.toggle("on", input.crouchOn);
});
tapButton("btn-jump", () => (input.jumpQueued = true));
tapButton("btn-cam", () => (thirdPerson = !thirdPerson));
tapButton("btn-pause", () => setPaused(true));
window.addEventListener("keydown", (e) => {
  input.keys.add(e.code);
  if (e.code === "Space") input.jumpQueued = true;
  if (e.code === "KeyV") thirdPerson = !thirdPerson;
  if (e.code === "KeyT") toggleTorch();
  if (e.code === "KeyR") input.reloadQueued = true;
  if (e.code === "KeyQ" || e.code === "Digit1" || e.code === "Digit2" || e.code === "Digit3") input.swapQueued = true;
  if (e.code === "KeyG") input.nadeQueued = true;
  if (e.code === "KeyC") {
    input.crouchOn = !input.crouchOn;
    $("btn-crouch").classList.toggle("on", input.crouchOn);
  }
  if (e.code === "Escape" || e.code === "KeyP") setPaused(!paused);
});
window.addEventListener("keyup", (e) => input.keys.delete(e.code));
window.addEventListener("mousedown", (e) => {
  if (e.button === 0 && document.pointerLockElement === canvas) input.mouseFire = true;
  if (e.button === 2) rightMouse = true;
});
window.addEventListener("mouseup", (e) => {
  input.mouseFire = false;
  if (e.button === 2) rightMouse = false;
});
window.addEventListener("contextmenu", (e) => e.preventDefault());
document.addEventListener("visibilitychange", () => {
  if (document.hidden) setPaused(true);
});
for (const id of ["stick-zone", "aim-zone"]) $(id).addEventListener("contextmenu", (e) => e.preventDefault());

function buildControls(): void {
  const k = input.keys;
  let mx = input.stickX;
  let mz = input.stickZ;
  if (k.has("KeyW") || k.has("ArrowUp")) mz += 1;
  if (k.has("KeyS") || k.has("ArrowDown")) mz -= 1;
  if (k.has("KeyD") || k.has("ArrowRight")) mx += 1;
  if (k.has("KeyA") || k.has("ArrowLeft")) mx -= 1;
  const l = Math.hypot(mx, mz);
  if (l > 1) {
    mx /= l;
    mz /= l;
  }
  ctl.mx = mx;
  ctl.mz = mz;
  ctl.fire = input.fireBtn || input.mouseFire;
  ctl.autoFire = autoFireOn();
  ctl.barricade = input.barBtn || k.has("KeyE");
  ctl.arm = input.armBtn || k.has("KeyF");
  ctl.jump = input.jumpQueued;
  input.jumpQueued = false;
  ctl.reload = input.reloadQueued;
  ctl.swap = input.swapQueued;
  ctl.grenade = input.nadeQueued;
  input.reloadQueued = input.swapQueued = input.nadeQueued = false;
  ctl.crouch = input.crouchOn;
  ctl.ads = input.adsOn || rightMouse;
}
let rightMouse = false;

/** Auto-fire like Urban Front: saved choice, otherwise on for touch devices only. */
function autoFireOn(): boolean {
  return settings.autoFire ?? touch;
}
function refreshAuto(): void {
  const on = autoFireOn();
  const b = $("btn-auto");
  b.classList.toggle("on", on);
  b.textContent = on ? "AUTO" : "auto";
}
bindButton("btn-auto", () => {
  settings.autoFire = !autoFireOn();
  saveSettings(settings);
  refreshAuto();
});
refreshAuto();

// ------------------------------------------------------------------ HUD
let toastTimer = 0;
function toast(msg: string): void {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove("show"), 2600);
}

const mini = $<HTMLCanvasElement>("minimap");
const mctx = mini.getContext("2d")!;
const miniBg = document.createElement("canvas");
miniBg.width = mini.width;
miniBg.height = mini.height;
{
  const g = miniBg.getContext("2d")!;
  const s = mini.width / map.size;
  g.fillStyle = "#1c2a23";
  g.fillRect(0, 0, mini.width, mini.height);
  for (const b of map.blocks) {
    g.fillStyle = b.kind === "park" ? "#2f6a3a" : b.kind === "plaza" ? "#7f8c7e" : "#2e3b34";
    g.fillRect((b.x0 + 200) * s, (b.z0 + 200) * s, (b.x1 - b.x0) * s, (b.z1 - b.z0) * s);
  }
  for (const b of map.buildings) {
    g.fillStyle = "#6c7d72";
    g.fillRect((b.x0 + 200) * s, (b.z0 + 200) * s, b.size * s, b.size * s);
  }
}

let hudT = 0;
function updateHud(s: Sim): void {
  const pct = s.infectedPct;
  $("inf-pct").textContent = `${pct.toFixed(0)}%`;
  ($("inf-fill") as HTMLElement).style.width = `${pct}%`;
  $("cnt-z").textContent = String(s.zombies);
  $("cnt-c").textContent = String(s.civilians);
  $("cnt-s").textContent = `${s.squadAlive}/${s.reinforcementsDue}`;
  $("cnt-k").textContent = String(s.killsPlayer);
  $("cnt-sk").textContent = String(s.killsSquad);
  ($("hp-fill") as HTMLElement).style.width = `${Math.max(0, s.player.hp)}%`;
  const w = currentWeapon(s.gear);
  const def = WEAPONS[w.id];
  $("ammo-gun").textContent = s.gear.reload > 0 ? "RELOADING" : def.name.toUpperCase().slice(0, 12);
  $("ammo-mag").textContent = String(w.mag);
  $("ammo-res").textContent = w.id === "minigun" ? "belt" : Number.isFinite(w.reserve) ? String(w.reserve) : "∞";
  $("btn-crouch").classList.toggle("disabled", !!s.gear.saved);
  $("ammo-nade").textContent = String(s.gear.grenades);
  $("ammo").classList.toggle("low", w.mag <= Math.ceil(def.mag * 0.25));
  const cand = s.barricadeCandidate;
  const btn = $("btn-barricade");
  btn.classList.toggle("hidden", cand < 0);
  const prompt = $("bar-prompt");
  prompt.classList.toggle("hidden", cand < 0);
  btn.classList.toggle("holding", cand >= 0 && s.barricadeProgress > 0);
  btn.style.setProperty("--p", String(Math.min(1, s.barricadeProgress)));
  if (cand >= 0) {
    const remove = s.barricadeMode === "remove";
    btn.textContent = remove ? "UNBAR" : "BAR";
    prompt.textContent = remove ? "Hold BAR to remove barricade" : "Hold BAR to barricade";
  }
  if (s.patientZeroSpawned && !lastPz) {
    lastPz = true;
    toast("Patient zero is loose. Eliminate every zombie.");
  }
  if (s.reinforcementsCalled > lastReinf) {
    lastReinf = s.reinforcementsCalled;
    toast(`Reinforcements inbound (${lastReinf}/4)`);
  }
  if (s.crowd.civKilled > lastKilled) {
    lastKilled = s.crowd.civKilled;
    toast(`Civilian down! Friendly fire: ${lastKilled}`);
  }
  updateNukeHud(s);
}

/** Nuke finale HUD: objective banner, ARM button with progress ring, and the big countdown. */
function updateNukeHud(s: Sim): void {
  const n = s.nuke;
  const timer = $("nuke-timer");
  const obj = $("objective");
  const arm = $("btn-arm");
  const hud = $("hud");
  if (!n) {
    timer.classList.add("hidden");
    obj.classList.add("hidden");
    arm.classList.add("hidden");
    hud.classList.remove("countdown");
    return;
  }
  const d = Math.hypot(n.x - s.player.x, n.z - s.player.z);
  const reach = n.landed && !n.armed && Math.abs(n.roofY - s.player.y) < 1.5 && d <= NUKE_ARM_RANGE + 1.5;
  arm.classList.toggle("hidden", !reach);
  arm.classList.toggle("holding", reach && n.armProgress > 0);
  arm.style.setProperty("--p", String(Math.min(1, n.armProgress)));
  const counting = n.armed && !n.detonated;
  timer.classList.toggle("hidden", !counting);
  hud.classList.toggle("countdown", counting);
  timer.textContent = Math.max(0, Math.ceil(n.countdown)).toString();
  timer.classList.toggle("last", counting && n.countdown <= 10);
  obj.classList.toggle("hidden", n.armed);
  if (!n.armed) {
    obj.textContent = reach ? "Hold ARM (F) to arm the device" : `NUCLEAR DEVICE: ${d.toFixed(0)} m, roof of the tall building`;
  }
  const prompt = $("bar-prompt");
  if (reach) {
    prompt.classList.remove("hidden");
    prompt.textContent = "Hold ARM for 5 s";
  }
}

function drawMinimap(s: Sim, t: number): void {
  const sc = mini.width / map.size;
  mctx.clearRect(0, 0, mini.width, mini.height);
  mctx.drawImage(miniBg, 0, 0);
  const px = (s.player.x + 200) * sc;
  const pz = (s.player.z + 200) * sc;
  // Easy only: small red dots for every zombie. Medium/Hard show none (reticle segments only).
  if (minimapShowsZombies(s.difficulty)) {
    const c = s.crowd;
    mctx.fillStyle = "#ff3b3b";
    for (let i = 0; i < c.count; i++) {
      if (c.kind[i] !== KIND_ZOMBIE) continue;
      mctx.fillRect((c.x[i] + 200) * sc - 1.5, (c.z[i] + 200) * sc - 1.5, 3, 3);
    }
  }
  void t;
  // Minigun crate marker (until picked up): pulsing yellow square.
  const md = s.minigunDrop;
  if (md && !md.taken) {
    const r = 3.5 + Math.sin(t * 6) * 1.2;
    mctx.fillStyle = "#ffd23a";
    mctx.fillRect((md.x + 200) * sc - r, (md.z + 200) * sc - r, r * 2, r * 2);
  }
  // Nuclear device objective (every difficulty): pulsing orange diamond with a ring.
  const nk = s.nuke;
  if (nk && !nk.detonated) {
    const nx = (nk.x + 200) * sc;
    const nz = (nk.z + 200) * sc;
    const r = 4 + Math.sin(t * 7) * 1.5;
    mctx.strokeStyle = "#ff8a2a";
    mctx.lineWidth = 2;
    mctx.beginPath();
    mctx.arc(nx, nz, r + 3, 0, Math.PI * 2);
    mctx.stroke();
    mctx.fillStyle = nk.armed ? "#ff3a2a" : "#ffd23a";
    mctx.beginPath();
    mctx.moveTo(nx, nz - r);
    mctx.lineTo(nx + r, nz);
    mctx.lineTo(nx, nz + r);
    mctx.lineTo(nx - r, nz);
    mctx.closePath();
    mctx.fill();
  }
  // Ammo crates (Easy and Medium only): small green squares for the ones ready to use.
  if (s.difficulty !== "hard") {
    mctx.fillStyle = "#7bd45a";
    map.ammoCrates.forEach((c, i) => {
      if (s.crateReady(i)) mctx.fillRect((c.x + 200) * sc - 2, (c.z + 200) * sc - 2, 4, 4);
    });
  }
  mctx.fillStyle = "#4da3ff";
  for (const b of s.bots) {
    if (!b.alive) continue;
    mctx.fillRect((b.x + 200) * sc - 2, (b.z + 200) * sc - 2, 4, 4);
  }
  mctx.save();
  mctx.translate(px, pz);
  mctx.rotate(-s.player.yaw);
  mctx.fillStyle = "#ffffff";
  mctx.beginPath();
  mctx.moveTo(0, -6);
  mctx.lineTo(4, 4);
  mctx.lineTo(-4, 4);
  mctx.closePath();
  mctx.fill();
  mctx.restore();
}

const pingCanvas = $<HTMLCanvasElement>("pings");
const pctx = pingCanvas.getContext("2d")!;
/** Live civilian-tag flashes (world position + remaining seconds). */
const tagFlashes: { x: number; z: number; t: number }[] = [];
/** Smoothed per-segment state so segments fade in and out. */
const indAlpha = new Float32Array(IND_BINS);
const indStr = new Float32Array(IND_BINS);
const indFlash = new Float32Array(IND_BINS);
const indTarget = new Float32Array(IND_BINS);
const indTFlash = new Float32Array(IND_BINS);
let lastPingT = 0;
/** Incoming-fire style direction segments on a ring around the crosshair (no world markers). */
function drawPings(s: Sim, t: number): void {
  const dt = Math.min(0.1, Math.max(0, t - lastPingT));
  lastPingT = t;
  const w = pingCanvas.width;
  const h = pingCanvas.height;
  pctx.clearRect(0, 0, w, h);
  for (let i = tagFlashes.length - 1; i >= 0; i--) {
    tagFlashes[i].t -= dt;
    if (tagFlashes[i].t <= 0) tagFlashes.splice(i, 1);
  }
  const c = s.crowd;
  const zs: { x: number; z: number }[] = [];
  if (RULES[s.difficulty].markers !== "none") {
    for (let i = 0; i < c.count; i++) if (c.kind[i] === KIND_ZOMBIE) zs.push({ x: c.x[i], z: c.z[i] });
  }
  indTarget.fill(0);
  indTFlash.fill(0);
  for (const g of buildIndicators(s.difficulty, map.size, s.player, zs, tagFlashes)) {
    indTarget[g.bin] = g.strength;
    indTFlash[g.bin] = g.flash ? 1 : 0;
    indStr[g.bin] = g.strength;
  }
  const k = 1 - Math.exp(-dt * 10);
  const unit = Math.min(w, h);
  const radius = unit * 0.13;
  const step = (Math.PI * 2) / IND_BINS;
  pctx.lineCap = "round";
  for (let b = 0; b < IND_BINS; b++) {
    indAlpha[b] += (indTarget[b] - indAlpha[b]) * k;
    indFlash[b] += (indTFlash[b] - indFlash[b]) * k;
    if (indAlpha[b] < 0.02) continue;
    // Bin 0 is straight up on screen, clockwise.
    const mid = b * step - Math.PI / 2;
    const half = step * 0.32;
    const f = Math.round(60 + 140 * indFlash[b]);
    pctx.lineWidth = Math.max(2, unit * (0.006 + 0.012 * indStr[b]));
    pctx.strokeStyle = `rgba(255,${f},${f},${(0.25 + 0.6 * indAlpha[b]).toFixed(3)})`;
    pctx.beginPath();
    pctx.arc(w / 2, h / 2, radius, mid - half, mid + half);
    pctx.stroke();
  }
  // Objective marker (every difficulty): an orange chevron on the ring toward the nuclear device.
  const nk = s.nuke;
  if (nk && !nk.detonated) {
    const rel = relBearing(s.player.x, s.player.z, s.player.yaw, nk.x, nk.z);
    const a = rel - Math.PI / 2;
    const r2 = radius * 1.45;
    const cx = w / 2 + Math.cos(a) * r2;
    const cy = h / 2 + Math.sin(a) * r2;
    const sz = Math.max(6, unit * 0.022);
    const pulse = 0.7 + 0.3 * Math.sin(t * 6);
    pctx.save();
    pctx.translate(cx, cy);
    pctx.rotate(rel);
    pctx.fillStyle = nk.armed ? `rgba(255,60,40,${pulse.toFixed(2)})` : `rgba(255,190,40,${pulse.toFixed(2)})`;
    pctx.beginPath();
    pctx.moveTo(0, -sz);
    pctx.lineTo(sz * 0.8, sz * 0.7);
    pctx.lineTo(0, sz * 0.2);
    pctx.lineTo(-sz * 0.8, sz * 0.7);
    pctx.closePath();
    pctx.fill();
    pctx.restore();
  }
}

// Real visible height: 100dvh where supported, window.innerHeight otherwise (mobile toolbars).
function syncAppHeight(): void {
  const dvh = typeof CSS !== "undefined" && CSS.supports && CSS.supports("height", "100dvh");
  document.documentElement.style.setProperty("--app-h", dvh ? "100dvh" : `${window.innerHeight}px`);
}
syncAppHeight();
window.addEventListener("resize", syncAppHeight);

function showResults(s: Sim): void {
  const r = s.result!;
  running = false;
  if (document.pointerLockElement) document.exitPointerLock();
  show("hud", false);
  show("results", true);
  const title = $("res-title");
  title.textContent = r.survived ? (s.detonated ? "Mission complete: device detonated" : "Outbreak contained") : "Mission failed";
  title.className = r.survived ? "good" : "bad";
  $("res-stars").innerHTML = [1, 2, 3].map((n) => `<span class="${n <= r.stars ? "" : "off"}">★</span>`).join("");
  const mm = Math.floor(r.seconds / 60);
  const ss = Math.floor(r.seconds % 60).toString().padStart(2, "0");
  const rows: [string, string, boolean?][] = [
    ["Result", r.survived ? (s.detonated ? "Device detonated" : "No zombies remain") : s.lossReason || "Failed"],
    ["Zombies killed", `${s.killsPlayer} (squad: ${s.killsSquad})`],
    ["Population", String(r.population)],
    ["Infected", `${r.everInfected} (${r.infectedPct.toFixed(0)}%)`],
    ["Shot by friendly fire", String(r.civiliansKilled)],
    ["Civilians alive", `${r.civiliansAlive} (${r.alivePct.toFixed(0)}%)`],
    ["Time", `${mm}:${ss}`],
    ["Base reward", String(r.baseCoins)],
    ["Infection penalty", `-${r.infectionPenalty}`],
    ["Friendly fire penalty", `-${r.friendlyFirePenalty}`],
    ["Coins earned", String(r.coins), true],
  ];
  $("res-table").innerHTML = rows.map(([a, b, t]) => `<tr class="${t ? "total" : ""}"><td>${a}</td><td>${b}</td></tr>`).join("");
  settings.coins += r.coins;
  settings.bestStars[s.difficulty] = Math.max(settings.bestStars[s.difficulty], r.stars);
  saveSettings(settings);
}

// ------------------------------------------------------------------ camera
const fwdV = new THREE.Vector3();
function placeCamera(s: Sim): void {
  const p = s.player;
  const cp = Math.cos(p.pitch);
  fwdV.set(-Math.sin(p.yaw) * cp, Math.sin(p.pitch), -Math.cos(p.yaw) * cp);
  const ex = p.x;
  const ey = p.y + (p.crouch ? EYE_CROUCH : EYE);
  const ez = p.z;
  viewmodel.visible = !thirdPerson;
  setViewGun(currentWeapon(s.gear).id);
  // Aim down sights: pull the gun to the centre and narrow the field of view (Urban Front: 44 rifle, 56 shotgun/sidearm).
  const id = currentWeapon(s.gear).id;
  const zoomFov = id === "sniper" ? 24 : id === "shotgun" || id === "sidearm" || id === "rocket" ? 56 : 44;
  const fov = 72 + (zoomFov - 72) * s.ads;
  if (Math.abs(camera.fov - fov) > 0.05) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  const reloadFrac = s.gear.reload > 0 ? 1 - s.gear.reload / WEAPONS[id].reload : 0;
  const dip = reloadFrac > 0 ? Math.sin(Math.min(1, reloadFrac) * Math.PI) * 0.18 : 0;
  kick = Math.max(0, kick - 0.016 * 9);
  flash.visible = kick > 0.6 && !thirdPerson;
  // Throw pose: the gun dips and tilts away while the grenade leaves the hand (Urban Front has no separate throw pose).
  const tk = Math.sin(Math.min(1, throwKick) * Math.PI);
  viewmodel.position.set(0.18 * (1 - s.ads), -0.2 + 0.08 * s.ads - dip - tk * 0.22, -0.45 + kick * 0.05);
  viewmodel.rotation.x = -tk * 0.5;
  const gm = gunModel(id);
  for (const m of gm.userData.mags as THREE.Mesh[]) m.position.y = (m.userData.baseY as number) - (reloadFrac > 0.1 && reloadFrac < 0.7 ? 0.12 : 0);
  if (!thirdPerson) {
    camera.position.set(ex, ey, ez);
  } else {
    const rx = Math.cos(p.yaw) * 0.55;
    const rz = -Math.sin(p.yaw) * 0.55;
    let tx = ex - fwdV.x * 3.4 + rx;
    let ty = ey - fwdV.y * 3.4 + 0.45;
    let tz = ez - fwdV.z * 3.4 + rz;
    const dx = tx - ex;
    const dy = ty - ey;
    const dz = tz - ez;
    const len = Math.hypot(dx, dy, dz);
    const free = s.world.rayDistance(ex, ey, ez, dx / len, dy / len, dz / len, len);
    const f = Math.max(0.25, free - 0.3) / len;
    tx = ex + dx * Math.min(1, f);
    ty = ey + dy * Math.min(1, f);
    tz = ez + dz * Math.min(1, f);
    camera.position.set(tx, Math.max(0.3, ty), tz);
  }
  camera.rotation.set(p.pitch, p.yaw, 0);
  if (shake > 0) {
    // Urban Front's explosion shake.
    camera.position.x += (Math.random() - 0.5) * 0.22 * shake;
    camera.position.y += (Math.random() - 0.5) * 0.22 * shake;
    camera.position.z += (Math.random() - 0.5) * 0.22 * shake;
    camera.rotation.z = (Math.random() - 0.5) * 0.05 * shake;
  }
}

// ------------------------------------------------------------------ main loop
let last = performance.now();
let fpsAcc = 0;
let fpsFrames = 0;
let fps = 0;
let simMs = 0;
let clock = 0;

function frame(now: number): void {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  clock += dt;
  fpsAcc += dt;
  fpsFrames++;
  if (fpsAcc >= 0.5) {
    fps = fpsFrames / fpsAcc;
    fpsAcc = 0;
    fpsFrames = 0;
    if (settings.stress && sim) {
      $("fps").textContent = `${fps.toFixed(0)} fps`;
      $("stress-info").textContent = `sim ${simMs.toFixed(1)} ms | drawn ${people.drawn} | actors ${sim.crowd.civAlive + sim.crowd.zombies}`;
    }
  }
  if (!sim) {
    // Menu backdrop: slow orbit over the city.
    const a = clock * 0.05;
    camera.position.set(Math.cos(a) * 150, 70, Math.sin(a) * 150);
    camera.rotation.set(-0.35, -a - Math.PI / 2, 0);
    viewmodel.visible = false;
    if (nightRig.on) nightRig.sky.position.copy(camera.position);
    city.updateDetail(0, 0, 0);
    people.update({ crowd: { count: 0 }, player: { alive: false }, bots: [], helis: [] } as unknown as Sim, 0, 0, 0, true, dt);
    renderer.render(scene, camera);
    return;
  }
  const qp = qualityParams(settings.quality);
  if (running && !paused && sim.phase === "playing") {
    applyAimStick(dt);
    buildControls();
    sim.crowd.nearRadius = qp.nearRadius;
    const t0 = performance.now();
    sim.update(dt, ctl);
    simMs = simMs * 0.9 + (performance.now() - t0) * 0.1;
  }
  const p = sim.player;
  placeCamera(sim);
  const events = sim.drainEvents();
  // Tracers for the player's shots (the sim tags them with the weapon id).
  for (const e of events) {
    if (e.type === "hit") {
      const ch = $("crosshair");
      ch.classList.add("hit");
      ch.classList.toggle("head", !!e.head);
      clearTimeout(hitTimer);
      hitTimer = window.setTimeout(() => ch.classList.remove("hit", "head"), e.head ? 260 : 130);
    }
    if (e.type !== "shot" || !e.weapon) continue;
    kick = 1;
    const cp = Math.cos(p.pitch);
    const dx = -Math.sin(p.yaw) * cp;
    const dy = Math.sin(p.pitch);
    const dz = -Math.cos(p.yaw) * cp;
    const eye = p.y + (p.crouch ? EYE_CROUCH : EYE);
    const d = Math.min(WEAPONS[e.weapon as WeaponId].range, sim.world.rayDistance(p.x, eye, p.z, dx, dy, dz, 60));
    people.addTracer(
      new THREE.Vector3(p.x + dx * 0.7 - dz * 0.2, eye - 0.18, p.z + dz * 0.7 + dx * 0.2),
      new THREE.Vector3(p.x + dx * d, eye + dy * d, p.z + dz * d),
    );
  }
  // Live grenades and ammo crates.
  while (nadeMeshes.length < sim.grenades.length) {
    const m = makeGrenadeMesh();
    scene.add(m);
    nadeMeshes.push(m);
  }
  const live = sim;
  nadeMeshes.forEach((m, i) => {
    const n = live.grenades[i];
    m.visible = !!n;
    if (n) {
      m.position.set(n.x, n.y, n.z);
      m.rotation.x += dt * 8; // Urban Front's tumble
      m.rotation.z += dt * 5;
    }
  });
  for (const e of events) {
    if (e.type === "throw") throwKick = 1;
    if (e.type === "bash" || e.type === "smash") {
      // Splinters flying off the barricade (a bigger burst when it gives way).
      const n = e.type === "smash" ? 3 : 1;
      for (let k = 0; k < n; k++) {
        splinterDir.set(Math.random() - 0.5, 0.3 + Math.random() * 0.4, Math.random() - 0.5).normalize();
        splinterAt.set(e.x, e.y + 0.6 + Math.random() * 0.8, e.z);
        fx.impact(splinterAt, splinterDir, "wall");
      }
    }
    if (e.type === "blast") spawnBlast(e.x, e.y + 0.4, e.z, p.x, p.y, p.z);
  }
  // Detonation: white flash that fades, and a short slow-mo on the blast effects.
  const slowmo = nukeAt > 0 && (now - nukeAt) / 1000 < NUKE_SLOWMO_SECONDS;
  updateBlastFx(slowmo ? dt * 0.25 : dt);
  if (nukeAt > 0) {
    const k = (now - nukeAt) / 1000;
    $("nuke-flash").style.opacity = String(Math.max(0, Math.min(1, 1.4 - k / 1.6)));
  }
  const nk = live.nuke;
  nukeGroup.visible = !!nk && !nk.detonated;
  if (nk) {
    nukeGroup.position.set(nk.x, nk.y, nk.z);
    nukeLamp.visible = Math.sin(clock * (nk.armed ? 14 : 4)) > 0;
    const smoke = nukeGroup.getObjectByName("smoke");
    if (smoke) smoke.visible = nk.landed;
  }
  crateMeshes.forEach((m, i) => (m.visible = live.crateReady(i)));
  const md = live.minigunDrop;
  dropGroup.visible = !!md && !md.taken;
  if (md) {
    dropGroup.position.set(md.x, md.y, md.z);
    const chute = dropGroup.getObjectByName("chute");
    if (chute) chute.visible = !md.landed;
  }
  if (live.gear.saved) {
    minigunAngle += (live.gear.spin / 0.3) * 28 * dt;
    const pivot = gunModel("minigun").userData.spin as THREE.Object3D | undefined;
    if (pivot) pivot.rotation.z = minigunAngle;
  }
  audio.setListener(p.x, p.y + (p.crouch ? EYE_CROUCH : EYE), p.z, p.yaw);
  for (const e of events) {
    if (e.type === "powercut") {
      city.powerOut(sim.map.buildings.findIndex((b) => e.x >= b.x0 && e.x <= b.x1 && e.z >= b.z0 && e.z <= b.z1));
      if (Math.hypot(e.x - p.x, e.z - p.z) < 60) toast("POWER CUT");
    }
    if (e.type === "nuke-drop" && !lastNukeDrop) {
      lastNukeDrop = true;
      toast("NUCLEAR DEVICE DEPLOYED – ARM IT");
    }
    if (e.type === "nuke-armed") toast("DEVICE ARMED: survive 60 seconds");
    if (e.type === "nuke-detonate") {
      nukeAt = now;
      for (let k = 0; k < 5; k++) spawnBlast(e.x + (Math.random() - 0.5) * 14, e.y + 1 + k * 2, e.z + (Math.random() - 0.5) * 14, p.x, p.y, p.z);
    }
    if (e.type === "minigun-drop") toast("MINIGUN DROPPED");
    if (e.type === "minigun-pickup") toast("MINIGUN: 300 rounds, no reload");
    if (e.type === "minigun-empty") toast("Minigun empty: loadout restored");
    if (e.type === "ammo" || e.type === "resupply") toast(e.type === "ammo" ? "Ammo crate: weapons and grenade restocked" : "Squad landed: ammo fully resupplied");
  }
  audio.handle(events, p.x, p.y, p.z);
  if (RULES[sim.difficulty].markers !== "none") {
    for (const e of events) if (e.type === "turn" && tagFlashes.length < 16) tagFlashes.push({ x: e.x, z: e.z, t: TAG_FLASH_S });
  }
  const h0 = sim.helis[0];
  audio.heli(!!h0 && h0.stage !== "out", h0?.x ?? 0, h0?.y ?? 0, h0?.z ?? 0);
  city.updateDoors();
  city.updateDetail(p.x, p.z, qp.detailRadius);
  people.update(sim, camera.position.x, camera.position.z, qp.peopleRadius, !thirdPerson, dt);
  for (const e of events) if (e.type === "shot" && e.slot !== undefined) squad.fired(e.slot);
  squad.update(sim, dt);
  city.updateLights(dt, sim.powerOut);
  nightRig.update(dt, sim, sim.powerOut);
  renderer.render(scene, camera);
  hudT += dt;
  if (hudT > 0.1) {
    hudT = 0;
    if (running) {
      updateHud(sim);
      drawMinimap(sim, clock);
    }
  }
  if (running) drawPings(sim, clock);
  else pctx.clearRect(0, 0, pingCanvas.width, pingCanvas.height);
  if (running && sim.phase !== "playing") {
    if (!resultsAt) resultsAt = now + (sim.detonated ? 3600 : 1200);
    else if (now > resultsAt) showResults(sim);
  }
}

// ------------------------------------------------------------------ boot
stressPop.value = String(settings.population);
$("stress-pop-val").textContent = String(settings.population);
applyQuality();
applyTimeOfDay(settings.night);
refreshMenu();
refreshSettings();
show("hud", false);
requestAnimationFrame(frame);

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {});
  });
}

window.__ZRT__ = {
  ready: true,
  input,
  joys,
  ctl,
  get sim() {
    return sim;
  },
  /** Test hooks: live grenade meshes, blast effects, camera shake. */
  fxState: () => ({ nadeMeshes: nadeMeshes.filter((m) => m.visible).length, blasts: blastFx.length, shake, nadeInScene: nadeMeshes.every((m) => m.parent === scene) }),
  /** Test hooks: night rig state. */
  nightState: () => ({ on: nightRig.on, torchOn: nightRig.torchOn, torchIntensity: nightRig.torch.intensity, lamps: nightRig.street.sites.length, squadBeams: nightRig.squadBeams, skyVisible: nightRig.sky.visible }),
  litBuildings: (id: number) => city.isLit(id),
  start: (difficulty?: Difficulty, population?: number, stress?: boolean, night?: boolean) => {
    if (night !== undefined) settings.night = night;
    if (difficulty) settings.difficulty = difficulty;
    if (population) settings.population = population;
    if (stress !== undefined) settings.stress = stress;
    startGame();
  },
  defaultPopulation: DEFAULT_POPULATION,
};
