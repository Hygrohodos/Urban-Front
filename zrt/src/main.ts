import * as THREE from "three";
import { DEFAULT_POPULATION, MAX_ACTORS, RULES, STRESS_MAX, STRESS_MIN, DIFFICULTIES, type Difficulty } from "./config";
import { generateMap } from "./map/gen";
import { CityView } from "./render/city";
import { PeopleView } from "./render/people";
import { ZrtAudio } from "./render/audio";
import { Sim, EYE, type Controls } from "./sim/sim";
import { QUALITIES, loadSettings, qualityParams, saveSettings, type Quality } from "./settings";

declare global {
  interface Window {
    __ZRT__?: unknown;
  }
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const settings = loadSettings();
const touch = matchMedia("(pointer: coarse)").matches || "ontouchstart" in window;

// ------------------------------------------------------------------ renderer + scene
const canvas = $<HTMLCanvasElement>("view");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: settings.quality !== "low", powerPreference: "high-performance" });
const scene = new THREE.Scene();
const SKY = 0xa8c0d2;
scene.background = new THREE.Color(SKY);
scene.fog = new THREE.Fog(SKY, 50, 250);
const camera = new THREE.PerspectiveCamera(72, 1, 0.1, 420);
camera.rotation.order = "YXZ";
scene.add(new THREE.HemisphereLight(0xe4efff, 0x59564e, 1.35));
const sun = new THREE.DirectionalLight(0xfff0d8, 1.6);
sun.position.set(90, 160, 50);
scene.add(sun);

const map = generateMap();
const city = new CityView(map);
scene.add(city.group);
const people = new PeopleView(MAX_ACTORS);
scene.add(people.group);
const audio = new ZrtAudio();

// First-person rifle (child of the camera).
const rifle = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.04, 0.26), new THREE.MeshLambertMaterial({ color: 0x2a2f33 }));
rifle.position.set(0.15, -0.15, -0.6);
camera.add(rifle);
scene.add(camera);

function applyQuality(): void {
  const qp = qualityParams(settings.quality);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, qp.pixelRatio));
  (scene.fog as THREE.Fog).far = qp.fogFar;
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

const ctl: Controls = { mx: 0, mz: 0, jump: false, fire: false, barricade: false };
const input = { stickX: 0, stickZ: 0, keys: new Set<string>(), fireBtn: false, mouseFire: false, jumpQueued: false, barBtn: false };

function show(id: string, on: boolean): void {
  $(id).classList.toggle("hidden", !on);
}

function startGame(): void {
  const pop = settings.stress ? settings.population : 300 + Math.floor(Math.random() * 201);
  sim = new Sim({ difficulty: settings.difficulty, population: Math.min(pop, MAX_ACTORS - 8), seed: (Math.random() * 1e9) | 0, map });
  sim.player.yaw = Math.random() * Math.PI * 2;
  city.updateDoors(true);
  running = true;
  paused = false;
  resultsAt = 0;
  lastPz = false;
  lastReinf = 0;
  lastKilled = 0;
  show("menu", false);
  show("results", false);
  show("pause", false);
  show("settings", false);
  show("hud", true);
  show("stress", settings.stress);
  $("btn-barricade").classList.add("hidden");
  audio.resume(qualityParams(settings.quality).hrtf);
  toast(`${RULES[settings.difficulty].label}: find and eliminate every zombie`);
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
  if (p && document.pointerLockElement) document.exitPointerLock();
}

// ------------------------------------------------------------------ menu / settings UI
function refreshMenu(): void {
  $("menu-coins").textContent = String(settings.coins);
  const best = settings.bestStars[settings.difficulty];
  $("menu-stars").textContent = best ? "★".repeat(best) : "-";
  document.querySelectorAll<HTMLElement>("[data-difficulty]").forEach((b) => b.classList.toggle("on", b.dataset.difficulty === settings.difficulty));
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
const stickEl = $("stick");
let stickId = -1;
let stickOx = 0;
let stickOy = 0;
stickZone.addEventListener("pointerdown", (e) => {
  if (stickId >= 0) return;
  stickId = e.pointerId;
  stickZone.setPointerCapture(e.pointerId);
  stickOx = e.clientX;
  stickOy = e.clientY;
  stickEl.style.left = `${stickOx}px`;
  stickEl.style.top = `${stickOy}px`;
  stickEl.classList.remove("hidden");
  (stickEl.firstElementChild as HTMLElement).style.transform = "translate(0,0)";
});
stickZone.addEventListener("pointermove", (e) => {
  if (e.pointerId !== stickId) return;
  let dx = e.clientX - stickOx;
  let dy = e.clientY - stickOy;
  const R = 52;
  const l = Math.hypot(dx, dy);
  if (l > R) {
    dx = (dx / l) * R;
    dy = (dy / l) * R;
  }
  (stickEl.firstElementChild as HTMLElement).style.transform = `translate(${dx}px,${dy}px)`;
  input.stickX = Math.abs(dx) < 6 ? 0 : dx / R;
  input.stickZ = Math.abs(dy) < 6 ? 0 : -dy / R;
});
const stickEnd = (e: PointerEvent): void => {
  if (e.pointerId !== stickId) return;
  stickId = -1;
  input.stickX = 0;
  input.stickZ = 0;
  stickEl.classList.add("hidden");
};
stickZone.addEventListener("pointerup", stickEnd);
stickZone.addEventListener("pointercancel", stickEnd);

const lookZone = $("look-zone");
let lookId = -1;
let lastLx = 0;
let lastLy = 0;
function look(dx: number, dy: number, k: number): void {
  if (!sim || !running || paused) return;
  sim.player.yaw -= dx * k * settings.sensitivity;
  sim.player.pitch = Math.max(-1.35, Math.min(1.35, sim.player.pitch - dy * k * settings.sensitivity));
}
lookZone.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse") {
    if (!document.pointerLockElement) canvas.requestPointerLock?.();
    else input.mouseFire = true;
    return;
  }
  if (lookId >= 0) return;
  lookId = e.pointerId;
  lookZone.setPointerCapture(e.pointerId);
  lastLx = e.clientX;
  lastLy = e.clientY;
});
lookZone.addEventListener("pointermove", (e) => {
  if (e.pointerId !== lookId) return;
  look(e.clientX - lastLx, e.clientY - lastLy, 0.0048);
  lastLx = e.clientX;
  lastLy = e.clientY;
});
const lookEnd = (e: PointerEvent): void => {
  if (e.pointerType === "mouse") input.mouseFire = false;
  if (e.pointerId === lookId) lookId = -1;
};
lookZone.addEventListener("pointerup", lookEnd);
lookZone.addEventListener("pointercancel", lookEnd);
window.addEventListener("mousemove", (e) => {
  if (document.pointerLockElement === canvas) look(e.movementX, e.movementY, 0.0024);
});
document.addEventListener("pointerlockchange", () => {
  if (!document.pointerLockElement && running && sim?.phase === "playing" && !paused && !touch) setPaused(true);
});

function holdButton(id: string, set: (on: boolean) => void): void {
  const el = $(id);
  el.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    el.classList.add("active");
    set(true);
  });
  const up = (): void => {
    el.classList.remove("active");
    set(false);
  };
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
}
holdButton("btn-fire", (on) => (input.fireBtn = on));
holdButton("btn-barricade", (on) => (input.barBtn = on));
$("btn-jump").addEventListener("pointerdown", (e) => {
  e.preventDefault();
  input.jumpQueued = true;
});
$("btn-cam").addEventListener("pointerdown", (e) => {
  e.preventDefault();
  thirdPerson = !thirdPerson;
});
$("btn-pause").addEventListener("pointerdown", (e) => {
  e.preventDefault();
  setPaused(true);
});
window.addEventListener("keydown", (e) => {
  input.keys.add(e.code);
  if (e.code === "Space") input.jumpQueued = true;
  if (e.code === "KeyV") thirdPerson = !thirdPerson;
  if (e.code === "Escape" || e.code === "KeyP") setPaused(!paused);
});
window.addEventListener("keyup", (e) => input.keys.delete(e.code));
window.addEventListener("mousedown", (e) => {
  if (e.button === 0 && document.pointerLockElement === canvas) input.mouseFire = true;
});
window.addEventListener("mouseup", () => (input.mouseFire = false));
document.addEventListener("visibilitychange", () => {
  if (document.hidden) setPaused(true);
});
for (const id of ["stick-zone", "look-zone"]) $(id).addEventListener("contextmenu", (e) => e.preventDefault());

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
  ctl.barricade = input.barBtn || k.has("KeyE");
  ctl.jump = input.jumpQueued;
  input.jumpQueued = false;
}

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
  ($("hp-fill") as HTMLElement).style.width = `${Math.max(0, s.player.hp)}%`;
  const cand = s.barricadeCandidate;
  const btn = $("btn-barricade");
  btn.classList.toggle("hidden", cand < 0);
  if (cand >= 0) btn.textContent = s.barricadeProgress > 0 ? `${Math.round(s.barricadeProgress * 100)}%` : "BARRICADE";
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
}

function drawMinimap(s: Sim, t: number): void {
  const sc = mini.width / map.size;
  mctx.clearRect(0, 0, mini.width, mini.height);
  mctx.drawImage(miniBg, 0, 0);
  const px = (s.player.x + 200) * sc;
  const pz = (s.player.z + 200) * sc;
  if (RULES[s.difficulty].markers === "near") {
    mctx.strokeStyle = "rgba(226,75,75,0.5)";
    mctx.setLineDash([3, 3]);
    mctx.beginPath();
    mctx.arc(px, pz, map.size * 0.2 * sc, 0, Math.PI * 2);
    mctx.stroke();
    mctx.setLineDash([]);
  }
  const c = s.crowd;
  const pulse = 1.5 + 1.5 * Math.abs(Math.sin(t * 4));
  mctx.fillStyle = "#ff3b3b";
  for (const i of s.pingedZombies()) {
    const x = (c.x[i] + 200) * sc;
    const z = (c.z[i] + 200) * sc;
    mctx.globalAlpha = 0.35;
    mctx.beginPath();
    mctx.arc(x, z, 2 + pulse, 0, Math.PI * 2);
    mctx.fill();
    mctx.globalAlpha = 1;
    mctx.fillRect(x - 1.5, z - 1.5, 3, 3);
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
const tmpV = new THREE.Vector3();
function drawPings(s: Sim, t: number): void {
  pctx.clearRect(0, 0, pingCanvas.width, pingCanvas.height);
  if (RULES[s.difficulty].markers === "none") return;
  const c = s.crowd;
  const w = pingCanvas.width;
  const h = pingCanvas.height;
  const r = 7 + 4 * Math.abs(Math.sin(t * 4));
  pctx.lineWidth = 2;
  let n = 0;
  for (const i of s.pingedZombies()) {
    if (n++ > 120) break;
    tmpV.set(c.x[i], c.y[i] + 2.3, c.z[i]).project(camera);
    if (tmpV.z > 1 || Math.abs(tmpV.x) > 1.05 || Math.abs(tmpV.y) > 1.05) continue;
    const x = (tmpV.x * 0.5 + 0.5) * w;
    const y = (-tmpV.y * 0.5 + 0.5) * h;
    pctx.strokeStyle = "rgba(255,60,60,0.9)";
    pctx.beginPath();
    pctx.arc(x, y, r, 0, Math.PI * 2);
    pctx.stroke();
    pctx.fillStyle = "rgba(255,60,60,0.95)";
    pctx.beginPath();
    pctx.moveTo(x - 5, y + r + 3);
    pctx.lineTo(x + 5, y + r + 3);
    pctx.lineTo(x, y + r + 10);
    pctx.fill();
  }
}

function showResults(s: Sim): void {
  const r = s.result!;
  running = false;
  if (document.pointerLockElement) document.exitPointerLock();
  show("hud", false);
  show("results", true);
  const title = $("res-title");
  title.textContent = r.survived ? "Outbreak contained" : "Mission failed";
  title.className = r.survived ? "good" : "bad";
  $("res-stars").innerHTML = [1, 2, 3].map((n) => `<span class="${n <= r.stars ? "" : "off"}">★</span>`).join("");
  const mm = Math.floor(r.seconds / 60);
  const ss = Math.floor(r.seconds % 60).toString().padStart(2, "0");
  const rows: [string, string, boolean?][] = [
    ["Result", r.survived ? "No zombies remain" : s.lossReason || "Failed"],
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
  const ey = p.y + EYE;
  const ez = p.z;
  rifle.visible = !thirdPerson;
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
    rifle.visible = false;
    city.updateDetail(0, 0, 0);
    people.update({ crowd: { count: 0 }, player: { alive: false }, bots: [], helis: [] } as unknown as Sim, 0, 0, 0, true, dt);
    renderer.render(scene, camera);
    return;
  }
  const qp = qualityParams(settings.quality);
  if (running && !paused && sim.phase === "playing") {
    buildControls();
    sim.crowd.nearRadius = qp.nearRadius;
    const t0 = performance.now();
    sim.update(dt, ctl);
    simMs = simMs * 0.9 + (performance.now() - t0) * 0.1;
    // Tracer for the player's shots.
    if (ctl.fire && sim.player.fireCd > 0.12) {
      const p = sim.player;
      const cp = Math.cos(p.pitch);
      const dx = -Math.sin(p.yaw) * cp;
      const dy = Math.sin(p.pitch);
      const dz = -Math.cos(p.yaw) * cp;
      const d = Math.min(45, sim.world.rayDistance(p.x, p.y + EYE, p.z, dx, dy, dz, 45));
      people.addTracer(
        new THREE.Vector3(p.x + dx * 0.7 - dz * 0.2, p.y + EYE - 0.18, p.z + dz * 0.7 + dx * 0.2),
        new THREE.Vector3(p.x + dx * d, p.y + EYE + dy * d, p.z + dz * d),
      );
    }
  }
  const p = sim.player;
  placeCamera(sim);
  const events = sim.drainEvents();
  audio.setListener(p.x, p.y + EYE, p.z, p.yaw);
  audio.handle(events, p.x, p.y, p.z);
  const h0 = sim.helis[0];
  audio.heli(!!h0 && h0.stage !== "out", h0?.x ?? 0, h0?.y ?? 0, h0?.z ?? 0);
  city.updateDoors();
  city.updateDetail(p.x, p.z, qp.detailRadius);
  people.update(sim, camera.position.x, camera.position.z, qp.peopleRadius, !thirdPerson, dt);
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
    if (!resultsAt) resultsAt = now + 1200;
    else if (now > resultsAt) showResults(sim);
  }
}

// ------------------------------------------------------------------ boot
stressPop.value = String(settings.population);
$("stress-pop-val").textContent = String(settings.population);
applyQuality();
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
  get sim() {
    return sim;
  },
  start: (difficulty?: Difficulty, population?: number, stress?: boolean) => {
    if (difficulty) settings.difficulty = difficulty;
    if (population) settings.population = population;
    if (stress !== undefined) settings.stress = stress;
    startGame();
  },
  defaultPopulation: DEFAULT_POPULATION,
};
