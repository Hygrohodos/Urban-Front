import { DIFFICULTY_KEY, SHOP_WEAPONS, UPGRADES, WEAPONS, isDifficulty, loadDifficulty } from "./data";
import { Game, type MatchStats } from "./game";
import { loadSave, writeSave } from "./save";
import { isMapId, MAPS } from "./maps";
import type { MapId } from "./map";
import type { Difficulty, SaveData, UpgradeId, WeaponId } from "./types";
import "./style.css";

const canvas = document.getElementById("view") as HTMLCanvasElement;
let save = loadSave();
let game: Game | null = null;

const menu = document.getElementById("menu")!;
const armory = document.getElementById("armory")!;
const help = document.getElementById("help")!;
const hud = document.getElementById("hud")!;
const pause = document.getElementById("pause")!;
const results = document.getElementById("results")!;

function show(el: HTMLElement, on: boolean): void {
  el.classList.toggle("hidden", !on);
}

function refreshMenu(): void {
  document.getElementById("menu-coins")!.textContent = String(save.coins);
  document.getElementById("menu-loadout")!.textContent = WEAPONS[save.loadout].name;
  document.getElementById("armory-coins")!.textContent = String(save.coins);
}

function renderArmory(): void {
  refreshMenu();
  const weapons = document.getElementById("weapon-list")!;
  weapons.innerHTML = "";
  for (const id of SHOP_WEAPONS) {
    const def = WEAPONS[id];
    const owned = save.unlocked.includes(id);
    const row = document.createElement("div");
    row.className = `shop-row${save.loadout === id ? " selected" : ""}`;
    row.innerHTML = `<div><strong>${def.name}</strong><p>${owned ? "Unlocked" : `${def.unlockCost} coins`} · ${def.damage} dmg · ${def.mag} mag</p></div>`;
    const btn = document.createElement("button");
    btn.className = "btn";
    btn.type = "button";
    if (!owned) {
      btn.textContent = "Unlock";
      btn.disabled = save.coins < def.unlockCost;
      btn.addEventListener("click", () => {
        if (save.coins < def.unlockCost) return;
        save.coins -= def.unlockCost;
        save.unlocked.push(id);
        save.loadout = id;
        writeSave(save);
        game?.audio.ui();
        renderArmory();
      });
    } else {
      btn.textContent = save.loadout === id ? "Equipped" : "Equip";
      btn.disabled = save.loadout === id;
      btn.addEventListener("click", () => {
        save.loadout = id;
        writeSave(save);
        renderArmory();
      });
    }
    row.appendChild(btn);
    weapons.appendChild(row);
  }

  const upgrades = document.getElementById("upgrade-list")!;
  upgrades.innerHTML = "";
  for (const def of UPGRADES) {
    const rank = save.upgrades[def.id];
    const row = document.createElement("div");
    row.className = "shop-row";
    row.innerHTML = `<div><strong>${def.name}</strong><p>Rank ${rank}/${def.max} · ${def.blurb}</p></div>`;
    const btn = document.createElement("button");
    btn.className = "btn";
    btn.type = "button";
    if (rank >= def.max) {
      btn.textContent = "Maxed";
      btn.disabled = true;
    } else {
      const cost = def.costs[rank];
      btn.textContent = `${cost}c`;
      btn.disabled = save.coins < cost;
      btn.addEventListener("click", () => buyUpgrade(def.id));
    }
    row.appendChild(btn);
    upgrades.appendChild(row);
  }
}

function buyUpgrade(id: UpgradeId): boolean {
  const def = UPGRADES.find((u) => u.id === id);
  if (!def) return false;
  const rank = save.upgrades[id];
  if (rank >= def.max) return false;
  const cost = def.costs[rank];
  if (save.coins < cost) return false;
  save.coins -= cost;
  save.upgrades[id] = rank + 1;
  writeSave(save);
  renderArmory();
  return true;
}

// True while the Armory is open on top of the in-match pause screen.
let armoryFromPause = false;

function setArmoryContext(fromPause: boolean): void {
  armoryFromPause = fromPause;
  show(document.getElementById("armory-note")!, fromPause);
  show(document.getElementById("btn-armory-deploy")!, !fromPause);
}

function refreshPause(): void {
  document.getElementById("btn-pause-auto")!.textContent = `Auto-Fire: ${game?.getAutoFire() ? "ON" : "OFF"}`;
  document.getElementById("btn-pause-mute")!.textContent = `Mute: ${save.muted ? "ON" : "OFF"}`;
}

function openPause(): void {
  game?.setPaused(true);
  refreshPause();
  show(pause, true);
}

function closePause(): void {
  game?.setPaused(false);
  show(pause, false);
}

function openMenu(): void {
  setArmoryContext(false);
  game?.stop();
  show(menu, true);
  show(armory, false);
  show(help, false);
  show(hud, false);
  show(pause, false);
  show(results, false);
  refreshMenu();
}

const duelParams = new URLSearchParams(location.search);
const aiDuel = duelParams.get("mode") === "ai-duel";
const ai3v3 = duelParams.get("mode") === "ai-3v3";
const aiMatch = duelParams.get("mode") === "ai-match";
const spectator = aiDuel || ai3v3 || aiMatch;
const duelBots = aiMatch ? duelParams.get("bots") !== "0" : duelParams.get("bots") === "1";
const duelRevives = duelParams.get("revives") === "1";
const duelSpeed = Math.max(1, Math.min(8, Number(duelParams.get("speed") || (spectator ? 4 : 1)) || 1));

// Pre-match choices: map and time of day. URL params (?map=docks&time=night) preselect them for tests.
let chosenMap: MapId = isMapId(duelParams.get("map")) ? (duelParams.get("map") as MapId) : "residential";
let chosenNight = duelParams.get("time") === "night" || duelParams.get("night") === "1";

// AI difficulty is persisted; ?difficulty=hard overrides it for tests.
const urlDifficulty = duelParams.get("difficulty");
let chosenDifficulty: Difficulty = isDifficulty(urlDifficulty) ? urlDifficulty : loadDifficulty();
document.querySelectorAll<HTMLElement>("#difficulty-select .seg-btn").forEach((btn) =>
  btn.addEventListener("click", () => {
    if (isDifficulty(btn.dataset.difficulty)) chosenDifficulty = btn.dataset.difficulty;
    try {
      localStorage.setItem(DIFFICULTY_KEY, chosenDifficulty);
    } catch {
      /* storage unavailable */
    }
    refreshSetup();
  }),
);

function refreshSetup(): void {
  document.querySelectorAll<HTMLElement>("#difficulty-select .seg-btn").forEach((btn) => btn.classList.toggle("on", btn.dataset.difficulty === chosenDifficulty));
  document.querySelectorAll<HTMLElement>("#map-select .seg-btn").forEach((btn) => btn.classList.toggle("on", btn.dataset.map === chosenMap));
  document.querySelectorAll<HTMLElement>("#time-select .seg-btn").forEach((btn) => btn.classList.toggle("on", (btn.dataset.time === "night") === chosenNight));
  const blurb = document.getElementById("map-blurb");
  if (blurb) blurb.textContent = MAPS.find((m) => m.id === chosenMap)?.blurb ?? "";
}
document.querySelectorAll<HTMLElement>("#map-select .seg-btn").forEach((btn) =>
  btn.addEventListener("click", () => {
    if (isMapId(btn.dataset.map)) chosenMap = btn.dataset.map;
    refreshSetup();
  }),
);
document.querySelectorAll<HTMLElement>("#time-select .seg-btn").forEach((btn) =>
  btn.addEventListener("click", () => {
    chosenNight = btn.dataset.time === "night";
    refreshSetup();
  }),
);
refreshSetup();

function deploy(): void {
  save = loadSave();
  show(menu, false);
  show(armory, false);
  show(help, false);
  show(results, false);
  show(pause, false);
  show(hud, true);
  if (!game) {
    game = new Game(canvas, save, onMatchEnd, {
      aiDuel,
      ai3v3,
      aiMatch,
      bots: spectator ? duelBots : true,
      revives: ai3v3 ? duelRevives : true,
      simSpeed: spectator ? duelSpeed : 1,
      map: chosenMap,
      night: chosenNight,
      difficulty: chosenDifficulty,
    });
  } else {
    game.stop();
    game = new Game(canvas, save, onMatchEnd, {
      aiDuel,
      ai3v3,
      aiMatch,
      bots: spectator ? duelBots : true,
      revives: ai3v3 ? duelRevives : true,
      simSpeed: spectator ? duelSpeed : 1,
      map: chosenMap,
      night: chosenNight,
      difficulty: chosenDifficulty,
    });
  }
  game.start();
  window.__UF__ = api();
}

function onMatchEnd(stats: MatchStats, next: SaveData): void {
  save = next;
  show(hud, false);
  show(results, true);
  const report = game?.getMatchReport();
  const firstDeath = Boolean(aiDuel && report?.endReason === "first-death");
  const timed = report?.endReason === "time";
  const draw = report?.winner === "draw";
  document.getElementById("result-kicker")!.textContent = firstDeath
    ? "First Elimination"
    : ai3v3
      ? "3v3 Simulation Complete"
      : aiMatch
        ? "AI Match Complete"
        : aiDuel
          ? "AI Duel Complete"
            : timed
            ? "Time Expired"
            : stats.won
              ? "Headquarters Secured"
              : "Headquarters Lost";
  document.getElementById("result-title")!.textContent = firstDeath
    ? `${report?.lastBlow?.killer === "blue" ? "Blue" : "Red"} Eliminated ${report?.lastBlow?.victim === "blue" ? "Blue" : "Red"}`
    : draw
      ? "Draw"
      : spectator
        ? report?.winner === "blue" || stats.won
          ? "Blue Wins"
          : "Red Wins"
        : stats.won
          ? "Victory"
          : "Defeat";
  if (ai3v3 && report) {
    const rows = (report.commanders ?? [])
      .map(
        (c) =>
          `<div><span>${c.name}</span><strong>${c.kills}K / ${c.deaths}D · ${c.damage} dmg · ${c.captures} cap · ${c.weapons.join(", ")}</strong></div>`,
      )
      .join("");
    document.getElementById("result-lines")!.innerHTML = `
      <div><span>Winner</span><strong>${report.winner === "blue" ? "Blue" : "Red"}</strong></div>
      <div><span>Ended by</span><strong>${report.endReason === "hq" ? "Headquarters capture" : "Enemy commanders eliminated"}</strong></div>
      <div><span>Match time</span><strong>${report.duration.toFixed(1)}s</strong></div>
      <div><span>Soldier bots spawned</span><strong>${report.botsSpawned}</strong></div>
      ${rows}
    `;
    return;
  }
  if (aiDuel && report) {
    document.getElementById("result-lines")!.innerHTML = `
      <div><span>Stopped</span><strong>${firstDeath ? "First commander death" : "Headquarters capture"}</strong></div>
      <div><span>Match time</span><strong>${report.duration.toFixed(1)}s</strong></div>
      <div><span>Elimination</span><strong>${report.lastBlow ? `${report.lastBlow.killer} downed ${report.lastBlow.victim} with ${report.lastBlow.weapon}` : "None"}</strong></div>
      <div><span>Blue captures / kills / deaths</span><strong>${report.blue.basesCaptured} / ${report.blue.kills} / ${report.blue.deaths}</strong></div>
      <div><span>Red captures / kills / deaths</span><strong>${report.red.basesCaptured} / ${report.red.kills} / ${report.red.deaths}</strong></div>
      <div><span>Blue damage / coins</span><strong>${Math.round(report.blue.damageDealt)} / ${report.blue.coins}</strong></div>
      <div><span>Red damage / coins</span><strong>${Math.round(report.red.damageDealt)} / ${report.red.coins}</strong></div>
      <div><span>Soldier bots spawned</span><strong>${report.botsSpawned}</strong></div>
    `;
    return;
  }
  document.getElementById("result-lines")!.innerHTML = `${scoreboardHtml(report)}${
    aiMatch
      ? ""
      : `
    <div><span>Bases captured</span><strong>${stats.captures}</strong></div>
    <div><span>Soldiers eliminated</span><strong>${stats.botKills}</strong></div>
    <div><span>Commanders eliminated</span><strong>${stats.commanderKills}</strong></div>
    <div><span>Coins earned</span><strong>${stats.coins}</strong></div>
    <div><span>Coin balance</span><strong>${save.coins}</strong></div>`
  }`;
}

function scoreboardHtml(report: ReturnType<Game["getMatchReport"]> | null | undefined): string {
  if (!report?.score) return "";
  const blue = report.score.blue;
  const red = report.score.red;
  const reason = report.endReason === "hq" ? "Headquarters capture" : report.endReason === "time" ? "Timer expired" : report.endReason ?? "Match over";
  const row = (label: string, left: string | number, right: string | number) =>
    `<tr><td>${label}</td><td class="blue">${left}</td><td class="red">${right}</td></tr>`;
  return `
    <div><span>Winner</span><strong>${report.winner === "draw" ? "Draw" : report.winner === "red" ? "Red" : "Blue"}</strong></div>
    <div><span>Ended by</span><strong>${reason}</strong></div>
    <div><span>Match time</span><strong>${report.duration.toFixed(1)}s</strong></div>
    <table class="scoreboard">
      <thead><tr><th>Score</th><th class="blue">Blue</th><th class="red">Red</th></tr></thead>
      <tbody>
        ${row("End bases", `${blue.endBases} · ${blue.endBasePoints}`, `${red.endBases} · ${red.endBasePoints}`)}
        ${row("Captures", `${blue.captures} · ${blue.capturePoints}`, `${red.captures} · ${red.capturePoints}`)}
        ${row("Commander kills", `${blue.commanderKills} · ${blue.killPoints}`, `${red.commanderKills} · ${red.killPoints}`)}
        ${row("Bot kills", `${blue.botKills} · 0`, `${red.botKills} · 0`)}
        ${row("Commander deaths", `${blue.commanderDeaths} · ${blue.deathPoints}`, `${red.commanderDeaths} · ${red.deathPoints}`)}
        ${row("HQ bonus", blue.hqBonus, red.hqBonus)}
        ${row("Total score", blue.total, red.total)}
      </tbody>
    </table>
  `;
}

function api() {
  return {
    ready: true,
    getState: () => game?.debug() ?? null,
    startMatch: () => deploy(),
    setView: (first: boolean) => {
      if (!game) return;
      const state = game.debug();
      if (state.firstPerson !== first) game.toggleView();
    },
    teleport: (x: number, z: number, y?: number) => game?.teleport(x, z, y),
    face: (yaw: number) => game?.face(yaw),
    look: (yaw: number, pitch: number) => game?.look(yaw, pitch),
    rayBlocked: (ax: number, ay: number, az: number, bx: number, by: number, bz: number) =>
      game?.rayBlocked(ax, ay, az, bx, by, bz) ?? false,
    jump: () => game?.queueJump(),
    climb: () => game?.queueClimb(),
    action: () => game?.useAction(),
    holdAction: (on: boolean) => game?.holdAction(on),
    drainSupplies: () => game?.drainSupplies(),
    freezeAi: (on: boolean) => game?.freezeAi(on),
    placeUnit: (id: number, x: number, z: number) => game?.placeUnit(id, x, z),
    mountUnit: (id: number, turretId: string) => game?.mountUnit(id, turretId),
    launchGrenade: (x: number, y: number, z: number, vx: number, vy: number, vz: number, fuse?: number) =>
      game?.launchGrenade(x, y, z, vx, vy, vz, fuse),
    setSprint: (on: boolean) => game?.setSprint(on),
    giveCoins: (n: number) => {
      save.coins += n;
      writeSave(save);
      refreshMenu();
    },
    openArmory: () => {
      renderArmory();
      show(menu, false);
      show(results, false);
      show(armory, true);
    },
    buyUpgrade: (id: UpgradeId) => buyUpgrade(id),
    equip: (id: WeaponId) => {
      if (!save.unlocked.includes(id)) return false;
      save.loadout = id;
      writeSave(save);
      return true;
    },
    getSave: () => loadSave(),
    hurtCommander: (n: number) => game?.hurtCommander(n),
    hurtPlayer: (n: number) => game?.hurtPlayer(n),
    hurtUnit: (id: number, n: number) => game?.hurtUnit(id, n),
    holdFire: (on: boolean) => game?.holdFire(on),
    chooseSpawn: (baseId: string) => game?.chooseSpawn(baseId) ?? false,
    watchHold: () => game?.watchHold() ?? false,
    hurtTurret: (id: string, n: number) => game?.hurtTurret(id, n),
    hurtCar: (id: string, n: number) => game?.hurtCar(id, n),
    blowTank: (id: string) => game?.blowTank(id),
    throwGrenade: () => game?.throwGrenade(),
    useMortar: () => game?.useMortar() ?? false,
    aimMortar: (x: number, z: number) => game?.aimMortarAt(x, z),
    fireMortar: () => game?.fireMortarNow(),
    leaveMortar: () => game?.leaveMortar(),
    setOverhead: (on: boolean) => game?.setOverhead(on),
    focusFight: (x: number, z: number) => game?.focusFight(x, z),
    getMatchReport: () => game?.getMatchReport() ?? null,
  };
}

document.getElementById("btn-deploy")!.addEventListener("click", () => {
  game?.audio.unlock();
  deploy();
});
document.getElementById("btn-armory")!.addEventListener("click", () => {
  renderArmory();
  show(menu, false);
  show(armory, true);
});
document.getElementById("btn-help")!.addEventListener("click", () => {
  show(menu, false);
  show(help, true);
});
document.getElementById("btn-help-back")!.addEventListener("click", () => {
  show(help, false);
  show(menu, true);
});
document.getElementById("btn-armory-back")!.addEventListener("click", () => {
  show(armory, false);
  if (armoryFromPause) {
    setArmoryContext(false);
    refreshPause();
    show(pause, true);
    return;
  }
  if (results.classList.contains("hidden")) show(menu, true);
  else show(results, true);
  refreshMenu();
});
document.getElementById("btn-armory-deploy")!.addEventListener("click", () => deploy());
document.getElementById("btn-pause")!.addEventListener("click", () => openPause());
document.getElementById("btn-resume")!.addEventListener("click", () => closePause());
document.getElementById("btn-pause-loadout")!.addEventListener("click", () => {
  setArmoryContext(true);
  renderArmory();
  show(pause, false);
  show(armory, true);
});
const toggleAuto = () => {
  game?.toggleAutoFire();
  refreshPause();
};
document.getElementById("btn-pause-auto")!.addEventListener("click", toggleAuto);
document.getElementById("btn-auto")!.addEventListener("click", toggleAuto);
document.getElementById("btn-pause-mute")!.addEventListener("click", () => {
  save.muted = !save.muted;
  writeSave(save);
  game?.setMuted(save.muted);
  refreshPause();
});
document.getElementById("btn-quit")!.addEventListener("click", () => openMenu());
document.getElementById("btn-mute")!.addEventListener("click", () => {
  save.muted = !save.muted;
  writeSave(save);
  game?.setMuted(save.muted);
});
document.getElementById("btn-again")!.addEventListener("click", () => deploy());
document.getElementById("btn-result-armory")!.addEventListener("click", () => {
  renderArmory();
  show(results, false);
  show(armory, true);
});
document.getElementById("btn-result-menu")!.addEventListener("click", () => openMenu());

window.addEventListener("keydown", (e) => {
  if (e.code === "Escape" && game && !hud.classList.contains("hidden") && !armoryFromPause && results.classList.contains("hidden")) {
    if (pause.classList.contains("hidden")) openPause();
    else closePause();
  }
});

declare global {
  interface Window {
    __UF__?: ReturnType<typeof api>;
  }
}

// Offline support: relative URL so it works at "/" and under a subpath like "/Urban-Front/".
// Production builds only, so the dev server and tests are unaffected.
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {});
  });
}

refreshMenu();
window.__UF__ = api();
show(hud, false);
if (spectator) deploy();

const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
if (!gl) {
  document.getElementById("menu-loadout")!.textContent = "WebGL unavailable";
}
