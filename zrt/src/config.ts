/** ZRT rules and tuning constants. Pure data + pure functions so the node tests can import them directly. */

export type Difficulty = "easy" | "medium" | "hard";
export const DIFFICULTIES: Difficulty[] = ["easy", "medium", "hard"];

/** Civilian top speed in m/s. Calm civilians stroll at CIV_WALK. */
export const CIV_SPEED = 2.4;
export const CIV_WALK = 1.7;
/** The headline rule: zombies move twice as fast as civilians. */
export const ZOMBIE_SPEED = CIV_SPEED * 2;
/** Zombies that are not hunting shamble at a fraction of full speed. */
export const ZOMBIE_WANDER = ZOMBIE_SPEED * 0.45;
/** Top speed at a full joystick push (old 5.4 m/s walk x Urban Front's 1.55 sprint; there is no sprint button). */
export const PLAYER_SPEED = 8.4;
/** The first time this % of the population has been infected, a minigun supply crate drops (once per mission). */
export const MINIGUN_DROP_PCT = 50;
/** Nuke finale: the first time this % is infected a helicopter lowers a nuclear device onto a tall roof. */
export const NUKE_DROP_PCT = 70;
/** The device roof is NUKE_TARGET_PCT of the map's largest dimension from the player, +-NUKE_TOLERANCE_PCT. */
export const NUKE_TARGET_PCT = 0.5;
export const NUKE_TOLERANCE_PCT = 0.1;
/** Zombies within this radius of a candidate roof count towards its dense-zombie-area score. */
export const NUKE_DENSITY_RADIUS = 40;
/** Hold ARM within NUKE_ARM_RANGE of the device for NUKE_ARM_SECONDS; the countdown then runs NUKE_COUNTDOWN seconds. */
export const NUKE_ARM_SECONDS = 5;
export const NUKE_ARM_RANGE = 2;
export const NUKE_COUNTDOWN = 60;
/** Slow-mo after detonation (real seconds before the results show, and the time scale during it). */
export const NUKE_SLOWMO_SECONDS = 1.6;
/** A hit above this height over a zombie's feet is a headshot and kills it outright. */
export const HEAD_HEIGHT = 1.4;

export const MAP_SIZE = 400;
export const TOUCH_RADIUS = 0.9;
export const PLAYER_MAX_HP = 100;
export const ZOMBIE_HP = 100;
export const ZOMBIE_BITE_COOLDOWN = 0.9;
export const ZOMBIE_REACH = 1.25;
/** Zombies keep at least this far between centres (hard push-apart), and lean away from each other inside the fan radius. */
export const ZOMBIE_SPACING = 0.78;
export const ZOMBIE_FAN = 1.6;
/** Zombies are kept this far from the player and squad bots' centres. */
export const ZOMBIE_BODY_CLEAR = 0.7;

export const MISSION_BASE_COINS = 200;
export const FRIENDLY_FIRE_COIN_PENALTY = 3;
export const MAX_SQUAD = 4;
export const REINFORCE_STEP = 0.2;

export const BARRICADE_HOLD_SECONDS = 2.2;
/** Holding BAR at a barricaded door takes it down again in about a second. */
export const UNBARRICADE_HOLD_SECONDS = 1;
export const BARRICADE_HP = 16; // 16 HP at ZOMBIE_BASH_DPS 2 = 8 s for one zombie; several zombies add up
/** Chance a zombie follows a whiff of someone indoors (each check, ~every 1.5 s). Tuned with the balance sim. */
export const SMELL_CHANCE: Record<Difficulty, number> = { easy: 0.3, medium: 0.15, hard: 1 };
/** Share of civilians that start the mission inside buildings on day maps (35-40%). */
export const INDOOR_START = 0.37;
/** Night missions: this share of civilians start inside, each in their own room with the door closed. */
export const NIGHT_INDOOR_START = 0.88;
/** Night zombies follow whiffs and noises more readily and search buildings floor by floor. */
export const NIGHT_SMELL_BOOST: Record<Difficulty, number> = { easy: 3.3, medium: 1.6, hard: 1 };
export const NIGHT_NOISE_BOOST = 1.5;
/** Night zombies lurk for a fraction of the day time (they keep searching room to room). */
export const NIGHT_LURK: Record<Difficulty, number> = { easy: 0.15, medium: 0.8, hard: 1 };
/** A building loses power for the rest of the mission when this many zombies are inside it at once. */
export const POWER_CUT_ZOMBIES = 10;
/** Weapon torch reach (m) and cone half-angle (rad). */
export const TORCH_RANGE = 25;
export const TORCH_ANGLE = 0.34;
/** Zombies smell / hear people inside buildings this far away, through walls. */
export const ZOMBIE_SMELL = 25;
export const ZOMBIE_BASH_DPS = 2;
export const SHUT_DOOR_HP = 3;

export interface DifficultyRules {
  label: string;
  /** Damage per zombie hit to the player and squad. Infinity = one bite turns you. */
  zombieDamage: number;
  /** Zombie ping visibility on the minimap/HUD. */
  markers: "all" | "near" | "none";
  /** How civilians react: early (zombies and panicked civilians), sight (zombies on sight), attack (only at bite range). */
  reaction: "early" | "sight" | "attack";
  hideIndoors: boolean;
  /** Metres at which a civilian notices a zombie / panicked neighbour: [near the player, far (cheap LOD)]. */
  civNotice: [number, number];
  /** Metres at which a zombie spots a person: [near the player, far]. */
  zombieSight: [number, number];
  /** A chasing zombie gives up when its target is further than this (m). */
  zombieChaseLose: number;
  /** Chance a zombie that reaches a room lurks there, and for how long (min, max seconds). */
  zombieLurk: { chance: number; min: number; max: number };
  /** Seconds a hiding civilian stays put behind its closed door. */
  hideTime: [number, number];
  /** Strength of a door a fleeing civilian pulled shut (zombies bash 2 HP/s). Only Easy civilians close doors. */
  shutDoorHp: number;
  squad: "follow" | "tactical" | "elite";
  blurb: string;
}

export const RULES: Record<Difficulty, DifficultyRules> = {
  easy: {
    label: "Easy",
    zombieDamage: 10,
    markers: "all",
    reaction: "early",
    hideIndoors: true,
    civNotice: [28, 12],
    zombieSight: [8, 5],
    zombieChaseLose: 14,
    zombieLurk: { chance: 0.9, min: 60, max: 180 },
    hideTime: [30, 65],
    shutDoorHp: 12,
    squad: "follow",
    blurb: "All zombies pinged. 10 dmg/bite. Civilians flee early and hide.",
  },
  medium: {
    label: "Medium",
    zombieDamage: 25,
    markers: "near",
    reaction: "sight",
    hideIndoors: false,
    civNotice: [18, 9],
    zombieSight: [13, 8],
    zombieChaseLose: 32,
    zombieLurk: { chance: 0.75, min: 40, max: 120 },
    hideTime: [25, 50],
    shutDoorHp: SHUT_DOOR_HP,
    squad: "tactical",
    blurb: "Nearby zombies pinged. 25 dmg/bite. Civilians flee on sight.",
  },
  hard: {
    label: "Hard",
    zombieDamage: Infinity,
    markers: "none",
    reaction: "attack",
    hideIndoors: false,
    civNotice: [2.4, 1.5],
    zombieSight: [32, 26],
    zombieChaseLose: 90,
    zombieLurk: { chance: 0.15, min: 10, max: 40 },
    hideTime: [25, 50],
    shutDoorHp: SHUT_DOOR_HP,
    squad: "elite",
    blurb: "No pings. One bite turns you. Civilians only react when bitten at.",
  },
};

/** Population-infected percentage (0..100) from counts. */
export function infectedPercent(everInfected: number, population: number): number {
  if (population <= 0) return 0;
  return Math.min(100, (everInfected / population) * 100);
}

/** Squad bots that should have arrived: one per 20% infected, capped at 4. */
export function reinforcementsFor(infectedPct: number): number {
  return Math.max(0, Math.min(MAX_SQUAD, Math.floor((infectedPct + 1e-9) / (REINFORCE_STEP * 100))));
}

/** 0 = failed, 1 = survived, 2 = 50%+ civilians alive, 3 = 85%+ civilians alive. */
export function starsFor(survived: boolean, aliveFraction: number): number {
  if (!survived) return 0;
  if (aliveFraction >= 0.85) return 3;
  if (aliveFraction >= 0.5) return 2;
  return 1;
}

/** Base reward reduced 1% for every 1% of the population infected. */
export function coinsFor(base: number, infectedPct: number): number {
  const keep = 1 - Math.min(100, Math.max(0, infectedPct)) / 100;
  return Math.max(0, Math.round(base * keep));
}

export interface MissionResult {
  survived: boolean;
  population: number;
  everInfected: number;
  civiliansKilled: number;
  civiliansAlive: number;
  infectedPct: number;
  alivePct: number;
  stars: number;
  baseCoins: number;
  infectionPenalty: number;
  friendlyFirePenalty: number;
  coins: number;
  seconds: number;
}

export function missionResult(
  survived: boolean,
  population: number,
  everInfected: number,
  civiliansKilled: number,
  seconds: number,
): MissionResult {
  const civiliansAlive = Math.max(0, population - everInfected - civiliansKilled);
  const infectedPct = infectedPercent(everInfected, population);
  const aliveFraction = population > 0 ? civiliansAlive / population : 0;
  const afterInfection = coinsFor(MISSION_BASE_COINS, infectedPct);
  const friendlyFirePenalty = Math.min(afterInfection, civiliansKilled * FRIENDLY_FIRE_COIN_PENALTY);
  const coins = survived ? afterInfection - friendlyFirePenalty : 0;
  return {
    survived,
    population,
    everInfected,
    civiliansKilled,
    civiliansAlive,
    infectedPct,
    alivePct: aliveFraction * 100,
    stars: starsFor(survived, aliveFraction),
    baseCoins: MISSION_BASE_COINS,
    infectionPenalty: MISSION_BASE_COINS - afterInfection,
    friendlyFirePenalty,
    coins,
    seconds,
  };
}

/** Whether a zombie at `dist` metres from the player gets a red ping. Medium = within 20% of the map size. */
export function markerVisible(diff: Difficulty, dist: number, mapSize = MAP_SIZE): boolean {
  const m = RULES[diff].markers;
  if (m === "all") return true;
  if (m === "near") return dist <= mapSize * 0.2;
  return false;
}

/** Zombie dots on the minimap: Easy only (Medium and Hard show none). */
export function minimapShowsZombies(diff: Difficulty): boolean {
  return diff === "easy";
}

/** Movement speed by actor role; the zombie hunting speed is exactly twice the civilian fleeing speed. */
export function speedOf(kind: "civilian" | "zombie", mode: "calm" | "run"): number {
  if (kind === "civilian") return mode === "run" ? CIV_SPEED : CIV_WALK;
  return mode === "run" ? ZOMBIE_SPEED : ZOMBIE_WANDER;
}

export const STRESS_MIN = 100;
export const STRESS_MAX = 1000;
export const DEFAULT_POPULATION = 400;
export const MAX_ACTORS = 1100;
