import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { GameAudio } from "./audio";
import { boxTopAt, collidersAlong, collidersNear, indexColliders, resolveCircle, rayAabb, segmentBlocked, sightBlocked, supportHeightAt, sweepSphere } from "./collision";
import { capturePhase, stepCapture } from "./capture";
import { applyReload, canReload, hasUnlimitedReserve, reserveText } from "./ammo";
import { DIFFICULTY, DIFFICULTY_BASE, PICKUP_LABEL, WEAPONS, clampSens, loadSensitivity } from "./data";
import { resetDoors, segmentHitsShell, setDoorOpen, updateDoors, type DoorDef } from "./buildings";
import { ONE_STORY_HEIGHT, type CityMap, type MapId, type ZipStation } from "./map";
import { buildMap } from "./maps";
import { AiTraversal, CHUTE_FALL, glideSpeed, makeCanopy, ZIP_SPEED } from "./systems/traversal";
import { LampRig, timeOfDay } from "./world/lights";
import { Fx } from "./fx";
import { loadHeadBob, loadQuality, qualityParams, type QualityParams } from "./settings";
import { setPbr } from "./textures";

const SHADOW_EXTENT = 34;
/** Slide length in seconds; starts at sprint speed and eases to crouch-walk speed. */
const SLIDE_TIME = 0.55;
/** Ground acceleration / deceleration rates (1/s) for the smoothed move input. Top speeds are unchanged. */
const ACCEL_GROUND = 13;
const DECEL_GROUND = 17;
const ACCEL_AIR = 3.2;
import { isLethalFall } from "./systems/fall";
import {
  ARTILLERY_BLAST_RADIUS,
  ARTILLERY_RADIUS,
  ARTILLERY_SECONDS,
  ARTILLERY_SHELLS,
  artilleryScatter,
  type MortarShell,
  MORTAR_BLAST_DAMAGE,
  MORTAR_BLAST_RADIUS,
  MORTAR_RELOAD_AFTER_IMPACT,
  MORTAR_USE_RANGE,
  MortarOverlay,
  clampToRange,
  makeMortarTube,
  mortarFlightTime,
  mortarMaxRange,
  muzzleOf,
  shellPeak,
  shellPosition,
  type MortarState,
  type OverlayUnit,
} from "./mortar";
import type { FortAnchor } from "./forts";
import type { LadderDef } from "./types";
import { animateSoldier, DEATH_FALL, makeFlag, makeGrenadeMesh, makeMedicStation, makePickupMesh, makePropaneTank, makeResupplyStation, makeSoldier, makeStreetCar, makeTurret, makeViewmodel, poseViewmodel, setViewmodelWeapon, TURRET_BARREL_Y } from "./models";
import { coinMultiplier, writeSave } from "./save";
import {
  BOT_KILL_COIN_CAP,
  COIN_BOT_KILL,
  COIN_CAPTURE,
  COIN_COMMANDER_KILL,
  COIN_DEFEAT,
  COIN_HOME_CAPTURE,
  COIN_VICTORY,
  earlyWinBonus,
  matchCoinCap,
  nonBonusCoinCap,
} from "./coins";
import type { Difficulty, DifficultyParams, Faction, SaveData, WeaponId } from "./types";

export interface MatchStats {
  captures: number;
  botKills: number;
  commanderKills: number;
  coins: number;
  /** Coin breakdown for the post-match summary. `coins` is the capped total. */
  coinBreakdown: { kills: number; captures: number; result: number; timeBonus: number };
  won: boolean;
}

const emptyStats = (): MatchStats => ({
  captures: 0,
  botKills: 0,
  commanderKills: 0,
  coins: 0,
  coinBreakdown: { kills: 0, captures: 0, result: 0, timeBonus: 0 },
  won: false,
});

export interface GameOptions {
  aiDuel?: boolean;
  ai3v3?: boolean;
  aiMatch?: boolean;
  bots?: boolean;
  simSpeed?: number;
  revives?: boolean;
  map?: MapId;
  night?: boolean;
  /** Enemy (Red) AI difficulty; defaults to normal. Ignored in spectator modes. */
  difficulty?: Difficulty;
}

export interface TeamScore {
  endBases: number;
  endBasePoints: number;
  captures: number;
  capturePoints: number;
  commanderKills: number;
  botKills: number;
  killPoints: number;
  commanderDeaths: number;
  deathPoints: number;
  hqBonus: number;
  total: number;
}

export interface CommanderReport {
  id: number;
  name: string;
  faction: "blue" | "red";
  kills: number;
  deaths: number;
  damage: number;
  captures: number;
  weapons: string[];
  alive: boolean;
  hp: number;
}

export interface MatchEvent {
  t: number;
  type: string;
  text: string;
}

interface CommanderTelemetry {
  kills: number;
  deaths: number;
  respawns: number;
  damageDealt: number;
  basesCaptured: number;
  coins: number;
  weapons: string[];
  supplies: string[];
  maxY: number;
  coverMoments: number;
  stuckEvents: string[];
}

interface WeaponState {
  id: WeaponId;
  mag: number;
  reserve: number;
}

interface Actor {
  id: number;
  kind: "player" | "bot" | "commander";
  faction: "blue" | "red";
  x: number;
  z: number;
  y: number;
  yaw: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  alive: boolean;
  radius: number;
  height: number;
  speed: number;
  weapon: WeaponId;
  label: string;
  kills: number;
  deaths: number;
  damageDealt: number;
  captures: number;
  weaponsUsed: string[];
  cooldown: number;
  reload: number;
  mag: number;
  model: ReturnType<typeof makeSoldier>;
  strafe: number;
  think: number;
  goalX: number;
  goalZ: number;
  lastHitByPlayer: boolean;
  lastHitBy: number;
  lastHitFaction: "blue" | "red" | null;
  flash: number;
  homeBase: string | null;
  holdBase: string | null;
  objectiveId: string | null;
  holding: boolean;
  aimX: number | null;
  aimY: number | null;
  aimZ: number | null;
  pitch: number;
  turretId: string | null;
  crouch: boolean;
  lastHurtAt: number;
  combat: "" | "seek" | "hold" | "peek";
  threatId: number;
  coverX: number;
  coverZ: number;
  peekX: number;
  peekZ: number;
  phaseUntil: number;
  contactUntil: number;
  combatSince: number;
  resumeUntil: number;
  nades: number;
  shotsFired: number;
  nadeReadyAt: number;
  nadeThink: number;
  evadeUntil: number;
  evadeX: number;
  evadeZ: number;
  protectUntil: number;
  bubble: THREE.Mesh | null;
}

type SquadOrder = "follow" | "attack" | "hold";

interface FeedEntry {
  text: string;
  killer: "blue" | "red" | "none";
  victim: "blue" | "red";
  born: number;
}

interface DamageArc {
  angle: number;
  born: number;
}

interface BaseState {
  def: CityMap["bases"][number];
  owner: Faction;
  progress: number;
  capturing: Faction | null;
  contested: boolean;
  locked: boolean;
  spawn: number;
  spawnPaused: boolean;
  spawnBlock: string;
  ring: THREE.Mesh;
  flag: THREE.Group;
  beacon: THREE.Mesh;
}

interface PickupState {
  def: CityMap["pickups"][number];
  mesh: THREE.Group;
  ready: boolean;
  timer: number;
}

interface Rocket {
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  faction: "blue" | "red";
  fromPlayer: boolean;
  ownerId: number;
}

interface Tracer {
  line: THREE.Mesh;
  life: number;
}

interface CarState {
  id: string;
  kind: string;
  x: number;
  z: number;
  roofY: number;
  halfW: number;
  halfL: number;
  hp: number;
  maxHp: number;
  wrecked: boolean;
  intact: THREE.Group;
  wreck: THREE.Group;
  smoke: THREE.Mesh;
  spark: THREE.Mesh;
  lastHitBy: number;
  lastHitFaction: "blue" | "red" | null;
}

interface TankState {
  id: string;
  size: "small" | "large";
  x: number;
  z: number;
  radius: number;
  height: number;
  alive: boolean;
  mesh: THREE.Group;
  lastHitBy: number;
  lastHitFaction: "blue" | "red" | null;
}

interface KillCam {
  killerId: number | null;
  name: string;
  weapon: string;
  deathAt: number;
  clipStart: number;
  clipEnd: number;
  complete: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  /** Killed by a grenade, rocket, car or propane blast: the replay looks from the thrower toward the impact. */
  explosive: boolean;
  /** Weapon shown as the killer's viewmodel during the replay (null for turrets and explosives). */
  gun: WeaponId | null;
  gunFlash: boolean;
}

interface ReplayUnit {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouch: boolean;
  alive: boolean;
  turretId: string | null;
  flash: boolean;
}

interface ReplayTurret {
  id: string;
  yaw: number;
  pitch: number;
  flash: boolean;
}

interface ReplayFrame {
  t: number;
  units: ReplayUnit[];
  turrets: ReplayTurret[];
  cars: Array<{ id: string; wrecked: boolean }>;
  tanks: Array<{ id: string; alive: boolean }>;
}

interface ReplayShot {
  t: number;
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  color: number;
}

interface ReplayBlast {
  t: number;
  x: number;
  y: number;
  z: number;
  radius: number;
}

interface ReplayVisual {
  id: number;
  visible: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scaleY: number;
  gunPitch: number;
  flash: boolean;
  gunVisible: boolean;
  rigRotX: number;
  rigPos: [number, number, number];
}

interface GrenadeState {
  mesh: THREE.Group;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  fuse: number;
  spent: boolean;
  ownerId: number;
  faction: "blue" | "red";
  fromPlayer: boolean;
}

interface BlastFx {
  fire: THREE.Mesh;
  core: THREE.Mesh;
  smoke: THREE.Mesh;
  life: number;
  maxLife: number;
}

interface TurretState {
  id: string;
  baseId: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  disabled: number;
  cooldown: number;
  burstLeft: number;
  acquire: number;
  shots: number;
  flash: number;
  owner: Faction;
  manned: boolean;
  gunnerId: number | null;
  model: ReturnType<typeof makeTurret>;
}

const PLAYER_RESPAWN = 10;
const REPLAY_HZ = 25;
const REPLAY_SECONDS = 5;
const REPLAY_AFTERMATH = 0.5;
const COMMANDER_RESPAWN = 10;
const GRAVITY = 24;
const JUMP_HEIGHT = 0.5 * ONE_STORY_HEIGHT;
const JUMP_SPEED = Math.sqrt(2 * GRAVITY * JUMP_HEIGHT);
const MANTLE_MAX = 0.75 * ONE_STORY_HEIGHT;
const AUTO_VAULT_MAX = 1.5;
const STEP_HEIGHT = 0.48;
const TURRET_RANGE = 25; // was 19 (+30%)
const AUTOFIRE_KEY = "urban-front-autofire";
const TURRET_DAMAGE = 4.2;
const TURRET_HP = 92;
const TURRET_REPAIR = 18;
const TURRET_BURST = 3;
const TURRET_SHOT_GAP = 0.11;
const TURRET_BURST_COOLDOWN = 1.7;
const MATCH_SECONDS = 600;
const BOT_SPAWN_GAP = 10;
const BOTS_PER_BASE = 3;
const SCORE_END_BASE = 500;
const SCORE_CAPTURE = 100;
const SCORE_COMMANDER_KILL = 50;
const SCORE_BOT_KILL = 0;
const SCORE_COMMANDER_DEATH = -20;
const SCORE_HQ_BONUS = 400;
const NADE_BLAST = 4.6;
const NADE_MIN_RANGE = 8;
const NADE_MAX_RANGE = 24;
const NADE_UNIT_COOLDOWN = 7.2;
const NADE_TEAM_COOLDOWN = 3.1;
const BOT_HP = 50;
const COMMANDER_HP = 100;
const BOT_NADES = 1;
const COMMANDER_NADES = 1;
const NADE_CAP = 3;
const HEAL_RATE = 18;
const NADE_RADIUS = 0.19;
const NADE_BOUNCE = 0.4;
const NADE_WALL_DAMP = 0.9;
const HEADSHOT_MULT = 1.75;
const SPAWN_PROTECT = 2.5;
const SQUAD_RANGE = 25;
const SQUAD_MAX = 4;
const UAV_SECONDS = 15;
const MINIGUN_SPINUP = 0.3;
const STREAK_UAV = 3;
const STREAK_ARTILLERY = 12;
/** Artillery shell flight time in seconds (fired from the player's HQ side). */
const ARTILLERY_FLIGHT = 3;
const STREAK_MINIGUN = 5;
const FEED_SECONDS = 5;
const FEED_MAX = 5;
const ARC_SECONDS = 1.4;
const ADS_RATE = 9;
const ASSIST_CONE = 0.1;
const SQUAD_LABEL: Record<SquadOrder, string> = { follow: "Follow Me", attack: "Attack", hold: "Hold Here" };

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el;
}

export class Game {
  readonly audio = new GameAudio();
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(70, 1, 0.08, 220);
  private city: CityMap;
  private save: SaveData;
  private running = false;
  private paused = false;
  private ended = false;
  private firstPerson = true;
  private viewBeforeTurret: boolean | null = null;
  private debugFocus: { x: number; z: number; cx: number; cy: number; cz: number } | null = null;
  private yaw = 0;
  private pitch = 0.12;
  private keys = new Set<string>();
  private mouseDown = false;
  private fireHeld = false;
  private fireLeftId = -1;
  private fireLeftHeld = false;
  private autoFirePref: boolean | null = (() => {
    try {
      const v = localStorage.getItem(AUTOFIRE_KEY);
      return v === null ? null : v === "1";
    } catch {
      return null;
    }
  })();
  private stick = { x: 0, y: 0, active: false, id: -1, cx: 0, cy: 0 };
  private aim = { x: 0, y: 0, active: false, id: -1, cx: 0, cy: 0 };
  /** Finger resting on the FIRE button; dx/dy are pixels dragged since the last frame. */
  private fireDrag = { id: -1, lastX: 0, lastY: 0, dx: 0, dy: 0 };
  private actionQueued = false;
  private actionLabel = "";
  private actionHeld = false;
  private aiFrozen = false;
  private healing = false;
  private healPulse = 0;
  private stationMeshes: THREE.Group[] = [];
  private sprintTouch = false;
  private crouch = false;
  /** Aim sensitivity multiplier (0.3x - 2.0x) for the aim stick, draggable FIRE and mouse look. */
  private sens = loadSensitivity();
  private vy = 0;
  private grounded = true;
  private jumpQueued = false;
  private climbQueued = false;
  private mantle: { t: number; x0: number; y0: number; z0: number; x1: number; y1: number; z1: number } | null = null;
  private ladder: LadderDef | null = null;
  private sprinting = false;
  private jumpPeak = 0;
  private jumpStartY = 0;
  private trackingJump = false;
  private player!: Actor;
  private commander!: Actor;
  private extraCommanders: Actor[] = [];
  private bots: Actor[] = [];
  private bases: BaseState[] = [];
  private pickups: PickupState[] = [];
  private rockets: Rocket[] = [];
  private tracers: Tracer[] = [];
  private turrets: TurretState[] = [];
  private mannedTurret: TurretState | null = null;
  /** Player-manned HQ mortar pits. Only the player ever mans one; bots and AI commanders never touch them. */
  private mortars: MortarState[] = [];
  private mannedMortar: MortarState | null = null;
  private mortarOverlay = new MortarOverlay();
  private cars: CarState[] = [];
  private tanks: TankState[] = [];
  private grenadesLive: GrenadeState[] = [];
  private blasts: BlastFx[] = [];
  private grenadeCount = 1;
  private teamNadeReady = { blue: 0, red: 0 };
  private nadeThrows = 0;
  private nadeBotThrows = 0;
  private nadeCommanderThrows = 0;
  private nadeHits = 0;
  private nadeKills = 0;
  private nadeChainBlasts = 0;
  private nadeSelfHits = 0;
  private nadeFriendlyHits = 0;
  private coverShots = 0;
  private coverReloads = 0;
  private unmannedTurretShots = 0;
  private overhead = false;
  private savedFog: THREE.Fog | THREE.FogExp2 | null = null;
  private weapons: WeaponState[] = [];
  private slot = 0;
  private nextId = 1;
  private time = 0;
  // Graphics / feel (batch: movement + graphics quality).
  private qp: QualityParams;
  private fx: Fx;
  private sun: THREE.DirectionalLight | null = null;
  private headBob: boolean;
  private bobPhase = 0;
  private bobAmt = 0;
  private landDip = 0;
  private swayX = 0;
  private swayY = 0;
  private lastYaw = 0;
  private lastPitch = 0;
  private fovCur = 70;
  private renderLast = 0;
  /** Smoothed move input (acceleration / deceleration), in stick space. */
  private mvx = 0;
  private mvz = 0;
  /** Slide: remaining time and world-space direction. */
  private slideT = 0;
  private lastMoveX = 0;
  private lastMoveZ = 0;
  private slideX = 0;
  private slideZ = 0;
  private announceTimer = 0;
  private hitTimer = 0;
  private hurtTimer = 0;
  private playerRespawn = 0;
  private commanderRespawn = 0;
  private stats: MatchStats = emptyStats();
  private viewmodel = makeViewmodel();
  private viewFlash = 0;
  private lastDry = -9;
  private sky: THREE.Mesh;
  private onEnd: (stats: MatchStats, save: SaveData) => void;
  private bound = false;
  private touchMode = false;
  private last = 0;
  private lastHurt = -99;
  private raf = 0;
  private homeLockAnnounced = { blue: false, red: false };
  private aiDuel = false;
  private ai3v3 = false;
  private aiMatch = false;
  private revives = true;
  private botsEnabled = true;
  private simSpeed = 1;
  private score = {
    blue: { captures: 0, commanderKills: 0, botKills: 0, commanderDeaths: 0, hqBonus: 0 },
    red: { captures: 0, commanderKills: 0, botKills: 0, commanderDeaths: 0, hqBonus: 0 },
  };
  private winner: "blue" | "red" | "draw" | null = null;
  private spawnChoice: string | null = null;
  private spawnPickerKey = "";
  private matchLog: MatchEvent[] = [];
  private duel = {
    blue: this.emptyTelemetry(),
    red: this.emptyTelemetry(),
  };
  private contestLogged = new Set<string>();
  private lockState = { blue: false, red: false };
  private lastFightLog = -99;
  private fightFocus: { x: number; z: number } | null = null;
  private duelEndReason: string | null = null;
  private lastBlow: { killer: string; victim: string; weapon: string; damage: number; x: number; z: number } | null = null;
  private pendingBlow: { weapon: string; damage: number } | null = null;
  private killCam: KillCam | null = null;
  private replayFrames: ReplayFrame[] = [];
  private replayShots: ReplayShot[] = [];
  private replayBlasts: ReplayBlast[] = [];
  private replaySampleAt = 0;
  private replayFx: Array<{ mesh: THREE.Object3D; until: number }> = [];
  private replayShownShots = new Set<number>();
  private replayShownBlasts = new Set<number>();
  private replayVisuals: ReplayVisual[] = [];
  private replayTurretVisuals: Array<{ id: string; yaw: number; pitch: number; flash: boolean }> = [];
  private replayHidden: THREE.Object3D[] = [];
  private nav = new Map<number, { goalX: number; goalZ: number; steps: Array<{ x: number; z: number }>; index: number; t: number }>();
  private routeGraph: { key: string; nodes: Array<{ x: number; z: number }>; ground: number[][]; high: number[][] } | null = null;
  private stuckSample = new Map<number, { x: number; z: number; t: number }>();
  private progress = new Map<number, { x: number; z: number; t: number }>();
  private stuckAnchor = new Map<number, { x: number; z: number; t: number }>();
  private gatePick = new Map<number, { key: string; t: number; gate: { x: number; z: number; ix: number; iz: number; ox: number; oz: number } }>();
  private headshotFlag = false;
  private ads = false;
  private adsT = 0;
  private headTimer = 0;
  private shake = 0;
  private stepClock = 0;
  private arcs: DamageArc[] = [];
  private feed: FeedEntry[] = [];
  private feedKey = "";
  private squadOrder: SquadOrder | null = null;
  private squadIds = new Set<number>();
  private squadPoint = { x: 0, z: 0 };
  private streak = 0;
  private uavReady = false;
  private minigunReady = false;
  private artilleryReady = false;
  private artilleryOpen = false;
  private artilleryAim = { x: 0, z: 0 };
  /** Active barrages (shell launch schedule) and shells in flight. Bots never get or use these. */
  private barrages: Array<{ cx: number; cz: number; t: number; fired: number; ox: number; oz: number }> = [];
  private artyShells: MortarShell[] = [];
  /** Loadout weapons held aside while the streak minigun is equipped. */
  private minigunSaved: { weapons: WeaponState[]; slot: number } | null = null;
  private minigunSpinT = 0;
  private minigunAngle = 0;
  private uavUntil = 0;
  /** Recent enemy shots, shown as red pings on the mortar/artillery map for 3s. */
  private firePings: Array<{ x: number; z: number; t: number }> = [];
  private mapId: MapId = "residential";
  private night = false;
  private difficulty: Difficulty = "normal";
  /** Red bases lost or neutralized recently: bots gather and retake them together until `until`. */
  private rally = new Map<string, { since: number; until: number; loser: "blue" | "red" }>();
  /** Team-level plan: role per bot (defend a base or attack in a squad), refreshed every couple of seconds. */
  private roles = new Map<number, { role: "defend" | "attack"; base: string; squad: number }>();
  /** How many friendly bots are currently engaging each enemy actor (focus fire). */
  private focusCount = new Map<number, number>();
  private nextPlan = 0;
  /** Per-bot side-lane waypoint chosen for a flanking push. */
  private flankGoal = new Map<number, { x: number; z: number; until: number }>();
  /** Per-actor shot gate for AI reaction time, and consecutive stuck counts. */
  private reactGate = new Map<number, { last: number; until: number }>();
  private stuckStreak = new Map<number, number>();
  private lampRig: LampRig | null = null;
  private flashLight: THREE.PointLight | null = null;
  private flashLife = 0;
  private aiTravel!: AiTraversal;
  private aiHops = new Map<number, number>();
  private aiWalk = new Map<number, { x: number; z: number; t: number; kind: "zip" | "chute"; station?: ZipStation; dp?: number; fetch?: boolean }>();
  /** Parachutes are single use. AI actors that carry one, and those whose spawn kit was already decided. */
  private aiChutes = new Set<number>();
  private aiKitChecked = new Set<number>();
  private inTravelSteer = false;
  private ladderIntent = new Map<number, { baseId: string; t: number }>();
  /** Parachute state for the player. */
  private chuteEquipped = false;
  private chuteOpen = false;
  private strafeFlipAt = new Map<number, number>();
  private detour = new Map<number, { side: number; until: number }>();
  private chuteMesh: THREE.Group | null = null;
  private peakY = 0;
  private zipRide: { zip: number; reverse: boolean; t: number; dur: number } | null = null;
  private alertTimer = 0;
  private baseWatch = new Map<string, { contested: boolean; attacked: boolean }>();

  constructor(
    canvas: HTMLCanvasElement,
    save: SaveData,
    onEnd: (stats: MatchStats, save: SaveData) => void,
    options: GameOptions = {},
  ) {
    this.save = save;
    this.onEnd = onEnd;
    this.aiDuel = Boolean(options.aiDuel);
    this.ai3v3 = Boolean(options.ai3v3);
    this.aiMatch = Boolean(options.aiMatch);
    this.revives = this.ai3v3 ? options.revives === true : true;
    this.botsEnabled = this.aiDuel || this.ai3v3 || this.aiMatch ? options.bots === true : options.bots !== false;
    this.simSpeed = Math.max(1, Math.min(8, options.simSpeed ?? (this.spectator() ? 4 : 1)));
    this.audio.setMuted(save.muted);
    this.qp = qualityParams(loadQuality());
    this.headBob = loadHeadBob();
    setPbr(this.qp.pbr);
    this.fx = new Fx(this.qp.fx);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.qp.pixelRatio));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    if (this.qp.toneMapping) {
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.3;
    }
    if (this.qp.shadows) {
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = this.qp.shadows >= 2048 ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    }
    this.mapId = options.map ?? "residential";
    this.night = options.night === true;
    this.difficulty = options.difficulty ?? "normal";
    const tod = timeOfDay(this.night);
    this.scene.background = new THREE.Color(tod.background);
    this.scene.fog = new THREE.Fog(tod.fog, tod.fogNear, tod.fogFar);
    this.city = buildMap(this.mapId, this.night);
    indexColliders(this.city.colliders);
    this.scene.add(this.city.group);
    this.aiTravel = new AiTraversal(this.scene);
    this.sky = this.makeSky();
    this.scene.add(this.sky);
    this.scene.add(new THREE.HemisphereLight(tod.hemiSky, tod.hemiGround, tod.hemiIntensity));
    const sun = new THREE.DirectionalLight(tod.sun, tod.sunIntensity);
    sun.position.set(30, 50, -20);
    this.scene.add(sun, sun.target);
    this.sun = sun;
    if (this.qp.shadows) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(this.qp.shadows, this.qp.shadows);
      const cam = sun.shadow.camera;
      cam.left = cam.bottom = -SHADOW_EXTENT;
      cam.right = cam.top = SHADOW_EXTENT;
      cam.near = 5;
      cam.far = 140;
      sun.shadow.bias = -0.0005;
      sun.shadow.normalBias = 0.05;
      this.city.group.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
    }
    this.scene.add(this.fx.group);
    if (this.night) {
      this.lampRig = new LampRig(this.scene, this.city.lamps);
      this.flashLight = new THREE.PointLight(0xffd9a0, 0, 26, 1.5);
      this.scene.add(this.flashLight);
    }
    this.camera.add(this.viewmodel);
    this.scene.add(this.camera);
    this.viewmodel.visible = false;
    // Bloom: High quality only. Half-res, high threshold so only lamps, windows and muzzle flashes glow.
    if (this.qp.bloom) {
      const size = new THREE.Vector2(window.innerWidth, window.innerHeight);
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.composer.addPass(new UnrealBloomPass(size.clone().multiplyScalar(0.5), this.night ? 0.55 : 0.28, 0.5, this.night ? 0.8 : 0.92));
      this.composer.addPass(new OutputPass());
    }
    this.resize();
  }

  getSave(): SaveData {
    return this.save;
  }

  start(): void {
    this.resetMatch();
    this.running = true;
    this.paused = false;
    this.ended = false;
    this.bind();
    this.last = performance.now();
    cancelAnimationFrame(this.raf);
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      let elapsed = Math.min(0.2, (now - this.last) / 1000);
      this.last = now;
      if (this.running && !this.paused && !this.ended) {
        const steps = this.spectator() ? this.simSpeed : 1;
        while (elapsed > 0 && !this.ended) {
          const dt = Math.min(0.05, elapsed);
          for (let i = 0; i < steps && !this.ended; i++) this.update(dt);
          elapsed -= dt;
        }
      }
      this.render();
      this.syncHud();
    };
    this.raf = requestAnimationFrame(loop);
    this.resize();
    this.announce(
      this.ai3v3
        ? "3v3 simulation: three Blue commanders vs three Red commanders. No bots, no revives."
        : this.aiMatch
          ? "AI match: Blue commander vs Red commander. Bots hold bases until a commander captures."
          : this.aiDuel
            ? "AI duel: Blue commander vs Red commander. No soldier bots."
            : "Claim a field base to lock your headquarters. Enemy HQ opens when Red holds nothing else.",
    );
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    if (document.pointerLockElement) document.exitPointerLock();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused && document.pointerLockElement) document.exitPointerLock();
  }

  /** Auto-fire preference: explicit choice from localStorage, otherwise on for touch devices only. */
  getAutoFire(): boolean {
    return this.autoFirePref ?? this.touchMode;
  }

  setAutoFire(on: boolean): void {
    this.autoFirePref = on;
    try {
      localStorage.setItem(AUTOFIRE_KEY, on ? "1" : "0");
    } catch {
      /* storage unavailable */
    }
    this.refreshAutoButton();
  }

  toggleAutoFire(): boolean {
    this.setAutoFire(!this.getAutoFire());
    return this.getAutoFire();
  }

  private refreshAutoButton(): void {
    const on = this.getAutoFire();
    const btn = $("btn-auto");
    btn.classList.toggle("on", on);
    btn.textContent = on ? "AUTO" : "auto";
    const pauseBtn = document.getElementById("btn-pause-auto");
    if (pauseBtn) pauseBtn.textContent = `Auto-Fire: ${on ? "ON" : "OFF"}`;
  }

  /** True when a visible enemy is under the crosshair, in weapon range, with a clear line of sight. */
  private autoFireTarget(): boolean {
    if (!this.getAutoFire() || this.paused || !this.player.alive || this.spectator() || this.mortarOverlay.visible) return false;
    let range: number;
    if (this.mannedTurret) {
      if (this.mannedTurret.disabled > 0) return false;
      range = TURRET_RANGE;
    } else {
      if (this.player.reload > 0) return false;
      const w = this.currentWeapon();
      if (w.mag <= 0) return false;
      // Scoped in with the sniper rifle: the player lines up and fires every shot manually.
      if (w.id === "sniper" && this.ads) return false;
      range = WEAPONS[w.id].range;
    }
    const cam = this.camera.position;
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    for (const o of this.living()) {
      if (!o.alive || o.faction === this.player.faction) continue;
      const ty = o.y + (o.crouch ? 0.72 : 1.12);
      const dx = o.x - cam.x;
      const dy = ty - cam.y;
      const dz = o.z - cam.z;
      const d = Math.hypot(dx, dy, dz);
      if (d < 1 || d > range) continue;
      const cos = (dx * dir.x + dy * dir.y + dz * dir.z) / d;
      if (cos <= 0) continue;
      if (Math.acos(Math.min(1, cos)) > Math.atan(0.42 / d) + 0.012) continue;
      const head = o.y + (o.crouch ? 0.96 : 1.48);
      if (
        !sightBlocked(cam.x, cam.y, cam.z, o.x, ty, o.z, this.city.colliders) ||
        !sightBlocked(cam.x, cam.y, cam.z, o.x, head, o.z, this.city.colliders)
      )
        return true;
    }
    return false;
  }

  setMuted(muted: boolean): void {
    this.save.muted = muted;
    this.audio.setMuted(muted);
    writeSave(this.save);
  }

  private setFirstPerson(on: boolean): void {
    this.firstPerson = on;
    $("btn-view").textContent = on ? "1ST" : "3RD";
  }

  toggleView(): void {
    if (this.mannedTurret) return;
    this.setFirstPerson(!this.firstPerson);
  }


  debug() {
    return {
      running: this.running,
      firstPerson: this.firstPerson,
      player: {
        x: this.player.x,
        y: this.player.y,
        z: this.player.z,
        hp: this.player.hp,
        alive: this.player.alive,
        shield: this.player.shield,
        vy: this.vy,
        grounded: this.grounded,
        sprinting: this.sprinting,
        onLadder: Boolean(this.ladder),
        mantling: Boolean(this.mantle),
      },
      camera: { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z, firstPerson: this.firstPerson || Boolean(this.killCam) },
      killCam: this.killCam
        ? { name: this.killCam.name, weapon: this.killCam.weapon, complete: this.killCam.complete, killerId: this.killCam.killerId, x: this.killCam.x, y: this.killCam.y, z: this.killCam.z }
        : null,
      oneStoryHeight: ONE_STORY_HEIGHT,
      jumpHeight: JUMP_HEIGHT,
      mantleMax: MANTLE_MAX,
      jumpPeak: this.jumpPeak,
      ladders: this.city.ladders.map((l) => ({ id: l.id, x: l.x, z: l.z, top: l.top, roofX: l.roofX, roofZ: l.roofZ })),
      vehicles: this.city.vehicles,
      smallBuildings: this.city.smallBuildings,
      fences: this.city.fences,
      forts: this.city.forts,
      turrets: this.turrets.map((t) => ({
        id: t.id,
        baseId: t.baseId,
        owner: t.owner,
        hp: t.hp,
        disabled: t.disabled > 0,
        manned: t.manned,
        gunnerId: t.gunnerId,
        shots: t.shots,
        x: t.x,
        y: t.y,
        z: t.z,
        yaw: t.yaw,
        pitch: t.model.head.rotation.x,
      })),
      mannedTurret: this.mannedTurret?.id ?? null,
      mortars: this.mortarSnapshot(),
      map: { id: this.mapId, night: this.night, lamps: this.city.lamps.length },
      chute: { equipped: this.chuteEquipped, open: this.chuteOpen, zip: Boolean(this.zipRide) },
      grenades: this.grenadeCount,
      grenadeRadius: 0.19,
      liveGrenades: this.grenadesLive.map((nade) => ({
        x: nade.x,
        y: nade.y,
        z: nade.z,
        fuse: nade.fuse,
        ownerId: nade.ownerId,
        faction: nade.faction,
        fromPlayer: nade.fromPlayer,
      })),
      nadeThrows: this.nadeThrows,
      nadeBotThrows: this.nadeBotThrows,
      nadeCommanderThrows: this.nadeCommanderThrows,
      nadeHits: this.nadeHits,
      nadeKills: this.nadeKills,
      nadeChainBlasts: this.nadeChainBlasts,
      nadeSelfHits: this.nadeSelfHits,
      nadeFriendlyHits: this.nadeFriendlyHits,
      coverShots: this.coverShots,
      coverReloads: this.coverReloads,
      unmannedTurretShots: this.unmannedTurretShots,
      cars: this.cars.map((c) => ({ id: c.id, kind: c.kind, x: c.x, z: c.z, hp: c.hp, wrecked: c.wrecked })),
      tanks: this.tanks.map((t) => ({ id: t.id, size: t.size, x: t.x, z: t.z, alive: t.alive })),
      drawCalls: this.renderer.info.render.calls,
      units: [
        { id: this.player.id, kind: this.player.kind, faction: this.player.faction, x: this.player.x, y: this.player.y, z: this.player.z, alive: this.player.alive, turretId: this.player.turretId, mag: this.player.mag, reload: this.player.reload, flash: this.player.flash, hp: this.player.hp, damageDealt: this.player.damageDealt, crouch: this.player.crouch, combat: this.player.combat, goalX: this.player.goalX, goalZ: this.player.goalZ, nades: this.player.nades, shotsFired: this.player.shotsFired, maxHp: this.player.maxHp, pitch: this.player.pitch },
        { id: this.commander.id, kind: this.commander.kind, faction: this.commander.faction, x: this.commander.x, y: this.commander.y, z: this.commander.z, alive: this.commander.alive, turretId: this.commander.turretId, goalX: this.commander.goalX, goalZ: this.commander.goalZ, mag: this.commander.mag, reload: this.commander.reload, flash: this.commander.flash, hp: this.commander.hp, damageDealt: this.commander.damageDealt, crouch: this.commander.crouch, combat: this.commander.combat, nades: this.commander.nades, shotsFired: this.commander.shotsFired, maxHp: this.commander.maxHp, pitch: this.commander.pitch },
        ...this.extraCommanders.map((b) => ({ id: b.id, kind: b.kind, faction: b.faction, x: b.x, y: b.y, z: b.z, alive: b.alive, turretId: b.turretId, mag: b.mag, reload: b.reload, flash: b.flash, hp: b.hp, damageDealt: b.damageDealt, crouch: b.crouch, combat: b.combat, nades: b.nades, shotsFired: b.shotsFired, maxHp: b.maxHp, pitch: b.pitch })),
        ...this.bots.map((b) => ({
          id: b.id,
          kind: b.kind,
          faction: b.faction,
          x: b.x,
          y: b.y,
          z: b.z,
          alive: b.alive,
          goalX: b.goalX,
          goalZ: b.goalZ,
          hp: b.hp,
          homeBase: b.homeBase,
          holdBase: b.holdBase,
          objectiveId: b.objectiveId,
          holding: b.holding,
          turretId: b.turretId,
          mag: b.mag,
          reload: b.reload,
          flash: b.flash,
          damageDealt: b.damageDealt,
          crouch: b.crouch,
          combat: b.combat,
          nades: b.nades,
          shotsFired: b.shotsFired,
          maxHp: b.maxHp,
          pitch: b.pitch,
          gunPitch: b.model.gun.rotation.x,
        })),
      ],
      commander: { x: this.commander.x, y: this.commander.y, z: this.commander.z, hp: this.commander.hp, alive: this.commander.alive },
      bots: this.bots.filter((b) => b.alive).length,
      blueBots: this.bots.filter((b) => b.alive && b.faction === "blue").length,
      redBots: this.bots.filter((b) => b.alive && b.faction === "red").length,
      bases: this.bases.map((b) => ({
        id: b.def.id,
        name: b.def.name,
        owner: b.owner,
        locked: b.locked,
        progress: b.progress,
        contested: b.contested,
        x: b.def.x,
        z: b.def.z,
        radius: b.def.radius,
        spawn: b.spawn,
        spawnPaused: b.spawnPaused,
        spawnBlock: b.spawnBlock,
        liveBots: this.liveBotsFor(b),
      })),
      pickups: this.pickups.map((p) => ({ id: p.def.id, kind: p.def.kind, ready: p.ready, x: p.def.x, z: p.def.z })),
      stations: this.city.stations,
      healing: this.healing,
      weapons: this.weapons.map((w) => ({ id: w.id, mag: w.mag, reserve: w.reserve })),
      coins: this.save.coins,
      weapon: this.weapons[this.slot]?.id,
      slot: this.slot,
      ended: this.ended,
      stats: this.stats,
      aiDuel: this.aiDuel,
      ai3v3: this.ai3v3,
      aiMatch: this.aiMatch,
      action: this.actionLabel,
      time: this.time,
      remaining: Math.max(0, MATCH_SECONDS - this.time),
      respawn: this.playerRespawn,
      spawnChoice: this.spawnChoice,
      score: { blue: this.teamScore("blue", true), red: this.teamScore("red", true) },
      winner: this.ended ? this.winner : null,
      blue: {
        x: this.player?.x,
        y: this.player?.y,
        z: this.player?.z,
        hp: this.player?.hp,
        shield: this.player?.shield,
        alive: this.player?.alive,
        weapon: this.player?.weapon,
        goalX: this.player?.goalX,
        goalZ: this.player?.goalZ,
      },
      red: {
        x: this.commander?.x,
        y: this.commander?.y,
        z: this.commander?.z,
        hp: this.commander?.hp,
        shield: this.commander?.shield,
        alive: this.commander?.alive,
        weapon: this.commander?.weapon,
        goalX: this.commander?.goalX,
        goalZ: this.commander?.goalZ,
      },
    };
  }

  getMatchReport() {
    return {
      duration: this.time,
      ended: this.ended,
      winner: this.ended ? this.winner : null,
      endReason: this.duelEndReason,
      remaining: Math.max(0, MATCH_SECONDS - this.time),
      score: { blue: this.teamScore("blue", true), red: this.teamScore("red", true) },
      spawn: this.bases.map((b) => ({
        id: b.def.id,
        owner: b.owner,
        liveBots: this.liveBotsFor(b),
        spawn: Number(b.spawn.toFixed(2)),
        paused: b.spawnPaused,
        block: b.spawnBlock,
      })),
      lastBlow: this.lastBlow,
      botsSpawned: this.bots.length,
      log: this.matchLog,
      blue: this.duel.blue,
      red: this.duel.red,
      bases: this.bases.map((b) => ({ id: b.def.id, name: b.def.name, owner: b.owner, locked: b.locked })),
      commanders: this.commanders().map((c) => ({
        id: c.id,
        name: c.label,
        faction: c.faction,
        kills: c.kills,
        deaths: c.deaths,
        damage: Math.round(c.damageDealt),
        captures: c.captures,
        weapons: c.weaponsUsed,
        alive: c.alive,
        hp: Math.max(0, Math.round(c.hp)),
      })),
      ai3v3: this.ai3v3,
    };
  }

  private emptyTelemetry(): CommanderTelemetry {
    return {
      kills: 0,
      deaths: 0,
      respawns: 0,
      damageDealt: 0,
      basesCaptured: 0,
      coins: 0,
      weapons: [],
      supplies: [],
      maxY: 0,
      coverMoments: 0,
      stuckEvents: [],
    };
  }

  private log(type: string, text: string): void {
    this.matchLog.push({ t: this.time, type, text });
    if (this.matchLog.length > 4000) this.matchLog.splice(0, this.matchLog.length - 4000);
  }

  teleport(x: number, z: number, y?: number): void {
    this.exitTurret();
    this.exitMortar();
    this.ladder = null;
    this.mantle = null;
    this.vy = 0;
    this.player.x = x;
    this.player.z = z;
    this.player.y = y ?? this.supportHeight(x, z, (y ?? 0) + 0.2);
    this.grounded = true;
    this.place(this.player);
  }

  face(yaw: number): void {
    this.yaw = yaw;
    this.player.yaw = yaw;
  }

  look(yaw: number, pitch: number): void {
    this.yaw = yaw;
    this.player.yaw = yaw;
    this.pitch = Math.max(-1.15, Math.min(1.2, pitch));
  }

  rayBlocked(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    return segmentBlocked(ax, ay, az, bx, by, bz, this.city.colliders, ay === 0.95 && by === 0.95 ? 0 : 0);
  }

  queueJump(): void {
    this.jumpQueued = true;
  }

  queueClimb(): void {
    this.climbQueued = true;
  }

  setSprint(on: boolean): void {
    this.sprintTouch = on;
  }

  hurtCommander(amount: number): void {
    this.damage(this.commander, amount, true);
  }

  hurtTurret(id: string, amount: number): void {
    const turret = this.turrets.find((t) => t.id === id);
    if (turret) this.damageTurret(turret, amount, true);
  }

  hurtCar(id: string, amount: number): void {
    const car = this.cars.find((c) => c.id === id);
    if (car) this.damageCar(car, amount, true, this.player.id, "blue");
  }

  blowTank(id: string): void {
    const tank = this.tanks.find((t) => t.id === id);
    if (tank) this.detonateTank(tank, true, this.player.id, "blue");
  }

  throwGrenade(): void {
    if (!this.player?.alive || this.grenadeCount <= 0 || this.mannedTurret || this.mannedMortar) return;
    this.grenadeCount -= 1;
    this.player.protectUntil = 0;
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    const mesh = makeGrenadeMesh();
    const x = this.player.x + dir.x * 0.7;
    const y = this.player.y + 1.35;
    const z = this.player.z + dir.z * 0.7;
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    this.grenadesLive.push({
      mesh,
      x,
      y,
      z,
      vx: dir.x * 13.5,
      vy: dir.y * 8 + 5.4,
      vz: dir.z * 13.5,
      fuse: 1.8 + Math.random() * 0.4,
      spent: false,
      ownerId: this.player.id,
      faction: this.player.faction,
      fromPlayer: true,
    });
    this.audio.ui();
  }

  focusFight(x: number, z: number): void {
    const options = [
      [5.2, 3.1, -5.2],
      [-5.2, 3.1, -5.2],
      [5.2, 3.1, 5.2],
      [-5.2, 3.1, 5.2],
      [6.4, 3.6, 0],
      [-6.4, 3.6, 0],
      [0, 3.6, 6.4],
      [0, 3.6, -6.4],
    ];
    let best = options[0];
    for (const option of options) {
      const cx = x + option[0];
      const cy = option[1];
      const cz = z + option[2];
      if (!segmentBlocked(cx, cy, cz, x, 1.15, z, this.city.colliders)) {
        best = option;
        break;
      }
    }
    this.debugFocus = { x, z, cx: x + best[0], cy: best[1], cz: z + best[2] };
  }

  setOverhead(on: boolean): void {
    this.overhead = on;
    $("hud").classList.toggle("hidden", on);
    if (on) {
      this.savedFog = this.scene.fog;
      this.scene.fog = null;
      this.sky.visible = false;
      this.camera.far = 520;
      this.camera.fov = 50;
      this.camera.updateProjectionMatrix();
    } else {
      this.scene.fog = this.savedFog;
      this.sky.visible = true;
      this.camera.far = 220;
      this.camera.up.set(0, 1, 0);
      this.camera.fov = 70;
      this.camera.updateProjectionMatrix();
    }
  }

  private makeSky(): THREE.Mesh {
    const canvas = document.createElement("canvas");
    canvas.width = 16;
    canvas.height = 64;
    const ctx = canvas.getContext("2d")!;
    const grad = ctx.createLinearGradient(0, 0, 0, 64);
    if (this.night) {
      grad.addColorStop(0, "#03050c");
      grad.addColorStop(0.42, "#0b1430");
      grad.addColorStop(0.5, "#1c2a4a"); // faint horizon glow from the city
      grad.addColorStop(1, "#141c2c");
    } else {
      grad.addColorStop(0, "#3f6590");
      grad.addColorStop(0.4, "#8fb0cf");
      grad.addColorStop(0.49, "#e2c294"); // warm haze at the horizon
      grad.addColorStop(1, "#9aa8b2");
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 16, 64);
    if (this.night) {
      // Stars.
      ctx.fillStyle = "#cfd8ff";
      for (let i = 0; i < 9; i++) ctx.fillRect((i * 7) % 16, (i * 11) % 28, 1, 1);
    }
    const tex = new THREE.CanvasTexture(canvas);
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(160, 16, 12),
      new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false }),
    );
    return mesh;
  }

  private resetMatch(): void {
    for (const bot of this.bots) this.scene.remove(bot.model.root);
    for (const extra of this.extraCommanders) this.scene.remove(extra.model.root);
    if (this.player) this.scene.remove(this.player.model.root);
    if (this.commander) this.scene.remove(this.commander.model.root);
    this.extraCommanders = [];
    for (const base of this.bases) {
      this.scene.remove(base.ring, base.flag, base.beacon);
    }
    for (const pickup of this.pickups) this.scene.remove(pickup.mesh);
    for (const station of this.stationMeshes) this.scene.remove(station);
    for (const rocket of this.rockets) this.scene.remove(rocket.mesh);
    for (const tracer of this.tracers) this.scene.remove(tracer.line);
    for (const turret of this.turrets) this.scene.remove(turret.model.root);
    for (const car of this.cars) {
      this.scene.remove(car.intact, car.wreck, car.smoke, car.spark);
    }
    for (const tank of this.tanks) this.scene.remove(tank.mesh);
    for (const nade of this.grenadesLive) this.scene.remove(nade.mesh);
    for (const blast of this.blasts) this.scene.remove(blast.fire, blast.core, blast.smoke);
    for (const mortar of this.mortars) {
      this.scene.remove(mortar.tube);
      if (mortar.shell) this.scene.remove(mortar.shell.mesh);
    }
    this.mortars = [];
    this.mannedMortar = null;
    this.mortarOverlay.close();
    for (const shell of this.artyShells) this.scene.remove(shell.mesh);
    this.artyShells = [];
    this.barrages = [];
    this.artilleryOpen = false;
    this.artilleryReady = false;
    this.bots = [];
    this.bases = [];
    this.pickups = [];
    this.stationMeshes = [];
    this.healing = false;
    this.actionHeld = false;
    this.rockets = [];
    this.tracers = [];
    this.fx.clear();
    this.mvx = this.mvz = 0;
    this.slideT = 0;
    this.landDip = 0;
    this.turrets = [];
    this.mannedTurret = null;
    this.cars = [];
    this.tanks = [];
    this.grenadesLive = [];
    this.blasts = [];
    this.grenadeCount = 1;
    this.ads = false;
    this.adsT = 0;
    this.headTimer = 0;
    this.shake = 0;
    this.arcs = [];
    this.feed = [];
    this.feedKey = "";
    this.squadOrder = null;
    this.squadIds.clear();
    this.streak = 0;
    this.uavReady = false;
    this.minigunReady = false;
    this.minigunSaved = null;
    this.minigunSpinT = 0;
    this.uavUntil = 0;
    this.firePings = [];
    this.alertTimer = 0;
    this.baseWatch.clear();
    this.teamNadeReady = { blue: 0, red: 0 };
    this.nadeThrows = 0;
    this.nadeBotThrows = 0;
    this.nadeCommanderThrows = 0;
    this.nadeHits = 0;
    this.nadeKills = 0;
    this.nadeChainBlasts = 0;
    this.nadeSelfHits = 0;
    this.nadeFriendlyHits = 0;
    this.coverShots = 0;
    this.coverReloads = 0;
    this.unmannedTurretShots = 0;
    this.stats = emptyStats();
    this.score = {
      blue: { captures: 0, commanderKills: 0, botKills: 0, commanderDeaths: 0, hqBonus: 0 },
      red: { captures: 0, commanderKills: 0, botKills: 0, commanderDeaths: 0, hqBonus: 0 },
    };
    this.winner = null;
    this.spawnChoice = null;
    this.spawnPickerKey = "";
    this.matchLog = [];
    this.duelEndReason = null;
    this.lastBlow = null;
    this.pendingBlow = null;
    this.killCam = null;
    this.clearReplayFx();
    this.replayFrames = [];
    this.replayShots = [];
    this.replayBlasts = [];
    this.replaySampleAt = 0;
    this.replayShownShots.clear();
    this.replayShownBlasts.clear();
    this.nav.clear();
    this.rally.clear();
    this.roles.clear();
    this.focusCount.clear();
    this.aiding.clear();
    this.nextPlan = 0;
    this.flankGoal.clear();
    this.stuckSample.clear();
    this.progress.clear();
    this.stuckAnchor.clear();
    this.stuckStreak.clear();
    this.reactGate.clear();
    this.gatePick.clear();
    this.duel = { blue: this.emptyTelemetry(), red: this.emptyTelemetry() };
    this.contestLogged = new Set();
    this.lastFightLog = -99;
    this.fightFocus = null;
    this.lockState = { blue: false, red: false };
    this.time = 0;
    this.yaw = 0;
    this.pitch = 0.18;
    this.slot = 0;
    this.crouch = false;
    this.refreshCrouchButton();
    this.vy = 0;
    this.grounded = true;
    this.jumpQueued = false;
    this.climbQueued = false;
    this.mantle = null;
    this.ladder = null;
    this.closeChute();
    this.aiTravel.clear();
    this.aiWalk.clear();
    this.aiHops.clear();
    this.aiChutes.clear();
    this.aiKitChecked.clear();
    this.sprinting = false;
    this.jumpPeak = 0;
    this.trackingJump = false;
    this.homeLockAnnounced = { blue: false, red: false };
    resetDoors(this.city.doors);
    indexColliders(this.city.colliders);
    this.playerRespawn = 0;
    this.commanderRespawn = 0;

    const maxHp = COMMANDER_HP + this.save.upgrades.health * 12;
    const maxShield = this.save.upgrades.shield * 10;
    if (this.ai3v3) {
      this.player = this.spawnAtHome("commander", "blue", -3.2, COMMANDER_HP, 40);
      this.player.speed = 5.4;
      this.player.label = "Blue 1";
      this.extraCommanders.push(this.spawnAtHome("commander", "blue", 0, COMMANDER_HP, 40));
      this.extraCommanders.push(this.spawnAtHome("commander", "blue", 3.2, COMMANDER_HP, 40));
      this.extraCommanders[0].label = "Blue 2";
      this.extraCommanders[1].label = "Blue 3";
      this.commander = this.spawnAtHome("commander", "red", -3.2, COMMANDER_HP, 40);
      this.commander.speed = 5.4;
      this.commander.label = "Red 1";
      const red2 = this.spawnAtHome("commander", "red", 0, COMMANDER_HP, 40);
      const red3 = this.spawnAtHome("commander", "red", 3.2, COMMANDER_HP, 40);
      red2.label = "Red 2";
      red3.label = "Red 3";
      this.extraCommanders.push(red2, red3);
      for (const unit of this.extraCommanders) unit.speed = 5.4;
      this.log("start", "3v3 started. Three Blue commanders vs three Red commanders. No bots, no revives.");
    } else if (this.aiDuel || this.aiMatch) {
      this.player = this.spawnAtHome("commander", "blue", 0, COMMANDER_HP, 40);
      this.player.speed = 5.4;
      this.player.label = "Blue";
      this.commander = this.spawnAtHome("commander", "red", 0, COMMANDER_HP, 40);
      this.commander.speed = 5.4;
      this.commander.label = "Red";
      this.log(
        "start",
        this.aiMatch
          ? "AI match started. Blue commander vs Red commander. Bases spawn up to 3 bots on a 10s cadence."
          : "AI duel started. Blue commander vs Red commander. Soldier bots disabled.",
      );
    } else {
      this.player = this.spawnAtHome("player", "blue", 0, maxHp, maxShield);
      this.player.label = "You";
      this.commander = this.spawnAtHome("commander", "red", 0, COMMANDER_HP, 40);
      this.commander.speed = 5.4;
      this.commander.label = "Red";
    }

    this.grantSpawnChute();
    const primary = WEAPONS[this.save.loadout];
    this.weapons = [
      { id: primary.id, mag: primary.mag, reserve: primary.reserve },
      { id: "sidearm", mag: WEAPONS.sidearm.mag, reserve: WEAPONS.sidearm.reserve },
    ];

    for (const def of this.city.bases) {
      const owner: Faction = def.home ?? "neutral";
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(def.radius - 0.55, def.radius, 40),
        new THREE.MeshBasicMaterial({ color: this.factionColor(owner), side: THREE.DoubleSide, transparent: true, opacity: 0.85 }),
      );
      ring.rotation.x = -Math.PI / 2;
      const y = this.city.groundHeight(def.x, def.z) + 0.05;
      ring.position.set(def.x, y, def.z);
      const flag = makeFlag(this.factionColor(owner));
      flag.position.set(def.x + 1.55, y, def.z + 1.15);
      const beacon = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.38),
        new THREE.MeshBasicMaterial({ color: this.factionColor(owner), transparent: true, opacity: 0.9 }),
      );
      beacon.position.set(def.x, y + 4.6, def.z);
      this.scene.add(ring, flag, beacon);
      this.bases.push({
        def,
        owner,
        progress: 0,
        capturing: null,
        contested: false,
        locked: Boolean(def.home),
        spawn: BOT_SPAWN_GAP,
        spawnPaused: false,
        spawnBlock: "",
        ring,
        flag,
        beacon,
      });
    }

    for (const def of this.city.pickups) {
      const mesh = makePickupMesh(def.kind);
      mesh.position.set(def.x, def.y ?? this.city.groundHeight(def.x, def.z), def.z);
      this.scene.add(mesh);
      this.pickups.push({ def, mesh, ready: true, timer: 0 });
    }

    for (const station of this.city.stations) {
      const mesh = station.kind === "resupply" ? makeResupplyStation() : makeMedicStation();
      mesh.position.set(station.x, station.y, station.z);
      this.scene.add(mesh);
      this.stationMeshes.push(mesh);
    }

    for (const anchor of this.city.turrets) {
      const model = makeTurret();
      model.root.position.set(anchor.x, anchor.y, anchor.z);
      model.head.rotation.y = anchor.yaw;
      this.scene.add(model.root);
      const base = this.city.bases.find((b) => b.id === anchor.baseId);
      this.turrets.push({
        id: anchor.id,
        baseId: anchor.baseId,
        x: anchor.x,
        y: anchor.y,
        z: anchor.z,
        yaw: anchor.yaw,
        hp: TURRET_HP,
        maxHp: TURRET_HP,
        disabled: 0,
        cooldown: 0.4,
        burstLeft: 0,
        acquire: 0,
        shots: 0,
        flash: 0,
        owner: base?.home ?? "neutral",
        manned: false,
        gunnerId: null,
        model,
      });
    }
    this.syncTurretOwners();

    for (const vehicle of this.city.vehicles) {
      if (!vehicle.explodable) continue;
      const model = makeStreetCar(vehicle.kind, vehicle.color, vehicle.alongZ);
      model.intact.position.set(vehicle.x, 0, vehicle.z);
      model.wreck.position.set(vehicle.x, 0, vehicle.z);
      const smoke = new THREE.Mesh(
        new THREE.SphereGeometry(0.72, 7, 6),
        new THREE.MeshBasicMaterial({ color: 0x8b9096, transparent: true, opacity: 0.78 }),
      );
      smoke.position.set(vehicle.x, vehicle.roofY + 0.55, vehicle.z);
      smoke.visible = false;
      const spark = new THREE.Mesh(
        new THREE.SphereGeometry(0.14, 6, 6),
        new THREE.MeshBasicMaterial({ color: 0xffc46a }),
      );
      spark.position.set(vehicle.x + 0.35, vehicle.roofY * 0.55, vehicle.z);
      spark.visible = false;
      this.scene.add(model.intact, model.wreck, smoke, spark);
      const maxHp = vehicle.kind === "van" ? 96 : 74;
      this.cars.push({
        id: vehicle.id,
        kind: vehicle.kind,
        x: vehicle.x,
        z: vehicle.z,
        roofY: vehicle.roofY,
        halfW: vehicle.halfW,
        halfL: vehicle.halfL,
        hp: maxHp,
        maxHp,
        wrecked: false,
        intact: model.intact,
        wreck: model.wreck,
        smoke,
        spark,
        lastHitBy: 0,
        lastHitFaction: null,
      });
    }
    for (const anchor of this.city.tanks) {
      const mesh = makePropaneTank(anchor.size);
      mesh.position.set(anchor.x, 0, anchor.z);
      this.scene.add(mesh);
      this.tanks.push({
        id: anchor.id,
        size: anchor.size,
        x: anchor.x,
        z: anchor.z,
        radius: anchor.radius,
        height: anchor.height,
        alive: true,
        mesh,
        lastHitBy: 0,
        lastHitFaction: null,
      });
    }

    for (const anchor of this.city.mortars) {
      const tube = makeMortarTube();
      tube.position.set(anchor.x, anchor.y, anchor.z);
      tube.rotation.y = anchor.faction === "blue" ? 0 : Math.PI;
      this.scene.add(tube);
      const home = anchor.faction === "blue" ? 1 : -1;
      this.mortars.push({
        id: anchor.id,
        baseId: anchor.baseId,
        faction: anchor.faction,
        x: anchor.x,
        y: anchor.y,
        z: anchor.z,
        tube,
        phase: "ready",
        reload: 0,
        aimX: anchor.x,
        aimZ: anchor.z + home * 30,
        shell: null,
        shots: 0,
      });
    }

    this.refreshLocks();
    this.log("clock", "Match clock started at 10:00.");
    this.lockState = {
      blue: this.bases.find((b) => b.def.id === "blue-hq")?.locked ?? false,
      red: this.bases.find((b) => b.def.id === "red-hq")?.locked ?? false,
    };
    this.log("lock", `Opening HQ lock — Blue HQ ${this.lockState.blue ? "locked" : "unlocked"}, Red HQ ${this.lockState.red ? "locked" : "unlocked"}.`);
  }

  private spawnActor(kind: Actor["kind"], faction: "blue" | "red", x: number, z: number, hp: number, shield: number): Actor {
    const model = makeSoldier(faction, kind === "commander" || kind === "player");
    if (this.qp.shadows) model.root.traverse((o) => ((o as THREE.Mesh).isMesh ? (o.castShadow = true) : 0));
    if (kind === "player") {
      model.root.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshLambertMaterial) {
          obj.material = obj.material.clone();
        }
      });
    }
    this.scene.add(model.root);
    const actor: Actor = {
      id: this.nextId++,
      kind,
      faction,
      x,
      z,
      y: this.city.groundHeight(x, z),
      yaw: faction === "blue" ? 0 : Math.PI,
      hp,
      maxHp: hp,
      shield,
      maxShield: Math.max(shield, kind === "player" ? this.save.upgrades.shield * 10 : shield),
      alive: true,
      radius: kind === "bot" ? 0.38 : 0.42,
      height: 1.8,
      speed: kind === "bot" ? 3.6 + (faction === "blue" ? this.save.upgrades.spawn * 0.12 : 0) : 5.2,
      weapon: kind === "commander" ? "carbine" : "rifle",
      label: kind === "commander" ? (faction === "blue" ? "Blue" : "Red") : kind === "player" ? "You" : "Bot",
      kills: 0,
      deaths: 0,
      damageDealt: 0,
      captures: 0,
      weaponsUsed: [kind === "commander" ? "carbine" : "rifle"],
      cooldown: 0,
      reload: 0,
      mag: WEAPONS[kind === "commander" ? "carbine" : "rifle"].mag,
      model,
      strafe: 1,
      think: 0,
      goalX: x,
      goalZ: z,
      lastHitByPlayer: false,
      lastHitBy: 0,
      lastHitFaction: null,
      flash: 0,
      homeBase: null,
      holdBase: null,
      objectiveId: null,
      holding: false,
      aimX: null,
      aimY: null,
      aimZ: null,
      pitch: 0,
      turretId: null,
      crouch: false,
      lastHurtAt: -99,
      combat: "",
      threatId: 0,
      coverX: x,
      coverZ: z,
      peekX: x,
      peekZ: z,
      phaseUntil: 0,
      contactUntil: 0,
      combatSince: 0,
      resumeUntil: 0,
      nades: kind === "bot" ? BOT_NADES : COMMANDER_NADES,
      shotsFired: 0,
      nadeReadyAt: 0,
      nadeThink: 0.35 + Math.random() * 0.45,
      evadeUntil: 0,
      evadeX: x,
      evadeZ: z,
      protectUntil: 0,
      bubble: null,
    };
    if (kind !== "bot") {
      const bubble = new THREE.Mesh(
        new THREE.SphereGeometry(1.15, 14, 10),
        new THREE.MeshBasicMaterial({ color: 0x8fd8ff, transparent: true, opacity: 0.22, depthWrite: false }),
      );
      bubble.position.y = 0.95;
      bubble.scale.y = 1.12;
      bubble.visible = false;
      model.root.add(bubble);
      actor.bubble = bubble;
    }
    if (kind === "player") actor.speed = 7.4 * (1 + this.save.upgrades.speed * 0.04);
    this.place(actor);
    return actor;
  }

  private spawnBot(base: BaseState): void {
    if (!this.botsEnabled) return;
    if (base.owner !== "blue" && base.owner !== "red") return;
    if (this.liveBotsFor(base) >= BOTS_PER_BASE) return;
    const faction = base.owner;
    const hp = BOT_HP;
    const spot = this.findSpawnSpot(base.def.x, base.def.z);
    const bot = this.spawnActor("bot", faction, spot.x, spot.z, hp, 0);
    bot.y = spot.y;
    this.fallVy.delete(bot.id);
    this.place(bot);
    bot.homeBase = base.def.id;
    bot.label = faction === "blue" ? "Blue bot" : "Red bot";
    this.bots.push(bot);
    this.log(
      "spawn",
      `${faction === "blue" ? "Blue" : "Red"} bot spawned at ${base.def.name} (${this.liveBotsFor(base)}/${BOTS_PER_BASE} live).`,
    );
  }

  /** Vertical speed of AI actors that are falling (gravity settle). */
  private fallVy = new Map<number, number>();
  /** Height at which each currently falling AI actor started its free fall. */
  private fallFrom = new Map<number, number>();

  /**
   * Pick a walkable spawn spot around a base centre that is clear of colliders, turrets and other living actors,
   * with y snapped to the true floor height there.
   */
  private findSpawnSpot(cx: number, cz: number): { x: number; y: number; z: number } {
    const others = [this.player, this.commander, ...this.extraCommanders, ...this.bots].filter((a) => a && a.alive);
    const tryAt = (x: number, z: number, strict: boolean): { x: number; y: number; z: number } | null => {
      const gy = this.city.groundHeight(x, z);
      const r = resolveCircle(x, z, 0.38, this.city.colliders, gy, 1.8);
      if (Math.hypot(r.x - x, r.z - z) > 0.02) return null;
      if (this.turrets.some((t) => Math.hypot(t.x - x, t.z - z) < 1.1)) return null;
      if (strict && others.some((a) => a.turretId == null && Math.hypot(a.x - x, a.z - z) < 1.0 && Math.abs(a.y - gy) < 2.5)) return null;
      return { x, z, y: this.supportHeight(x, z, gy + 0.05) };
    };
    for (let i = 0; i < 40; i++) {
      const ring = 0.6 + (i / 40) * 3.2;
      const ang = Math.random() * Math.PI * 2;
      const hit = tryAt(cx + Math.cos(ang) * ring, cz + Math.sin(ang) * ring, true);
      if (hit) return hit;
    }
    return tryAt(cx, cz, false) ?? { x: cx, z: cz, y: this.city.groundHeight(cx, cz) };
  }

  /** Gravity / floor snapping for AI actors that are not on a turret or under scripted traversal. */
  private settleActors(dt: number): void {
    const list = [this.commander, ...this.extraCommanders, ...this.bots];
    if (this.spectator() && this.player) list.push(this.player);
    // Safety net: no canopy outlives its actor (dead, removed or restarted).
    const live = new Set(list.filter((a) => a?.alive).map((a) => a.id));
    this.aiTravel.prune((id) => live.has(id));
    for (const a of list) {
      if (!a || !a.alive || a.turretId || this.aiTravel.busy(a.id)) {
        if (a) this.fallVy.delete(a.id);
        continue;
      }
      const support = this.supportHeight(a.x, a.z, a.y);
      if (a.y > support + 0.03) {
        if (!this.fallVy.has(a.id)) this.fallFrom.set(a.id, a.y);
        const vy = (this.fallVy.get(a.id) ?? 0) - GRAVITY * dt;
        this.fallVy.set(a.id, vy);
        a.y = Math.max(support, a.y + vy * dt);
        if (a.y <= support) {
          this.fallVy.delete(a.id);
          const from = this.fallFrom.get(a.id) ?? a.y;
          this.fallFrom.delete(a.id);
          // Free fall of two stories or more is lethal (scripted traversals never reach this code).
          if (isLethalFall(from, a.y)) {
            a.model.root.position.y = a.y;
            this.fallKill(a);
            continue;
          }
        }
      } else {
        this.fallVy.delete(a.id);
        if (a.y < support && support - a.y <= STEP_HEIGHT + 0.02) a.y = support;
      }
      a.model.root.position.y = a.y;
    }
  }

  private liveBotsFor(base: BaseState): number {
    if (base.owner !== "blue" && base.owner !== "red") return 0;
    return this.bots.filter((bot) => bot.alive && bot.homeBase === base.def.id && bot.faction === base.owner).length;
  }

  private factionColor(faction: Faction): number {
    if (faction === "blue") return 0x3d8bfd;
    if (faction === "red") return 0xe24b4b;
    return 0xd5dde6;
  }

  private bind(): void {
    if (this.bound) return;
    this.bound = true;
    window.addEventListener("resize", () => this.resize());
    window.addEventListener("keydown", (e) => {
      this.keys.add(e.code);
      if (e.code === "KeyV") this.toggleView();
      if (e.code === "KeyR") this.reload();
      if (e.code === "Digit1") this.slot = 0;
      if (e.code === "Digit2" && this.weapons[1]) this.slot = 1;
      if (e.code === "Digit3" && this.weapons[2]) this.slot = Math.min(2, this.weapons.length - 1);
      if (this.hasMinigun()) this.slot = 0;
      if (e.code === "KeyC" && !e.repeat) this.toggleCrouch();
      if (e.code === "Space") {
        e.preventDefault();
        this.jumpQueued = true;
      }
      if (e.code === "KeyE") {
        this.actionQueued = true;
        this.actionHeld = true;
      }
      if (e.code === "KeyG") this.throwGrenade();
      if (!e.repeat) {
        if (e.code === "KeyZ") this.squadCommand("follow");
        if (e.code === "KeyX") this.squadCommand("attack");
        if (e.code === "KeyH") this.squadCommand("hold");
        if (e.code === "KeyQ") this.useStreak();
      }
    });
    window.addEventListener("keyup", (e) => {
      this.keys.delete(e.code);
      if (e.code === "KeyE") this.actionHeld = false;
    });
    $("spawn-picker").addEventListener("click", (event) => {
      const button = (event.target as HTMLElement).closest("[data-base]");
      const baseId = button?.getAttribute("data-base");
      if (baseId) this.chooseSpawn(baseId);
    });
    const canvas = this.renderer.domElement;
    canvas.addEventListener("mousedown", (e) => {
      if (!this.running || this.paused || this.touchMode) return;
      this.audio.unlock();
      if (document.pointerLockElement !== canvas) canvas.requestPointerLock();
      if (e.button === 0) this.mouseDown = true;
      if (e.button === 2) this.toggleAds();
    });
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    window.addEventListener("mouseup", () => {
      this.mouseDown = false;
    });
    window.addEventListener("mousemove", (e) => {
      if (document.pointerLockElement !== canvas || this.paused) return;
      const k = 0.0022 * this.lookScale();
      this.yaw -= e.movementX * k;
      this.pitch -= e.movementY * k;
      this.pitch = Math.max(-1.15, Math.min(1.2, this.pitch));
    });

    // Block browser scroll / pull-to-refresh / pinch while fingers are on the HUD.
    const noScroll = (e: TouchEvent) => {
      if (this.running) e.preventDefault();
    };
    for (const id of ["touch", "stick-zone", "aim-zone"]) {
      $(id).addEventListener("touchmove", noScroll, { passive: false });
    }
    canvas.addEventListener("touchmove", noScroll, { passive: false });
    document.addEventListener("gesturestart", (e) => e.preventDefault());

    // Joysticks: native Touch Events tracked by Touch.identifier; pointer events are mouse-only.
    const stickZone = $("stick-zone");
    const aimZone = $("aim-zone");
    stickZone.addEventListener("touchstart", (e) => this.touchStart(e, "stick"), { passive: false });
    aimZone.addEventListener("touchstart", (e) => this.touchStart(e, "aim"), { passive: false });
    const touchTrack = (end: boolean) => (e: TouchEvent) => {
      for (const kind of ["stick", "aim"] as const) {
        const st = kind === "stick" ? this.stick : this.aim;
        if (!st.active || st.id < 0) continue;
        for (const t of Array.from(e.changedTouches)) {
          if (t.identifier !== st.id) continue;
          e.preventDefault();
          if (end) this.endJoy(kind);
          else this.moveJoy(kind, t.clientX, t.clientY);
        }
      }
    };
    window.addEventListener("touchmove", touchTrack(false), { passive: false });
    window.addEventListener("touchend", touchTrack(true), { passive: false });
    window.addEventListener("touchcancel", touchTrack(true), { passive: false });
    stickZone.addEventListener("pointerdown", (e) => this.mouseJoy(e, "stick"));
    aimZone.addEventListener("pointerdown", (e) => this.mouseJoy(e, "aim"));
    window.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      if (this.stick.active && this.stick.id === -2) this.moveJoy("stick", e.clientX, e.clientY);
      if (this.aim.active && this.aim.id === -2) this.moveJoy("aim", e.clientX, e.clientY);
    });
    window.addEventListener("pointerup", (e) => {
      if (e.pointerType !== "mouse") return;
      if (this.stick.id === -2) this.endJoy("stick");
      if (this.aim.id === -2) this.endJoy("aim");
    });

    // FIRE is draggable: a touch fires while held, and sliding that same finger turns the camera (Touch.identifier
    // tracked, so it stays independent of the move stick and the other buttons). Mouse keeps plain press-and-hold.
    const fireBtn = $("btn-fire");
    fireBtn.addEventListener(
      "touchstart",
      (e) => {
        e.preventDefault();
        const t = e.changedTouches[0];
        if (!t || this.fireDrag.id >= 0) return;
        this.audio.unlock();
        this.fireDrag = { id: t.identifier, lastX: t.clientX, lastY: t.clientY, dx: 0, dy: 0 };
        this.fireHeld = true;
        fireBtn.classList.add("held");
      },
      { passive: false },
    );
    const fireTrack = (end: boolean) => (e: TouchEvent) => {
      if (this.fireDrag.id < 0) return;
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier !== this.fireDrag.id) continue;
        e.preventDefault();
        if (end) {
          this.fireDrag = { id: -1, lastX: 0, lastY: 0, dx: 0, dy: 0 };
          this.fireHeld = false;
          fireBtn.classList.remove("held");
        } else {
          this.fireDrag.dx += t.clientX - this.fireDrag.lastX;
          this.fireDrag.dy += t.clientY - this.fireDrag.lastY;
          this.fireDrag.lastX = t.clientX;
          this.fireDrag.lastY = t.clientY;
        }
      }
    };
    window.addEventListener("touchmove", fireTrack(false), { passive: false });
    window.addEventListener("touchend", fireTrack(true), { passive: false });
    window.addEventListener("touchcancel", fireTrack(true), { passive: false });
    fireBtn.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "mouse") return;
      e.preventDefault();
      this.audio.unlock();
      this.fireHeld = true;
    });
    fireBtn.addEventListener("pointerup", (e) => {
      if (e.pointerType === "mouse") this.fireHeld = false;
    });
    fireBtn.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "mouse") this.fireHeld = false;
    });
    // Left FIRE: stationary shoot button with its own Touch.identifier and held flag. wantsFire ORs both FIRE
    // buttons, so releasing one never cuts off the other.
    const fireLeft = $("btn-fire-left");
    fireLeft.addEventListener(
      "touchstart",
      (e) => {
        e.preventDefault();
        const t = e.changedTouches[0];
        if (!t || this.fireLeftId >= 0) return;
        this.audio.unlock();
        this.fireLeftId = t.identifier;
        this.fireLeftHeld = true;
        fireLeft.classList.add("held");
      },
      { passive: false },
    );
    const fireLeftEnd = (e: TouchEvent) => {
      if (this.fireLeftId < 0) return;
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier !== this.fireLeftId) continue;
        e.preventDefault();
        this.fireLeftId = -1;
        this.fireLeftHeld = false;
        fireLeft.classList.remove("held");
      }
    };
    window.addEventListener("touchend", fireLeftEnd, { passive: false });
    window.addEventListener("touchcancel", fireLeftEnd, { passive: false });
    fireLeft.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "mouse") return;
      e.preventDefault();
      this.audio.unlock();
      this.fireLeftHeld = true;
      fireLeft.classList.add("held");
    });
    const fireLeftMouseUp = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      this.fireLeftHeld = false;
      fireLeft.classList.remove("held");
    };
    fireLeft.addEventListener("pointerup", fireLeftMouseUp);
    fireLeft.addEventListener("pointerleave", fireLeftMouseUp);
    $("btn-grenade").addEventListener("pointerdown", (e) => {
      e.preventDefault();
      this.audio.unlock();
      this.throwGrenade();
    });
    $("btn-jump").addEventListener("pointerdown", (e) => {
      e.preventDefault();
      this.audio.unlock();
      this.jumpQueued = true;
    });
    $("btn-action").addEventListener("pointerdown", (e) => {
      e.preventDefault();
      this.audio.unlock();
      this.actionQueued = true;
      this.actionHeld = true;
    });
    const releaseAction = () => {
      this.actionHeld = false;
    };
    $("btn-action").addEventListener("pointerup", releaseAction);
    $("btn-action").addEventListener("pointercancel", releaseAction);
    $("btn-action").addEventListener("pointerleave", releaseAction);
    this.mortarOverlay.onAim = (x, z) => (this.artilleryOpen ? this.aimArtillery(x, z) : this.aimMortar(x, z));
    this.mortarOverlay.onFire = () => (this.artilleryOpen ? this.fireArtillery() : this.fireMortar());
    this.mortarOverlay.onExit = () => (this.artilleryOpen ? this.cancelArtillery() : this.exitMortar());
    const tap = (id: string, fn: () => void) => {
      $(id).addEventListener("pointerdown", (e) => {
        e.preventDefault();
        this.audio.unlock();
        fn();
      });
    };
    tap("btn-reload", () => this.reload());
    tap("btn-swap", () => this.swapWeapon());
    // View toggle sits in the HUD tools row, clear of the joystick zones. Touch and pointer both bind, de-duplicated.
    let lastViewTap = 0;
    const viewTap = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      const now = performance.now();
      if (now - lastViewTap < 350) return;
      lastViewTap = now;
      this.audio.unlock();
      this.toggleView();
    };
    $("btn-view").addEventListener("touchstart", viewTap, { passive: false });
    $("btn-view").addEventListener("pointerdown", viewTap);
    tap("btn-ads", () => this.toggleAds());
    tap("btn-crouch", () => this.toggleCrouch());
    tap("btn-streak", () => this.useStreak());
    tap("squad-follow", () => this.squadCommand("follow"));
    tap("squad-attack", () => this.squadCommand("attack"));
    tap("squad-hold", () => this.squadCommand("hold"));
  }

  toggleAds(): void {
    if (!this.player?.alive || this.spectator() || this.mannedTurret) return;
    this.ads = !this.ads;
  }

  /** Current look-direction sensitivity scale: tighter while zoomed. */
  private zoomScale(): number {
    return 1 - 0.55 * this.adsT;
  }

  /** Look scale applied to every aiming input: user sensitivity times the ADS reduction. */
  private lookScale(): number {
    return this.sens * this.zoomScale();
  }

  getSensitivity(): number {
    return this.sens;
  }

  setSensitivity(v: number): void {
    this.sens = clampSens(v);
  }

  toggleCrouch(): boolean {
    if (!this.player?.alive || this.spectator() || this.mannedTurret || this.hasMinigun()) return this.crouch;
    // Crouching while sprinting on the ground starts a short slide into the crouch.
    if (!this.crouch && this.sprinting && this.grounded && !this.chuteOpen && !this.ladder && !this.mantle) {
      const mx = this.lastMoveX;
      const mz = this.lastMoveZ;
      const l = Math.hypot(mx, mz);
      if (l > 0.001) {
        this.slideT = SLIDE_TIME;
        this.slideX = mx / l;
        this.slideZ = mz / l;
      }
    }
    this.crouch = !this.crouch;
    this.refreshCrouchButton();
    return this.crouch;
  }

  private refreshCrouchButton(): void {
    const btn = document.getElementById("btn-crouch");
    btn?.classList.toggle("on", this.crouch);
    btn?.classList.toggle("disabled", this.hasMinigun());
  }

  /** Zoomed FOV for the active weapon. Sniper gets the tightest scope. */
  private adsFov(): number {
    const id = this.weapons[this.slot]?.id;
    if (id === "sniper") return 24;
    if (id === "shotgun" || id === "sidearm" || id === "rocket") return 56;
    return 44;
  }

  private scoped(): boolean {
    return this.adsT > 0.6 && this.weapons[this.slot]?.id === "sniper";
  }

  private touchStart(e: TouchEvent, kind: "stick" | "aim"): void {
    e.preventDefault();
    const st = kind === "stick" ? this.stick : this.aim;
    const t = e.changedTouches[0];
    if (st.active || !t || this.mortarOverlay.visible) return;
    st.active = true;
    st.id = t.identifier;
    this.audio.unlock();
    this.floatJoy(kind, t.clientX, t.clientY);
    this.moveJoy(kind, t.clientX, t.clientY);
  }

  /** Desktop-only fallback; id -2 marks the mouse. */
  private mouseJoy(e: PointerEvent, kind: "stick" | "aim"): void {
    if (e.pointerType !== "mouse") return;
    const st = kind === "stick" ? this.stick : this.aim;
    if (st.active) return;
    e.preventDefault();
    st.active = true;
    st.id = -2;
    this.audio.unlock();
    this.floatJoy(kind, e.clientX, e.clientY);
    this.moveJoy(kind, e.clientX, e.clientY);
  }

  /** Re-centre the joystick ring under the touch-down point (kept inside the screen). */
  private floatJoy(kind: "stick" | "aim", clientX: number, clientY: number): void {
    const st = kind === "stick" ? this.stick : this.aim;
    const baseEl = $(kind === "stick" ? "stick-base" : "aim-base");
    baseEl.style.transition = "none";
    baseEl.style.transform = "translate(0, 0)";
    baseEl.classList.add("live");
    const rest = baseEl.getBoundingClientRect();
    const r = rest.width / 2;
    const pad = 6;
    const cx = Math.max(r + pad, Math.min(window.innerWidth - r - pad, clientX));
    const cy = Math.max(r + pad, Math.min(window.innerHeight - r - pad, clientY));
    st.cx = cx;
    st.cy = cy;
    baseEl.style.transform = `translate(${cx - (rest.left + r)}px, ${cy - (rest.top + r)}px)`;
    $(kind === "stick" ? "stick-knob" : "aim-knob").style.transition = "none";
  }

  /** Offset from the dynamic centre, clamped to radius 1; the finger may be anywhere on screen. */
  private moveJoy(kind: "stick" | "aim", clientX: number, clientY: number): void {
    const st0 = kind === "stick" ? this.stick : this.aim;
    const radius = $(kind === "stick" ? "stick-base" : "aim-base").offsetWidth / 2 || 56;
    let dx = (clientX - st0.cx) / radius;
    let dy = (clientY - st0.cy) / radius;
    const len = Math.hypot(dx, dy) || 1;
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    const st = kind === "stick" ? this.stick : this.aim;
    st.x = dx;
    st.y = dy;
    $(kind === "stick" ? "stick-knob" : "aim-knob").style.transform = `translate(${dx * 28}px, ${dy * 28}px)`;
  }

  private endJoy(kind: "stick" | "aim"): void {
    const reset = { x: 0, y: 0, active: false, id: -1, cx: 0, cy: 0 };
    if (kind === "stick") this.stick = reset;
    else this.aim = reset;
    const baseEl = $(kind === "stick" ? "stick-base" : "aim-base");
    baseEl.style.transition = "transform 0.15s ease-out, opacity 0.12s";
    baseEl.style.transform = "translate(0, 0)";
    for (const prop of ["left", "top", "right", "bottom"]) baseEl.style.removeProperty(prop);
    baseEl.classList.remove("live");
    const knob = $(kind === "stick" ? "stick-knob" : "aim-knob");
    knob.style.transition = "transform 0.12s ease-out";
    knob.style.transform = "translate(0, 0)";
  }

  useAction(): void {
    this.actionQueued = true;
  }

  holdAction(on: boolean): void {
    this.actionHeld = on;
    if (on) this.actionQueued = true;
  }

  drainSupplies(): void {
    this.grenadeCount = 0;
    for (const weapon of this.weapons) {
      if (hasUnlimitedReserve(weapon.id)) continue;
      weapon.mag = Math.min(weapon.mag, 1);
      weapon.reserve = 4;
    }
  }

  freezeAi(on: boolean): void {
    this.aiFrozen = on;
  }

  placeUnit(id: number, x: number, z: number): void {
    const unit = [this.player, this.commander, ...this.extraCommanders, ...this.bots].find((actor) => actor.id === id);
    if (!unit) return;
    unit.x = x;
    unit.z = z;
    unit.y = this.city.groundHeight(x, z);
    unit.goalX = x;
    unit.goalZ = z;
    this.place(unit);
  }

  mountUnit(id: number, turretId: string): void {
    const unit = [this.player, this.commander, ...this.extraCommanders, ...this.bots].find((actor) => actor.id === id);
    const turret = this.turrets.find((item) => item.id === turretId);
    if (!unit || !turret) return;
    this.mountTurret(unit, turret);
  }

  launchGrenade(x: number, y: number, z: number, vx: number, vy: number, vz: number, fuse = 2.4): void {
    const mesh = makeGrenadeMesh();
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    this.grenadesLive.push({
      mesh,
      x,
      y,
      z,
      vx,
      vy,
      vz,
      fuse,
      spent: false,
      ownerId: this.player.id,
      faction: this.player.faction,
      fromPlayer: true,
    });
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio(this.renderer.getPixelRatio());
    this.composer?.setSize(w, h);
    this.touchMode = window.matchMedia("(pointer: coarse)").matches || w < 900;
    $("touch").classList.toggle("hidden", !this.touchMode || !this.running || !this.player.alive);
    $("desktop-hint").classList.toggle("hidden", this.touchMode || this.spectator());
    $("duel-banner").classList.toggle("hidden", !this.spectator() || !this.running);
    if (this.spectator()) $("touch").classList.add("hidden");
  }

  private spectator(): boolean {
    return this.aiDuel || this.ai3v3 || this.aiMatch;
  }

  /** Drives the procedural soldier animation (stride, lean, aim, reload, crouch, death fall) for every actor. */
  private animateSoldiers(dt: number): void {
    const all: Actor[] = [...this.commanders(), ...this.bots];
    for (const a of all) {
      const isPlayer = a.kind === "player";
      const aimed = a.flash > 0 || a.combat !== "" || (isPlayer && this.ads);
      animateSoldier(a.model, dt, {
        x: a.x,
        y: a.y,
        z: a.z,
        alive: a.alive,
        crouch: a.crouch,
        sprint: isPlayer && this.sprinting,
        aim: aimed ? 1 : 0.45,
        reloading: a.reload > 0,
        spin: isPlayer ? this.minigunAngle : undefined,
        weapon: isPlayer ? this.currentWeapon().id : a.weapon,
        reloadFrac: a.reload > 0 ? 1 - a.reload / Math.max(0.2, WEAPONS[isPlayer ? this.currentWeapon().id : a.weapon].reload) : 0,
      });
      if (isPlayer && !a.alive && this.firstPerson) a.model.root.visible = false;
    }
  }

  private commanders(): Actor[] {
    return this.ai3v3 ? [this.player, this.commander, ...this.extraCommanders] : [this.player, this.commander];
  }

  private update(dt: number): void {
    this.time += dt;
    this.announceTimer = Math.max(0, this.announceTimer - dt);
    this.hitTimer = Math.max(0, this.hitTimer - dt);
    this.hurtTimer = Math.max(0, this.hurtTimer - dt);
    this.viewFlash = Math.max(0, this.viewFlash - dt);
    this.headTimer = Math.max(0, this.headTimer - dt);
    this.shake *= Math.exp(-5.5 * dt);
    if (this.shake < 0.01) this.shake = 0;
    if (this.mannedTurret || !this.player.alive) this.ads = false;
    this.adsT += ((this.ads ? 1 : 0) - this.adsT) * Math.min(1, ADS_RATE * dt);
    if (this.alertTimer > 0) {
      this.alertTimer -= dt;
      if (this.alertTimer <= 0) $("alert-banner").classList.add("hidden");
    }
    if (this.lampRig) this.lampRig.update(dt, this.camera.position.x, this.camera.position.z);
    if (this.flashLight) {
      this.flashLife = Math.max(0, this.flashLife - dt);
      this.flashLight.intensity = this.flashLife > 0 ? 8 * (this.flashLife / 0.07) : 0;
    }
    this.updateSquad();
    this.updateProtection();
    if (this.spectator()) {
      for (const me of this.commanders()) {
        const foe = this.nearestFoe(me);
        if (foe) this.updateAiCommander(me, foe, dt);
        else if (me.alive) this.updateAiCommander(me, me, dt);
      }
    } else {
      this.updatePlayer(dt);
      this.updateCommander(dt);
    }
    if (this.spectator()) this.sampleDuel();
    if (this.time >= this.nextPlan) this.planTeams();
    for (const bot of this.bots) this.updateBot(bot, dt);
    this.settleActors(dt);
    this.updateBases(dt);
    this.updateTurrets(dt);
    this.updateCars(dt);
    this.updateGrenades(dt);
    this.updateMortars(dt);
    this.updateBlasts(dt);
    this.updatePickups(dt);
    updateDoors(this.city.doors, dt);
    this.updateRockets(dt);
    this.updateTracers(dt);
    this.animateSoldiers(dt);
    this.bots = this.bots.filter((b) => {
      if (b.alive) return true;
      const diedAt = (b as Actor & { diedAt?: number }).diedAt ?? this.time;
      if (this.killCam && !this.player.alive) return true;
      if (this.time - diedAt < 2) return true;
      this.scene.remove(b.model.root);
      return false;
    });
    this.recordReplay();
    this.checkEnd();
  }

  private updatePlayer(dt: number): void {
    if (!this.player.alive) {
      this.exitMortar();
      this.playerRespawn -= dt;
      if (!this.spectator()) this.keepSpawnChoice();
      if (this.playerRespawn <= 0) this.respawnPlayer();
      return;
    }
    if (this.artilleryOpen) {
      // Targeting map is open: movement and weapons are locked, but there is no invulnerability or healing.
      this.actionHeld = false;
      this.jumpQueued = false;
      this.player.yaw = this.yaw;
      if (this.actionQueued) {
        this.actionQueued = false;
        this.cancelArtillery();
      }
      return;
    }
    if (this.mannedMortar) {
      // The player stands at the pit and works the map overlay; movement and weapons are locked out.
      this.actionHeld = false;
      this.jumpQueued = false;
      this.player.yaw = this.yaw;
      if (this.time - this.lastHurt > 3.2 && this.player.hp < this.player.maxHp) {
        this.player.hp = Math.min(this.player.maxHp, this.player.hp + 7 * dt);
      }
      this.tryPickup();
      if (this.actionQueued) {
        this.actionQueued = false;
        this.exitMortar();
      }
      return;
    }
    if (this.fireDrag.id >= 0 && (this.fireDrag.dx || this.fireDrag.dy)) {
      // Drag-aim from the FIRE finger: pixel deltas, scaled down while zoomed.
      const k = 0.0042 * this.lookScale();
      this.yaw -= this.fireDrag.dx * k;
      this.pitch -= this.fireDrag.dy * k;
      this.pitch = Math.max(-1.15, Math.min(1.2, this.pitch));
      this.fireDrag.dx = 0;
      this.fireDrag.dy = 0;
    }
    if (this.aim.active) {
      const assist = this.touchMode ? this.aimAssist() : null;
      const slow = (assist ? 1 - 0.55 * assist.weight : 1) * this.lookScale();
      this.yaw -= this.aim.x * 2.5 * dt * slow;
      this.pitch -= this.aim.y * 1.7 * dt * slow;
      if (assist) {
        // Light magnetism: ease the crosshair toward the target, never snap.
        const pull = Math.min(1, 2.4 * dt) * assist.weight * 0.6;
        this.yaw += assist.yawErr * pull;
        this.pitch += assist.pitchErr * pull;
      }
      this.pitch = Math.max(-1.15, Math.min(1.2, this.pitch));
    }
    const sprint = (this.keys.has("ShiftLeft") || this.keys.has("ShiftRight") || this.sprintTouch) && !this.crouch && !this.hasMinigun();
    let ix = this.stick.x;
    let iz = this.stick.y;
    const keyed = this.keys.has("KeyA") || this.keys.has("KeyD") || this.keys.has("KeyW") || this.keys.has("KeyS");
    if (this.keys.has("KeyA")) ix -= 1;
    if (this.keys.has("KeyD")) ix += 1;
    if (this.keys.has("KeyW")) iz -= 1;
    if (this.keys.has("KeyS")) iz += 1;
    const len = Math.hypot(ix, iz);
    if (keyed && len > 1) {
      ix /= len;
      iz /= len;
    } else if (!keyed && len > 0.001) {
      const mag = Math.min(1, len);
      const curved = mag < 0.08 ? 0 : (mag - 0.08) / 0.92;
      ix = (ix / len) * curved;
      iz = (iz / len) * curved;
    }
    const moveLen = Math.hypot(ix, iz);
    this.sprinting = sprint && moveLen > 0.15 && !this.ladder && !this.mantle;
    this.footsteps(dt, moveLen > 0.15);
    if (this.mannedTurret) {
      this.holdTurretSeat();
      if (this.time - this.lastHurt > 3.2 && this.player.hp < this.player.maxHp) {
        this.player.hp = Math.min(this.player.maxHp, this.player.hp + 7 * dt);
      }
      this.player.yaw = this.yaw;
      this.mannedTurret.yaw = this.yaw;
      this.mannedTurret.model.head.rotation.y = this.yaw;
      this.mannedTurret.model.head.rotation.x = -this.pitch;
      const wantsFire = this.mouseDown || this.fireHeld || this.fireLeftHeld || this.autoFireTarget();
      if (wantsFire) this.fireMannedTurret();
      this.tryPickup();
      // Movement, jump and crouch are locked; only the Action button / E leaves the turret.
      this.jumpQueued = false;
      if (this.actionQueued) {
        this.actionQueued = false;
        this.exitTurret();
      }
      return;
    }
    this.updateVertical(dt, ix, iz, sprint);
    if (this.time - this.lastHurt > 3.2 && this.player.hp < this.player.maxHp) {
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 7 * dt);
    }
    this.player.yaw = this.yaw;
    this.player.cooldown = Math.max(0, this.player.cooldown - dt);
    if (this.player.reload > 0) {
      this.player.reload -= dt;
      if (this.player.reload <= 0) this.finishReload();
    }
    const weapon = this.currentWeapon();
    const wantsFire = this.mouseDown || this.fireHeld || this.fireLeftHeld || this.autoFireTarget();
    if (weapon.id === "minigun") {
      // Barrels spin up while the trigger is held and wind down on release.
      if (wantsFire) {
        if (this.minigunSpinT <= 0) this.audio.minigunSpin(true);
        this.minigunSpinT = Math.min(MINIGUN_SPINUP + 0.15, this.minigunSpinT + dt);
      } else if (this.minigunSpinT > 0) {
        if (this.minigunSpinT >= MINIGUN_SPINUP) this.audio.minigunSpin(false);
        this.minigunSpinT = 0;
      }
      this.minigunAngle += (this.minigunSpinT / MINIGUN_SPINUP) * (wantsFire ? 28 : 0) * dt;
    }
    if (wantsFire && this.player.reload <= 0) this.tryFire(this.player, weapon, true);
    if (weapon.id === "minigun" && weapon.mag <= 0) {
      this.announce("Minigun empty.");
      this.endMinigun();
    }
    this.tryPickup();
    if (this.actionQueued) {
      this.actionQueued = false;
      this.performAction();
    }
    this.updateMedicHeal(dt);
  }

  private currentWeapon(): WeaponState {
    return this.weapons[this.slot] ?? this.weapons[0];
  }

  private tryFire(actor: Actor, weapon: WeaponState | WeaponId, fromPlayer: boolean): void {
    const def = typeof weapon === "string" ? WEAPONS[weapon] : WEAPONS[weapon.id];
    const state = typeof weapon === "string" ? null : weapon;
    if (actor.cooldown > 0 || actor.reload > 0) return;
    // Minigun: the barrels must spin up (0.3s) before the first round leaves.
    if (fromPlayer && def.id === "minigun" && this.minigunSpinT < MINIGUN_SPINUP) return;
    if (!fromPlayer && !this.shotIsClear(actor)) return;
    if (fromPlayer) actor.weapon = def.id;
    const dp = fromPlayer ? DIFFICULTY_BASE : this.diffFor(actor);
    if (!fromPlayer && dp.reaction > 0) {
      // Reaction time: a pause before the first shot after the AI has not been shooting for a moment.
      const gate = this.reactGate.get(actor.id) ?? { last: -99, until: 0 };
      if (this.time - gate.last > 0.9) gate.until = this.time + dp.reaction * (0.5 + Math.random() * 0.5);
      gate.last = this.time;
      this.reactGate.set(actor.id, gate);
      if (this.time < gate.until) return;
    }
    if (state && state.mag <= 0) {
      if (fromPlayer) {
        if (this.time - this.lastDry > 0.3) {
          this.lastDry = this.time;
          this.audio.dry();
        }
        this.reload();
      }
      return;
    }
    if (!state && actor.mag <= 0) {
      actor.reload = WEAPONS[actor.weapon].reload;
      if (actor.crouch || actor.combat === "hold" || actor.combat === "peek") this.coverReloads += 1;
      return;
    }
    if (actor.crouch || actor.combat === "peek" || actor.combat === "hold") this.coverShots += 1;
    actor.cooldown = fromPlayer ? 60 / def.rpm : Math.max(0.32, 60 / def.rpm) * dp.fireDelay;
    if (state) state.mag -= 1;
    else actor.mag -= 1;
    actor.shotsFired += 1;
    actor.protectUntil = 0; // firing ends spawn protection
    this.pingShot(actor.faction, actor.x, actor.z);
    actor.model.flash.visible = true;
    actor.flash = 0.05;
    if (fromPlayer) this.viewFlash = 0.07;
    const hearing = fromPlayer ? 1 : Math.max(0, 1 - Math.hypot(actor.x - this.player.x, actor.z - this.player.z) / 70);
    this.audio.gun(def.id, fromPlayer ? 1 : hearing * hearing);

    const origin = this.muzzle(actor, fromPlayer);
    const tight = fromPlayer ? 1 - 0.55 * this.adsT : 1;
    const dir = this.aimDir(actor, fromPlayer, fromPlayer ? def.spread * tight : (def.spread + (actor.kind === "bot" ? 0.07 : 0.03)) * dp.spread);
    if (def.projectile) {
      this.spawnRocket(origin, dir, actor.faction, fromPlayer, actor.id);
      return;
    }
    for (let i = 0; i < def.pellets; i++) {
      const shot = i === 0 ? dir : this.aimDir(actor, fromPlayer, def.spread * tight);
      const dmg = fromPlayer ? def.damage : def.damage * (actor.kind === "commander" ? 0.62 : 0.38);
      this.hitscan(actor, origin, shot, dmg, def.range, fromPlayer);
    }
  }

  /** Difficulty tuning for an AI actor: only the enemy (Red) side scales, and never in spectator modes. */
  private diffFor(actor: Actor): DifficultyParams {
    if (actor.faction !== "red" || this.spectator()) return DIFFICULTY_BASE;
    return DIFFICULTY[this.difficulty];
  }

  private muzzle(actor: Actor, fromPlayer: boolean): THREE.Vector3 {
    if (fromPlayer) {
      const dir = new THREE.Vector3();
      this.camera.getWorldDirection(dir);
      return this.camera.position.clone().add(dir.multiplyScalar(0.4));
    }
    return new THREE.Vector3(actor.x, actor.y + (actor.crouch ? 0.92 : 1.25), actor.z);
  }

  private aimDir(actor: Actor, fromPlayer: boolean, spread: number): THREE.Vector3 {
    const dir = new THREE.Vector3();
    if (fromPlayer) this.camera.getWorldDirection(dir);
    else {
      const origin = this.muzzle(actor, false);
      const aim = this.aimPoint(actor);
      if (aim) dir.set(aim.x - origin.x, aim.y - origin.y, aim.z - origin.z).normalize();
      else dir.set(Math.sin(actor.yaw), Math.sin(actor.pitch), Math.cos(actor.yaw));
      actor.pitch = Math.atan2(dir.y, Math.hypot(dir.x, dir.z));
      actor.model.gun.rotation.x = -actor.pitch;
    }
    dir.x += (Math.random() - 0.5) * spread;
    dir.y += (Math.random() - 0.5) * spread;
    dir.z += (Math.random() - 0.5) * spread;
    return dir.normalize();
  }

  private aimPoint(actor: Actor): { x: number; y: number; z: number } | null {
    if (actor.aimX !== null && actor.aimY !== null && actor.aimZ !== null) {
      return { x: actor.aimX, y: actor.aimY, z: actor.aimZ };
    }
    const target = this.bestTarget(actor);
    if (!target) return null;
    return { x: target.x, y: target.y + (target.crouch ? 0.72 : 1.12), z: target.z };
  }

  private hitscan(actor: Actor, origin: THREE.Vector3, dir: THREE.Vector3, damage: number, range: number, fromPlayer: boolean): void {
    let best = range;
    let hitActor: Actor | null = null;
    const reachX = origin.x + dir.x * best;
    const reachZ = origin.z + dir.z * best;
    for (const box of collidersAlong(this.city.colliders, origin.x, origin.z, reachX, reachZ, 0.2)) {
      const t = rayAabb(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, box, best);
      if (t !== null && t < best) best = t;
    }
    for (const other of this.living()) {
      if (other.faction === actor.faction || !other.alive) continue;
      const cx = other.x;
      const cy = other.y + (other.kind === "bot" ? 1.0 : 1.15);
      const cz = other.z;
      const t = this.raySphere(origin, dir, cx, cy, cz, other.kind === "commander" ? 0.7 : 0.55);
      if (t !== null && t < best) {
        best = t;
        hitActor = other;
      }
    }
    let hitTurret: TurretState | null = null;
    for (const turret of this.turrets) {
      if (turret.owner === actor.faction) continue;
      const t = this.raySphere(origin, dir, turret.x, turret.y + TURRET_BARREL_Y, turret.z, 0.72);
      if (t !== null && t < best) {
        best = t;
        hitTurret = turret;
        hitActor = null;
      }
    }
    let hitCar: CarState | null = null;
    for (const car of this.cars) {
      if (car.wrecked) continue;
      const box = { minX: car.x - car.halfW, maxX: car.x + car.halfW, minZ: car.z - car.halfL, maxZ: car.z + car.halfL, minY: 0, maxY: car.roofY };
      const t = rayAabb(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, box, best + 0.05);
      if (t !== null && t <= best + 0.04) {
        best = Math.min(best, t);
        hitCar = car;
        hitActor = null;
        hitTurret = null;
      }
    }
    let hitTank: TankState | null = null;
    for (const tank of this.tanks) {
      if (!tank.alive) continue;
      const t = this.raySphere(origin, dir, tank.x, tank.height * 0.55, tank.z, tank.radius + 0.08);
      if (t !== null && t < best + 0.04) {
        best = Math.min(best, t);
        hitTank = tank;
        hitCar = null;
        hitActor = null;
        hitTurret = null;
      }
    }
    // Ground hits: colliders only cover walls and props, so intersect the terrain for dust and a bullet pit.
    let hitGround = false;
    if (dir.y < -0.01 && !hitActor && !hitTurret && !hitCar && !hitTank) {
      const gx = origin.x + dir.x * best;
      const gz = origin.z + dir.z * best;
      const gy = this.city.groundHeight(gx, gz);
      const tg = (gy - origin.y) / dir.y;
      if (tg > 0.05 && tg < best) {
        best = tg;
        hitGround = true;
      }
    }
    const end = origin.clone().add(dir.clone().multiplyScalar(best));
    let visualOrigin = origin;
    if (fromPlayer) {
      if (this.firstPerson || this.adsT > 0.35) visualOrigin = this.viewMuzzle();
      else if (!this.mannedTurret) visualOrigin = this.thirdPersonMuzzle();
    }
    this.addTracer(visualOrigin, end, actor.faction === "blue" ? 0x9fd0ff : 0xffb0a0);
    if (best < range - 0.01) this.fx.impact(end, dir, hitGround ? "ground" : hitActor ? "flesh" : hitCar || hitTank || hitTurret ? "metal" : "wall");
    if (hitActor) {
      const headshot = fromPlayer && origin.y + dir.y * best > hitActor.y + (hitActor.crouch ? 1.0 : 1.32);
      const falloff = defFalloff(best, range) * (headshot ? HEADSHOT_MULT : 1);
      this.pendingBlow = { weapon: actor.weapon, damage: damage * falloff };
      this.headshotFlag = headshot;
      hitActor.lastHitBy = actor.id;
      hitActor.lastHitFaction = actor.faction;
      actor.damageDealt += damage * falloff;
      this.damage(hitActor, damage * falloff, fromPlayer);
      this.pendingBlow = null;
      this.headshotFlag = false;
      if (fromPlayer) {
        this.hitTimer = 0.12;
        if (headshot) {
          this.headTimer = 0.28;
          this.audio.headshot();
        } else this.audio.hit();
      }
    } else if (hitTurret) {
      this.damageTurret(hitTurret, damage * defFalloff(best, range), fromPlayer);
      if (fromPlayer) {
        this.hitTimer = 0.12;
        this.audio.hit();
      }
    } else if (hitTank) {
      this.detonateTank(hitTank, fromPlayer, actor.id, actor.faction);
      if (fromPlayer) {
        this.hitTimer = 0.12;
        this.audio.hit();
      }
    } else if (hitCar) {
      this.damageCar(hitCar, damage * defFalloff(best, range), fromPlayer, actor.id, actor.faction);
      if (fromPlayer) {
        this.hitTimer = 0.12;
        this.audio.hit();
      }
    }
  }

  private raySphere(origin: THREE.Vector3, dir: THREE.Vector3, cx: number, cy: number, cz: number, r: number): number | null {
    const ox = origin.x - cx;
    const oy = origin.y - cy;
    const oz = origin.z - cz;
    const b = ox * dir.x + oy * dir.y + oz * dir.z;
    const c = ox * ox + oy * oy + oz * oz - r * r;
    const disc = b * b - c;
    if (disc < 0) return null;
    const t = -b - Math.sqrt(disc);
    return t > 0.05 ? t : null;
  }

  private spawnRocket(origin: THREE.Vector3, dir: THREE.Vector3, faction: "blue" | "red", fromPlayer: boolean, ownerId: number): void {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.4), new THREE.MeshBasicMaterial({ color: 0xffcc66 }));
    mesh.position.copy(origin);
    this.scene.add(mesh);
    this.rockets.push({
      mesh,
      x: origin.x,
      y: origin.y,
      z: origin.z,
      vx: dir.x * 28,
      vy: dir.y * 28,
      vz: dir.z * 28,
      life: 2.4,
      faction,
      fromPlayer,
      ownerId,
    });
  }

  private updateRockets(dt: number): void {
    for (const rocket of this.rockets) {
      rocket.life -= dt;
      rocket.x += rocket.vx * dt;
      rocket.y += rocket.vy * dt;
      rocket.z += rocket.vz * dt;
      rocket.mesh.position.set(rocket.x, rocket.y, rocket.z);
      let boom = rocket.life <= 0 || rocket.y < this.city.groundHeight(rocket.x, rocket.z);
      if (!boom) {
        for (const box of collidersNear(this.city.colliders, rocket.x - 0.2, rocket.x + 0.2, rocket.z - 0.2, rocket.z + 0.2)) {
          if (rocket.x > box.minX && rocket.x < box.maxX && rocket.z > box.minZ && rocket.z < box.maxZ && rocket.y > box.minY && rocket.y < boxTopAt(box, rocket.x, rocket.z)) {
            boom = true;
            break;
          }
        }
      }
      if (!boom) {
        for (const other of this.living()) {
          if (other.faction === rocket.faction) continue;
          if (Math.hypot(other.x - rocket.x, other.z - rocket.z) < 0.8 && Math.abs(other.y + 1 - rocket.y) < 1.4) boom = true;
        }
      }
      if (boom) {
        this.explode(rocket);
        rocket.life = 0;
      }
    }
    this.rockets = this.rockets.filter((r) => {
      if (r.life > 0) return true;
      this.scene.remove(r.mesh);
      return false;
    });
  }

  private explode(rocket: Rocket): void {
    this.blastAt(rocket.x, rocket.y, rocket.z, 5.5, 92, rocket.fromPlayer, rocket.faction, "rocket", rocket.ownerId);
  }

  private damage(target: Actor, amount: number, fromPlayer: boolean): void {
    if (!target.alive || amount <= 0) return;
    if (target.protectUntil > this.time) {
      // Spawn protection: nothing lethal gets through.
      amount = Math.min(amount, Math.max(0, target.shield + target.hp - 1));
      if (amount <= 0) return;
    }
    let left = amount;
    if (target.shield > 0) {
      const used = Math.min(target.shield, left);
      target.shield -= used;
      left -= used;
    }
    target.hp -= left;
    target.lastHurtAt = this.time;
    if (fromPlayer) target.lastHitByPlayer = true;
    if (this.spectator()) {
      const side = target.faction === "blue" ? this.duel.red : this.duel.blue;
      side.damageDealt += amount;
      this.fightFocus = { x: target.x, z: target.z };
      if (this.time - this.lastFightLog > 3.5) {
        this.lastFightLog = this.time;
        this.log(
          "fight",
          `Gunfight: ${target.faction === "blue" ? "Red" : "Blue"} hit ${target.faction === "blue" ? "Blue" : "Red"} near ${target.x.toFixed(0)},${target.z.toFixed(0)}.`,
        );
      }
    }
    if (target.kind === "player") {
      this.hurtTimer = 0.2;
      this.lastHurt = this.time;
      this.audio.hurt();
      this.addDamageArc(target.lastHitBy);
    }
    if (target.hp <= 0) this.kill(target, fromPlayer);
  }

  private addDamageArc(attackerId: number): void {
    const attacker = attackerId ? this.actorById(attackerId) : null;
    if (!attacker || attacker.id === this.player.id || attacker.faction === this.player.faction) return;
    const angle = Math.atan2(attacker.x - this.player.x, attacker.z - this.player.z) - this.yaw;
    const near = this.arcs.find((a) => Math.abs(Math.atan2(Math.sin(a.angle - angle), Math.cos(a.angle - angle))) < 0.35);
    if (near) {
      near.angle = angle;
      near.born = this.time;
    } else {
      this.arcs.push({ angle, born: this.time });
      if (this.arcs.length > 8) this.arcs.shift();
    }
  }

  private actorName(actor: Actor): string {
    if (actor.kind === "player") return "You";
    const side = actor.faction === "blue" ? "Blue" : "Red";
    return actor.kind === "commander" ? `${side} Cmdr` : `${side} Bot`;
  }

  private feedWeapon(weapon: string): string {
    if (weapon === "rocket") return "Rocket";
    if (weapon === "car") return "Car";
    if (weapon === "propane" || weapon === "propane-large") return "Propane";
    return this.killWeaponLabel(weapon).split(" ").pop() ?? weapon;
  }

  private pushFeed(killer: Actor | null, victim: Actor, weapon: string, head: boolean): void {
    const who = killer && killer.id !== victim.id ? this.actorName(killer) : killer ? "Self" : "Blast";
    // Fall deaths have no killer: "[Fall] Blue Bot".
    const text =
      weapon === "fall"
        ? `[Fall] ${this.actorName(victim)}`
        : `${who} [${this.feedWeapon(weapon)}${head ? " HS" : ""}] ${this.actorName(victim)}`;
    this.feed.push({ text, killer: killer ? killer.faction : "none", victim: victim.faction, born: this.time });
    if (this.feed.length > FEED_MAX) this.feed.shift();
  }

  private alertBanner(text: string): void {
    const el = $("alert-banner");
    el.textContent = text;
    el.classList.remove("hidden");
    this.alertTimer = 2.8;
  }

  private addStreak(): void {
    if (this.spectator()) return;
    this.streak += 1;
    if (this.streak === STREAK_UAV) {
      this.uavReady = true;
      this.audio.streak();
      this.alertBanner(`${STREAK_UAV} STREAK — UAV READY (Q)`);
    } else if (this.streak === STREAK_MINIGUN) {
      this.minigunReady = true;
      this.audio.streak();
      this.alertBanner(`${STREAK_MINIGUN} STREAK — MINIGUN READY (Q)`);
    } else if (this.streak === STREAK_ARTILLERY) {
      this.artilleryReady = true;
      this.audio.streak();
      this.alertBanner(`${STREAK_ARTILLERY} STREAK — ARTILLERY READY (Q)`);
    }
  }

  private loseStreak(): void {
    this.streak = 0;
    this.uavReady = false;
    this.minigunReady = false;
    this.artilleryReady = false;
    this.uavUntil = 0;
  }

  // ---- Artillery Barrage streak (player only; bots never earn or use it) ----

  private openArtillery(): void {
    if (this.artilleryOpen) return;
    this.closeChute();
    this.artilleryOpen = true;
    this.mouseDown = false;
    this.fireHeld = false;
    this.fireLeftHeld = false;
    this.fireLeftId = -1;
    $("btn-fire-left").classList.remove("held");
    this.endJoy("stick");
    if (!this.artilleryAim.x && !this.artilleryAim.z) this.artilleryAim = { x: this.player.x, z: this.player.z };
    if (document.pointerLockElement) document.exitPointerLock();
    this.mortarOverlay.openArtillery(this.city.half);
  }

  /** Close the map and keep the streak unused. */
  private cancelArtillery(): void {
    if (!this.artilleryOpen) return;
    this.artilleryOpen = false;
    this.mortarOverlay.close();
  }

  private aimArtillery(x: number, z: number): void {
    if (!this.artilleryOpen) return;
    const lim = this.city.half - 1.2;
    this.artilleryAim = { x: Math.max(-lim, Math.min(lim, x)), z: Math.max(-lim, Math.min(lim, z)) };
  }

  private fireArtillery(): void {
    if (!this.artilleryOpen || !this.artilleryReady || !this.player.alive) return;
    this.artilleryReady = false;
    this.artilleryOpen = false;
    this.mortarOverlay.close();
    const hq = this.city.bases.find((b) => b.home === "blue");
    this.barrages.push({ cx: this.artilleryAim.x, cz: this.artilleryAim.z, t: 0, fired: 0, ox: hq?.x ?? 0, oz: hq?.z ?? -54 });
    this.alertBanner(`ARTILLERY INBOUND — ${ARTILLERY_SHELLS} SHELLS`);
    this.log("artillery", `Barrage called on ${this.artilleryAim.x.toFixed(1)},${this.artilleryAim.z.toFixed(1)}.`);
  }

  private updateArtillery(dt: number): void {
    const point = { x: 0, y: 0, z: 0 };
    const spacing = ARTILLERY_SECONDS / ARTILLERY_SHELLS;
    for (const b of this.barrages) {
      b.t += dt;
      while (b.fired < ARTILLERY_SHELLS && b.t >= b.fired * spacing) {
        b.fired += 1;
        const target = artilleryScatter(b.cx, b.cz, ARTILLERY_RADIUS, Math.random(), Math.random());
        const lim = this.city.half - 1.2;
        const tx = Math.max(-lim, Math.min(lim, target.x));
        const tz = Math.max(-lim, Math.min(lim, target.z));
        const mesh = makeGrenadeMesh();
        mesh.position.set(b.ox, 1.4, b.oz);
        this.scene.add(mesh);
        const dist = Math.hypot(tx - b.ox, tz - b.oz);
        this.artyShells.push({ mesh, sx: b.ox, sy: 1.4, sz: b.oz, tx, tz, t: 0, duration: ARTILLERY_FLIGHT, peak: shellPeak(dist) });
        this.audio.gun("rocket");
        this.incomingShell(tx, tz, ARTILLERY_FLIGHT);
      }
    }
    this.barrages = this.barrages.filter((b) => b.fired < ARTILLERY_SHELLS);
    this.artyShells = this.artyShells.filter((shell) => {
      shell.t += dt;
      shellPosition(shell, point);
      shell.mesh.position.set(point.x, point.y, point.z);
      shell.mesh.rotation.x += dt * 6;
      shell.mesh.rotation.z += dt * 4;
      if (shell.t < shell.duration) return true;
      this.scene.remove(shell.mesh);
      // Same shell and damage as the HQ mortars, with a wider blast. Friendly fire follows the mortar rules.
      this.blastAt(shell.tx, 0.48, shell.tz, ARTILLERY_BLAST_RADIUS, MORTAR_BLAST_DAMAGE, true, "blue", "artillery", this.player?.id ?? 0);
      return false;
    });
  }

  useStreak(): void {
    if (!this.player?.alive || this.spectator() || this.artilleryOpen) return;
    if (this.uavReady) {
      this.uavReady = false;
      this.uavUntil = this.time + UAV_SECONDS;
      this.audio.uavPing();
      this.alertBanner(`UAV SWEEP — ENEMIES REVEALED ${UAV_SECONDS}s`);
    } else if (this.minigunReady) {
      if (this.mannedTurret || this.mannedMortar) {
        this.announce("Leave the turret or mortar to use the Minigun.");
        return;
      }
      this.minigunReady = false;
      this.equipMinigun();
    } else if (this.artilleryReady) {
      if (this.mannedTurret || this.mannedMortar) {
        this.announce("Leave the turret or mortar to call artillery.");
        return;
      }
      this.openArtillery();
    }
  }

  private hasMinigun(): boolean {
    return this.minigunSaved !== null;
  }

  /** Swap the player's weapons for a 300-round minigun belt; the Armory loadout is kept and restored afterwards. */
  private equipMinigun(): void {
    if (this.minigunSaved) return;
    this.minigunSaved = { weapons: this.weapons, slot: this.slot };
    this.weapons = [{ id: "minigun", mag: WEAPONS.minigun.mag, reserve: 0 }];
    this.slot = 0;
    this.player.reload = 0;
    this.minigunSpinT = 0;
    this.ads = false;
    this.crouch = false;
    this.player.crouch = false;
    this.refreshCrouchButton();
    this.audio.pickup("shield");
    this.alertBanner("MINIGUN — 300 ROUNDS");
  }

  /** Remove the minigun and bring back the previous loadout weapons with their ammo as it was. */
  private endMinigun(): void {
    if (!this.minigunSaved) return;
    if (this.minigunSpinT > 0.1) this.audio.minigunSpin(false);
    this.weapons = this.minigunSaved.weapons;
    this.slot = Math.min(this.minigunSaved.slot, this.weapons.length - 1);
    this.minigunSaved = null;
    this.minigunSpinT = 0;
    this.refreshCrouchButton();
  }

  /** Issue (or release, when repeated) a squad order to friendly bots near the player. */
  squadCommand(order: SquadOrder): void {
    if (!this.player?.alive || this.spectator() || this.mannedTurret) return;
    if (this.squadOrder === order && this.squadIds.size) {
      this.releaseSquad("Squad released");
      return;
    }
    const mine = this.bots.filter((b) => b.alive && this.squadIds.has(b.id));
    const near = this.bots
      .filter((b) => b.alive && b.faction === this.player.faction && !this.squadIds.has(b.id))
      .map((b) => ({ b, d: Math.hypot(b.x - this.player.x, b.z - this.player.z) }))
      .filter((e) => e.d <= SQUAD_RANGE)
      .sort((a, b) => a.d - b.d)
      .map((e) => e.b);
    const squad = [...mine, ...near].slice(0, SQUAD_MAX);
    if (!squad.length) {
      this.announce("No friendly bots within 25m.");
      return;
    }
    this.squadIds = new Set(squad.map((b) => b.id));
    this.squadOrder = order;
    if (order === "hold") this.squadPoint = { x: this.player.x, z: this.player.z };
    else if (order === "attack") this.squadPoint = this.attackPoint();
    for (const bot of squad) {
      if (bot.turretId) this.vacateTurret(bot);
      bot.holding = false;
      bot.holdBase = null;
      this.clearCombat(bot);
      this.nav.delete(bot.id);
    }
    this.audio.radio("order");
    this.announce(`Squad: ${SQUAD_LABEL[order]} (${squad.length} bot${squad.length > 1 ? "s" : ""})`);
  }

  private releaseSquad(message = ""): void {
    if (!this.squadIds.size && !this.squadOrder) return;
    this.squadIds.clear();
    this.squadOrder = null;
    if (message) this.announce(message);
  }

  /** Attack target: enemy near the crosshair, else the nearest base the enemy still holds. */
  private attackPoint(): { x: number; z: number } {
    const p = this.player;
    let best: Actor | null = null;
    let bestD = 70;
    for (const o of this.living()) {
      if (o.faction === p.faction) continue;
      const dx = o.x - p.x;
      const dz = o.z - p.z;
      const err = Math.atan2(Math.sin(Math.atan2(dx, dz) - this.yaw), Math.cos(Math.atan2(dx, dz) - this.yaw));
      const d = Math.hypot(dx, dz);
      if (Math.abs(err) < 0.45 && d < bestD) {
        best = o;
        bestD = d;
      }
    }
    if (best) return { x: best.x, z: best.z };
    return this.nearestEnemyBase(p.x, p.z, p.faction) ?? { x: p.x + Math.sin(this.yaw) * 20, z: p.z + Math.cos(this.yaw) * 20 };
  }

  private nearestEnemyBase(x: number, z: number, faction: "blue" | "red"): { x: number; z: number } | null {
    let best: BaseState | null = null;
    let bestD = Infinity;
    for (const base of this.bases) {
      if (base.owner === faction) continue;
      const d = Math.hypot(base.def.x - x, base.def.z - z);
      if (d < bestD) {
        best = base;
        bestD = d;
      }
    }
    return best ? { x: best.def.x, z: best.def.z } : null;
  }

  private squadGoal(bot: Actor, order: SquadOrder, enemy: Actor | null, enemyDist: number): { x: number; z: number } {
    const a = bot.id * 2.399;
    const p = this.player;
    if (order === "hold") {
      return { x: this.squadPoint.x + Math.cos(a) * 2.2, z: this.squadPoint.z + Math.sin(a) * 2.2 };
    }
    if (order === "follow") {
      if (Math.hypot(p.x - bot.x, p.z - bot.z) < 4.5) return { x: bot.x, z: bot.z };
      return { x: p.x + Math.cos(a) * 2.4, z: p.z + Math.sin(a) * 2.4 };
    }
    if (enemy && enemyDist < 20 && !this.pathBlocked(bot.x, bot.z, enemy.x, enemy.z, bot.y + 0.95)) {
      return { x: enemy.x + bot.strafe * 2.2, z: enemy.z };
    }
    if (Math.hypot(this.squadPoint.x - bot.x, this.squadPoint.z - bot.z) < 5) {
      const next = this.nearestEnemyBase(bot.x, bot.z, bot.faction);
      if (next) this.squadPoint = next;
    }
    return { x: this.squadPoint.x + Math.cos(a) * 1.5, z: this.squadPoint.z + Math.sin(a) * 1.5 };
  }

  private updateSquad(): void {
    if (!this.squadIds.size) return;
    for (const id of [...this.squadIds]) {
      const bot = this.bots.find((b) => b.id === id);
      if (!bot || !bot.alive) this.squadIds.delete(id);
    }
    if (!this.squadIds.size) this.squadOrder = null;
  }

  /** Touch aim assist: how strongly to slow and pull toward an enemy near the crosshair. */
  private aimAssist(): { weight: number; yawErr: number; pitchErr: number } | null {
    const p = this.player;
    const eyeY = p.y + (this.crouch ? 1.15 : 1.62);
    let best: { weight: number; yawErr: number; pitchErr: number; foe: Actor } | null = null;
    for (const o of this.living()) {
      if (o.faction === p.faction) continue;
      const dx = o.x - p.x;
      const dz = o.z - p.z;
      const h = Math.hypot(dx, dz);
      if (h < 1.5 || h > 55) continue;
      const rawYaw = Math.atan2(dx, dz) - this.yaw;
      const yawErr = Math.atan2(Math.sin(rawYaw), Math.cos(rawYaw));
      const pitchErr = Math.atan2(o.y + (o.crouch ? 0.8 : 1.2) - eyeY, h) - this.pitch;
      const cone = ASSIST_CONE + 0.9 / h;
      const err = Math.hypot(yawErr, pitchErr);
      if (err > cone) continue;
      const t = 1 - err / cone;
      const weight = t * t * (3 - 2 * t);
      if (!best || weight > best.weight) best = { weight, yawErr, pitchErr, foe: o };
    }
    if (!best || !this.hasLos(p, best.foe)) return null;
    return best;
  }

  private footsteps(dt: number, moving: boolean): void {
    if (!moving || !this.grounded || this.ladder || this.mantle || this.mannedTurret) {
      this.stepClock = 0;
      return;
    }
    this.stepClock += dt;
    const gap = this.sprinting ? 0.27 : this.crouch ? 0.6 : 0.42;
    if (this.stepClock >= gap) {
      this.stepClock = 0;
      this.audio.footstep(this.sprinting, this.crouch, this.surfaceAt());
    }
  }

  /** Footstep surface from map and position: steel decks, dirt/grass off the roads, concrete otherwise. */
  private surfaceAt(): "concrete" | "metal" | "dirt" {
    const { x, y, z } = this.player;
    switch (this.mapId) {
      case "docks":
        return y > 3 ? "metal" : "concrete";
      case "railyard":
        // Train-car roofs and signal towers are steel; the open yard is gravel.
        if (y > 1.5) return "metal";
        return Math.abs(z) < 44 && Math.abs(x) < 52 ? "dirt" : "concrete";
      case "bridges":
        return y > 1.5 || Math.abs(z) < 12 ? "concrete" : "dirt";
      case "mainstreet":
        return y > 3 ? "metal" : "concrete";
      default: {
        // Residential: grass on the block interiors, away from the 16-wide streets on the 32 grid.
        const off = (v: number) => Math.abs(((v + 16) % 32 + 32) % 32 - 16);
        return y < 1 && off(x) > 10.5 && off(z) > 10.5 ? "dirt" : "concrete";
      }
    }
  }

  private protect(actor: Actor): void {
    actor.protectUntil = this.time + SPAWN_PROTECT;
  }

  private updateProtection(): void {
    for (const a of [this.player, this.commander, ...this.extraCommanders]) {
      if (!a?.bubble) continue;
      const on = a.alive && a.protectUntil > this.time && !(a === this.player && this.firstPerson);
      a.bubble.visible = on;
      if (on) {
        const left = a.protectUntil - this.time;
        const mat = a.bubble.material as THREE.MeshBasicMaterial;
        mat.opacity = (0.16 + 0.1 * Math.sin(this.time * 14)) * Math.min(1, left * 2);
      }
    }
  }

  private shakeFrom(x: number, y: number, z: number, radius: number): void {
    const d = Math.hypot(this.player.x - x, this.player.y + 1.2 - y, this.player.z - z);
    const amp = Math.max(0, 1 - d / 42) * Math.min(1.3, 0.45 + radius * 0.14);
    this.shake = Math.min(1.4, Math.max(this.shake, amp));
  }

  /** Hook for incoming indirect fire (e.g. mortars): whistle fades in with proximity, lasting `eta` seconds. */
  incomingShell(x: number, z: number, eta: number): void {
    if (!this.player) return;
    const d = Math.hypot(this.player.x - x, this.player.z - z);
    this.audio.mortarWhistle(eta, Math.max(0.25, 1 - d / 90));
  }

  private kill(target: Actor, fromPlayer: boolean): void {
    const feedKiller = target.lastHitBy ? this.actorById(target.lastHitBy) : null;
    this.pushFeed(feedKiller, target, this.pendingBlow?.weapon ?? feedKiller?.weapon ?? "impact", this.headshotFlag);
    if (target.kind === "player") {
      this.closeChute();
      this.releaseSquad();
      this.endMinigun();
      this.loseStreak();
      this.ads = false;
    } else if (fromPlayer || target.lastHitByPlayer) {
      this.audio.killConfirm();
      if (target.kind === "commander" && !this.spectator()) this.addStreak();
    }
    target.alive = false;
    target.hp = 0;
    this.aiTravel.cancel(target.id);
    this.aiChutes.delete(target.id);
    this.aiKitChecked.delete(target.id);
    // The corpse stays up for the death fall; animateSoldiers hides it afterwards.
    if (target.turretId) this.vacateTurret(target);
    (target as Actor & { diedAt?: number }).diedAt = this.time;
    this.recordKill(target);
    if (this.spectator() && target.kind === "commander") {
      const victim = target.faction === "blue" ? this.duel.blue : this.duel.red;
      const killerSide = target.faction === "blue" ? this.duel.red : this.duel.blue;
      victim.deaths += 1;
      killerSide.kills += 1;
      target.deaths += 1;
      const killer = [...this.commanders(), ...this.bots].find((c) => c.id === target.lastHitBy) ?? null;
      if (killer) killer.kills += 1;
      if (this.revives) {
        if (target.faction === "blue") this.playerRespawn = COMMANDER_RESPAWN;
        else this.commanderRespawn = COMMANDER_RESPAWN;
      }
      const killerName = killer?.label || (target.lastHitFaction === "blue" ? "Blue" : target.lastHitFaction === "red" ? "Red" : target.faction === "blue" ? "Red" : "Blue");
      const victimName = target.label || (target.faction === "blue" ? "Blue" : "Red");
      const weapon = this.pendingBlow?.weapon ?? killer?.weapon ?? "carbine";
      const damage = this.pendingBlow?.damage ?? 0;
      this.lastBlow = {
        killer: target.lastHitFaction ?? (target.faction === "blue" ? "red" : "blue"),
        victim: victimName.toLowerCase(),
        weapon,
        damage,
        x: target.x,
        z: target.z,
      };
      this.log(
        "kill",
        `${killerName} eliminated ${victimName} with ${weapon} for ${damage.toFixed(1)} damage near ${target.x.toFixed(1)},${target.z.toFixed(1)}.`,
      );
      this.announce(`${victimName} eliminated.`);
      if (this.aiDuel) {
        this.duelEndReason = "first-death";
        this.finish(target.faction === "red");
      }
    } else if (target.kind === "player") {
      this.playerRespawn = PLAYER_RESPAWN;
      this.spawnChoice = this.defaultSpawnId("blue");
      this.spawnPickerKey = "";
      // Fall deaths have no killer, so the Kill Cam is skipped and the respawn screen comes straight up.
      if (this.pendingBlow?.weapon === "fall") this.killCam = null;
      else this.beginKillCam();
      this.announce(this.pendingBlow?.weapon === "fall" ? "You fell to your death. Choose a friendly base." : "You were eliminated. Choose a friendly base.");
    } else if (target.kind === "commander") {
      this.commanderRespawn = COMMANDER_RESPAWN;
      if (fromPlayer || target.lastHitByPlayer) {
        this.stats.commanderKills += 1;
        this.award(COIN_COMMANDER_KILL, "Commander down", "kills");
      }
      this.announce("Enemy commander eliminated.");
    } else {
      this.log(
        "kill",
        `${target.faction === "blue" ? "Blue" : "Red"} bot down at ${target.x.toFixed(1)},${target.z.toFixed(1)}${target.homeBase ? ` (${target.homeBase})` : ""}.`,
      );
      if (fromPlayer || target.lastHitByPlayer) {
        this.stats.botKills += 1;
        // Bot kills pay 1 coin each, up to BOT_KILL_COIN_CAP in total.
        if (this.stats.botKills <= BOT_KILL_COIN_CAP) this.award(COIN_BOT_KILL, "Eliminated", "kills");
      }
    }
  }

  /** Lethal landing after a free fall of two stories or more. No killer, no Kill Cam, ignores spawn protection. */
  private fallKill(target: Actor): void {
    if (!target.alive) return;
    target.hp = 0;
    target.shield = 0;
    target.lastHitBy = 0;
    target.lastHitFaction = null;
    target.lastHitByPlayer = false;
    this.pendingBlow = { weapon: "fall", damage: target.maxHp };
    this.kill(target, false);
    this.pendingBlow = null;
    this.log("fall", `${this.actorName(target)} died from a fall near ${target.x.toFixed(1)},${target.z.toFixed(1)}.`);
  }

  private recordKill(target: Actor): void {
    const killer = target.lastHitFaction;
    if (target.kind === "bot") {
      if (killer && killer !== target.faction) this.score[killer].botKills += 1;
      return;
    }
    this.score[target.faction].commanderDeaths += 1;
    if (killer && killer !== target.faction) this.score[killer].commanderKills += 1;
  }

  private respawnPlayer(): void {
    const ai = this.aiDuel || this.aiMatch;
    const base = ai ? this.chooseAiSpawn("blue") : this.resolveSpawnBase("blue", this.spawnChoice);
    this.player.alive = true;
    this.player.hp = this.player.maxHp;
    this.player.shield = ai ? 40 : this.save.upgrades.shield * 10;
    this.player.x = base.def.x;
    this.player.z = base.def.z;
    this.player.y = this.city.groundHeight(base.def.x, base.def.z);
    this.player.weapon = ai ? "carbine" : this.player.weapon;
    this.player.model.root.visible = true;
    this.player.lastHitByPlayer = false;
    this.player.turretId = null;
    this.player.crouch = false;
    this.crouch = false;
    this.refreshCrouchButton();
    this.player.combat = "";
    this.player.threatId = 0;
    this.player.reload = 0;
    this.player.mag = WEAPONS[this.player.weapon].mag;
    this.player.nades = COMMANDER_NADES;
    this.player.nadeReadyAt = 0;
    this.player.evadeUntil = 0;
    this.vy = 0;
    this.grounded = true;
    this.ladder = null;
    this.mantle = null;
    this.grantSpawnChute();
    this.exitTurret();
    this.spawnChoice = null;
    this.spawnPickerKey = "";
    this.killCam = null;
    this.clearReplayFx();
    if (ai) {
      this.player.weapon = "carbine";
      this.duel.blue.respawns += 1;
    } else {
      this.grenadeCount = 1;
      const primary = WEAPONS[this.save.loadout];
      this.weapons = [
        { id: primary.id, mag: primary.mag, reserve: primary.reserve },
        { id: "sidearm", mag: WEAPONS.sidearm.mag, reserve: WEAPONS.sidearm.reserve },
      ];
      this.slot = 0;
    }
    this.place(this.player);
    this.protect(this.player);
    this.log("respawn", `${ai ? "Blue commander" : "You"} redeployed at ${base.def.name}${base.contested ? " (contested)" : ""}.`);
    if (!ai) this.announce(`Redeployed at ${base.def.name}.`);
  }

  private respawnCommander(): void {
    const base = this.chooseAiSpawn("red");
    this.commander.alive = true;
    this.commander.hp = this.commander.maxHp;
    this.commander.shield = 40;
    this.commander.x = base.def.x;
    this.commander.z = base.def.z;
    this.commander.y = this.city.groundHeight(base.def.x, base.def.z);
    this.commander.model.root.visible = true;
    this.commander.lastHitByPlayer = false;
    this.commander.turretId = null;
    this.commander.crouch = false;
    this.commander.combat = "";
    this.commander.threatId = 0;
    this.commander.reload = 0;
    this.commander.weapon = "carbine";
    this.commander.mag = WEAPONS.carbine.mag;
    this.commander.nades = COMMANDER_NADES;
    this.commander.nadeReadyAt = 0;
    this.commander.evadeUntil = 0;
    this.place(this.commander);
    this.protect(this.commander);
    if (this.aiDuel || this.aiMatch) this.duel.red.respawns += 1;
    this.log("respawn", `Red commander redeployed at ${base.def.name}${base.contested ? " (contested)" : ""}.`);
  }

  private friendlyBases(faction: "blue" | "red"): BaseState[] {
    return this.bases.filter((base) => base.owner === faction);
  }

  private defaultSpawnId(faction: "blue" | "red"): string | null {
    const owned = this.friendlyBases(faction);
    return owned.find((base) => base.def.home === faction)?.def.id ?? owned[0]?.def.id ?? null;
  }

  private resolveSpawnBase(faction: "blue" | "red", preferred: string | null): BaseState {
    const owned = this.friendlyBases(faction);
    const chosen = owned.find((base) => base.def.id === preferred);
    if (chosen) return chosen;
    const home = owned.find((base) => base.def.home === faction);
    if (home) return home;
    if (owned[0]) return owned[0];
    return this.bases.find((base) => base.def.home === faction) ?? this.bases[0];
  }

  private chooseAiSpawn(faction: "blue" | "red"): BaseState {
    const owned = this.friendlyBases(faction);
    const pressured = owned.filter((base) => base.contested || this.baseHasEnemy(base, faction));
    if (pressured.length) {
      pressured.sort((a, b) => Number(b.contested) - Number(a.contested) || Math.hypot(a.def.x, a.def.z) - Math.hypot(b.def.x, b.def.z));
      return pressured[0];
    }
    if (owned.length) {
      const forward = [...owned].sort((a, b) => (faction === "blue" ? b.def.z - a.def.z : a.def.z - b.def.z));
      return forward[0];
    }
    return this.resolveSpawnBase(faction, null);
  }

  private baseHasEnemy(base: BaseState, faction: "blue" | "red"): boolean {
    return this.living().some((unit) => unit.faction !== faction && this.insideBaseZone(unit.x, unit.z, base));
  }

  chooseSpawn(baseId: string): boolean {
    if (this.player.alive || this.spectator()) return false;
    const base = this.friendlyBases("blue").find((item) => item.def.id === baseId);
    if (!base) return false;
    this.spawnChoice = base.def.id;
    this.spawnPickerKey = "";
    return true;
  }

  hurtPlayer(amount: number): void {
    this.damage(this.player, amount, false);
  }

  hurtUnit(id: number, amount: number): void {
    const unit = [this.player, this.commander, ...this.extraCommanders, ...this.bots].find((actor) => actor.id === id);
    if (unit?.alive) this.damage(unit, amount, true);
  }

  holdFire(on: boolean): void {
    this.fireHeld = on;
    this.mouseDown = on;
  }

  watchHold(): boolean {
    const bot = this.bots.find((item) => item.alive && item.holding);
    if (!bot) return false;
    this.fightFocus = { x: bot.x, z: bot.z };
    return true;
  }

  private keepSpawnChoice(): void {
    const owned = this.friendlyBases("blue");
    if (this.spawnChoice && owned.some((base) => base.def.id === this.spawnChoice)) return;
    this.spawnChoice = this.defaultSpawnId("blue");
    this.spawnPickerKey = "";
  }

  private chooseMatchGoal(me: Actor): void {
    if (me.hp < 55) {
      const kits = this.pickups.filter((p) => p.ready && (p.def.kind === "medkit" || p.def.kind === "shield") && !(p.def.y && p.def.y > 1.2));
      kits.sort((a, b) => Math.hypot(a.def.x - me.x, a.def.z - me.z) - Math.hypot(b.def.x - me.x, b.def.z - me.z));
      if (kits[0] && Math.hypot(kits[0].def.x - me.x, kits[0].def.z - me.z) < 22) {
        me.goalX = kits[0].def.x;
        me.goalZ = kits[0].def.z;
        return;
      }
    }
    const threatened = this.friendlyBases(me.faction).find((base) => base.contested || this.baseHasEnemy(base, me.faction));
    const standing = this.bases.find((base) => base.owner !== me.faction && !base.locked && Math.hypot(me.x - base.def.x, me.z - base.def.z) <= base.def.radius);
    if (standing && !threatened) {
      me.goalX = standing.def.x;
      me.goalZ = standing.def.z;
      return;
    }
    if (threatened) {
      me.goalX = threatened.def.x;
      me.goalZ = threatened.def.z;
      return;
    }
    const held = this.bases.filter((base) => base.owner !== me.faction && !base.locked && this.bots.some((bot) => bot.alive && bot.faction === me.faction && bot.holding && bot.holdBase === base.def.id));
    held.sort((a, b) => Math.hypot(a.def.x - me.x, a.def.z - me.z) - Math.hypot(b.def.x - me.x, b.def.z - me.z));
    const options = this.bases.filter((base) => base.owner !== me.faction && !base.locked);
    options.sort((a, b) => Math.hypot(a.def.x - me.x, a.def.z - me.z) - Math.hypot(b.def.x - me.x, b.def.z - me.z));
    const pick = held[0] ?? options[0];
    if (pick) {
      me.goalX = pick.def.x;
      me.goalZ = pick.def.z;
    }
    if (me.nades < 2 && me.hp > 70) {
      const crate = this.nearestNadeCrate(me, 18);
      if (crate) {
        me.goalX = crate.def.x;
        me.goalZ = crate.def.z;
      }
    }
  }

  private nearestFoe(me: Actor): Actor | null {
    let best: Actor | null = null;
    let bestD = Infinity;
    for (const other of this.living()) {
      if (other.faction === me.faction) continue;
      const d = Math.hypot(other.x - me.x, other.z - me.z);
      if (d < bestD) {
        bestD = d;
        best = other;
      }
    }
    return best;
  }

  private updateAiCommander(me: Actor, foe: Actor | null, dt: number): void {
    if (!me.alive) {
      if (!this.revives) return;
      if ((this.aiDuel || this.aiMatch) && me.faction === "blue") {
        this.playerRespawn -= dt;
        if (this.playerRespawn <= 0) this.respawnPlayer();
      } else if (!this.ai3v3 && me.id === this.commander.id) {
        this.commanderRespawn -= dt;
        if (this.commanderRespawn <= 0) this.respawnCommander();
      }
      return;
    }
    me.cooldown = Math.max(0, me.cooldown - dt);
    if (me.reload > 0) {
      me.reload -= dt;
      if (me.reload <= 0) me.mag = WEAPONS[me.weapon].mag;
    }
    me.think -= dt;
    me.nadeThink -= dt;
    if (me.think <= 0) {
      me.think = 0.45;
      this.chooseAiGoal(me, foe);
    }
    if (this.driveNadeEvade(me, dt, true)) {
      this.aiPickup(me);
      return;
    }
    if (me.turretId && this.updateAiTurretDuty(me, dt)) return;
    if (this.defendThreatenedBase(me)) this.clearCombat(me);
    if (this.commanderTurretBase(me) && this.updateAiTurretDuty(me, dt)) return;
    const threat = this.defendThreatenedBase(me) ? null : this.scanThreat(me) ?? (foe?.alive && this.hasLos(me, foe) && Math.hypot(foe.x - me.x, foe.z - me.z) < 26 ? foe : null);
    if (threat && this.fightFromCover(me, threat, dt, true)) {
      this.tryAiGrenade(me);
      this.aiPickup(me);
      return;
    }
    if (this.updateAiTurretDuty(me, dt)) return;
    this.steerCommander(me, dt);
    this.unstickBot(me);
    if (foe?.alive && this.hasLos(me, foe)) {
      me.yaw = Math.atan2(foe.x - me.x, foe.z - me.z);
      if (Math.hypot(foe.x - me.x, foe.z - me.z) < WEAPONS[me.weapon].range) this.tryFire(me, me.weapon, false);
    } else if (foe?.alive && Math.hypot(foe.x - me.x, foe.z - me.z) < 28) {
      this.flankHidden(me, foe);
    }
    this.tryAiGrenade(me);
    this.aiPickup(me);
  }

  private chooseAiGoal(me: Actor, foe: Actor | null): void {
    if (this.aiMatch) {
      this.chooseMatchGoal(me);
      return;
    }
    const homeZ = me.faction === "blue" ? -48 : 48;
    const foes = this.commanders().filter((c) => c.alive && c.faction !== me.faction);
    const allies = this.commanders().filter((c) => c.alive && c.faction === me.faction);
    const endgame = foes.length === 1 && allies.length === 1;
    const lull = this.lastFightLog > 0 && this.time - this.lastFightLog > 10 && me.hp >= 45;
    if (foe?.alive && (endgame || lull)) {
      me.goalX = foe.x;
      me.goalZ = foe.z;
      return;
    }
    if (me.hp < 50) {
      const kits = this.pickups.filter((p) => p.ready && (p.def.kind === "medkit" || p.def.kind === "shield") && !(p.def.y && p.def.y > 1.2));
      kits.sort((a, b) => Math.hypot(a.def.x - me.x, a.def.z - me.z) - Math.hypot(b.def.x - me.x, b.def.z - me.z));
      const kit = kits[0];
      if (kit) {
        me.goalX = kit.def.x;
        me.goalZ = kit.def.z;
        return;
      }
      me.goalX = 0;
      me.goalZ = homeZ;
      return;
    }
    const threatened = this.bases.find(
      (b) => b.owner === me.faction && foe?.alive && Math.hypot(foe.x - b.def.x, foe.z - b.def.z) < b.def.radius + 2,
    );
    if (threatened) {
      me.goalX = threatened.def.x;
      me.goalZ = threatened.def.z;
      return;
    }
    const mates = this.commanders().filter((c) => c.faction === me.faction);
    const slot = Math.max(0, mates.findIndex((c) => c.id === me.id));
    const options = this.bases.filter((b) => b.owner !== me.faction && !b.locked);
    options.sort((a, b) => Math.hypot(a.def.x - me.x, a.def.z - me.z) - Math.hypot(b.def.x - me.x, b.def.z - me.z));
    const pick = options[Math.min(slot, Math.max(0, options.length - 1))] ?? options[0];
    if (pick) {
      me.goalX = pick.def.x;
      me.goalZ = pick.def.z;
    }
    const guns = this.pickups.filter(
      (p) =>
        p.ready &&
        p.def.kind !== "medkit" &&
        p.def.kind !== "shield" &&
        p.def.kind !== "grenade" &&
        !(p.def.y && p.def.y > 1.2) &&
        Math.hypot(p.def.x - me.x, p.def.z - me.z) < (me.weapon === "carbine" ? 18 : 8),
    );
    guns.sort((a, b) => Math.hypot(a.def.x - me.x, a.def.z - me.z) - Math.hypot(b.def.x - me.x, b.def.z - me.z));
    const gun = guns.find((candidate) => {
      const mine = Math.hypot(candidate.def.x - me.x, candidate.def.z - me.z);
      return !mates.some((ally) => ally.alive && ally.id !== me.id && Math.hypot(candidate.def.x - ally.x, candidate.def.z - ally.z) + 0.4 < mine);
    });
    if (gun && me.hp > 80) {
      me.goalX = gun.def.x;
      me.goalZ = gun.def.z;
    }
    if (me.nades < 2) {
      const crate = this.nearestNadeCrate(me, 16);
      if (crate && me.hp > 70) {
        me.goalX = crate.def.x;
        me.goalZ = crate.def.z;
      }
    }
  }

  private aiPickup(me: Actor): void {
    for (const pickup of this.pickups) {
      if (!pickup.ready) continue;
      if (pickup.def.y && pickup.def.y > 1.2) continue;
      if (Math.hypot(pickup.def.x - me.x, pickup.def.z - me.z) > 1.3) continue;
      pickup.ready = false;
      pickup.timer = pickup.def.kind === "medkit" || pickup.def.kind === "shield" ? 16 : 24;
      pickup.mesh.visible = false;
      const side = me.faction === "blue" ? this.duel.blue : this.duel.red;
      const where = `${pickup.def.kind} at ${pickup.def.x.toFixed(0)},${pickup.def.z.toFixed(0)}`;
      if (pickup.def.kind === "medkit") {
        me.hp = Math.min(me.maxHp, me.hp + 40);
        side.supplies.push(where);
      } else if (pickup.def.kind === "shield") {
        me.shield = Math.min(70, me.shield + 35);
        side.supplies.push(where);
      } else if (pickup.def.kind === "grenade") {
        me.nades = Math.min(NADE_CAP, me.nades + 2);
        side.supplies.push(where);
      } else {
        me.weapon = pickup.def.kind;
        me.mag = WEAPONS[pickup.def.kind].mag;
        if (!me.weaponsUsed.includes(pickup.def.kind)) me.weaponsUsed.push(pickup.def.kind);
        side.weapons.push(`${me.label} ${where}`);
      }
      this.log("pickup", `${me.label} grabbed ${where}.`);
    }
  }

  private sampleDuel(): void {
    for (const me of this.commanders()) {
      if (!me?.alive) continue;
      const side = me.faction === "blue" ? this.duel.blue : this.duel.red;
      side.maxY = Math.max(side.maxY, me.y);
      if (this.city.cover.some((c) => Math.hypot(c.x - me.x, c.z - me.z) < 2.2) || me.combat === "hold" || me.combat === "peek") side.coverMoments += 1;
      const sample = this.stuckSample.get(me.id) ?? { x: me.x, z: me.z, t: 0 };
      if (this.time - sample.t >= 6) {
        const moved = Math.hypot(me.x - sample.x, me.z - sample.z);
        const onBase = this.bases.some((b) => Math.hypot(me.x - b.def.x, me.z - b.def.z) <= b.def.radius + 0.4);
        if (sample.t > 0 && moved < 1.6 && !onBase && !me.turretId && !me.combat) {
          const note = `${me.label} stuck near ${me.x.toFixed(1)},${me.z.toFixed(1)} at ${this.time.toFixed(1)}s`;
          if (side.stuckEvents.length < 12) side.stuckEvents.push(note);
          this.log("stuck", note);
        }
        this.stuckSample.set(me.id, { x: me.x, z: me.z, t: this.time });
      } else if (!this.stuckSample.has(me.id)) {
        this.stuckSample.set(me.id, sample);
      }
    }
  }

  private updateCommander(dt: number): void {
    if (!this.commander.alive) {
      this.commanderRespawn -= dt;
      if (this.commanderRespawn <= 0) this.respawnCommander();
      return;
    }
    this.commander.cooldown = Math.max(0, this.commander.cooldown - dt);
    if (this.commander.reload > 0) {
      this.commander.reload -= dt;
      if (this.commander.reload <= 0) this.commander.mag = WEAPONS[this.commander.weapon].mag;
    }
    this.commander.think -= dt;
    if (this.commander.think <= 0) {
      this.commander.think = 0.45;
      this.chooseCommanderGoal();
    }
    this.commander.nadeThink -= dt;
    if (this.driveNadeEvade(this.commander, dt, true)) {
      this.commanderPickup();
      return;
    }
    if (this.commander.turretId && this.updateAiTurretDuty(this.commander, dt)) return;
    if (this.defendThreatenedBase(this.commander)) this.clearCombat(this.commander);
    if (this.commanderTurretBase(this.commander) && this.updateAiTurretDuty(this.commander, dt)) return;
    const threat = this.defendThreatenedBase(this.commander) ? null : this.scanThreat(this.commander);
    if (threat && this.fightFromCover(this.commander, threat, dt, true)) {
      this.tryAiGrenade(this.commander);
      this.commanderPickup();
      return;
    }
    if (this.updateAiTurretDuty(this.commander, dt)) return;
    this.steerCommander(this.commander, dt);
    this.unstickBot(this.commander);
    const target = this.bestTarget(this.commander);
    if (target && this.hasLos(this.commander, target)) {
      this.commander.yaw = Math.atan2(target.x - this.commander.x, target.z - this.commander.z);
      if (Math.hypot(target.x - this.commander.x, target.z - this.commander.z) < WEAPONS[this.commander.weapon].range) {
        this.tryFire(this.commander, this.commander.weapon, false);
      }
    } else if (target && Math.hypot(target.x - this.commander.x, target.z - this.commander.z) < 28) {
      this.flankHidden(this.commander, target);
    }
    this.tryAiGrenade(this.commander);
    this.commanderPickup();
  }

  private chooseCommanderGoal(): void {
    const me = this.commander;
    if (me.hp < 50) {
      const kit = this.pickups.find((p) => p.ready && (p.def.kind === "medkit" || p.def.kind === "shield"));
      if (kit) {
        me.goalX = kit.def.x;
        me.goalZ = kit.def.z;
        return;
      }
      me.goalX = 0;
      me.goalZ = 48;
      return;
    }
    const threatened = this.bases.find((b) => b.owner === "red" && Math.hypot(this.player.x - b.def.x, this.player.z - b.def.z) < b.def.radius + 2 && this.player.alive);
    if (threatened) {
      me.goalX = threatened.def.x;
      me.goalZ = threatened.def.z;
      return;
    }
    if (this.teamwork(me) > 0 && me.hp >= 60) {
      const rally = this.rallyBase(me, 60);
      if (rally) {
        const g = this.rallyGoal(me, rally);
        me.goalX = g.x;
        me.goalZ = g.z;
        return;
      }
    }
    const options = this.bases.filter((b) => b.owner !== "red" && !b.locked);
    options.sort((a, b) => Math.hypot(a.def.x - me.x, a.def.z - me.z) - Math.hypot(b.def.x - me.x, b.def.z - me.z));
    const pick = options[0];
    if (pick) {
      me.goalX = pick.def.x;
      me.goalZ = pick.def.z;
    }
    const gun = this.pickups.find(
      (p) =>
        p.ready &&
        p.def.kind !== "medkit" &&
        p.def.kind !== "shield" &&
        p.def.kind !== "grenade" &&
        Math.hypot(p.def.x - me.x, p.def.z - me.z) < (me.weapon === "carbine" ? 16 : 7),
    );
    if (gun && me.hp > 80) {
      me.goalX = gun.def.x;
      me.goalZ = gun.def.z;
    }
    if (me.nades < 2) {
      const crate = this.nearestNadeCrate(me, 16);
      if (crate && me.hp > 70) {
        me.goalX = crate.def.x;
        me.goalZ = crate.def.z;
      }
    }
  }

  private commanderPickup(): void {
    for (const pickup of this.pickups) {
      if (!pickup.ready) continue;
      if (pickup.def.y && pickup.def.y > 1.2) continue;
      if (Math.hypot(pickup.def.x - this.commander.x, pickup.def.z - this.commander.z) > 1.3) continue;
      pickup.ready = false;
      pickup.timer = pickup.def.kind === "medkit" || pickup.def.kind === "shield" ? 16 : 24;
      pickup.mesh.visible = false;
      if (pickup.def.kind === "medkit") this.commander.hp = Math.min(this.commander.maxHp, this.commander.hp + 40);
      else if (pickup.def.kind === "shield") this.commander.shield = Math.min(70, this.commander.shield + 35);
      else if (pickup.def.kind === "grenade") this.commander.nades = Math.min(NADE_CAP, this.commander.nades + 2);
      else if (pickup.def.kind === "rocket" || pickup.def.kind === "lmg" || pickup.def.kind === "sniper" || pickup.def.kind === "shotgun") {
        this.commander.weapon = pickup.def.kind;
        this.commander.mag = WEAPONS[pickup.def.kind].mag;
      }
    }
  }

  private scanThreat(actor: Actor): Actor | null {
    let best: Actor | null = null;
    const reach = this.time - actor.lastHurtAt < 2.2 ? 36 : 26;
    let bestD = reach;
    for (const other of this.living()) {
      if (other.faction === actor.faction) continue;
      const raw = Math.hypot(other.x - actor.x, other.z - actor.z);
      // Focus fire: targets already engaged by teammates look closer, so squads converge on one enemy.
      const d = raw - (this.teamwork(actor) > 0 ? Math.min(6, (this.focusCount.get(other.id) ?? 0) * 2.5) : 0);
      if (d >= bestD || raw > WEAPONS[actor.weapon].range + 4) continue;
      if (!this.hasLos(actor, other)) continue;
      bestD = d;
      best = other;
    }
    if (best) {
      actor.contactUntil = this.time + 2.6;
      return best;
    }
    if (this.time - actor.lastHurtAt < 2.4) {
      const attacker = this.living().find((other) => other.id === actor.lastHitBy && other.faction !== actor.faction);
      if (attacker) {
        actor.contactUntil = this.time + 2.2;
        return attacker;
      }
      const near = this.bestTarget(actor);
      if (near && Math.hypot(near.x - actor.x, near.z - actor.z) < 28) {
        actor.contactUntil = this.time + 1.8;
        return near;
      }
    }
    if (actor.combat && this.time < actor.contactUntil) {
      const held = this.living().find((other) => other.id === actor.threatId);
      if (held) return held;
    }
    return null;
  }

  private standClear(x: number, z: number, y: number, radius: number): boolean {
    const resolved = resolveCircle(x, z, radius, this.city.colliders, y, 1.7);
    return Math.hypot(resolved.x - x, resolved.z - z) < 0.16;
  }

  private pickCover(actor: Actor, threat: Actor): { x: number; z: number } | null {
    const spots: Array<{ x: number; z: number }> = [];
    for (const point of this.city.cover) {
      if (Math.hypot(point.x - actor.x, point.z - actor.z) < 16) spots.push(point);
    }
    for (const vehicle of this.city.vehicles) {
      if (Math.hypot(vehicle.x - actor.x, vehicle.z - actor.z) > 16) continue;
      const side = vehicle.alongZ ? vehicle.halfW + 1.25 : vehicle.halfL + 1.25;
      const end = vehicle.alongZ ? vehicle.halfL + 1.15 : vehicle.halfW + 1.15;
      spots.push(
        { x: vehicle.x + side, z: vehicle.z },
        { x: vehicle.x - side, z: vehicle.z },
        { x: vehicle.x, z: vehicle.z + end },
        { x: vehicle.x, z: vehicle.z - end },
      );
    }
    let best: { x: number; z: number } | null = null;
    let bestScore = Infinity;
    for (const spot of spots) {
      const dist = Math.hypot(spot.x - actor.x, spot.z - actor.z);
      if (dist > 15.5) continue;
      if (!this.standClear(spot.x, spot.z, actor.y, actor.radius)) continue;
      const hidden = segmentBlocked(threat.x, threat.y + 1.25, threat.z, spot.x, actor.y + 0.86, spot.z, this.city.colliders);
      if (!hidden) continue;
      const toward = Math.hypot(threat.x - spot.x, threat.z - spot.z);
      const score = dist * 1.15 + toward * 0.08;
      if (score < bestScore) {
        bestScore = score;
        best = spot;
      }
    }
    return best;
  }

  private pickPeek(actor: Actor, threat: Actor, coverX: number, coverZ: number): { x: number; z: number } {
    const dx = threat.x - coverX;
    const dz = threat.z - coverZ;
    const len = Math.hypot(dx, dz) || 1;
    const px = -dz / len;
    const pz = dx / len;
    const options = [
      { x: coverX + px * 1.45, z: coverZ + pz * 1.45 },
      { x: coverX - px * 1.45, z: coverZ - pz * 1.45 },
      { x: coverX + (dx / len) * 1.15 + px * 0.7, z: coverZ + (dz / len) * 1.15 + pz * 0.7 },
      { x: coverX + (dx / len) * 1.15 - px * 0.7, z: coverZ + (dz / len) * 1.15 - pz * 0.7 },
    ];
    for (const option of options) {
      if (!this.standClear(option.x, option.z, actor.y, actor.radius)) continue;
      if (!segmentBlocked(option.x, actor.y + 1.28, option.z, threat.x, threat.y + 1.15, threat.z, this.city.colliders)) return option;
    }
    for (const option of options) {
      if (this.standClear(option.x, option.z, actor.y, actor.radius)) return option;
    }
    return { x: coverX, z: coverZ };
  }

  private fightFromCover(actor: Actor, threat: Actor, dt: number, commander: boolean): boolean {
    if (!threat.alive) {
      this.clearCombat(actor);
      return false;
    }
    const dist = Math.hypot(threat.x - actor.x, threat.z - actor.z);
    const crouched = actor.crouch;
    actor.crouch = false;
    const standingLos = this.hasLos(actor, threat);
    actor.crouch = crouched;
    const visible = crouched ? this.hasLos(actor, threat) : standingLos;
    if (standingLos || this.time - actor.lastHurtAt < 1.6) actor.contactUntil = this.time + 2.4;
    if (!visible && this.time > actor.contactUntil) {
      this.clearCombat(actor);
      return false;
    }
    if (this.time < actor.resumeUntil && this.time - actor.lastHurtAt > 1.4) return false;
    if (actor.combat && this.time - actor.combatSince > 6.5 && this.time - actor.lastHurtAt > 2.2 && dist > 12) {
      actor.resumeUntil = this.time + 4.5;
      this.clearCombat(actor);
      return false;
    }
    if (actor.threatId !== threat.id || !actor.combat) {
      const cover = Math.random() < this.diffFor(actor).coverChance ? this.pickCover(actor, threat) : null;
      actor.threatId = threat.id;
      if (cover) {
        actor.coverX = cover.x;
        actor.coverZ = cover.z;
        const peek = this.pickPeek(actor, threat, cover.x, cover.z);
        actor.peekX = peek.x;
        actor.peekZ = peek.z;
        actor.combat = Math.hypot(cover.x - actor.x, cover.z - actor.z) < 1.15 ? "hold" : "seek";
        actor.combatSince = this.time;
      } else {
        actor.coverX = actor.x;
        actor.coverZ = actor.z;
        actor.peekX = actor.x + actor.strafe * 1.4;
        actor.peekZ = actor.z;
        actor.combat = "peek";
        actor.combatSince = this.time;
      }
      actor.phaseUntil = this.time + 0.55;
      this.nav.delete(actor.id);
    }

    const reloading = actor.reload > 0;
    const heavy = actor.hp < actor.maxHp * 0.55 || this.time - actor.lastHurtAt < 1.1;
    if (actor.combat === "seek") {
      actor.crouch = heavy || reloading;
      this.driveCombat(actor, actor.coverX, actor.coverZ, dt, commander);
      if (Math.hypot(actor.coverX - actor.x, actor.coverZ - actor.z) < 1.2) {
        actor.combat = "hold";
        actor.phaseUntil = this.time + (reloading ? 0.7 : 0.42);
      }
    } else if (actor.combat === "hold") {
      actor.crouch = reloading || heavy || !visible;
      this.driveCombat(actor, actor.coverX, actor.coverZ, dt, commander);
      if (this.time >= actor.phaseUntil && !reloading) {
        const peek = this.pickPeek(actor, threat, actor.coverX, actor.coverZ);
        actor.peekX = peek.x;
        actor.peekZ = peek.z;
        actor.combat = "peek";
        actor.phaseUntil = this.time + 1.05;
        this.nav.delete(actor.id);
      }
    } else {
      actor.crouch = false;
      this.driveCombat(actor, actor.peekX, actor.peekZ, dt, commander);
      if (this.time >= actor.phaseUntil || reloading) {
        actor.combat = "hold";
        actor.phaseUntil = this.time + (reloading ? Math.max(0.45, actor.reload) : 0.48);
        this.nav.delete(actor.id);
      }
    }

    actor.yaw = Math.atan2(threat.x - actor.x, threat.z - actor.z);
    const canShoot = actor.combat === "peek" || (actor.combat === "seek" && visible);
    if (canShoot && visible && !reloading && dist < WEAPONS[actor.weapon].range) this.tryFire(actor, actor.weapon, false);
    const holdX = actor.goalX;
    const holdZ = actor.goalZ;
    actor.goalX = actor.combat === "peek" ? actor.peekX : actor.coverX;
    actor.goalZ = actor.combat === "peek" ? actor.peekZ : actor.coverZ;
    this.unstickBot(actor);
    actor.goalX = holdX;
    actor.goalZ = holdZ;
    this.place(actor);
    return true;
  }

  private driveCombat(actor: Actor, x: number, z: number, dt: number, commander: boolean): void {
    const goalX = actor.goalX;
    const goalZ = actor.goalZ;
    actor.goalX = x;
    actor.goalZ = z;
    if (commander) this.steerCommander(actor, dt);
    else {
      const route = this.commanderRoute(actor);
      actor.goalX = route.x;
      actor.goalZ = route.z;
      this.steer(actor, dt, 1);
    }
    actor.goalX = goalX;
    actor.goalZ = goalZ;
  }

  private clearCombat(actor: Actor): void {
    if (!actor.combat && !actor.crouch) return;
    actor.combat = "";
    actor.crouch = false;
    actor.threatId = 0;
    actor.combatSince = 0;
    this.nav.delete(actor.id);
    this.place(actor);
  }

  private driveNadeEvade(actor: Actor, dt: number, commander: boolean): boolean {
    if (this.time >= actor.evadeUntil) this.considerNadeEvade(actor);
    if (this.time >= actor.evadeUntil) return false;
    actor.crouch = false;
    this.driveCombat(actor, actor.evadeX, actor.evadeZ, dt, commander);
    this.unstickBot(actor);
    this.place(actor);
    return true;
  }

  private considerNadeEvade(actor: Actor): void {
    let threat: GrenadeState | null = null;
    let best = 6.6;
    for (const nade of this.grenadesLive) {
      if (nade.spent || nade.faction === actor.faction) continue;
      const dist = Math.hypot(actor.x - nade.x, actor.z - nade.z);
      if (dist >= best || nade.fuse > 1.55) continue;
      best = dist;
      threat = nade;
    }
    if (!threat) return;
    const dx = actor.x - threat.x;
    const dz = actor.z - threat.z;
    const len = Math.hypot(dx, dz) || 1;
    const options = [
      { x: actor.x + (dx / len) * 3.5, z: actor.z + (dz / len) * 3.5 },
      { x: actor.x + (-dz / len) * 3.3, z: actor.z + (dx / len) * 3.3 },
      { x: actor.x - (-dz / len) * 3.3, z: actor.z - (dx / len) * 3.3 },
    ];
    for (const spot of options) {
      if (!this.standClear(spot.x, spot.z, actor.y, actor.radius)) continue;
      if (Math.hypot(spot.x - threat.x, spot.z - threat.z) < NADE_BLAST + 0.7) continue;
      actor.evadeX = spot.x;
      actor.evadeZ = spot.z;
      actor.evadeUntil = this.time + 0.9;
      this.nav.delete(actor.id);
      return;
    }
  }

  private tryAiGrenade(actor: Actor): boolean {
    if (!actor.alive || actor.turretId || actor.nades <= 0) return false;
    if (this.time < actor.nadeReadyAt || this.time < this.teamNadeReady[actor.faction]) return false;
    if (actor.nadeThink > 0) return false;
    const dp = this.diffFor(actor);
    actor.nadeThink = (0.38 + Math.random() * 0.22) * dp.nadeInterval;
    if (dp.nadeChance < 1 && Math.random() > dp.nadeChance) return false;
    const target = this.pickNadeTarget(actor);
    if (!target) return false;
    const lob = this.solveNadeLob(actor, target.x, target.z);
    if (!lob || !this.nadeLandingSafe(actor, lob.landX, lob.landZ) || !this.nadeLandingSafe(actor, target.x, target.z)) return false;
    actor.nades -= 1;
    actor.nadeReadyAt = this.time + NADE_UNIT_COOLDOWN;
    this.teamNadeReady[actor.faction] = this.time + NADE_TEAM_COOLDOWN;
    actor.yaw = Math.atan2(target.x - actor.x, target.z - actor.z);
    const mesh = makeGrenadeMesh();
    const x = actor.x + Math.sin(actor.yaw) * 0.7;
    const y = actor.y + 1.35;
    const z = actor.z + Math.cos(actor.yaw) * 0.7;
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    this.grenadesLive.push({
      mesh,
      x,
      y,
      z,
      vx: lob.vx,
      vy: lob.vy,
      vz: lob.vz,
      fuse: lob.fuse,
      spent: false,
      ownerId: actor.id,
      faction: actor.faction,
      fromPlayer: false,
    });
    this.nadeThrows += 1;
    if (actor.kind === "bot") this.nadeBotThrows += 1;
    else this.nadeCommanderThrows += 1;
    this.audio.ui();
    this.log(
      "nade",
      `${actor.label} lobbed a grenade at ${target.reason} near ${target.x.toFixed(1)},${target.z.toFixed(1)}.`,
    );
    return true;
  }

  private pickNadeTarget(actor: Actor): { x: number; z: number; reason: string } | null {
    const foes = this.living().filter((other) => other.faction !== actor.faction);
    let cluster: { x: number; z: number; reason: string; count: number } | null = null;
    for (const seed of foes) {
      const seedDist = Math.hypot(seed.x - actor.x, seed.z - actor.z);
      if (seedDist < NADE_MIN_RANGE || seedDist > NADE_MAX_RANGE + 2) continue;
      const group = foes.filter((other) => Math.hypot(other.x - seed.x, other.z - seed.z) <= NADE_BLAST - 0.3);
      if (group.length < 2) continue;
      const x = group.reduce((sum, other) => sum + other.x, 0) / group.length;
      const z = group.reduce((sum, other) => sum + other.z, 0) / group.length;
      const dist = Math.hypot(x - actor.x, z - actor.z);
      if (dist < NADE_MIN_RANGE || dist > NADE_MAX_RANGE) continue;
      if (!cluster || group.length > cluster.count) cluster = { x, z, reason: "cluster", count: group.length };
    }
    if (cluster) return cluster;

    const threat =
      this.living().find((other) => other.id === actor.threatId && other.faction !== actor.faction) ??
      this.scanThreat(actor);
    if (threat) {
      const dist = Math.hypot(threat.x - actor.x, threat.z - actor.z);
      const covered =
        Boolean(threat.turretId) ||
        threat.crouch ||
        threat.combat === "hold" ||
        !this.hasLos(actor, threat);
      if (covered && dist >= NADE_MIN_RANGE && dist <= NADE_MAX_RANGE) {
        return { x: threat.x, z: threat.z, reason: threat.turretId ? "turret" : "cover" };
      }
    }

    for (const turret of this.turrets) {
      if (!turret.manned || turret.disabled > 0) continue;
      const gunner = this.gunnerOf(turret);
      if (!gunner || gunner.faction === actor.faction) continue;
      const dist = Math.hypot(turret.x - actor.x, turret.z - actor.z);
      if (dist >= NADE_MIN_RANGE && dist <= NADE_MAX_RANGE) {
        return { x: turret.x, z: turret.z, reason: "turret" };
      }
    }
    return null;
  }

  private solveNadeLob(
    actor: Actor,
    tx: number,
    tz: number,
  ): { vx: number; vy: number; vz: number; fuse: number; landX: number; landZ: number } | null {
    const x = actor.x;
    const y = actor.y + 1.35;
    const z = actor.z;
    const ty = this.city.groundHeight(tx, tz) + 0.2;
    const fuse = 1.95;
    let best: { vx: number; vy: number; vz: number; fuse: number; landX: number; landZ: number } | null = null;
    let bestErr = Infinity;
    for (const flight of [0.92, 1.12, 1.32, 1.52, 1.72]) {
      const vx = (tx - x) / flight;
      const vz = (tz - z) / flight;
      const vy = (ty - y) / flight + 0.5 * 18 * flight;
      const horiz = Math.hypot(vx, vz);
      if (horiz < 5.5 || horiz > 18.5 || vy < 2.4 || vy > 13.5) continue;
      const land = this.simulateNade(x, y, z, vx, vy, vz, fuse);
      if (land.blockedEarly) continue;
      const err = Math.hypot(land.x - tx, land.z - tz);
      if (err > 3.3 || err >= bestErr) continue;
      bestErr = err;
      best = { vx, vy, vz, fuse, landX: land.x, landZ: land.z };
    }
    return best;
  }

  private simulateNade(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    fuse: number,
  ): { x: number; y: number; z: number; blockedEarly: boolean } {
    const ox = x;
    const oz = z;
    let blockedEarly = false;
    const dt = 1 / 30;
    const body = { x, y, z, vx, vy, vz };
    for (let t = 0; t < fuse; t += dt) {
      const bounced = this.stepGrenade(body, dt);
      if (bounced && t < 0.32 && Math.hypot(body.x - ox, body.z - oz) < 2.6) blockedEarly = true;
    }
    return { x: body.x, y: body.y, z: body.z, blockedEarly };
  }

  private stepGrenade(
    nade: { x: number; y: number; z: number; vx: number; vy: number; vz: number },
    dt: number,
  ): boolean {
    nade.vy -= 18 * dt;
    let bounced = false;
    let left = dt;
    for (let i = 0; i < 4 && left > 1e-4; i++) {
      const nx = nade.x + nade.vx * left;
      const ny = nade.y + nade.vy * left;
      const nz = nade.z + nade.vz * left;
      const hit = sweepSphere(nade.x, nade.y, nade.z, nx, ny, nz, NADE_RADIUS, this.city.colliders);
      if (!hit) {
        nade.x = nx;
        nade.y = ny;
        nade.z = nz;
        break;
      }
      bounced = true;
      const travel = Math.max(0, hit.t - 0.002);
      nade.x += (nx - nade.x) * travel;
      nade.y += (ny - nade.y) * travel;
      nade.z += (nz - nade.z) * travel;
      if (hit.t <= 0.001) {
        nade.x += hit.nx * 0.03;
        nade.y += hit.ny * 0.03;
        nade.z += hit.nz * 0.03;
      }
      const closing = nade.vx * hit.nx + nade.vy * hit.ny + nade.vz * hit.nz;
      if (closing < 0) {
        nade.vx -= (1 + NADE_BOUNCE) * closing * hit.nx;
        nade.vy -= (1 + NADE_BOUNCE) * closing * hit.ny;
        nade.vz -= (1 + NADE_BOUNCE) * closing * hit.nz;
        const normalSpeed = nade.vx * hit.nx + nade.vy * hit.ny + nade.vz * hit.nz;
        nade.vx = hit.nx * normalSpeed + (nade.vx - hit.nx * normalSpeed) * NADE_WALL_DAMP;
        nade.vy = hit.ny * normalSpeed + (nade.vy - hit.ny * normalSpeed) * NADE_WALL_DAMP;
        nade.vz = hit.nz * normalSpeed + (nade.vz - hit.nz * normalSpeed) * NADE_WALL_DAMP;
      }
      left *= Math.max(0, 1 - hit.t);
    }
    const ground = this.city.groundHeight(nade.x, nade.z) + NADE_RADIUS;
    if (nade.y <= ground) {
      nade.y = ground;
      nade.vy = Math.abs(nade.vy) * 0.42;
      nade.vx *= 0.72;
      nade.vz *= 0.72;
    }
    return bounced;
  }

  private nadeLandingSafe(actor: Actor, landX: number, landZ: number): boolean {
    const safe = NADE_BLAST + 0.55;
    if (Math.hypot(actor.x - landX, actor.z - landZ) < safe) return false;
    for (const other of this.living()) {
      if (other.faction !== actor.faction) continue;
      if (Math.hypot(other.x - landX, other.z - landZ) < safe) return false;
    }
    return true;
  }

  private updateBot(bot: Actor, dt: number): void {
    if (!bot.alive) return;
    bot.cooldown = Math.max(0, bot.cooldown - dt);
    if (bot.reload > 0) {
      bot.reload -= dt;
      if (bot.reload <= 0) {
        bot.reload = 0;
        bot.mag = WEAPONS[bot.weapon].mag;
      }
    }
    bot.think -= dt;
    bot.aimX = null;
    bot.aimY = null;
    bot.aimZ = null;
    const squad = this.squadOrder && this.squadIds.has(bot.id) ? this.squadOrder : null;
    const objective = squad ? null : this.botObjective(bot);
    const arrived = Boolean(objective && this.insideBaseZone(bot.x, bot.z, objective));
    if (objective && arrived && objective.owner !== bot.faction) {
      if (!bot.holding || bot.holdBase !== objective.def.id) {
        bot.holding = true;
        bot.holdBase = objective.def.id;
        this.log("hold", `${bot.faction === "blue" ? "Blue" : "Red"} bot holding ${objective.def.name} until a commander captures it.`);
      }
    } else if (bot.holding && (!objective || objective.def.id !== bot.holdBase || objective.owner === bot.faction)) {
      const held = this.bases.find((base) => base.def.id === bot.holdBase);
      if (held && held.owner === bot.faction) {
        this.log("advance", `${bot.faction === "blue" ? "Blue" : "Red"} bot leaving ${held.def.name} after the capture.`);
      }
      bot.holding = false;
      bot.holdBase = null;
    }

    bot.nadeThink -= dt;
    if (this.driveNadeEvade(bot, dt, false)) return;
    if (!squad && bot.turretId && this.updateBotTurretDuty(bot, dt)) return;
    if (!squad && this.defendThreatenedBase(bot)) this.clearCombat(bot);
    const defendBase = squad ? null : this.botTurretBase(bot);
    if (defendBase && this.updateBotTurretDuty(bot, dt)) return;
    const spotted = (!squad && this.defendThreatenedBase(bot)) || (this.time < bot.resumeUntil && this.time - bot.lastHurtAt > 1.4) ? null : this.scanThreat(bot);
    if (spotted && this.fightFromCover(bot, spotted, dt, false)) {
      this.tryAiGrenade(bot);
      return;
    }
    if (spotted && this.hasLos(bot, spotted)) {
      bot.yaw = Math.atan2(spotted.x - bot.x, spotted.z - bot.z);
      if (Math.hypot(spotted.x - bot.x, spotted.z - bot.z) < WEAPONS[bot.weapon].range) this.tryFire(bot, bot.weapon, false);
    }
    if (!squad && this.updateBotTurretDuty(bot, dt)) return;

    const enemy = this.bestTarget(bot);
    const enemyDist = enemy ? Math.hypot(enemy.x - bot.x, enemy.z - bot.z) : Infinity;
    const turret = objective ? this.hostileTurret(bot, objective) : null;
    if (bot.think <= 0) {
      bot.think = 0.35 + Math.random() * 0.25;
      this.flipStrafe(bot);
      let gx = bot.x;
      let gz = bot.z;
      const aid = !squad && this.teamwork(bot) > 0 ? this.aidBase(bot) : null;
      if (aid) {
        gx = aid.def.x;
        gz = aid.def.z;
      } else if (squad) {
        const g = this.squadGoal(bot, squad, enemy, enemyDist);
        gx = g.x;
        gz = g.z;
      } else if (bot.holding && objective) {
        const foeNear = enemy && enemyDist < 18 && this.insideBaseZone(enemy.x, enemy.z, objective, 3.5);
        if (foeNear && enemy) {
          gx = enemy.x + bot.strafe * 1.6;
          gz = enemy.z;
        } else {
          const post = this.holdPost(bot, objective);
          gx = post.x;
          gz = post.z;
        }
      } else if (
        enemy &&
        enemyDist < 22 &&
        objective &&
        Math.hypot(objective.def.x - bot.x, objective.def.z - bot.z) < 26 &&
        !this.pathBlocked(bot.x, bot.z, enemy.x, enemy.z, bot.y + 0.95)
      ) {
        gx = enemy.x + bot.strafe * 2.2;
        gz = enemy.z;
      } else if (enemy && enemyDist < 28 && !this.hasLos(bot, enemy)) {
        const flank = this.flankPoint(bot, enemy);
        gx = flank.x;
        gz = flank.z;
      } else if (objective) {
        const team = this.teamGoal(bot, objective);
        gx = team ? team.x : objective.def.x;
        gz = team ? team.z : objective.def.z;
      }
      if (!squad && bot.nades <= 0 && !bot.holding && enemyDist > 22) {
        const crate = this.nearestNadeCrate(bot, 16);
        if (crate) {
          gx = crate.def.x;
          gz = crate.def.z;
        }
      }
      bot.goalX = gx;
      bot.goalZ = gz;
    }
    const destX = bot.goalX;
    const destZ = bot.goalZ;
    const route = this.commanderRoute(bot);
    bot.goalX = route.x;
    bot.goalZ = route.z;
    this.steer(bot, dt, enemy ? 0.85 : 1);
    bot.goalX = destX;
    bot.goalZ = destZ;
    this.unstickBot(bot);

    const fightEnemy = enemy && this.hasLos(bot, enemy) && enemyDist < 36;
    if (fightEnemy && enemy) {
      bot.yaw = Math.atan2(enemy.x - bot.x, enemy.z - bot.z);
      this.tryFire(bot, bot.weapon, false);
    } else if (turret && this.turretLos(bot, turret)) {
      bot.yaw = Math.atan2(turret.x - bot.x, turret.z - bot.z);
      bot.aimX = turret.x;
      bot.aimY = turret.y + TURRET_BARREL_Y;
      bot.aimZ = turret.z;
      this.tryFire(bot, bot.weapon, false);
      bot.aimX = null;
      bot.aimY = null;
      bot.aimZ = null;
    }
    if (!fightEnemy && !turret && !bot.reload && this.teamwork(bot) > 0 && Math.sin(this.time * 2.3 + bot.id) > -0.2) {
      // Overwatch half of an attack squad lays down suppressing fire on the objective.
      const sup = this.suppressTarget(bot);
      if (sup && !this.pathBlocked(bot.x, bot.z, sup.x, sup.z, bot.y + 0.95)) {
        bot.yaw = Math.atan2(sup.x - bot.x, sup.z - bot.z);
        bot.aimX = sup.x;
        bot.aimY = bot.y + 1.0;
        bot.aimZ = sup.z;
        this.tryFire(bot, bot.weapon, false);
        bot.aimX = null;
        bot.aimY = null;
        bot.aimZ = null;
      }
    }
    this.aidHeal(bot, dt);
    this.tryAiGrenade(bot);
    this.botNadePickup(bot);
  }

  private aiding = new Set<number>();

  /** Hurt bots (not in a fight) fall back to the nearest friendly base to use its Medic station. */
  private aidBase(bot: Actor): BaseState | null {
    const low = bot.hp < bot.maxHp * 0.35;
    if (low) this.aiding.add(bot.id);
    else if (bot.hp >= bot.maxHp * 0.8) this.aiding.delete(bot.id);
    if (!this.aiding.has(bot.id)) return null;
    if (this.time - bot.lastHurtAt < 1.2 && bot.combat) return null;
    let best: BaseState | null = null;
    let bestD = Infinity;
    for (const base of this.friendlyBases(bot.faction)) {
      const d = Math.hypot(base.def.x - bot.x, base.def.z - bot.z);
      if (d < bestD) {
        bestD = d;
        best = base;
      }
    }
    return best;
  }

  /** Bots standing in a friendly base while recovering heal at the same rate as the player's Medic station. */
  private aidHeal(bot: Actor, dt: number): void {
    if (!this.aiding.has(bot.id) || this.teamwork(bot) <= 0) return;
    if (this.time - bot.lastHurtAt < 1.5) return;
    const base = this.bases.find((b) => b.owner === bot.faction && this.insideBaseZone(bot.x, bot.z, b, 0));
    if (base) bot.hp = Math.min(bot.maxHp, bot.hp + HEAL_RATE * dt);
  }

  private nearestNadeCrate(actor: Actor, reach: number): PickupState | null {
    let best: PickupState | null = null;
    let bestD = reach;
    for (const pickup of this.pickups) {
      if (!pickup.ready || pickup.def.kind !== "grenade") continue;
      if (pickup.def.y && pickup.def.y > 1.2) continue;
      const dist = Math.hypot(pickup.def.x - actor.x, pickup.def.z - actor.z);
      if (dist < bestD) {
        bestD = dist;
        best = pickup;
      }
    }
    return best;
  }

  private botNadePickup(bot: Actor): void {
    if (bot.nades >= NADE_CAP) return;
    for (const pickup of this.pickups) {
      if (!pickup.ready || pickup.def.kind !== "grenade") continue;
      if (pickup.def.y && pickup.def.y > 1.2) continue;
      if (Math.hypot(pickup.def.x - bot.x, pickup.def.z - bot.z) > 1.35) continue;
      pickup.ready = false;
      pickup.timer = 24;
      pickup.mesh.visible = false;
      bot.nades = Math.min(NADE_CAP, bot.nades + 2);
      this.log("pickup", `${bot.label} grabbed grenade at ${pickup.def.x.toFixed(0)},${pickup.def.z.toFixed(0)}.`);
    }
  }

  /** Teamwork strength for a Red AI actor (0 on Easy, in spectator modes and for Blue). */
  private teamwork(actor: Actor): number {
    if (this.spectator()) return 0;
    if (actor.faction === "red") return this.diffFor(actor).teamwork;
    // Blue bots (not the player's own commander) coordinate at the same strength as Red; Easy stays off.
    return actor.kind === "bot" ? DIFFICULTY[this.difficulty].teamwork : 0;
  }

  /** Reassigns attack / defend roles for each side and counts focus fire. Runs every ~2.5s. */
  private planTeams(): void {
    this.nextPlan = this.time + 2.5;
    this.roles.clear();
    this.focusCount.clear();
    for (const f of ["blue", "red"] as const) {
      const pool = this.bots.filter((b) => b.alive && b.faction === f && !b.turretId && !(f === "blue" && this.squadIds.has(b.id)));
      if (!pool.length || this.teamwork(pool[0]) <= 0) continue;
      for (const b of pool) {
        if (b.combat && b.threatId) this.focusCount.set(b.threatId, (this.focusCount.get(b.threatId) ?? 0) + 1);
      }
      const free = new Set(pool);
      const owned = this.bases.filter((b) => b.owner === f);
      // Defence: threatened bases need a group, front-line bases a pair of guards; capped at ~half the force.
      const needs = owned
        .map((b) => {
          const threatened = b.contested || this.baseHasEnemy(b, f);
          const need = threatened ? 3 : this.frontLine(b) ? (b.def.home ? 1 : 2) : 0;
          return { b, need, threatened };
        })
        .filter((n) => n.need > 0)
        .sort((a, b) => Number(b.threatened) - Number(a.threatened));
      let budget = Math.floor(pool.length / 2) + (needs.some((n) => n.threatened) ? 1 : 0);
      for (const n of needs) {
        const near = [...free].sort((a, b) => Math.hypot(a.x - n.b.def.x, a.z - n.b.def.z) - Math.hypot(b.x - n.b.def.x, b.z - n.b.def.z));
        for (const bot of near.slice(0, Math.min(n.need, budget))) {
          if (Math.hypot(bot.x - n.b.def.x, bot.z - n.b.def.z) > 90) continue;
          this.roles.set(bot.id, { role: "defend", base: n.b.def.id, squad: -1 });
          free.delete(bot);
          budget -= 1;
        }
      }
      // Offence: squads of three push the nearest enemy-held or neutral base; later squads take other targets.
      const hq = this.bases.find((b) => b.def.home === (f === "blue" ? "red" : "blue"));
      let targets = this.bases.filter((b) => b.owner !== f && !b.locked);
      if (!targets.length && hq) targets = [hq];
      if (!targets.length) continue;
      const attackers = [...free].sort((a, b) => a.id - b.id);
      attackers.forEach((bot, i) => {
        const squad = Math.floor(i / 3);
        const members = attackers.slice(squad * 3, squad * 3 + 3);
        const cx = members.reduce((s, m) => s + m.x, 0) / members.length;
        const cz = members.reduce((s, m) => s + m.z, 0) / members.length;
        const ranked = [...targets].sort((a, b) => Math.hypot(a.def.x - cx, a.def.z - cz) - Math.hypot(b.def.x - cx, b.def.z - cz));
        const pick = ranked[squad % ranked.length];
        this.roles.set(bot.id, { role: "attack", base: pick.def.id, squad: squad + (f === "red" ? 100 : 0) });
      });
    }
  }

  /** Role-driven goal: guards hold cover posts; attack squads regroup, then advance under overwatch. */
  private roleGoal(bot: Actor): { x: number; z: number } | null {
    const role = this.roles.get(bot.id);
    if (!role) return null;
    const base = this.bases.find((b) => b.def.id === role.base);
    if (!base) return null;
    if (role.role === "defend") return this.holdPost(bot, base);
    const mates = this.bots.filter((b) => b.alive && b !== bot && this.roles.get(b.id)?.squad === role.squad && this.roles.get(b.id)?.base === role.base);
    const toBase = Math.hypot(base.def.x - bot.x, base.def.z - bot.z);
    if (mates.length) {
      const cx = mates.reduce((s, m) => s + m.x, 0) / mates.length;
      const cz = mates.reduce((s, m) => s + m.z, 0) / mates.length;
      const ahead = Math.hypot(base.def.x - cx, base.def.z - cz) > toBase;
      // Do not trickle in: if I am ahead of my squad, wait for them to catch up.
      if (ahead && Math.hypot(cx - bot.x, cz - bot.z) > 18 && toBase > base.def.radius + 10) return { x: cx, z: cz };
    }
    // Bounding overwatch: half the squad (alternating every 5s) holds a stand-off point and covers the other half.
    const phase = Math.floor(this.time / 5) % 2;
    const overwatch = mates.length > 0 && bot.id % 2 === phase && toBase < 46;
    if (overwatch) {
      const dx = bot.x - base.def.x;
      const dz = bot.z - base.def.z;
      const len = Math.hypot(dx, dz) || 1;
      const stand = base.def.radius + 12;
      if (len <= stand + 4) return { x: bot.x, z: bot.z };
      return { x: base.def.x + (dx / len) * stand, z: base.def.z + (dz / len) * stand };
    }
    return this.flankWaypoint(bot, base, this.teamwork(bot)) ?? { x: base.def.x, z: base.def.z };
  }

  /** True while this bot is on overwatch and should lay down suppressing fire on its objective. */
  private suppressTarget(bot: Actor): { x: number; z: number } | null {
    const role = this.roles.get(bot.id);
    if (!role || role.role !== "attack") return null;
    const base = this.bases.find((b) => b.def.id === role.base);
    if (!base || base.owner === bot.faction) return null;
    const phase = Math.floor(this.time / 5) % 2;
    if (bot.id % 2 !== phase) return null;
    const d = Math.hypot(base.def.x - bot.x, base.def.z - bot.z);
    if (d > WEAPONS[bot.weapon].range * 0.9 || d < base.def.radius + 4) return null;
    return { x: base.def.x, z: base.def.z };
  }

  /** Nearest Red base that is under attack or was just lost, within reach of `actor`. */
  private rallyBase(actor: Actor, reach = 70): BaseState | null {
    let best: BaseState | null = null;
    let bestD = reach;
    for (const base of this.bases) {
      const lost = this.rally.get(base.def.id);
      const me = actor.faction;
      const threatened = base.owner === me && (base.contested || this.baseHasEnemy(base, me));
      const retake = Boolean(lost && lost.loser === me && lost.until > this.time && base.owner !== me && !base.locked);
      if (!threatened && !retake) continue;
      const d = Math.hypot(base.def.x - actor.x, base.def.z - actor.z);
      if (d < bestD) {
        bestD = d;
        best = base;
      }
    }
    return best;
  }

  /** Gather near the base first, then push in together once enough Red bots have arrived (or after a short wait). */
  private rallyGoal(bot: Actor, base: BaseState): { x: number; z: number } {
    const dx = bot.x - base.def.x;
    const dz = bot.z - base.def.z;
    const len = Math.hypot(dx, dz) || 1;
    const standoff = base.def.radius + 9;
    const stage = { x: base.def.x + (dx / len) * standoff, z: base.def.z + (dz / len) * standoff };
    if (len <= standoff + 3) return { x: base.def.x, z: base.def.z };
    const mates = this.bots.filter((b) => b.alive && b.faction === bot.faction && !b.holding && Math.hypot(b.x - base.def.x, b.z - base.def.z) < 70);
    const gathered = mates.filter((b) => Math.hypot(b.x - stage.x, b.z - stage.z) < 14).length;
    const need = Math.min(3, Math.max(1, Math.ceil(mates.length * 0.5)));
    const waited = this.time - (this.rally.get(base.def.id)?.since ?? this.time) > 10;
    if (gathered >= need || waited) return { x: base.def.x, z: base.def.z };
    return stage;
  }

  /** Bots close to the Red commander shadow its push: take a flank slot ahead of it, or go after a threat to it. */
  private escortGoal(bot: Actor): { x: number; z: number } | null {
    const cmd = this.commander;
    if (!cmd?.alive || cmd.faction !== bot.faction || cmd.turretId) return null;
    if (Math.hypot(cmd.x - bot.x, cmd.z - bot.z) > 30) return null;
    const threat = this.living().find((u) => u.faction !== bot.faction && Math.hypot(u.x - cmd.x, u.z - cmd.z) < 20);
    if (threat) return { x: threat.x + bot.strafe * 2, z: threat.z };
    const gx = cmd.goalX - cmd.x;
    const gz = cmd.goalZ - cmd.z;
    const len = Math.hypot(gx, gz);
    if (len < 6) return null;
    const fx = gx / len;
    const fz = gz / len;
    const side = bot.id % 2 === 0 ? 1 : -1;
    const row = 3 + (bot.id % 3) * 2;
    return { x: cmd.x + fx * row - fz * side * 4.5, z: cmd.z + fz * row + fx * side * 4.5 };
  }

  /** Small groups (consecutive ids) swing through a side-lane waypoint instead of funnelling down the middle. */
  private flankWaypoint(bot: Actor, objective: BaseState, power: number): { x: number; z: number } | null {
    const group = Math.floor(bot.id / 2) % Math.max(2, Math.round(4 - power * 1.5));
    if (group !== 0) return null;
    const held = this.flankGoal.get(bot.id);
    if (held) {
      if (held.until > this.time && Math.hypot(held.x - bot.x, held.z - bot.z) > 4) return held;
      this.flankGoal.delete(bot.id);
      if (held.until > this.time) return null;
    }
    const ax = bot.x;
    const az = bot.z;
    const bx = objective.def.x - ax;
    const bz = objective.def.z - az;
    const len = Math.hypot(bx, bz);
    if (len < 30) return null;
    const wantRight = Math.floor(bot.id / 2) % 2 === 0;
    let best: { x: number; z: number } | null = null;
    let bestScore = Infinity;
    for (const wp of this.city.waypoints) {
      const px = wp.x - ax;
      const pz = wp.z - az;
      const t = (px * bx + pz * bz) / (len * len);
      if (t < 0.25 || t > 0.8) continue;
      const side = (bx * pz - bz * px) / len;
      if (Math.abs(side) < 11 || Math.abs(side) > 40) continue;
      // Prefer the requested side, then the closest lane to the direct line.
      const score = Math.abs(side) + ((side > 0) === wantRight ? 0 : 25) + Math.abs(t - 0.5) * 10;
      if (score < bestScore) {
        bestScore = score;
        best = { x: wp.x, z: wp.z };
      }
    }
    if (!best) return null;
    const picked = { ...best, until: this.time + 14 };
    this.flankGoal.set(bot.id, picked);
    return picked;
  }

  /** Red teamwork goal when a bot has no fight to take: rally, escort, flank, else null (use the plain objective). */
  private teamGoal(bot: Actor, objective: BaseState | null): { x: number; z: number } | null {
    const power = this.teamwork(bot);
    if (power <= 0 || bot.holding) return null;
    const rally = this.rallyBase(bot);
    if (rally) return this.rallyGoal(bot, rally);
    const escort = power >= 1 ? this.escortGoal(bot) : null;
    if (escort) return escort;
    const planned = this.roleGoal(bot);
    if (planned) return planned;
    if (objective) return this.flankWaypoint(bot, objective, power);
    return null;
  }

  /** Red-held base next to a neutral or Blue base (its nearest neighbours are not all Red). */
  private frontLine(base: BaseState): boolean {
    const others = this.bases.filter((b) => b !== base);
    if (!others.length) return false;
    const dist = (b: BaseState) => Math.hypot(b.def.x - base.def.x, b.def.z - base.def.z);
    const nearest = Math.min(...others.map(dist));
    return others.some((b) => dist(b) <= nearest * 1.4 && b.owner !== base.owner);
  }

  /** Proactive watch: one Red bot per front-line base takes a free turret before enemies arrive. */
  private watchTurretBase(bot: Actor): BaseState | null {
    if (this.teamwork(bot) <= 0) return null;
    const base = this.bases.find((b) => b.owner === bot.faction && this.insideBaseZone(bot.x, bot.z, b, 1.2));
    if (!base || !this.frontLine(base)) return null;
    if (bot.turretId) {
      const turret = this.turrets.find((t) => t.id === bot.turretId);
      return turret && turret.baseId === base.def.id ? base : null;
    }
    if (this.turrets.some((t) => t.baseId === base.def.id && t.manned)) return null;
    const lowest = this.bots
      .filter((b) => b.alive && b.faction === bot.faction && !b.holding && !b.turretId && this.insideBaseZone(b.x, b.z, base, 1.2))
      .reduce<Actor | null>((m, b) => (!m || b.id < m.id ? b : m), null);
    return lowest?.id === bot.id ? base : null;
  }

  private botObjective(bot: Actor): BaseState | null {
    const enemyHome = bot.faction === "blue" ? "red" : "blue";
    const enemyHq = this.bases.find((base) => base.def.home === enemyHome);
    let options = this.bases.filter((base) => base.owner !== bot.faction);
    if (enemyHq?.locked) {
      const open = options.filter((base) => !base.locked);
      if (open.length) options = open;
    }
    const locked = options.find((base) => base.def.id === bot.objectiveId);
    if (locked) return locked;
    options.sort((a, b) => Math.hypot(a.def.x - bot.x, a.def.z - bot.z) - Math.hypot(b.def.x - bot.x, b.def.z - bot.z));
    const pick = options[0] ?? null;
    bot.objectiveId = pick?.def.id ?? null;
    return pick;
  }

  private insideBaseZone(x: number, z: number, base: BaseState, pad = 0): boolean {
    const fort = this.city.forts.find((item) => item.baseId === base.def.id);
    if (fort && Math.abs(x - fort.x) <= fort.halfX + pad && Math.abs(z - fort.z) <= fort.halfZ + pad) return true;
    return Math.hypot(x - base.def.x, z - base.def.z) <= base.def.radius + pad;
  }

  private holdPost(bot: Actor, base: BaseState): { x: number; z: number } {
    const slot = bot.id % 3;
    const angle = slot * 2.1 + (bot.faction === "blue" ? 0.4 : 1.2);
    const reach = Math.max(1.4, base.def.radius * 0.42);
    return { x: base.def.x + Math.cos(angle) * reach, z: base.def.z + Math.sin(angle) * reach };
  }

  private hostileTurret(bot: Actor, base: BaseState): TurretState | null {
    let best: TurretState | null = null;
    let bestD = 28;
    for (const turret of this.turrets) {
      if (turret.baseId !== base.def.id || turret.disabled > 0) continue;
      if (turret.owner !== "blue" && turret.owner !== "red") continue;
      if (turret.owner === bot.faction) continue;
      const d = Math.hypot(turret.x - bot.x, turret.z - bot.z);
      if (d < bestD) {
        bestD = d;
        best = turret;
      }
    }
    return best;
  }

  private turretLos(bot: Actor, turret: TurretState): boolean {
    return !segmentBlocked(bot.x, bot.y + 1.3, bot.z, turret.x, turret.y + TURRET_BARREL_Y, turret.z, this.city.colliders);
  }

  private pathBlocked(ax: number, az: number, bx: number, bz: number, y = 0.95): boolean {
    if (this.stairLeg(ax, az, bx, bz)) return false;
    if (this.crossesForeignFort(ax, az, bx, bz)) return true;
    if (this.startsInsidePad(ax, az, bx, bz, y)) return true;
    if (y < 2.6 && this.city.shells.some((shell) => segmentHitsShell(ax, az, bx, bz, shell))) return true;
    return segmentBlocked(ax, y, az, bx, y, bz, this.city.colliders, 0.42);
  }

  private startsInsidePad(ax: number, az: number, bx: number, bz: number, y: number): boolean {
    for (const box of collidersNear(this.city.colliders, ax - 0.5, ax + 0.5, az - 0.5, az + 0.5)) {
      if (y < box.minY - 0.2 || y > box.maxY + 0.2) continue;
      const inside = ax > box.minX - 0.42 && ax < box.maxX + 0.42 && az > box.minZ - 0.42 && az < box.maxZ + 0.42;
      if (!inside) continue;
      const startGap = Math.hypot(ax - Math.max(box.minX, Math.min(ax, box.maxX)), az - Math.max(box.minZ, Math.min(az, box.maxZ)));
      const endGap = Math.hypot(bx - Math.max(box.minX, Math.min(bx, box.maxX)), bz - Math.max(box.minZ, Math.min(bz, box.maxZ)));
      if (endGap + 0.04 < startGap) return true;
    }
    return false;
  }

  private crossesForeignFort(ax: number, az: number, bx: number, bz: number): boolean {
    for (const fort of this.city.forts) {
      const inside = (x: number, z: number) => Math.abs(x - fort.x) < fort.halfX - 0.15 && Math.abs(z - fort.z) < fort.halfZ - 0.15;
      if (inside(ax, az) || inside(bx, bz)) continue;
      for (let i = 1; i <= 6; i++) {
        const t = i / 7;
        if (inside(ax + (bx - ax) * t, az + (bz - az) * t)) return true;
      }
    }
    return false;
  }

  private stairLeg(ax: number, az: number, bx: number, bz: number): boolean {
    for (const fort of this.city.forts) {
      const nearA = Math.abs(ax - fort.x) < fort.halfX + 3.2 && Math.abs(az - fort.z) < fort.halfZ + 3.2;
      const nearB = Math.abs(bx - fort.x) < fort.halfX + 3.2 && Math.abs(bz - fort.z) < fort.halfZ + 3.2;
      if (!nearA && !nearB) continue;
      for (const corner of fort.corners) {
        const aStair = (ax - corner.stairX) ** 2 + (az - corner.stairZ) ** 2 < 1.3225;
        const bStair = (bx - corner.stairX) ** 2 + (bz - corner.stairZ) ** 2 < 1.3225;
        const aDeck = (ax - corner.deckX) ** 2 + (az - corner.deckZ) ** 2 < 1.3225 || (ax - corner.x) ** 2 + (az - corner.z) ** 2 < 1.44;
        const bDeck = (bx - corner.deckX) ** 2 + (bz - corner.deckZ) ** 2 < 1.3225 || (bx - corner.x) ** 2 + (bz - corner.z) ** 2 < 1.44;
        if ((aStair && bDeck) || (bStair && aDeck) || (aStair && bStair)) return true;
      }
    }
    return false;
  }

  private elevated(x: number, z: number): boolean {
    return this.city.groundHeight(x, z) > 1.2;
  }

  private towerAt(x: number, z: number, y: number): FortAnchor["corners"][number] | null {
    for (const fort of this.city.forts) {
      for (const corner of fort.corners) {
        if (Math.abs(y - corner.y) > 0.7) continue;
        if (Math.hypot(x - corner.x, z - corner.z) < 1.7 || Math.hypot(x - corner.deckX, z - corner.deckZ) < 1.1) return corner;
      }
    }
    return null;
  }

  private towerNear(x: number, z: number): FortAnchor["corners"][number] | null {
    for (const fort of this.city.forts) {
      for (const corner of fort.corners) {
        if (Math.hypot(x - corner.deckX, z - corner.deckZ) < 0.9 || Math.hypot(x - corner.stairX, z - corner.stairZ) < 0.9) return corner;
      }
    }
    return null;
  }

  private fortAt(x: number, z: number, pad = 0.35): (typeof this.city.forts)[number] | null {
    return this.city.forts.find((f) => Math.abs(x - f.x) < f.halfX - pad && Math.abs(z - f.z) < f.halfZ - pad) ?? null;
  }

  private gateOpen(gate: { ox: number; oz: number }): boolean {
    const limit = this.city.half - 1.8;
    return Math.abs(gate.ox) < limit && Math.abs(gate.oz) < limit;
  }

  private pickGate(
    fort: (typeof this.city.forts)[number],
    ax: number,
    az: number,
    gx: number,
    gz: number,
    exiting: boolean,
    y = 0.95,
    hereHigh = false,
    actorId?: number,
  ): (typeof fort.gates)[number] {
    const cacheKey = `${fort.baseId}:${exiting ? 1 : 0}:${Math.round(ax)}:${Math.round(az)}:${Math.round(gx)}:${Math.round(gz)}:${hereHigh ? 1 : 0}`;
    if (actorId != null) {
      const cached = this.gatePick.get(actorId);
      if (cached && cached.key === cacheKey && this.time - cached.t < 0.7) return cached.gate;
    }
    let best = fort.gates.find((gate) => this.gateOpen(gate)) ?? fort.gates[0];
    let bestD = Infinity;
    for (const gate of fort.gates) {
      if (!this.gateOpen(gate)) continue;
      const reachX = exiting ? gate.ix : gate.ox;
      const reachZ = exiting ? gate.iz : gate.oz;
      if (!this.standClear(reachX, reachZ, y > 1.2 ? y : 0, 0.42)) continue;
      const span = Math.hypot(reachX - ax, reachZ - az);
      const blocked = this.pathBlocked(ax, az, reachX, reachZ, y);
      const exitBlocked = exiting && this.pathBlocked(gate.ox, gate.oz, gx, gz, y);
      const unreachable = blocked || exitBlocked ? 18 : 0;
      const d = unreachable + span * 0.15 + (exiting
        ? Math.hypot(gate.ox - gx, gate.oz - gz) + Math.hypot(gate.ix - ax, gate.iz - az) * 0.35
        : Math.hypot(gate.ox - ax, gate.oz - az) + Math.hypot(gate.ix - gx, gate.iz - gz) * 0.2);
      if (d < bestD) {
        bestD = d;
        best = gate;
      }
    }
    if (actorId != null) this.gatePick.set(actorId, { key: cacheKey, t: this.time, gate: best });
    return best;
  }

  private ensureRouteGraph(): void {
    const key = `${this.city.colliders.length}:fort`;
    if (this.routeGraph?.key === key) return;
    const nodes = this.city.waypoints;
    const ground = nodes.map(() => [] as number[]);
    const high = nodes.map(() => [] as number[]);
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const span = Math.hypot(nodes[i].x - nodes[j].x, nodes[i].z - nodes[j].z);
        if (span < 1.15 || span > 26) continue;
        const iHigh = this.city.groundHeight(nodes[i].x, nodes[i].z) > 0.25;
        const jHigh = this.city.groundHeight(nodes[j].x, nodes[j].z) > 0.25;
        if (!this.pathBlocked(nodes[i].x, nodes[i].z, nodes[j].x, nodes[j].z, iHigh || jHigh ? 3.7 : 0.95)) {
          high[i].push(j);
          high[j].push(i);
          if (!iHigh && !jHigh) {
            ground[i].push(j);
            ground[j].push(i);
          }
        }
      }
    }
    this.routeGraph = { key, nodes, ground, high };
  }

  private walkPath(x: number, z: number, gx: number, gz: number, y: number, hereHigh: boolean): Array<{ x: number; z: number }> {
    if (!this.pathBlocked(x, z, gx, gz, y)) return [];
    this.ensureRouteGraph();
    const graph = this.routeGraph!;
    const goalHigh = this.elevated(gx, gz);
    const links = hereHigh || goalHigh ? graph.high : graph.ground;
    const nodes = graph.nodes;
    const startFort = this.fortAt(x, z, -0.4);
    const goalFort = this.fortAt(gx, gz, -0.8) ?? this.city.forts.find((fort) => fort.gates.some((gate) => Math.hypot(gx - gate.ox, gz - gate.oz) < 1.3 || Math.hypot(gx - gate.x, gz - gate.z) < 1.3)) ?? null;
    const allowed = nodes.map((wp) => {
      const high = this.city.groundHeight(wp.x, wp.z) > 0.25;
      if (!(hereHigh || goalHigh) && high) return false;
      const fort = this.fortAt(wp.x, wp.z, -0.2);
      if (fort && fort !== startFort && fort !== goalFort) return false;
      return true;
    });
    const dist = nodes.map(() => Infinity);
    const prev = nodes.map(() => -1);
    const used = nodes.map(() => false);
    for (let i = 0; i < nodes.length; i++) {
      if (!allowed[i]) continue;
      const span = Math.hypot(nodes[i].x - x, nodes[i].z - z);
      if (span < 0.35 || span > 26) continue;
      if (this.pathBlocked(x, z, nodes[i].x, nodes[i].z, y)) continue;
      dist[i] = span;
    }
    let best = Infinity;
    let bestIdx = -1;
    for (let n = 0; n < nodes.length; n++) {
      let current = -1;
      let currentDist = Infinity;
      for (let i = 0; i < nodes.length; i++) {
        if (allowed[i] && !used[i] && dist[i] < currentDist) {
          current = i;
          currentDist = dist[i];
        }
      }
      if (current < 0) break;
      used[current] = true;
      const goalSpan = Math.hypot(gx - nodes[current].x, gz - nodes[current].z);
      const reachedGoal = goalSpan <= 1.15 || (goalSpan <= 26 && !this.pathBlocked(nodes[current].x, nodes[current].z, gx, gz, y));
      if (reachedGoal && currentDist + goalSpan < best) {
        best = currentDist + goalSpan;
        bestIdx = current;
      }
      for (const next of links[current]) {
        if (!allowed[next] || used[next]) continue;
        const span = Math.hypot(nodes[next].x - nodes[current].x, nodes[next].z - nodes[current].z);
        if (currentDist + span < dist[next]) {
          dist[next] = currentDist + span;
          prev[next] = current;
        }
      }
    }
    if (bestIdx < 0) {
      let fallback = -1;
      let fallbackScore = Math.hypot(gx - x, gz - z) - 0.8;
      for (let i = 0; i < nodes.length; i++) {
        if (!allowed[i] || !Number.isFinite(dist[i])) continue;
        const left = Math.hypot(gx - nodes[i].x, gz - nodes[i].z);
        if (left < fallbackScore) {
          fallbackScore = left;
          fallback = i;
        }
      }
      if (fallback < 0) return [];
      bestIdx = fallback;
    }
    const hops: Array<{ x: number; z: number }> = [];
    let cursor = bestIdx;
    while (cursor >= 0) {
      hops.push({ x: nodes[cursor].x, z: nodes[cursor].z });
      cursor = prev[cursor];
    }
    hops.reverse();
    return hops;
  }

  private buildUnitSteps(actor: Actor, gx: number, gz: number): Array<{ x: number; z: number }> {
    const steps: Array<{ x: number; z: number }> = [];
    const standing = this.towerAt(actor.x, actor.z, actor.y);
    if (standing && Math.hypot(gx - standing.deckX, gz - standing.deckZ) > 1.1) {
      steps.push({ x: standing.deckX, z: standing.deckZ }, { x: standing.stairX, z: standing.stairZ });
    }
    const goalTower = this.towerNear(gx, gz);
    const goalIsDeck = Boolean(goalTower && (Math.hypot(gx - goalTower.deckX, gz - goalTower.deckZ) < 1.05 || Math.hypot(gx - goalTower.x, gz - goalTower.z) < 1.25));
    if (goalTower && goalIsDeck && actor.y < goalTower.y - 0.45 && standing !== goalTower) {
      steps.push({ x: goalTower.stairX, z: goalTower.stairZ }, { x: goalTower.deckX, z: goalTower.deckZ });
    }
    const here = this.fortAt(actor.x, actor.z, 0.2);
    const dest = this.city.forts.find((f) => Math.hypot(gx - f.x, gz - f.z) < Math.max(2.4, Math.min(f.halfX, f.halfZ) - 0.4)) ?? this.fortAt(gx, gz, 0.1);
    const hereHigh = this.city.groundHeight(actor.x, actor.z) > 0.45;
    const eye = actor.y + 0.95;
    if (here && here !== dest) {
      const gate = this.pickGate(here, actor.x, actor.z, gx, gz, true, eye, hereHigh, actor.id);
      steps.push({ x: gate.ix, z: gate.iz }, { x: gate.x, z: gate.z }, { x: gate.ox, z: gate.oz });
    }
    const cursor = steps[steps.length - 1] ?? { x: actor.x, z: actor.z };
    if (dest && here !== dest) {
      const gate = this.pickGate(dest, cursor.x, cursor.z, gx, gz, false, eye, hereHigh, actor.id);
      this.appendRoute(steps, gate.ox, gate.oz, eye);
      this.appendRoute(steps, gate.x, gate.z, eye);
      this.appendRoute(steps, gate.ix, gate.iz, eye);
      this.appendRoute(steps, gx, gz, eye);
    } else if (Math.hypot(gx - cursor.x, gz - cursor.z) > 1.2) {
      this.appendRoute(steps, gx, gz, eye);
    }
    this.appendRoute(steps, gx, gz, eye);
    const cleaned: Array<{ x: number; z: number }> = [];
    for (const step of steps) {
      const prev = cleaned[cleaned.length - 1];
      if (prev && Math.hypot(step.x - prev.x, step.z - prev.z) < 0.35) continue;
      cleaned.push(step);
    }
    return cleaned;
  }

  private appendRoute(steps: Array<{ x: number; z: number }>, x: number, z: number, y: number): void {
    const cursor = steps[steps.length - 1];
    if (!cursor) {
      steps.push({ x, z });
      return;
    }
    if (Math.hypot(x - cursor.x, z - cursor.z) < 0.35) return;
    const high = this.city.groundHeight(cursor.x, cursor.z) > 0.25 || this.city.groundHeight(x, z) > 0.25;
    const eye = high ? Math.max(y, 3.75) : 0.95;
    if (this.pathBlocked(cursor.x, cursor.z, x, z, eye)) {
      steps.push(...this.walkPath(cursor.x, cursor.z, x, z, eye, high));
    }
    let end = steps[steps.length - 1] ?? cursor;
    if (this.pathBlocked(end.x, end.z, x, z, eye) && Math.hypot(x - end.x, z - end.z) > 1.2) {
      steps.push(...this.walkPath(end.x, end.z, x, z, eye, this.city.groundHeight(end.x, end.z) > 0.25));
      end = steps[steps.length - 1] ?? end;
    }
    if (Math.hypot(x - end.x, z - end.z) < 0.35) return;
    if (!this.pathBlocked(end.x, end.z, x, z, eye) || Math.hypot(x - end.x, z - end.z) <= 1.2) steps.push({ x, z });
  }

  /** Flip the strafe/detour side, at most once per ~0.9s, so bots commit to a side instead of oscillating. */
  private flipStrafe(actor: Actor, force = false): void {
    const last = this.strafeFlipAt.get(actor.id) ?? -10;
    if (!force && this.time - last < 0.9) return;
    this.strafeFlipAt.set(actor.id, this.time);
    actor.strafe *= -1;
  }

  private unstickBot(bot: Actor): void {
    if (this.aiFrozen) return;
    if (bot.turretId || this.aiTravel.busy(bot.id) || Math.hypot(bot.goalX - bot.x, bot.goalZ - bot.z) < 1.35) {
      this.stuckAnchor.set(bot.id, { x: bot.x, z: bot.z, t: this.time });
      this.stuckStreak.delete(bot.id);
      return;
    }
    const mark = this.stuckAnchor.get(bot.id);
    if (!mark || Math.hypot(bot.x - mark.x, bot.z - mark.z) > 1.15) {
      this.stuckAnchor.set(bot.id, { x: bot.x, z: bot.z, t: this.time });
      this.stuckStreak.delete(bot.id);
      return;
    }
    if (this.time - mark.t < 0.95) return;
    // Tier 1 (~1s): sidestep / nudge. Tier 2 (~2s): also re-pick the route. Tier 3+: also switch objective or exit.
    const streak = (this.stuckStreak.get(bot.id) ?? 0) + 1;
    this.stuckStreak.set(bot.id, streak);
    this.nav.delete(bot.id);
    this.sidestep(bot);
    if (Math.hypot(bot.x - mark.x, bot.z - mark.z) < 0.7) this.sidestep(bot, 2.1);
    if (Math.hypot(bot.x - mark.x, bot.z - mark.z) < 1.15) this.rescueStuck(bot);
    if (streak >= 2) this.repickRoute(bot, streak);
    this.stuckAnchor.set(bot.id, { x: bot.x, z: bot.z, t: this.time });
  }

  /**
   * Escalated stuck recovery: forget cached routes and ladder/zip intents, flip the strafe side, and
   * (from the third consecutive failure) take another objective or leave a crane deck by zipline/parachute.
   */
  private repickRoute(actor: Actor, streak: number): void {
    this.nav.delete(actor.id);
    this.ladderIntent.delete(actor.id);
    this.aiWalk.delete(actor.id);
    this.flipStrafe(actor, true);
    actor.think = 0;
    if (actor.holding || actor.turretId) return;
    if (actor.y > 6 && this.city.dropPoints.length && streak >= 3 && !this.aiTravel.busy(actor.id)) {
      const walk = this.chooseDeckExit(actor);
      if (walk) {
        // Back-dated so the deck-walk completes immediately and launches.
        this.aiWalk.set(actor.id, { ...walk, t: walk.fetch ? this.time : this.time - 100 });
        this.log("stuck", `${actor.label} stuck on a crane deck; ${walk.fetch ? "fetching a parachute" : `forcing a ${walk.kind === "zip" ? "zipline" : "parachute"} exit`}.`);
        return;
      }
    }
    if (actor.kind === "bot" && streak >= 3) {
      const options = this.bases
        .filter((base) => base.owner !== actor.faction && base.def.id !== actor.objectiveId)
        .sort((a, b) => Math.hypot(a.def.x - actor.x, a.def.z - actor.z) - Math.hypot(b.def.x - actor.x, b.def.z - actor.z));
      if (options.length) actor.objectiveId = options[0].def.id;
    }
  }

  private rescueStuck(actor: Actor): void {
    if (actor.holding || actor.turretId) return;
    const holdingCover =
      (actor.combat === "hold" || actor.combat === "peek") &&
      (Math.hypot(actor.x - actor.coverX, actor.z - actor.coverZ) < 1.45 || Math.hypot(actor.x - actor.peekX, actor.z - actor.peekZ) < 1.45);
    if (holdingCover) return;
    if (Math.hypot(actor.goalX - actor.x, actor.goalZ - actor.z) < 1.3) return;
    let bestX = actor.x;
    let bestZ = actor.z;
    let best = Infinity;
    const height = actor.crouch ? 1.2 : actor.height;
    const goalDist = Math.hypot(actor.goalX - actor.x, actor.goalZ - actor.z);
    for (const wp of this.city.waypoints) {
      const dist = Math.hypot(wp.x - actor.x, wp.z - actor.z);
      if (dist < 1.2 || dist > 7.2) continue;
      const resolved = resolveCircle(wp.x, wp.z, actor.radius, this.city.colliders, actor.y, height);
      if (Math.hypot(resolved.x - wp.x, resolved.z - wp.z) > 0.22) continue;
      const clear = !this.pathBlocked(actor.x, actor.z, resolved.x, resolved.z, actor.y + 0.95);
      if (!clear) continue;
      const toward = Math.hypot(actor.goalX - resolved.x, actor.goalZ - resolved.z);
      const score = toward + dist * 0.15 + (clear ? 0 : 1.4) + (toward > goalDist + 1.5 ? 3 : 0);
      if (score < best) {
        best = score;
        bestX = resolved.x;
        bestZ = resolved.z;
      }
    }
    if (bestX === actor.x && bestZ === actor.z) {
      for (const reach of [2.4, 3.6, 4.8]) {
        for (let k = 0; k < 16; k++) {
          const ang = (k / 16) * Math.PI * 2 + actor.id * 0.19;
          const nx = actor.x + Math.cos(ang) * reach;
          const nz = actor.z + Math.sin(ang) * reach;
          const resolved = resolveCircle(nx, nz, actor.radius, this.city.colliders, actor.y, height);
          if (Math.hypot(resolved.x - nx, resolved.z - nz) > 0.2) continue;
          if (this.pathBlocked(actor.x, actor.z, resolved.x, resolved.z, actor.y + 0.95) && reach > 2.6) continue;
          const toward = Math.hypot(actor.goalX - resolved.x, actor.goalZ - resolved.z);
          if (toward + 0.4 >= goalDist) continue;
          bestX = resolved.x;
          bestZ = resolved.z;
          break;
        }
        if (bestX !== actor.x || bestZ !== actor.z) break;
      }
    }
    if (bestX === actor.x && bestZ === actor.z) return;
    actor.x = bestX;
    actor.z = bestZ;
    const support = this.supportHeight(actor.x, actor.z, actor.y);
    if (Math.abs(support - actor.y) <= STEP_HEIGHT + 0.02) actor.y = support;
    this.place(actor);
  }

  private sidestep(actor: Actor, reach = 1.2): void {
    const goalX = actor.goalX;
    const goalZ = actor.goalZ;
    let bestX = actor.x;
    let bestZ = actor.z;
    let best = Math.hypot(goalX - actor.x, goalZ - actor.z);
    const height = actor.crouch ? 1.2 : actor.height;
    for (let k = 0; k < 12; k++) {
      const ang = (k / 12) * Math.PI * 2 + actor.id * 0.17;
      const nx = actor.x + Math.cos(ang) * reach;
      const nz = actor.z + Math.sin(ang) * reach;
      const resolved = resolveCircle(nx, nz, actor.radius, this.city.colliders, actor.y, height);
      if (Math.hypot(resolved.x - nx, resolved.z - nz) > 0.18) continue;
      if (this.pathBlocked(actor.x, actor.z, resolved.x, resolved.z, actor.y + 0.95)) continue;
      const score = Math.hypot(goalX - resolved.x, goalZ - resolved.z);
      if (score + 0.05 < best) {
        best = score;
        bestX = resolved.x;
        bestZ = resolved.z;
      }
    }
    if (bestX === actor.x && bestZ === actor.z) {
      let escape = Infinity;
      for (let k = 0; k < 16; k++) {
        const ang = (k / 16) * Math.PI * 2 + actor.id * 0.11;
        const nx = actor.x + Math.cos(ang) * Math.max(reach, 1.6);
        const nz = actor.z + Math.sin(ang) * Math.max(reach, 1.6);
        const resolved = resolveCircle(nx, nz, actor.radius, this.city.colliders, actor.y, height);
        if (Math.hypot(resolved.x - nx, resolved.z - nz) > 0.18) continue;
        if (this.pathBlocked(actor.x, actor.z, resolved.x, resolved.z, actor.y + 0.95)) continue;
        const score = Math.hypot(goalX - resolved.x, goalZ - resolved.z);
        if (score < escape) {
          escape = score;
          bestX = resolved.x;
          bestZ = resolved.z;
        }
      }
    }
    if (bestX === actor.x && bestZ === actor.z) return;
    actor.x = bestX;
    actor.z = bestZ;
    const support = this.supportHeight(actor.x, actor.z, actor.y);
    if (Math.abs(support - actor.y) <= STEP_HEIGHT + 0.02) actor.y = support;
    this.place(actor);
  }

  private buildCommanderSteps(actor: Actor): Array<{ x: number; z: number }> {
    return this.buildUnitSteps(actor, actor.goalX, actor.goalZ);
  }

  private fortApproach(actor: Actor): { x: number; z: number } | null {
    const dest =
      this.city.forts.find((fort) => Math.hypot(actor.goalX - fort.x, actor.goalZ - fort.z) < Math.max(2.4, Math.min(fort.halfX, fort.halfZ) - 0.4)) ??
      this.fortAt(actor.goalX, actor.goalZ, 0.1);
    const here = this.fortAt(actor.x, actor.z, 0.15);
    if (here && here !== dest) {
      const gate = this.pickGate(here, actor.x, actor.z, actor.goalX, actor.goalZ, true, actor.y + 0.95, actor.y > 0.45, actor.id);
      const toGate = Math.hypot(actor.x - gate.x, actor.z - gate.z);
      const toIn = Math.hypot(actor.x - gate.ix, actor.z - gate.iz);
      if (toGate > 2.4 && toIn > 1.15 && this.standClear(gate.ix, gate.iz, actor.y, actor.radius)) {
        return { x: gate.ix, z: gate.iz };
      }
      if (this.standClear(gate.ox, gate.oz, actor.y, actor.radius)) return { x: gate.ox, z: gate.oz };
      return { x: gate.x, z: gate.z };
    }
    if (!dest || here === dest) return null;
    const gate = this.pickGate(dest, actor.x, actor.z, actor.goalX, actor.goalZ, false, actor.y + 0.95, actor.y > 0.45, actor.id);
    if (!this.standClear(gate.ox, gate.oz, actor.y, actor.radius)) return null;
    const toOut = Math.hypot(actor.x - gate.ox, actor.z - gate.oz);
    const toGate = Math.hypot(actor.x - gate.x, actor.z - gate.z);
    const toIn = Math.hypot(actor.x - gate.ix, actor.z - gate.iz);
    if (toGate <= 1.35 || toIn + 0.2 < toOut) {
      if (this.standClear(gate.ix, gate.iz, actor.y, actor.radius)) return { x: gate.ix, z: gate.iz };
      return { x: gate.x, z: gate.z };
    }
    if (toOut <= 1.2) return null;
    const nearFort = Math.abs(actor.x - dest.x) < dest.halfX + 5.5 && Math.abs(actor.z - dest.z) < dest.halfZ + 5.5;
    const blocked = this.pathBlocked(actor.x, actor.z, actor.goalX, actor.goalZ, actor.y + 0.95);
    if (!nearFort && !blocked) return null;
    return { x: gate.ox, z: gate.oz };
  }

  private commanderRoute(actor: Actor): { x: number; z: number } {
    this.redirectElevatedGoal(actor);
    const approach = this.fortApproach(actor);
    if (approach) return approach;
    const navNow = this.nav.get(actor.id);
    const goalChanged = !navNow || Math.hypot(navNow.goalX - actor.goalX, navNow.goalZ - actor.goalZ) > 0.4;
    const step = navNow?.steps[navNow.index];
    const stepDist = step ? Math.hypot(step.x - actor.x, step.z - actor.z) : 0;
    const blocked = Boolean(step && stepDist > 1.6 && this.pathBlocked(actor.x, actor.z, step.x, step.z, actor.y + 0.95));
    const stale = Boolean(navNow && blocked && this.time - navNow.t > 0.55);
    if (goalChanged || stale || !navNow) {
      this.nav.set(actor.id, { goalX: actor.goalX, goalZ: actor.goalZ, steps: this.buildCommanderSteps(actor), index: 0, t: this.time });
    }
    const nav = this.nav.get(actor.id)!;
    while (nav.index < nav.steps.length - 1 && Math.hypot(nav.steps[nav.index].x - actor.x, nav.steps[nav.index].z - actor.z) < 1.35) {
      nav.index += 1;
    }
    while (nav.index < nav.steps.length - 1) {
      const step = nav.steps[nav.index];
      const next = nav.steps[nav.index + 1];
      const behind = (step.x - actor.x) * (next.x - step.x) + (step.z - actor.z) * (next.z - step.z) < 0;
      const stepDist = Math.hypot(step.x - actor.x, step.z - actor.z);
      const nextDist = Math.hypot(next.x - actor.x, next.z - actor.z);
      if (behind && nextDist + 0.2 < stepDist && !this.pathBlocked(actor.x, actor.z, next.x, next.z, actor.y + 0.95)) nav.index += 1;
      else break;
    }
    return nav.steps[nav.index] ?? { x: actor.goalX, z: actor.goalZ };
  }

  private steerCommander(actor: Actor, dt: number): void {
    if (this.aiFrozen) return;
    const route = this.commanderRoute(actor);
    const goalX = actor.goalX;
    const goalZ = actor.goalZ;
    actor.goalX = route.x;
    actor.goalZ = route.z;
    const beforeX = actor.x;
    const beforeZ = actor.z;
    this.steer(actor, dt, 1);
    if (Math.hypot(actor.x - beforeX, actor.z - beforeZ) < actor.speed * dt * 0.2) {
      const step = actor.speed * dt;
      const dx = route.x - beforeX;
      const dz = route.z - beforeZ;
      const base = Math.atan2(dx, dz);
      let bestX = actor.x;
      let bestZ = actor.z;
      let bestScore = Math.hypot(route.x - actor.x, route.z - actor.z);
      for (const turn of [0.6, -0.6, 1.2, -1.2, 1.8, -1.8, 2.4, -2.4]) {
        actor.x = beforeX;
        actor.z = beforeZ;
        const yaw = base + turn;
        this.moveActor(actor, Math.sin(yaw) * step, Math.cos(yaw) * step);
        const score = Math.hypot(route.x - actor.x, route.z - actor.z);
        const moved = Math.hypot(actor.x - beforeX, actor.z - beforeZ);
        if (moved > step * 0.25 && score < bestScore) {
          bestScore = score;
          bestX = actor.x;
          bestZ = actor.z;
        }
      }
      actor.x = bestX;
      actor.z = bestZ;
      const support = this.supportHeight(actor.x, actor.z, actor.y);
      if (Math.abs(support - actor.y) <= STEP_HEIGHT + 0.02) actor.y = support;
      this.place(actor);
    }
    actor.goalX = goalX;
    actor.goalZ = goalZ;
    if (Math.hypot(goalX - actor.x, goalZ - actor.z) < 1.35) {
      this.progress.set(actor.id, { x: actor.x, z: actor.z, t: this.time });
      return;
    }
    const mark = this.progress.get(actor.id);
    if (!mark || Math.hypot(actor.x - mark.x, actor.z - mark.z) > 0.9) {
      this.progress.set(actor.id, { x: actor.x, z: actor.z, t: this.time });
      return;
    }
    if (this.time - mark.t < 1.5) return;
    this.nav.delete(actor.id);
    this.sidestep(actor);
    this.progress.set(actor.id, { x: actor.x, z: actor.z, t: this.time });
  }

  /** Ground actors heading for a crane-top base route to its ladder foot first (AI ladder use). */
  private redirectElevatedGoal(actor: Actor): void {
    if (!this.city.craneRoutes.length || actor.y > 2 || this.aiTravel.busy(actor.id)) return;
    for (const route of this.city.craneRoutes) {
      const base = this.bases.find((b) => b.def.id === route.baseId);
      if (!base || base.owner === actor.faction) continue;
      if (Math.hypot(actor.goalX - base.def.x, actor.goalZ - base.def.z) < base.def.radius + 2.5) {
        actor.goalX = route.approachX;
        actor.goalZ = route.approachZ;
        this.ladderIntent.set(actor.id, { baseId: route.baseId, t: this.time });
        return;
      }
    }
  }

  /**
   * Scripted traversals for bots and commanders: ladders up cranes, ziplines between cranes, parachute drops
   * to the ship, dock and yard. Returns true while the actor is under traversal control.
   */
  private driveTraversal(actor: Actor, dt: number): boolean {
    if (this.inTravelSteer || (!this.city.craneRoutes.length && !this.city.dropPoints.length)) return false;
    // Spawn kit: actors that spawn on a crane deck carry one parachute; others must collect one at a station.
    if (!this.aiKitChecked.has(actor.id)) {
      this.aiKitChecked.add(actor.id);
      if (actor.y > 6 && this.city.chuteStations.length) this.aiChutes.add(actor.id);
    }
    if (actor.y > 6 && !this.aiChutes.has(actor.id) && this.atChuteStation(actor)) this.aiChutes.add(actor.id);
    const pose = this.aiTravel.advance(actor.id, dt);
    if (pose) {
      actor.x = pose.x;
      actor.y = pose.y;
      actor.z = pose.z;
      if (pose.done) {
        this.aiTravel.hold(actor.id, this.time + (pose.kind === "ladder" ? 0.5 : 2.2));
        this.aiWalk.delete(actor.id);
        if (pose.kind === "zip") this.aiHops.set(actor.id, (this.aiHops.get(actor.id) ?? 0) + 1);
        else if (pose.kind === "chute") this.aiHops.set(actor.id, 0);
      }
      this.place(actor);
      return true;
    }
    if (!this.aiTravel.ready(actor.id, this.time)) return false;

    if (actor.y > 6) {
      // Attackers on a crane they do not own stay to capture it.
      const crane = this.bases.find((b) => (b.def.y ?? 0) > 6 && Math.hypot(actor.x - b.def.x, actor.z - b.def.z) < b.def.radius + 1.5);
      // (A forced exit from stuck recovery overrides the "stay and capture" rule.)
      if (crane && crane.owner !== actor.faction && !this.aiWalk.has(actor.id)) return false;
      let walk = this.aiWalk.get(actor.id);
      if (!walk) {
        walk = this.chooseDeckExit(actor) ?? undefined;
        if (!walk) return false;
        this.aiWalk.set(actor.id, walk);
      }
      if (walk.fetch) {
        // Walking to a parachute station to pick up a new chute; re-plan the exit once it is in hand.
        if (this.atChuteStation(actor)) this.aiChutes.add(actor.id);
        if (this.aiChutes.has(actor.id) || this.time - walk.t > 8) {
          this.aiWalk.delete(actor.id);
          return false;
        }
      }
      if (!walk.fetch && (Math.hypot(walk.x - actor.x, walk.z - actor.z) < 1.0 || this.time - walk.t > 6)) {
        this.launchFromDeck(actor, walk);
        return this.aiTravel.busy(actor.id);
      }
      const goalX = actor.goalX;
      const goalZ = actor.goalZ;
      actor.goalX = walk.x;
      actor.goalZ = walk.z;
      this.inTravelSteer = true;
      this.steer(actor, dt, 1.15);
      this.inTravelSteer = false;
      actor.goalX = goalX;
      actor.goalZ = goalZ;
      return true;
    }

    const intent = this.ladderIntent.get(actor.id);
    if (actor.y < 2 && intent && this.time - intent.t < 0.8) {
      const route = this.city.craneRoutes.find((r) => r.baseId === intent.baseId);
      if (route && Math.hypot(actor.x - route.approachX, actor.z - route.approachZ) < 1.6) {
        this.aiTravel.startLadder(actor.id, [{ x: actor.x, y: actor.y, z: actor.z }, ...route.path]);
        this.ladderIntent.delete(actor.id);
        return true;
      }
    }
    return false;
  }

  private atChuteStation(actor: Actor): boolean {
    return this.city.chuteStations.some((c) => Math.abs(c.y - actor.y) < 1.5 && Math.hypot(c.x - actor.x, c.z - actor.z) < 1.9);
  }

  private chooseDeckExit(actor: Actor): { x: number; z: number; t: number; kind: "zip" | "chute"; station?: ZipStation; dp?: number; fetch?: boolean } | null {
    const hops = this.aiHops.get(actor.id) ?? 0;
    const roll = (actor.id * 37 + Math.floor(this.time / 3)) % 100;
    let station: ZipStation | null = null;
    let stationD = 18;
    for (const st of this.city.zipStations) {
      if (Math.abs(st.y - actor.y) > 1.5) continue;
      const d = Math.hypot(st.x - actor.x, st.z - actor.z);
      if (d < stationD) {
        stationD = d;
        station = st;
      }
    }
    const hasChute = this.aiChutes.has(actor.id);
    // Without a parachute the only drop is lethal, so zip (any time) or go fetch a chute from a station on this deck.
    if (station && hasChute && hops < 1 && roll < 45) return { x: station.x, z: station.z, t: this.time, kind: "zip", station };
    if (!hasChute) {
      let pick: { x: number; z: number } | null = null;
      let pickD = 40;
      for (const c of this.city.chuteStations) {
        if (Math.abs(c.y - actor.y) > 1.5) continue;
        const d = Math.hypot(c.x - actor.x, c.z - actor.z);
        if (d < pickD) {
          pickD = d;
          pick = c;
        }
      }
      if (pick) return { x: pick.x, z: pick.z, t: this.time, kind: "chute", fetch: true };
      return station ? { x: station.x, z: station.z, t: this.time, kind: "zip", station } : null;
    }
    let best = -1;
    let bestD = 40;
    this.city.dropPoints.forEach((dp, i) => {
      if (Math.abs(dp.y - actor.y) > 1.5) return;
      const d = Math.hypot(dp.x - actor.x, dp.z - actor.z);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    if (best < 0) return null;
    const dp = this.city.dropPoints[best];
    return { x: dp.x, z: dp.z, t: this.time, kind: "chute", dp: best };
  }

  private launchFromDeck(actor: Actor, walk: { kind: "zip" | "chute"; station?: ZipStation; dp?: number }): void {
    if (walk.kind === "zip" && walk.station) {
      const zip = this.city.zips.find((z) => z.id === walk.station!.zipId);
      const dest = this.city.zipStations.find((s) => s.zipId === walk.station!.zipId && s.end !== walk.station!.end);
      if (zip && dest) {
        const fromA = walk.station.end === "a";
        const start = { x: fromA ? zip.ax : zip.bx, y: (fromA ? zip.ay : zip.by) - 1.7, z: fromA ? zip.az : zip.bz };
        const end = { x: fromA ? zip.bx : zip.ax, y: (fromA ? zip.by : zip.ay) - 1.7, z: fromA ? zip.bz : zip.az };
        this.aiTravel.startZip(actor.id, [{ x: actor.x, y: actor.y, z: actor.z }, start, end, { x: dest.x, y: dest.y, z: dest.z }]);
        return;
      }
    }
    const dp = walk.dp !== undefined ? this.city.dropPoints[walk.dp] : null;
    if (!dp || !this.aiChutes.has(actor.id)) {
      // No drop point, or no parachute in hand: never jump (a two-story fall is lethal).
      this.aiWalk.delete(actor.id);
      return;
    }
    // Aim for the landing nearest a base the actor's side does not hold, alternating between actors.
    const hostile = this.bases.filter((b) => b.owner !== actor.faction);
    const ranked = dp.landings
      .map((l) => ({ l, d: Math.min(...hostile.map((b) => Math.hypot(b.def.x - l.x, b.def.z - l.z)), 999) }))
      .sort((a, b) => a.d - b.d);
    const pick = ranked[actor.id % 5 === 0 && ranked.length > 1 ? 1 : 0].l;
    const jitterX = ((actor.id * 13) % 7) - 3;
    const jitterZ = ((actor.id * 29) % 7) - 3;
    const lx = pick.x + jitterX * 0.5;
    const lz = pick.z + jitterZ * 0.5;
    this.aiChutes.delete(actor.id); // consumed as soon as it opens
    this.aiTravel.startChute(actor.id, { x: actor.x, y: actor.y, z: actor.z }, { x: lx, y: this.city.groundHeight(lx, lz), z: lz });
  }

  private steer(actor: Actor, dt: number, scale: number): void {
    if (this.aiFrozen && actor.kind !== "player") return;
    if (actor.kind !== "player" && this.driveTraversal(actor, dt)) return;
    const dx = actor.goalX - actor.x;
    const dz = actor.goalZ - actor.z;
    const dist = Math.hypot(dx, dz);
    const climbing = this.city.forts.some((fort) =>
      fort.corners.some((corner) => Math.hypot(actor.x - corner.stairX, actor.z - corner.stairZ) < 1.7 && actor.y < corner.y - 0.45),
    );
    if (dist < 0.6 && !climbing) return;
    if (dist < 0.08) return;
    const goalYaw = Math.atan2(dx, dz);
    if (actor.kind === "player") actor.yaw = goalYaw;
    else {
      // Turn smoothly toward the goal so yaw cannot snap back and forth against a wall.
      const d = Math.atan2(Math.sin(goalYaw - actor.yaw), Math.cos(goalYaw - actor.yaw));
      actor.yaw += Math.abs(d) < 0.01 ? d : Math.sign(d) * Math.min(Math.abs(d), 9 * dt);
    }
    const pace = actor.kind === "player" ? 1 : this.diffFor(actor).capture;
    const step = actor.speed * scale * pace * (actor.crouch ? 0.62 : 1) * dt;
    const beforeX = actor.x;
    const beforeZ = actor.z;
    this.moveActor(actor, (dx / dist) * step, (dz / dist) * step);
    if (Math.hypot(actor.x - beforeX, actor.z - beforeZ) < step * 0.25) {
      const base = Math.atan2(dx, dz);
      let bestX = actor.x;
      let bestZ = actor.z;
      let bestScore = Math.hypot(actor.goalX - actor.x, actor.goalZ - actor.z);
      let detour = this.detour.get(actor.id);
      if (!detour || detour.until < this.time) {
        detour = { side: actor.strafe >= 0 ? 1 : -1, until: this.time + 0.8 };
        this.detour.set(actor.id, detour);
      }
      const turns = detour.side >= 0 ? [0.7, -0.7, 1.3, -1.3, 1.9, -1.9, 2.5] : [-0.7, 0.7, -1.3, 1.3, -1.9, 1.9, -2.5];
      for (const turn of turns) {
        actor.x = beforeX;
        actor.z = beforeZ;
        const yaw = base + turn;
        this.moveActor(actor, Math.sin(yaw) * step, Math.cos(yaw) * step);
        const moved = Math.hypot(actor.x - beforeX, actor.z - beforeZ);
        const score = Math.hypot(actor.goalX - actor.x, actor.goalZ - actor.z);
        if (moved > step * 0.2 && score < bestScore + 0.35) {
          bestScore = score;
          bestX = actor.x;
          bestZ = actor.z;
        }
      }
      actor.x = bestX;
      actor.z = bestZ;
      if (actor.kind !== "player") {
        const support = this.supportHeight(actor.x, actor.z, actor.y);
        if (Math.abs(support - actor.y) <= STEP_HEIGHT + 0.02) actor.y = support;
      }
      this.place(actor);
    }
  }

  private moveActor(actor: Actor, mx: number, mz: number): void {
    const height = (actor.kind === "player" && this.crouch) || actor.crouch ? 1.2 : actor.height;
    const prevX = actor.x;
    const prevZ = actor.z;
    const next = resolveCircle(actor.x + mx, actor.z + mz, actor.radius, this.city.colliders, actor.y, height);
    const limit = this.city.half - 1.2;
    actor.x = Math.max(-limit, Math.min(limit, next.x));
    actor.z = Math.max(-limit, Math.min(limit, next.z));
    if (actor.kind === "player") {
      this.place(actor);
      return;
    }
    const support = this.supportHeight(actor.x, actor.z, actor.y);
    if (Math.abs(support - actor.y) <= STEP_HEIGHT + 0.02) actor.y = support;
    else {
      actor.x = prevX;
      actor.z = prevZ;
    }
    this.place(actor);
  }

  private supportHeight(x: number, z: number, feetY: number): number {
    return supportHeightAt(this.city.colliders, this.city.groundHeight, x, z, feetY, STEP_HEIGHT);
  }

  private findMantle(maxRise = MANTLE_MAX): { x: number; y: number; z: number } | null {
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const px = this.player.x + fx * 0.85;
    const pz = this.player.z + fz * 0.85;
    let best: { x: number; y: number; z: number; top: number } | null = null;
    for (const box of collidersNear(this.city.colliders, px - 0.4, px + 0.4, pz - 0.4, pz + 0.4)) {
      if (px < box.minX - 0.15 || px > box.maxX + 0.15 || pz < box.minZ - 0.15 || pz > box.maxZ + 0.15) continue;
      if (box.stair) continue; // staircases are walked, never climbed or vaulted
      const rise = box.maxY - this.player.y;
      if (rise < 0.55 || rise > maxRise + 0.02) continue;
      const standX = Math.max(box.minX + 0.35, Math.min(box.maxX - 0.35, px + fx * 0.35));
      const standZ = Math.max(box.minZ + 0.35, Math.min(box.maxZ - 0.35, pz + fz * 0.35));
      if (!best || box.maxY > best.top) best = { x: standX, y: box.maxY, z: standZ, top: box.maxY };
    }
    return best;
  }

  private nearbyDoor(): DoorDef | null {
    if (!this.player?.alive || this.player.y > 1.35) return null;
    let best: DoorDef | null = null;
    let bestD = 2.15;
    for (const door of this.city.doors) {
      const dist = Math.hypot(door.x - this.player.x, door.z - this.player.z);
      if (dist >= bestD || !this.facingPoint(door.x, door.z)) continue;
      bestD = dist;
      best = door;
    }
    return best;
  }

  private toggleDoor(door: DoorDef): void {
    setDoorOpen(door, !door.open);
    indexColliders(this.city.colliders);
    this.floater(door.open ? "DOOR OPEN" : "DOOR CLOSED");
  }

  private indoorShell(): CityMap["shells"][number] | null {
    if (!this.player) return null;
    for (const shell of this.city.shells) {
      if (
        this.player.x > shell.minX + 0.2 &&
        this.player.x < shell.maxX - 0.2 &&
        this.player.z > shell.minZ + 0.2 &&
        this.player.z < shell.maxZ - 0.2 &&
        this.player.y < shell.roofY - 0.35
      ) {
        return shell;
      }
    }
    return null;
  }

  private nearbyLadder(): LadderDef | null {
    let best: LadderDef | null = null;
    let bestD = 0.85;
    for (const ladder of this.city.ladders) {
      const d = Math.hypot(this.player.x - ladder.x, this.player.z - ladder.z);
      if (d < bestD && this.player.y < ladder.top + 0.4 && this.player.y > ladder.bottom - 0.7) {
        bestD = d;
        best = ladder;
      }
    }
    return best;
  }

  private updateVertical(dt: number, ix: number, iz: number, sprint: boolean): void {
    const jump = this.jumpQueued;
    const climb = this.climbQueued;
    this.jumpQueued = false;
    this.climbQueued = false;

    if (this.zipRide) {
      if (jump) {
        // Let go of the handle: fall (the parachute opens after a story).
        this.zipRide = null;
        this.grounded = false;
        this.vy = 0;
        this.peakY = this.player.y;
      } else if (this.updateZipRide(dt)) {
        return;
      }
    }

    if (this.mantle) {
      this.mantle.t += dt / 0.32;
      const t = Math.min(1, this.mantle.t);
      const ease = t * t * (3 - 2 * t);
      this.player.x = this.mantle.x0 + (this.mantle.x1 - this.mantle.x0) * ease;
      this.player.y = this.mantle.y0 + (this.mantle.y1 - this.mantle.y0) * ease + Math.sin(t * Math.PI) * 0.25;
      this.player.z = this.mantle.z0 + (this.mantle.z1 - this.mantle.z0) * ease;
      if (t >= 1) {
        this.player.y = this.mantle.y1;
        this.mantle = null;
        this.grounded = true;
        this.vy = 0;
      }
      this.place(this.player);
      return;
    }

    if (this.ladder) {
      if (jump) {
        this.ladder = null;
        this.vy = JUMP_SPEED * 0.45;
        this.grounded = false;
        this.player.x += Math.sin(this.yaw) * -0.4;
        this.player.z += Math.cos(this.yaw) * -0.4;
      } else {
        const climbInput = -iz;
        this.peakY = this.player.y; // ladders are never a free fall
        this.player.x = this.ladder.x + this.ladder.nx * 0.28;
        this.player.z = this.ladder.z + this.ladder.nz * 0.28;
        this.player.y += climbInput * 3.4 * dt;
        this.vy = 0;
        if (this.player.y >= this.ladder.top - 0.05 && climbInput > 0.1) {
          this.player.x = this.ladder.roofX;
          this.player.z = this.ladder.roofZ;
          this.player.y = this.ladder.top;
          this.ladder = null;
          this.grounded = true;
        } else if (this.player.y <= this.ladder.bottom + 0.02 && climbInput < -0.1) {
          this.player.y = this.supportHeight(this.player.x, this.player.z, this.ladder.bottom + 0.2);
          this.ladder = null;
          this.grounded = true;
        } else {
          this.player.y = Math.max(this.ladder.bottom, Math.min(this.ladder.top, this.player.y));
          this.grounded = false;
        }
        this.place(this.player);
        return;
      }
    }

    const ladder = this.nearbyLadder();
    const towardLadder = ladder
      ? (Math.sin(this.yaw) * ladder.nx + Math.cos(this.yaw) * ladder.nz) < -0.15 || -iz > 0.35
      : false;
    if (ladder && this.grounded && towardLadder && Math.hypot(this.player.x - ladder.x, this.player.z - ladder.z) < 0.7) {
      this.ladder = ladder;
      this.player.x = ladder.x + ladder.nx * 0.28;
      this.player.z = ladder.z + ladder.nz * 0.28;
      this.place(this.player);
      return;
    }

    // Auto-vault: running straight into a low obstacle (low wall, sandbags, crate) vaults over it without JMP.
    const autoVault =
      this.grounded && !this.crouch && this.slideT <= 0 && !this.hasMinigun() && -iz > 0.6 && Math.hypot(this.mvx, this.mvz) > 1.2
        ? this.findMantle(AUTO_VAULT_MAX)
        : null;
    const mantle = autoVault ?? ((climb || jump) && this.grounded ? this.findMantle() : null);
    if (mantle && this.grounded) {
      this.mantle = {
        t: 0,
        x0: this.player.x,
        y0: this.player.y,
        z0: this.player.z,
        x1: mantle.x,
        y1: mantle.y,
        z1: mantle.z,
      };
      this.grounded = false;
      return;
    }

    if (jump && this.grounded && !this.crouch) {
      this.vy = JUMP_SPEED;
      this.grounded = false;
      this.trackingJump = true;
      this.jumpStartY = this.player.y;
      this.jumpPeak = 0;
    }

    // Parachute: auto-deploys after falling further than one story; glide forward along the camera heading.
    if (this.grounded) this.peakY = this.player.y;
    else this.peakY = Math.max(this.peakY, this.player.y);
    if (!this.chuteOpen && this.chuteEquipped && !this.grounded && this.vy < 0 && this.peakY - this.player.y > ONE_STORY_HEIGHT) {
      this.openChute();
    }
    if (this.chuteOpen && (jump || this.grounded)) this.closeChute();
    let speed = this.player.speed * (sprint ? 1.55 : 1) * (this.crouch ? 0.55 : 1) * (this.grounded ? 1 : 0.92) * (this.hasMinigun() ? 0.6 : 1);
    if (this.chuteOpen) {
      speed = glideSpeed(-iz);
      ix *= 0.6;
      iz = -1;
    }
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    let mx: number;
    let mz: number;
    if (this.chuteOpen) {
      mx = (-ix * cos - iz * sin) * speed * dt;
      mz = (ix * sin - iz * cos) * speed * dt;
      this.mvx = this.mvz = 0;
    } else {
      // Smooth acceleration / deceleration: ease the input vector instead of snapping velocity.
      const want = Math.hypot(ix, iz);
      const have = Math.hypot(this.mvx, this.mvz);
      const rate = !this.grounded ? ACCEL_AIR : want > have ? ACCEL_GROUND : DECEL_GROUND;
      const k = Math.min(1, rate * dt);
      this.mvx += (ix - this.mvx) * k;
      this.mvz += (iz - this.mvz) * k;
      if (Math.hypot(this.mvx, this.mvz) < 0.01 && want < 0.01) this.mvx = this.mvz = 0;
      // Camera-right is (-cos, sin) for forward (sin, cos); stick/keys +x must strafe right.
      mx = (-this.mvx * cos - this.mvz * sin) * speed * dt;
      mz = (this.mvx * sin - this.mvz * cos) * speed * dt;
    }
    if (this.slideT > 0 && this.grounded) {
      // Slide: committed direction, fast at first and easing down to the crouch-walk speed.
      this.slideT = Math.max(0, this.slideT - dt);
      const f = this.slideT / SLIDE_TIME;
      const base = this.player.speed * (0.55 + (1.55 - 0.55) * f * f);
      mx = this.slideX * base * dt;
      mz = this.slideZ * base * dt;
    } else if (this.slideT > 0) {
      this.slideT = 0;
    }
    this.lastMoveX = mx;
    this.lastMoveZ = mz;
    this.moveActor(this.player, mx, mz);

    const steps = 4;
    const sdt = dt / steps;
    for (let i = 0; i < steps; i++) {
      if (!this.grounded) {
        if (this.chuteOpen) {
          // Smooth controlled descent: ease the fall speed toward a steady sink rate.
          this.vy += (-CHUTE_FALL - this.vy) * Math.min(1, 4.5 * sdt);
        } else {
          this.vy -= GRAVITY * sdt;
        }
        this.player.y += this.vy * sdt;
      }
      const support = this.supportHeight(this.player.x, this.player.z, this.player.y);
      if (this.grounded) {
        if (support >= this.player.y - STEP_HEIGHT && support <= this.player.y + STEP_HEIGHT) {
          this.player.y = support;
        } else if (support < this.player.y - STEP_HEIGHT) {
          this.grounded = false;
          this.vy = 0;
        }
      } else if (this.vy <= 0 && this.player.y <= support + 0.04) {
        // Free fall of two stories or more kills, unless a parachute is open (zipline and ladder rides reset peakY).
        const lethal = isLethalFall(this.peakY, support, this.chuteOpen);
        const dropped = this.peakY - support;
        if (dropped > 0.7 && !lethal) this.landDip = Math.min(0.26, 0.05 + dropped * 0.035);
        this.player.y = support;
        this.vy = 0;
        this.grounded = true;
        this.trackingJump = false;
        if (lethal) {
          this.closeChute();
          this.place(this.player);
          this.fallKill(this.player);
          return;
        }
      }
      if (this.trackingJump) this.jumpPeak = Math.max(this.jumpPeak, this.player.y - this.jumpStartY);
    }

    if (this.player.y < -2) {
      this.player.y = this.city.groundHeight(this.player.x, this.player.z);
      this.vy = 0;
      this.grounded = true;
      this.peakY = this.player.y;
    }
    if (this.chuteOpen && this.grounded) this.closeChute();
    if (this.chuteOpen && this.chuteMesh) {
      this.chuteMesh.position.set(this.player.x, this.player.y, this.player.z);
      this.chuteMesh.rotation.y = this.yaw;
      this.chuteMesh.visible = !this.firstPerson;
    } else if (this.chuteMesh) {
      this.closeChute();
    }
    this.place(this.player);
  }

  /** Spawning on a crane top comes with a parachute; any other spawn clears it. Also resets zipline state. */
  /** Match start position: beside the HQ. The residential map starts just outside the HQ fort. */
  private spawnAtHome(kind: "player" | "commander", faction: "blue" | "red", dx: number, hp: number, shield: number): Actor {
    if (this.mapId === "residential") return this.spawnActor(kind, faction, dx, faction === "blue" ? -43.4 : 43.4, hp, shield);
    const hq = this.city.bases.find((b) => b.home === faction);
    return this.spawnActor(kind, faction, (hq?.x ?? 0) + dx * 0.6, hq?.z ?? 0, hp, shield);
  }

  private grantSpawnChute(): void {
    this.closeChute();
    this.zipRide = null;
    this.chuteEquipped = this.city.chuteStations.length > 0 && this.player.y > 6;
    this.peakY = this.player.y;
  }

  private openChute(): void {
    this.chuteOpen = true;
    this.chuteEquipped = false; // single use: consumed as soon as it opens; pick up a new one at a parachute station
    this.chuteMesh = makeCanopy(0xd8742a);
    this.scene.add(this.chuteMesh);
    this.audio.ui();
    this.floater("PARACHUTE DEPLOYED");
  }

  private closeChute(): void {
    this.chuteOpen = false;
    const mesh = this.chuteMesh;
    this.chuteMesh = null;
    if (!mesh) return;
    mesh.visible = false;
    this.scene.remove(mesh);
    mesh.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    });
  }

  private zipStationNear(): ZipStation | null {
    if (!this.player?.alive) return null;
    let best: ZipStation | null = null;
    let bestD = 1.9;
    for (const station of this.city.zipStations) {
      if (Math.abs(this.player.y - station.y) > 1.2) continue;
      const d = Math.hypot(station.x - this.player.x, station.z - this.player.z);
      if (d < bestD) {
        bestD = d;
        best = station;
      }
    }
    return best;
  }

  private chuteStationNear(): boolean {
    if (!this.player?.alive) return false;
    return this.city.chuteStations.some((c) => Math.abs(this.player.y - c.y) < 1.2 && Math.hypot(c.x - this.player.x, c.z - this.player.z) < 1.9);
  }

  private startZip(station: ZipStation): void {
    const index = this.city.zips.findIndex((z) => z.id === station.zipId);
    if (index < 0) return;
    const zip = this.city.zips[index];
    const length = Math.hypot(zip.bx - zip.ax, zip.bz - zip.az);
    this.closeChute();
    this.zipRide = { zip: index, reverse: station.end === "b", t: 0, dur: length / ZIP_SPEED };
    this.grounded = false;
    this.vy = 0;
    this.ladder = null;
    this.floater("ZIPLINE");
  }

  /** Rides the cable; jump to let go. Returns true while riding. */
  private updateZipRide(dt: number): boolean {
    const ride = this.zipRide;
    if (!ride) return false;
    const zip = this.city.zips[ride.zip];
    ride.t = Math.min(1, ride.t + dt / ride.dur);
    const u = ride.reverse ? 1 - ride.t : ride.t;
    // Hang about 1.7 below the cable.
    this.player.x = zip.ax + (zip.bx - zip.ax) * u;
    this.player.z = zip.az + (zip.bz - zip.az) * u;
    this.player.y = zip.ay + (zip.by - zip.ay) * u - 1.7;
    this.vy = 0;
    this.grounded = false;
    this.place(this.player);
    if (ride.t >= 1) {
      // Step off onto the destination deck, beside the far zipline station.
      const dest = this.city.zipStations.find((s) => s.zipId === zip.id && s.end === (ride.reverse ? "a" : "b"));
      this.zipRide = null;
      if (dest) {
        this.player.x = dest.x;
        this.player.z = dest.z;
        this.player.y = dest.y;
      }
      this.grounded = true;
      this.peakY = this.player.y;
    }
    return true;
  }

  private place(actor: Actor): void {
    const wide = actor.kind === "bot" ? 1 : 1.12;
    actor.model.root.scale.set(wide, wide * (1 - 0.32 * actor.model.anim.crouchK), wide);
    actor.model.root.position.set(actor.x, actor.y, actor.z);
    actor.model.root.rotation.y = actor.yaw;
    if (actor.kind !== "player" && !actor.turretId && this.player && this.commander) {
      const aim = this.aimPoint(actor);
      if (aim) {
        const originY = actor.y + (actor.crouch ? 0.92 : 1.25);
        actor.pitch = Math.atan2(aim.y - originY, Math.hypot(aim.x - actor.x, aim.z - actor.z) || 1);
      } else {
        actor.pitch = 0;
      }
    }
    actor.model.gun.rotation.x = -actor.pitch;
    actor.model.flash.position.set(0.28, 1.22 + Math.sin(actor.pitch) * 0.55, 0.2 + Math.cos(actor.pitch) * 0.65);
    actor.model.root.visible = actor.alive && !(actor.kind === "player" && this.firstPerson);
    if (actor.flash > 0) {
      actor.flash -= 0.016;
      actor.model.flash.visible = actor.flash > 0;
    }
  }

  private updateBases(dt: number): void {
    this.refreshLocks();
    for (const base of this.bases) {
      const playerIn = this.sideInBase("blue", base);
      const enemyIn = this.sideInBase("red", base);
      base.contested = playerIn && enemyIn;
      if (this.spectator() && base.contested && !this.contestLogged.has(base.def.id)) {
        this.contestLogged.add(base.def.id);
        this.log("contest", `${base.def.name} contested by both commanders.`);
      }
      if (!base.contested) this.contestLogged.delete(base.def.id);
      this.watchBase(base);
      if (base.locked || base.contested || (!playerIn && !enemyIn)) {
        if (!playerIn && !enemyIn) base.progress = Math.max(0, base.progress - dt * 0.15);
        if (!playerIn && !enemyIn) base.capturing = null;
        this.paintBase(base);
        this.tickSpawn(base, dt);
        continue;
      }
      const faction: Faction = playerIn ? "blue" : "red";
      if (base.owner === faction) {
        base.progress = 0;
        base.capturing = null;
        this.paintBase(base);
        this.tickSpawn(base, dt);
        continue;
      }
      const rate = this.spectator()
        ? 1
        : faction === "blue"
          ? 1 + this.save.upgrades.capture * 0.08
          : 0.92;
      const step = stepCapture(base, faction, dt, rate);
      if (step && (step.neutralized || step.captured) && (step.previous === "red" || step.previous === "blue")) {
        this.rally.set(base.def.id, { since: this.time, until: this.time + 50, loser: step.previous });
      }
      if (step?.neutralized) {
        // Stage 1 done: enemy flag drops, base is unowned, enemy spawning stops (tickSpawn skips neutral).
        base.spawn = BOT_SPAWN_GAP;
        base.spawnPaused = false;
        base.spawnBlock = "";
        if (!this.spectator()) {
          if (step.previous === "blue") this.audio.baseLost();
          else this.audio.capture();
          this.alertBanner(`BASE NEUTRALIZED — ${base.def.name}`);
        }
        this.announce(`${faction === "blue" ? "Blue" : "Red"} neutralized ${base.def.name}`);
        this.log("neutralize", `${faction === "blue" ? "Blue" : "Red"} neutralized ${base.def.name}.`);
        this.refreshLocks();
        this.resetBaseTurrets(base.def.id);
      }
      if (step?.captured) {
        const previous = step.previous;
        if (!this.spectator() && faction === "red" && previous === "blue") {
          this.audio.baseLost();
          this.audio.radio("lost");
          this.alertBanner(`BASE LOST — ${base.def.name}`);
        } else {
          this.audio.capture();
          this.audio.radio("capture");
          if (faction === "blue" && !this.spectator()) {
            this.alertBanner(`BASE CAPTURED — ${base.def.name}`);
            this.addStreak();
          }
        }
        this.announce(`${faction === "blue" ? "Blue" : "Red"} captured ${base.def.name}`);
        for (const unit of this.commanders()) {
          if (unit.alive && unit.faction === faction && Math.hypot(unit.x - base.def.x, unit.z - base.def.z) <= base.def.radius) unit.captures += 1;
        }
        this.score[faction].captures += 1;
        base.spawn = BOT_SPAWN_GAP;
        base.spawnPaused = false;
        base.spawnBlock = "";
        if (this.spectator()) {
          const side = faction === "blue" ? this.duel.blue : this.duel.red;
          side.basesCaptured += 1;
          side.coins += base.def.home ? 80 : 40;
          const flip = previous === "blue" || previous === "red" ? ` from ${previous}` : previous === "neutral" ? " from neutral" : "";
          this.log("capture", `${faction === "blue" ? "Blue" : "Red"} captured ${base.def.name}${flip}. Spawn clock reset to 10s.`);
        } else {
          this.log("capture", `${faction === "blue" ? "Blue" : "Red"} captured ${base.def.name}. Spawn clock reset to 10s.`);
        }
        if (faction === "blue") {
          this.stats.captures += 1;
          this.award(base.def.home ? COIN_HOME_CAPTURE : COIN_CAPTURE, "Base captured", "captures");
        }
        this.refreshLocks();
        this.resetBaseTurrets(base.def.id);
      }
      this.paintBase(base);
      this.tickSpawn(base, dt);
    }
  }

  /** Alert when a friendly base becomes contested or comes under attack. */
  private watchBase(base: BaseState): void {
    const prev = this.baseWatch.get(base.def.id) ?? { contested: false, attacked: false };
    const mine = base.owner === "blue";
    const contested = mine && base.contested;
    const attacked = mine && !base.contested && base.capturing === "red";
    if (!this.spectator()) {
      if (contested && !prev.contested) {
        this.audio.alarm();
        this.alertBanner(`CONTESTED — ${base.def.name}`);
      } else if (attacked && !prev.attacked) {
        this.audio.alarm();
        this.alertBanner(`UNDER ATTACK — ${base.def.name}`);
      }
    }
    prev.contested = contested;
    prev.attacked = attacked;
    this.baseWatch.set(base.def.id, prev);
  }

  private tickSpawn(base: BaseState, dt: number): void {
    if (!this.botsEnabled || (base.owner !== "blue" && base.owner !== "red")) {
      base.spawnPaused = false;
      base.spawnBlock = "";
      return;
    }
    const block = this.spawnBlockReason(base);
    if (block) {
      if (!base.spawnPaused || base.spawnBlock !== block) {
        this.log("spawn-pause", `${base.def.name} spawn paused: ${block}.`);
      }
      base.spawnPaused = true;
      base.spawnBlock = block;
      return;
    }
    if (base.spawnPaused) {
      this.log("spawn-resume", `${base.def.name} spawn resumed with ${base.spawn.toFixed(1)}s left.`);
      base.spawnPaused = false;
      base.spawnBlock = "";
    }
    if (this.liveBotsFor(base) >= BOTS_PER_BASE) return;
    base.spawn -= dt;
    if (base.spawn > 0) return;
    base.spawn = BOT_SPAWN_GAP;
    this.spawnBot(base);
  }

  private spawnBlockReason(base: BaseState): string {
    if (base.contested) return "contested";
    const enemy = base.owner === "blue" ? "red" : "blue";
    const intruder = this.living().find((unit) => unit.faction === enemy && this.insideBaseZone(unit.x, unit.z, base));
    if (!intruder) return "";
    if (intruder.kind === "bot") return "enemy bot inside";
    return "enemy commander inside";
  }

  private refreshLocks(): void {
    for (const faction of ["blue", "red"] as const) {
      const others = this.bases.filter((b) => b.owner === faction && b.def.home !== faction).length;
      const home = this.bases.find((b) => b.def.home === faction);
      if (!home) continue;
      const locked = others > 0;
      if (home.locked && !locked) {
        this.announce(`${faction === "blue" ? "Blue" : "Red"} headquarters is vulnerable!`);
        this.audio.alarm();
        this.homeLockAnnounced[faction] = true;
        this.log("unlock", `${faction === "blue" ? "Blue" : "Red"} headquarters unlocked.`);
      }
      if (!home.locked && locked) {
        this.homeLockAnnounced[faction] = false;
        this.log("lock", `${faction === "blue" ? "Blue" : "Red"} headquarters locked.`);
      }
      home.locked = locked;
    }
  }

  private syncTurretOwners(): void {
    for (const turret of this.turrets) {
      const base = this.bases.find((b) => b.def.id === turret.baseId);
      turret.owner = base?.owner ?? "neutral";
      this.paintTurret(turret);
    }
  }

  private resetBaseTurrets(baseId: string): void {
    for (const turret of this.turrets) {
      if (turret.baseId !== baseId) continue;
      if (turret.manned) this.vacateTurret(this.gunnerOf(turret));
      turret.hp = turret.maxHp;
      turret.disabled = 0;
      turret.cooldown = 0.35;
      turret.burstLeft = 0;
      turret.acquire = 0;
      this.paintTurret(turret);
    }
    this.syncTurretOwners();
  }

  private paintTurret(turret: TurretState): void {
    const color = turret.disabled > 0 ? 0x5a6168 : turret.owner === "blue" ? 0x3d8bfd : turret.owner === "red" ? 0xe24b4b : 0xe2b15a;
    (turret.model.light.material as THREE.MeshBasicMaterial).color.setHex(color);
    turret.model.smoke.visible = turret.disabled > 0;
    (turret.model.smoke.material as THREE.MeshBasicMaterial).opacity = turret.disabled > 0 ? 0.42 : 0;
    if (turret.disabled > 0) turret.model.head.rotation.x = 0.55;
    else if (!turret.manned) turret.model.head.rotation.x = 0;
  }

  // ---- Manned mortar pits (player only; no bot or AI-commander code path references `mortars`) ----

  private mortarRange(): number {
    return mortarMaxRange(this.city.half);
  }

  private nearbyMortar(): MortarState | null {
    if (!this.player?.alive || this.spectator() || this.mannedTurret) return null;
    for (const pit of this.mortars) {
      if (pit.faction !== this.player.faction) continue;
      const base = this.bases.find((b) => b.def.id === pit.baseId);
      if (!base || base.owner !== pit.faction) continue;
      if (Math.hypot(pit.x - this.player.x, pit.z - this.player.z) > MORTAR_USE_RANGE) continue;
      if (Math.abs(this.player.y - pit.y) > 1.2) continue;
      if (!this.facingPoint(pit.x, pit.z)) continue;
      return pit;
    }
    return null;
  }

  private enterMortar(pit: MortarState): void {
    if (this.mannedMortar || !this.player.alive) return;
    if (this.hasMinigun()) {
      this.announce("Can't use a mortar with the Minigun.");
      return;
    }
    this.closeChute();
    this.mannedMortar = pit;
    this.ladder = null;
    this.mantle = null;
    this.mouseDown = false;
    this.fireHeld = false;
    this.fireLeftHeld = false;
    this.fireLeftId = -1;
    $("btn-fire-left").classList.remove("held");
    this.endJoy("stick");
    const aim = clampToRange(pit.x, pit.z, pit.aimX, pit.aimZ, this.mortarRange());
    pit.aimX = aim.x;
    pit.aimZ = aim.z;
    if (document.pointerLockElement) document.exitPointerLock();
    this.mortarOverlay.open({ x: pit.x, z: pit.z }, this.mortarRange(), this.city.half);
    this.announce("Manning mortar");
  }

  private exitMortar(): void {
    if (this.artilleryOpen) this.cancelArtillery();
    if (!this.mannedMortar) return;
    this.mannedMortar = null;
    this.mortarOverlay.close();
  }

  private aimMortar(x: number, z: number): void {
    const pit = this.mannedMortar;
    if (!pit) return;
    const aim = clampToRange(pit.x, pit.z, x, z, this.mortarRange());
    pit.aimX = aim.x;
    pit.aimZ = aim.z;
  }

  private fireMortar(): void {
    const pit = this.mannedMortar;
    if (!pit || pit.phase !== "ready" || !this.player.alive) return;
    const dist = Math.hypot(pit.aimX - pit.x, pit.aimZ - pit.z);
    const yaw = Math.atan2(pit.aimX - pit.x, pit.aimZ - pit.z);
    const muzzle = muzzleOf(pit, yaw);
    const mesh = makeGrenadeMesh();
    mesh.position.set(muzzle.x, muzzle.y, muzzle.z);
    this.scene.add(mesh);
    pit.tube.rotation.y = yaw;
    pit.shell = {
      mesh,
      sx: muzzle.x,
      sy: muzzle.y,
      sz: muzzle.z,
      tx: pit.aimX,
      tz: pit.aimZ,
      t: 0,
      duration: mortarFlightTime(dist, this.mortarRange()),
      peak: shellPeak(dist),
    };
    pit.phase = "flight";
    pit.shots += 1;
    this.pingShot(pit.faction, pit.x, pit.z);
    this.audio.gun("rocket");
    this.incomingShell(pit.aimX, pit.aimZ, pit.shell.duration);
    this.log("mortar", `${pit.id} fired at ${pit.aimX.toFixed(1)},${pit.aimZ.toFixed(1)} (${pit.shell.duration.toFixed(1)}s flight).`);
  }

  private updateMortars(dt: number): void {
    const point = { x: 0, y: 0, z: 0 };
    for (const pit of this.mortars) {
      if (pit.phase === "flight" && pit.shell) {
        const shell = pit.shell;
        shell.t += dt;
        shellPosition(shell, point);
        shell.mesh.position.set(point.x, point.y, point.z);
        shell.mesh.rotation.x += dt * 6;
        shell.mesh.rotation.z += dt * 4;
        if (shell.t >= shell.duration) {
          this.scene.remove(shell.mesh);
          pit.shell = null;
          // Same blast as a small propane tank: radius, damage, and chain reactions into cars and tanks.
          this.blastAt(shell.tx, 0.48, shell.tz, MORTAR_BLAST_RADIUS, MORTAR_BLAST_DAMAGE, true, pit.faction, "propane", this.player?.id ?? 0);
          pit.phase = "reloading";
          pit.reload = MORTAR_RELOAD_AFTER_IMPACT;
        }
      } else if (pit.phase === "reloading") {
        pit.reload -= dt;
        if (pit.reload <= 0) {
          pit.reload = 0;
          pit.phase = "ready";
        }
      }
      if (pit === this.mannedMortar && pit.phase === "ready") pit.tube.rotation.y = Math.atan2(pit.aimX - pit.x, pit.aimZ - pit.z);
    }
    this.updateArtillery(dt);
    if (this.artilleryOpen) {
      const ov = this.overlayData();
      this.mortarOverlay.draw(this.city, this.artilleryAim, null, ov.units, ov.bases, ov.facing);
      return;
    }
    const pit = this.mannedMortar;
    if (!pit) return;
    const dist = Math.hypot(pit.aimX - pit.x, pit.aimZ - pit.z);
    const flight = pit.shell ? pit.shell.duration : mortarFlightTime(dist, this.mortarRange());
    const eta = pit.shell ? Math.max(0, pit.shell.duration - pit.shell.t) : 0;
    this.mortarOverlay.setStatus(pit.phase, pit.reload, dist, flight, eta);
    const shellPos = pit.shell ? (shellPosition(pit.shell, point), { x: point.x, z: point.z }) : null;
    const ov = this.overlayData();
    this.mortarOverlay.draw(this.city, { x: pit.aimX, z: pit.aimZ }, shellPos, ov.units, ov.bases, ov.facing);
  }

  private pingShot(faction: string, x: number, z: number): void {
    if (faction === this.player?.faction) return;
    this.firePings.push({ x, z, t: this.time });
    if (this.firePings.length > 60) this.firePings.shift();
  }

  /** Units, bases and player arrow drawn on the full-screen targeting map. */
  private overlayData(): {
    units: OverlayUnit[];
    bases: Array<{ x: number; z: number; color: string; name: string }>;
    facing: { x: number; z: number; yaw: number } | null;
  } {
    const units: OverlayUnit[] = [];
    const uav = this.time < this.uavUntil;
    const mine = this.player.faction;
    for (const bot of this.bots) {
      if (!bot.alive || (bot.faction !== mine && !uav)) continue;
      units.push({ x: bot.x, z: bot.z, color: bot.faction === "blue" ? "#8cbcff" : "#ff9a9a", r: 3 });
    }
    for (const unit of this.commanders()) {
      if (!unit.alive || (unit.faction !== mine && !uav)) continue;
      units.push({ x: unit.x, z: unit.z, color: unit === this.player ? "#ffffff" : unit.faction === "blue" ? "#9ec5ff" : "#ffd36a", r: 5 });
    }
    this.firePings = this.firePings.filter((p) => this.time - p.t < 3);
    for (const p of this.firePings) {
      const k = 1 - (this.time - p.t) / 3;
      units.push({ x: p.x, z: p.z, color: `rgba(255,50,50,${(0.35 + 0.65 * k).toFixed(2)})`, r: 4 + 5 * (1 - k) });
    }
    const bases = this.bases.map((b) => ({ x: b.def.x, z: b.def.z, color: b.owner === "blue" ? "#3d8bfd" : b.owner === "red" ? "#e24b4b" : "#d5dde6", name: b.def.name }));
    const facing = this.player.alive ? { x: this.player.x, z: this.player.z, yaw: this.yaw } : null;
    return { units, bases, facing };
  }

  mortarSnapshot(): unknown[] {
    return this.mortars.map((m) => ({
      id: m.id,
      baseId: m.baseId,
      faction: m.faction,
      x: m.x,
      z: m.z,
      phase: m.phase,
      reload: m.reload,
      aimX: m.aimX,
      aimZ: m.aimZ,
      shots: m.shots,
      flight: m.shell ? { t: m.shell.t, duration: m.shell.duration } : null,
      manned: m === this.mannedMortar,
      maxRange: this.mortarRange(),
    }));
  }

  /** Test hooks. */
  useMortar(): boolean {
    const pit = this.nearbyMortar();
    if (!pit) return false;
    this.enterMortar(pit);
    return true;
  }

  aimMortarAt(x: number, z: number): void {
    this.aimMortar(x, z);
  }

  fireMortarNow(): void {
    this.fireMortar();
  }

  leaveMortar(): void {
    this.exitMortar();
  }

  private nearbyTurret(): TurretState | null {
    let best: TurretState | null = null;
    let bestD = 2.7;
    for (const turret of this.turrets) {
      if (turret.disabled > 0 || turret.manned) continue;
      const d = Math.hypot(this.player.x - turret.x, this.player.z - turret.z);
      if (d < bestD && Math.abs(this.player.y - turret.y) < 0.7) {
        bestD = d;
        best = turret;
      }
    }
    return best;
  }

  private enterTurret(turret: TurretState): void {
    if (turret.disabled > 0 || turret.manned) return;
    if (this.hasMinigun()) {
      this.announce("Can't man a turret with the Minigun.");
      return;
    }
    this.exitTurret();
    this.closeChute();
    this.mannedTurret = turret;
    turret.manned = true;
    turret.gunnerId = this.player.id;
    this.player.turretId = turret.id;
    this.ladder = null;
    this.mantle = null;
    this.viewBeforeTurret = this.firstPerson;
    this.setFirstPerson(true);
    this.holdTurretSeat();
    this.announce("Manning turret");
  }

  private exitTurret(): void {
    if (!this.mannedTurret) return;
    this.vacateTurret(this.player);
  }

  private holdTurretSeat(): void {
    const turret = this.mannedTurret;
    if (!turret) return;
    this.seatGunner(this.player, turret, this.yaw);
    this.grounded = true;
    this.vy = 0;
  }

  private gunnerOf(turret: TurretState): Actor | null {
    if (turret.gunnerId == null) return null;
    return [this.player, this.commander, ...this.extraCommanders, ...this.bots].find((actor) => actor.id === turret.gunnerId) ?? null;
  }

  private seatGunner(gunner: Actor, turret: TurretState, yaw: number): void {
    gunner.x = turret.x - Math.sin(yaw) * 0.78;
    gunner.z = turret.z - Math.cos(yaw) * 0.78;
    gunner.y = turret.y;
    gunner.yaw = yaw;
    this.place(gunner);
  }

  private mountTurret(gunner: Actor, turret: TurretState): void {
    if (turret.disabled > 0 || turret.manned || !gunner.alive) return;
    if (gunner.turretId) this.vacateTurret(gunner);
    turret.manned = true;
    turret.gunnerId = gunner.id;
    turret.acquire = 0;
    turret.burstLeft = 0;
    gunner.turretId = turret.id;
    if (gunner.kind === "player") this.mannedTurret = turret;
    this.seatGunner(gunner, turret, turret.yaw);
    this.log("turret", `${gunner.label} manned ${turret.id}.`);
  }

  private vacateTurret(gunner: Actor | null): void {
    if (!gunner) return;
    const turret = this.turrets.find((item) => item.id === gunner.turretId) ?? this.turrets.find((item) => item.gunnerId === gunner.id) ?? null;
    gunner.turretId = null;
    if (gunner.kind === "player") {
      if (this.mannedTurret && this.viewBeforeTurret !== null) this.setFirstPerson(this.viewBeforeTurret);
      this.viewBeforeTurret = null;
      this.mannedTurret = null;
    }
    if (!turret) return;
    turret.manned = false;
    turret.gunnerId = null;
    turret.burstLeft = 0;
    turret.acquire = 0;
    turret.cooldown = Math.max(turret.cooldown, 0.2);
    if (gunner.alive) {
      gunner.x = turret.x - Math.sin(turret.yaw) * 1.2;
      gunner.z = turret.z - Math.cos(turret.yaw) * 1.2;
      gunner.y = turret.y;
      this.place(gunner);
    }
    if (gunner.kind === "player") {
      this.grounded = true;
      this.vy = 0;
    }
  }

  private canReachTurret(actor: Actor, turret: TurretState): boolean {
    return Math.hypot(actor.x - turret.x, actor.z - turret.z) < 2.4 && Math.abs(actor.y - turret.y) < 0.55;
  }

  private turretCorner(turret: TurretState): FortAnchor["corners"][number] | null {
    const fort = this.city.forts.find((item) => item.baseId === turret.baseId);
    return fort?.corners.find((corner) => Math.hypot(corner.x - turret.x, corner.z - turret.z) < 0.2) ?? null;
  }

  private turretApproach(turret: TurretState, actor: Actor): { x: number; z: number } {
    const corner = this.turretCorner(turret);
    if (!corner) return { x: turret.x, z: turret.z };
    if (actor.y < turret.y - 0.45) {
      const onStairs = Math.hypot(actor.x - corner.stairX, actor.z - corner.stairZ) < 1.3 || actor.y > turret.y - 1.7;
      return onStairs ? { x: corner.deckX, z: corner.deckZ } : { x: corner.stairX, z: corner.stairZ };
    }
    return { x: corner.deckX, z: corner.deckZ };
  }

  private freeTurretOn(baseId: string, actor: Actor): TurretState | null {
    let best: TurretState | null = null;
    let bestD = Infinity;
    for (const turret of this.turrets) {
      if (turret.baseId !== baseId || turret.disabled > 0 || turret.manned) continue;
      const d = Math.hypot(turret.x - actor.x, turret.z - actor.z);
      if (d < bestD) {
        bestD = d;
        best = turret;
      }
    }
    return best;
  }

  private botTurretBase(bot: Actor): BaseState | null {
    if (bot.holding && bot.holdBase) {
      return this.bases.find((base) => base.def.id === bot.holdBase) ?? null;
    }
    return (
      this.bases.find(
        (base) =>
          base.owner === bot.faction &&
          this.insideBaseZone(bot.x, bot.z, base, 1.2) &&
          (base.contested || this.baseHasEnemy(base, bot.faction)),
      ) ?? this.watchTurretBase(bot)
    );
  }

  private updateBotTurretDuty(bot: Actor, dt: number): boolean {
    if (this.aiFrozen && !bot.turretId) return false;
    if (bot.turretId) {
      const turret = this.turrets.find((item) => item.id === bot.turretId);
      const base = turret ? this.botTurretBase(bot) : null;
      if (!turret || turret.disabled > 0 || !base || base.def.id !== turret.baseId) {
        this.vacateTurret(bot);
        return false;
      }
      this.seatGunner(bot, turret, turret.yaw);
      return true;
    }
    const base = this.botTurretBase(bot);
    if (!base) return false;
    const turret = this.freeTurretOn(base.def.id, bot);
    if (!turret) return false;
    if (this.canReachTurret(bot, turret)) {
      this.mountTurret(bot, turret);
      return true;
    }
    const post = this.turretApproach(turret, bot);
    bot.goalX = post.x;
    bot.goalZ = post.z;
    const route = this.commanderRoute(bot);
    bot.goalX = route.x;
    bot.goalZ = route.z;
    this.steer(bot, dt, 1);
    bot.goalX = post.x;
    bot.goalZ = post.z;
    this.unstickBot(bot);
    return true;
  }

  private defendThreatenedBase(actor: Actor): boolean {
    return this.friendlyBases(actor.faction).some(
      (base) =>
        (base.contested || this.baseHasEnemy(base, actor.faction)) &&
        Math.hypot(actor.x - base.def.x, actor.z - base.def.z) < 36,
    );
  }

  private commanderTurretBase(me: Actor): BaseState | null {
    if (me.hp < 50) return null;
    const threatened = this.friendlyBases(me.faction).find((base) => base.contested || this.baseHasEnemy(base, me.faction));
    if (!threatened) return null;
    if (Math.hypot(me.x - threatened.def.x, me.z - threatened.def.z) > threatened.def.radius + 8) return null;
    return threatened;
  }

  private updateAiTurretDuty(me: Actor, dt: number): boolean {
    if (this.aiFrozen && !me.turretId) return false;
    if (me.turretId) {
      const turret = this.turrets.find((item) => item.id === me.turretId);
      const base = this.commanderTurretBase(me);
      if (!turret || turret.disabled > 0 || !base || base.def.id !== turret.baseId) {
        this.vacateTurret(me);
        return false;
      }
      this.seatGunner(me, turret, turret.yaw);
      return true;
    }
    const base = this.commanderTurretBase(me);
    if (!base) return false;
    const turret = this.freeTurretOn(base.def.id, me);
    if (!turret) return false;
    if (this.canReachTurret(me, turret)) {
      this.mountTurret(me, turret);
      return true;
    }
    const post = this.turretApproach(turret, me);
    me.goalX = post.x;
    me.goalZ = post.z;
    this.steerCommander(me, dt);
    return true;
  }

  private turretMuzzle(turret: TurretState): THREE.Vector3 {
    const point = new THREE.Vector3();
    turret.model.flash.getWorldPosition(point);
    return point;
  }

  private damageTurret(turret: TurretState, amount: number, fromPlayer: boolean): void {
    if (amount <= 0 || turret.disabled > 0) return;
    turret.hp -= amount;
    if (fromPlayer) this.hitTimer = 0.12;
    if (turret.hp > 0) return;
    turret.hp = 0;
    turret.disabled = TURRET_REPAIR;
    turret.burstLeft = 0;
    if (turret.manned) this.vacateTurret(this.gunnerOf(turret));
    this.paintTurret(turret);
    this.announce("Turret disabled");
  }

  private fireTurretShot(turret: TurretState, dir: THREE.Vector3, damage: number, fromPlayer: boolean): void {
    const muzzle = this.turretMuzzle(turret);
    if (!turret.manned || !this.gunnerOf(turret)?.alive) {
      this.unmannedTurretShots += 1;
      return;
    }
    const origin = muzzle.clone().add(dir.clone().multiplyScalar(0.55));
    const gunner = this.gunnerOf(turret);
    const faction: "blue" | "red" = gunner?.faction ?? (turret.owner === "red" ? "red" : "blue");
    let best = TURRET_RANGE + 6;
    let hitActor: Actor | null = null;
    const reachX = origin.x + dir.x * best;
    const reachZ = origin.z + dir.z * best;
    for (const box of collidersAlong(this.city.colliders, origin.x, origin.z, reachX, reachZ, 0.2)) {
      const t = rayAabb(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, box, best);
      if (t !== null && t < best) best = t;
    }
    for (const other of this.living()) {
      if (!other.alive || other.faction === faction) continue;
      const t = this.raySphere(origin, dir, other.x, other.y + 1.1, other.z, other.kind === "bot" ? 0.55 : 0.7);
      if (t !== null && t < best) {
        best = t;
        hitActor = other;
      }
    }
    const end = origin.clone().add(dir.clone().multiplyScalar(best));
    this.addTracer(muzzle, end, faction === "blue" ? 0x9fd0ff : 0xffb0a0);
    turret.model.flash.visible = true;
    turret.flash = 0.06;
    turret.shots += 1;
    this.pingShot(faction, turret.x, turret.z);
    this.audio.gun("turret");
    if (hitActor) {
      hitActor.lastHitBy = gunner?.id ?? (fromPlayer ? this.player.id : 0);
      hitActor.lastHitFaction = faction;
      if (fromPlayer) hitActor.lastHitByPlayer = true;
      this.pendingBlow = { weapon: "turret", damage };
      this.damage(hitActor, damage, fromPlayer);
      this.pendingBlow = null;
      if (fromPlayer) {
        this.hitTimer = 0.12;
        this.audio.hit();
      }
    }
  }

  private fireMannedTurret(): void {
    const turret = this.mannedTurret;
    if (!turret || turret.disabled > 0 || turret.cooldown > 0) return;
    turret.cooldown = 0.09;
    this.player.protectUntil = 0;
    const dir = new THREE.Vector3(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
    dir.x += (Math.random() - 0.5) * 0.02;
    dir.y += (Math.random() - 0.5) * 0.02;
    dir.z += (Math.random() - 0.5) * 0.02;
    this.fireTurretShot(turret, dir.normalize(), 6.2, true);
  }

  private turretTarget(turret: TurretState, faction: "blue" | "red"): Actor | null {
    let best: Actor | null = null;
    let bestD = TURRET_RANGE;
    const origin = new THREE.Vector3(turret.x, turret.y + TURRET_BARREL_Y + 0.12, turret.z);
    for (const other of this.living()) {
      if (!other.alive || other.faction === faction) continue;
      const d = Math.hypot(other.x - turret.x, other.z - turret.z);
      if (d >= bestD) continue;
      if (!this.turretSees(origin, other)) continue;
      bestD = d;
      best = other;
    }
    return best;
  }

  private operateAiTurret(turret: TurretState, gunner: Actor, dt: number): void {
    const target = this.turretTarget(turret, gunner.faction);
    if (!target) {
      turret.acquire = 0;
      turret.burstLeft = 0;
      turret.model.head.rotation.x = 0;
      this.seatGunner(gunner, turret, turret.yaw);
      return;
    }
    const want = Math.atan2(target.x - turret.x, target.z - turret.z);
    let delta = want - turret.yaw;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    turret.yaw += Math.max(-3.2 * dt, Math.min(3.2 * dt, delta));
    turret.model.head.rotation.y = turret.yaw;
    const muzzle = this.turretMuzzle(turret);
    const aimY = target.y + (target.crouch ? 0.72 : 1.12);
    const horiz = Math.hypot(target.x - muzzle.x, target.z - muzzle.z) || 1;
    turret.model.head.rotation.x = -Math.atan2(aimY - muzzle.y, horiz);
    turret.model.head.updateMatrixWorld(true);
    this.seatGunner(gunner, turret, turret.yaw);
    turret.acquire += dt;
    if (turret.acquire < 0.28 || Math.abs(delta) > 0.22) return;
    if (turret.burstLeft <= 0) {
      if (turret.cooldown > 0) return;
      turret.burstLeft = TURRET_BURST;
    }
    if (turret.cooldown > 0) return;
    turret.model.head.updateMatrixWorld(true);
    const origin = this.turretMuzzle(turret);
    if (!this.turretSees(origin, target)) {
      turret.burstLeft = 0;
      return;
    }
    const dir = new THREE.Vector3(target.x - origin.x, target.y + (target.crouch ? 0.72 : 1.12) - origin.y, target.z - origin.z).normalize();
    dir.x += (Math.random() - 0.5) * 0.035;
    dir.y += (Math.random() - 0.5) * 0.02;
    dir.z += (Math.random() - 0.5) * 0.035;
    this.fireTurretShot(turret, dir.normalize(), TURRET_DAMAGE, false);
    turret.burstLeft -= 1;
    turret.cooldown = turret.burstLeft > 0 ? TURRET_SHOT_GAP : TURRET_BURST_COOLDOWN;
  }

  private updateTurrets(dt: number): void {
    this.syncTurretOwners();
    for (const turret of this.turrets) {
      turret.cooldown = Math.max(0, turret.cooldown - dt);
      if (turret.flash > 0) {
        turret.flash -= dt;
        turret.model.flash.visible = turret.flash > 0;
      }
      if (turret.disabled > 0) {
        if (turret.manned) this.vacateTurret(this.gunnerOf(turret));
        turret.disabled = Math.max(0, turret.disabled - dt);
        turret.model.smoke.rotation.y += dt * 1.6;
        turret.model.smoke.position.y = 0.55 + Math.sin(this.time * 5 + turret.x) * 0.08;
        if (turret.disabled <= 0) {
          turret.hp = turret.maxHp;
          this.paintTurret(turret);
        }
        continue;
      }
      const gunner = turret.manned ? this.gunnerOf(turret) : null;
      if (!gunner || !gunner.alive) {
        if (turret.manned) this.vacateTurret(gunner);
        turret.manned = false;
        turret.gunnerId = null;
        turret.acquire = 0;
        turret.burstLeft = 0;
        turret.model.head.rotation.y = turret.yaw;
        continue;
      }
      if (gunner.kind === "player") continue;
      this.operateAiTurret(turret, gunner, dt);
    }
  }

  private blastAt(
    x: number,
    y: number,
    z: number,
    radius: number,
    damage: number,
    fromPlayer: boolean,
    faction: "blue" | "red" | null,
    weapon: string,
    ownerId: number,
  ): void {
    const earshot = Math.max(0, 1 - Math.hypot(this.player.x - x, this.player.z - z) / 110);
    this.audio.explosion(0.25 + 0.75 * earshot, radius / 4.5);
    this.shakeFrom(x, y, z, radius);
    this.fx.explosion(x, y, z, radius, Math.max(0, this.city.groundHeight(x, z)));
    const fire = new THREE.Mesh(
      new THREE.SphereGeometry(Math.max(1.05, radius * 0.38), 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xffb15a, transparent: true, opacity: 0.88 }),
    );
    fire.position.set(x, y, z);
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(Math.max(0.55, radius * 0.2), 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xfff1b0, transparent: true, opacity: 0.92 }),
    );
    core.position.set(x, y + 0.2, z);
    const smoke = new THREE.Mesh(
      new THREE.SphereGeometry(Math.max(0.7, radius * 0.26), 8, 6),
      new THREE.MeshBasicMaterial({ color: 0x3a3d42, transparent: true, opacity: 0.55 }),
    );
    smoke.position.set(x, y + 0.7, z);
    this.scene.add(fire, core, smoke);
    this.blasts.push({ fire, core, smoke, life: 0.62, maxLife: 0.62 });
    this.replayBlasts.push({ t: this.time, x, y, z, radius });

    for (const other of this.living()) {
      if (faction && other.faction === faction && (weapon === "rocket" || (weapon === "grenade" && !fromPlayer))) continue;
      const dist = Math.hypot(other.x - x, other.y + 1 - y, other.z - z);
      if (dist >= radius) continue;
      const dealt = damage * (1 - dist / radius);
      const shooter = [...this.commanders(), ...this.bots].find((c) => c.id === ownerId) ?? null;
      if (shooter) shooter.damageDealt += dealt;
      if (ownerId) other.lastHitBy = ownerId;
      else if (shooter) other.lastHitBy = shooter.id;
      if (shooter) other.lastHitFaction = shooter.faction;
      else if (faction) other.lastHitFaction = faction;
      else if (fromPlayer) other.lastHitFaction = "blue";
      this.pendingBlow = { weapon, damage: dealt };
      this.damage(other, dealt, fromPlayer);
      this.pendingBlow = null;
      if (weapon === "grenade") {
        this.nadeHits += 1;
        if (shooter && other.id === shooter.id) this.nadeSelfHits += 1;
        else if (faction && other.faction === faction) this.nadeFriendlyHits += 1;
        if (!other.alive) this.nadeKills += 1;
      }
    }
    for (const turret of this.turrets) {
      if (faction && turret.owner === faction) continue;
      const dist = Math.hypot(turret.x - x, turret.y + TURRET_BARREL_Y - y, turret.z - z);
      if (dist < radius) this.damageTurret(turret, damage * (1 - dist / radius), fromPlayer);
    }
    for (const car of this.cars) {
      if (car.wrecked) continue;
      const dist = Math.hypot(car.x - x, 0.8 - y, car.z - z);
      if (dist < radius + 0.6) {
        const wrecked = car.wrecked;
        this.damageCar(car, damage * (1 - Math.min(1, dist / (radius + 0.6))), fromPlayer, ownerId, faction);
        if (weapon === "grenade" && !wrecked && car.wrecked) this.nadeChainBlasts += 1;
      }
    }
    for (const tank of this.tanks) {
      if (!tank.alive) continue;
      const dist = Math.hypot(tank.x - x, tank.height * 0.5 - y, tank.z - z);
      if (dist < radius + tank.radius) {
        this.detonateTank(tank, fromPlayer, ownerId, faction);
        if (weapon === "grenade") this.nadeChainBlasts += 1;
      }
    }
  }

  private damageCar(car: CarState, amount: number, fromPlayer: boolean, ownerId = 0, faction: "blue" | "red" | null = null): void {
    if (car.wrecked || amount <= 0) return;
    car.hp -= amount;
    if (ownerId) car.lastHitBy = ownerId;
    if (faction) car.lastHitFaction = faction;
    else if (fromPlayer) car.lastHitFaction = "blue";
    if (fromPlayer) this.hitTimer = 0.12;
    if (car.hp > 0) {
      const hurt = car.hp < car.maxHp * 0.45;
      car.smoke.visible = hurt;
      car.spark.visible = hurt;
      return;
    }
    car.hp = 0;
    car.wrecked = true;
    car.intact.visible = false;
    car.wreck.visible = true;
    car.smoke.visible = true;
    car.spark.visible = false;
    const killerId = ownerId || car.lastHitBy;
    const killerFaction = faction ?? car.lastHitFaction;
    this.blastAt(car.x, 0.9, car.z, 5.2, 68, fromPlayer, killerFaction, "car", killerId);
  }

  private detonateTank(tank: TankState, fromPlayer: boolean, ownerId = 0, faction: "blue" | "red" | null = null): void {
    if (!tank.alive) return;
    tank.alive = false;
    tank.mesh.visible = false;
    if (ownerId) tank.lastHitBy = ownerId;
    if (faction) tank.lastHitFaction = faction;
    else if (fromPlayer) tank.lastHitFaction = "blue";
    const radius = tank.size === "large" ? 7.2 : 3.6;
    const damage = tank.size === "large" ? 96 : 52;
    const killerId = ownerId || tank.lastHitBy;
    const killerFaction = faction ?? tank.lastHitFaction;
    this.blastAt(tank.x, tank.height * 0.5, tank.z, radius, damage, fromPlayer, killerFaction, tank.size === "large" ? "propane-large" : "propane", killerId);
  }

  private updateCars(dt: number): void {
    for (const car of this.cars) {
      if (!car.smoke.visible) continue;
      car.smoke.position.y = car.roofY + 0.62 + Math.sin(this.time * 4 + car.x) * 0.12;
      car.smoke.scale.setScalar(1 + Math.sin(this.time * 3 + car.z) * 0.08);
      car.smoke.rotation.y += dt;
      const sparking = !car.wrecked && car.hp < car.maxHp * 0.45;
      car.spark.visible = sparking && Math.sin(this.time * 28 + car.z) > -0.15;
      if (sparking) car.spark.position.y = car.roofY * 0.55 + Math.abs(Math.sin(this.time * 18 + car.x)) * 0.18;
    }
  }

  private updateGrenades(dt: number): void {
    for (const nade of this.grenadesLive) {
      if (nade.spent) continue;
      nade.fuse -= dt;
      this.stepGrenade(nade, dt);
      nade.mesh.position.set(nade.x, nade.y, nade.z);
      nade.mesh.rotation.x += dt * 8;
      nade.mesh.rotation.z += dt * 5;
      if (nade.fuse <= 0) {
        nade.spent = true;
        this.blastAt(nade.x, nade.y + 0.4, nade.z, NADE_BLAST, 74, nade.fromPlayer, nade.faction, "grenade", nade.ownerId);
      }
    }
    this.grenadesLive = this.grenadesLive.filter((nade) => {
      if (!nade.spent) return true;
      this.scene.remove(nade.mesh);
      return false;
    });
  }

  private updateBlasts(dt: number): void {
    this.fx.update(dt);
    for (const blast of this.blasts) {
      blast.life -= dt;
      const t = 1 - Math.max(0, blast.life) / blast.maxLife;
      const swell = 0.72 + t * 1.15;
      blast.fire.scale.setScalar(swell);
      blast.core.scale.setScalar(0.85 + t * 0.7);
      blast.smoke.scale.setScalar(0.8 + t * 1.6);
      blast.smoke.position.y += dt * 1.6;
      (blast.fire.material as THREE.MeshBasicMaterial).opacity = 0.88 * (1 - t);
      (blast.core.material as THREE.MeshBasicMaterial).opacity = 0.92 * (1 - t * 1.15);
      (blast.smoke.material as THREE.MeshBasicMaterial).opacity = 0.55 * (1 - t * 0.7);
    }
    this.blasts = this.blasts.filter((blast) => {
      if (blast.life > 0) return true;
      this.scene.remove(blast.fire, blast.core, blast.smoke);
      return false;
    });
  }

  private paintBase(base: BaseState): void {
    const color = this.factionColor(base.owner);
    (base.ring.material as THREE.MeshBasicMaterial).color.setHex(base.locked ? 0x8b93a0 : color);
    const flag = base.flag.getObjectByName("flag");
    if (flag instanceof THREE.Mesh && flag.material instanceof THREE.MeshLambertMaterial) {
      flag.material.color.setHex(color);
      flag.material.emissive.setHex(color);
    }
    (base.beacon.material as THREE.MeshBasicMaterial).color.setHex(color);
    const pulse = 0.28 + Math.sin(this.time * 3 + base.def.x) * 0.08;
    (base.beacon.material as THREE.MeshBasicMaterial).opacity = base.locked ? 0.18 : pulse;
  }

  private updatePickups(dt: number): void {
    for (const pickup of this.pickups) {
      if (!pickup.ready) {
        pickup.timer -= dt;
        if (pickup.timer <= 0) {
          pickup.ready = true;
          pickup.mesh.visible = true;
        }
        continue;
      }
      const glow = pickup.mesh.getObjectByName("glow");
      if (glow) glow.rotation.y += dt * 2;
      pickup.mesh.position.y = (pickup.def.y ?? this.city.groundHeight(pickup.def.x, pickup.def.z)) + Math.sin(this.time * 3 + pickup.def.x) * 0.08;
    }
    for (const mesh of this.stationMeshes) {
      const glow = mesh.getObjectByName("glow");
      if (glow) glow.rotation.y += dt * 1.6;
    }
  }

  private facingPoint(x: number, z: number): boolean {
    const dx = x - this.player.x;
    const dz = z - this.player.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.55) return true;
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    return (fx * dx + fz * dz) / dist > 0.42;
  }

  private refreshAction(near: PickupState | null): void {
    this.actionLabel = "";
    if (this.mannedMortar) {
      this.actionLabel = "EXIT MORTAR";
      return;
    }
    if (this.mannedTurret) {
      this.actionLabel = "EXIT TURRET";
      return;
    }
    if (this.ladder) return;
    const turret = this.nearbyTurret();
    if (turret && this.facingPoint(turret.x, turret.z)) {
      this.actionLabel = "MAN TURRET";
      return;
    }
    if (this.nearbyMortar()) {
      this.actionLabel = "USE MORTAR";
      return;
    }
    if (this.zipStationNear()) {
      this.actionLabel = "USE ZIPLINE";
      return;
    }
    if (!this.chuteEquipped && this.chuteStationNear()) {
      this.actionLabel = "GRAB PARACHUTE";
      return;
    }
    const ladder = this.nearbyLadder();
    if (ladder && this.facingPoint(ladder.x, ladder.z) && Math.hypot(this.player.x - ladder.x, this.player.z - ladder.z) < 1.15) {
      this.actionLabel = "CLIMB LADDER";
      return;
    }
    const station = this.nearbyStation();
    if (station?.kind === "resupply") {
      this.actionLabel = "RESUPPLY";
      return;
    }
    if (station?.kind === "medic" && this.player.hp < this.player.maxHp - 0.05) {
      this.actionLabel = "HOLD TO HEAL";
      return;
    }
    if (station) return;
    const door = this.nearbyDoor();
    if (door) {
      this.actionLabel = door.open ? "CLOSE DOOR" : "OPEN DOOR";
      return;
    }
    if (this.findMantle()) {
      this.actionLabel = "CLIMB";
      return;
    }
    if (
      near &&
      near.ready &&
      (near.def.kind === "shield" || near.def.kind === "grenade" || near.def.kind === "shotgun" || near.def.kind === "rocket" || near.def.kind === "lmg" || near.def.kind === "sniper") &&
      this.facingPoint(near.def.x, near.def.z)
    ) {
      this.actionLabel = near.def.kind === "shield" ? "PICK UP SHIELD" : near.def.kind === "grenade" ? "PICK UP GRENADES" : `PICK UP ${PICKUP_LABEL[near.def.kind].toUpperCase()}`;
    }
  }

  private nearbyStation(): (typeof this.city.stations)[number] | null {
    let best: (typeof this.city.stations)[number] | null = null;
    let bestD = 2.35;
    for (const station of this.city.stations) {
      const base = this.bases.find((item) => item.def.id === station.baseId);
      if (!base || base.owner !== "blue") continue;
      const dist = Math.hypot(station.x - this.player.x, station.z - this.player.z);
      if (dist >= bestD || Math.abs(this.player.y - station.y) > 1.6) continue;
      if (!this.facingPoint(station.x, station.z)) continue;
      bestD = dist;
      best = station;
    }
    return best;
  }

  private updateMedicHeal(dt: number): void {
    const station = this.nearbyStation();
    const holding = this.actionHeld || this.keys.has("KeyE");
    const canHeal = Boolean(
      station &&
      station.kind === "medic" &&
      holding &&
      this.player.alive &&
      this.player.hp < this.player.maxHp - 0.05 &&
      !this.mannedTurret,
    );
    if (!canHeal) {
      this.healing = false;
      return;
    }
    this.healing = true;
    this.player.hp = Math.min(this.player.maxHp, this.player.hp + HEAL_RATE * dt);
    this.healPulse -= dt;
    if (this.healPulse <= 0) {
      this.healPulse = 0.55;
      this.floater("+HP");
    }
    if (this.player.hp >= this.player.maxHp - 0.05) this.healing = false;
  }

  private resupplyPlayer(): void {
    for (const weapon of this.weapons) {
      const def = WEAPONS[weapon.id];
      if (weapon.id === "minigun") continue; // one belt only, no resupply
      if (hasUnlimitedReserve(weapon.id)) continue; // pistol: unlimited reserve, resupply skips it
      weapon.reserve = def.maxReserve;
      weapon.mag = def.mag;
    }
    this.grenadeCount = NADE_CAP;
    this.player.reload = 0;
    this.floater("RESUPPLIED");
    this.audio.pickup("grenade");
  }

  private performAction(): void {
    if (this.actionLabel === "EXIT MORTAR") {
      this.exitMortar();
      return;
    }
    if (this.actionLabel === "USE MORTAR") {
      const pit = this.nearbyMortar();
      if (pit) this.enterMortar(pit);
      return;
    }
    if (this.mannedTurret || this.actionLabel === "EXIT TURRET") {
      this.exitTurret();
      return;
    }
    if (this.actionLabel === "MAN TURRET") {
      const turret = this.nearbyTurret();
      if (turret) this.enterTurret(turret);
      return;
    }
    if (this.ladder) return;
    if (this.actionLabel === "USE ZIPLINE") {
      const station = this.zipStationNear();
      if (station) this.startZip(station);
      return;
    }
    if (this.actionLabel === "GRAB PARACHUTE") {
      this.chuteEquipped = true;
      this.audio.ui();
      this.floater("PARACHUTE EQUIPPED");
      return;
    }
    const ladder = this.nearbyLadder();
    if (ladder && this.actionLabel === "CLIMB LADDER") {
      this.ladder = ladder;
      this.player.x = ladder.x + ladder.nx * 0.28;
      this.player.z = ladder.z + ladder.nz * 0.28;
      this.place(this.player);
      return;
    }
    if (this.actionLabel === "OPEN DOOR" || this.actionLabel === "CLOSE DOOR") {
      const door = this.nearbyDoor();
      if (door) this.toggleDoor(door);
      return;
    }
    if (this.actionLabel === "CLIMB") {
      this.climbQueued = true;
      return;
    }
    if (this.actionLabel === "RESUPPLY") {
      if (this.nearbyStation()?.kind === "resupply") this.resupplyPlayer();
      return;
    }
    if (this.actionLabel === "HOLD TO HEAL") return;
    if (!this.actionLabel.startsWith("PICK UP")) return;
    for (const pickup of this.pickups) {
      if (!pickup.ready) continue;
      if (pickup.def.kind === "medkit") continue;
      // Gun pickups can't swap out the minigun.
      if (this.hasMinigun() && !["shield", "grenade"].includes(pickup.def.kind)) continue;
      const dist = Math.hypot(pickup.def.x - this.player.x, pickup.def.z - this.player.z);
      const py = pickup.def.y ?? this.city.groundHeight(pickup.def.x, pickup.def.z);
      if (dist < 2.4 && Math.abs(this.player.y - py) <= 1.6 && this.facingPoint(pickup.def.x, pickup.def.z)) {
        this.collect(pickup);
        return;
      }
    }
  }

  private tryPickup(): void {
    let near: PickupState | null = null;
    for (const pickup of this.pickups) {
      if (!pickup.ready) continue;
      const dist = Math.hypot(pickup.def.x - this.player.x, pickup.def.z - this.player.z);
      const py = pickup.def.y ?? this.city.groundHeight(pickup.def.x, pickup.def.z);
      if (Math.abs(this.player.y - py) > 1.6) continue;
      if (dist < 2.4 && (!near || dist < Math.hypot(near.def.x - this.player.x, near.def.z - this.player.z))) near = pickup;
      if (dist < 1.35 && pickup.def.kind === "medkit") this.collect(pickup);
    }
    this.refreshAction(near);
    const prompt = $("prompt");
    if (this.mannedMortar) {
      prompt.classList.add("hidden");
    } else if (this.mannedTurret) {
      prompt.classList.remove("hidden");
      prompt.textContent = "EXIT TURRET";
    } else if (this.ladder) {
      prompt.classList.remove("hidden");
      prompt.textContent = "Ladder — forward climbs, back descends, jump dismounts";
    } else if (this.actionLabel) {
      prompt.classList.remove("hidden");
      prompt.textContent = this.healing
        ? "HEALING"
        : this.touchMode
          ? this.actionLabel
          : this.actionLabel === "HOLD TO HEAL"
            ? "Hold E · HOLD TO HEAL"
            : `E · ${this.actionLabel}`;
    } else if (near && near.ready && near.def.kind === "medkit") {
      prompt.classList.remove("hidden");
      prompt.textContent = `${PICKUP_LABEL[near.def.kind]} nearby`;
    } else {
      const nearBase = this.bases.find((b) => {
        const d = Math.hypot(this.player.x - b.def.x, this.player.z - b.def.z);
        return d < b.def.radius + 4 && d > b.def.radius;
      });
      if (nearBase && nearBase.owner !== "blue") {
        prompt.classList.remove("hidden");
        prompt.textContent = nearBase.locked ? `${nearBase.def.name} is locked` : `Enter ${nearBase.def.name} to capture`;
      } else prompt.classList.add("hidden");
    }
  }

  private collect(pickup: PickupState): void {
    pickup.ready = false;
    pickup.timer = pickup.def.kind === "medkit" || pickup.def.kind === "shield" ? 16 : 24;
    pickup.mesh.visible = false;
    this.audio.pickup(pickup.def.kind);
    if (pickup.def.kind === "medkit") {
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 45);
      this.floater("+MED");
    } else if (pickup.def.kind === "shield") {
      this.player.maxShield = Math.max(this.player.maxShield, 40 + this.save.upgrades.shield * 10);
      this.player.shield = Math.min(this.player.maxShield, this.player.shield + 40);
      this.floater("+SHIELD");
    } else if (pickup.def.kind === "grenade") {
      this.grenadeCount = Math.min(NADE_CAP, this.grenadeCount + 2);
      this.floater("+GRENADES");
    } else {
      const id = pickup.def.kind as WeaponId;
      const def = WEAPONS[id];
      const existing = this.weapons.findIndex((w) => w.id === id);
      const state = { id, mag: def.mag, reserve: def.reserve };
      if (existing >= 0) this.weapons[existing] = state;
      else if (this.weapons.length < 3) this.weapons.push(state);
      else this.weapons[1] = state;
      this.slot = this.weapons.findIndex((w) => w.id === id);
      this.floater(def.name);
    }
  }

  /** World position of the third-person model's weapon muzzle (its muzzle flash mesh). */
  private thirdPersonMuzzle(): THREE.Vector3 {
    const model = this.player.model;
    model.root.position.set(this.player.x, this.player.y, this.player.z);
    model.root.rotation.y = this.yaw;
    model.root.updateMatrixWorld(true);
    return model.flash.getWorldPosition(new THREE.Vector3());
  }

  private viewMuzzle(): THREE.Vector3 {
    this.camera.updateMatrixWorld();
    this.viewmodel.updateMatrixWorld(true);
    const flash = this.viewmodel.getObjectByName("muzzle-flash");
    const point = new THREE.Vector3();
    if (flash) flash.getWorldPosition(point);
    else this.camera.localToWorld(point.set(0.2, -0.14, -0.96));
    return point;
  }

  private updateTracers(dt: number): void {
    for (const tracer of this.tracers) {
      tracer.life -= dt;
      const mat = tracer.line.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.max(0, Math.min(0.95, tracer.life * 7));
    }
    this.tracers = this.tracers.filter((t) => {
      if (t.life > 0) return true;
      this.scene.remove(t.line);
      t.line.geometry.dispose();
      (t.line.material as THREE.Material).dispose();
      return false;
    });
  }

  private addTracer(a: THREE.Vector3, b: THREE.Vector3, color: number): void {
    const delta = b.clone().sub(a);
    const length = delta.length();
    if (length < 0.08) return;
    // At night tracers are fatter and fully opaque, and every shot throws a brief light at the muzzle.
    const thick = this.night ? 2.4 : 1;
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.02 * thick, 0.012 * thick, length, 5, 1, true),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: this.night ? 1 : 0.92, depthWrite: false, fog: false }),
    );
    if (this.flashLight) {
      this.flashLight.position.copy(a);
      this.flashLight.color.setHex(color);
      this.flashLife = 0.07;
    }
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
    this.scene.add(mesh);
    this.tracers.push({ line: mesh, life: 0.14 });
    this.replayShots.push({ t: this.time, ax: a.x, ay: a.y, az: a.z, bx: b.x, by: b.y, bz: b.z, color });
  }

  /** Touch SWAP: cycle to the next weapon slot (primary, pistol, third slot, back to primary). Locked while the Minigun is held. */
  swapWeapon(): void {
    if (this.hasMinigun() || this.weapons.length < 2) return;
    if (!this.player?.alive || this.spectator() || this.mannedTurret || this.mannedMortar) return;
    this.slot = (this.slot + 1) % this.weapons.length;
    this.player.reload = 0;
  }

  private reload(): void {
    const weapon = this.currentWeapon();
    const def = WEAPONS[weapon.id];
    if (weapon.id === "minigun") return;
    if (this.player.reload > 0 || !canReload(weapon, def.mag)) return;
    this.player.reload = def.reload;
  }

  private finishReload(): void {
    const weapon = this.currentWeapon();
    const def = WEAPONS[weapon.id];
    applyReload(weapon, def.mag);
  }

  private living(): Actor[] {
    return [this.player, this.commander, ...this.extraCommanders, ...this.bots].filter((a) => a?.alive);
  }

  private bestTarget(actor: Actor): Actor | null {
    let best: Actor | null = null;
    let bestD = 48;
    for (const other of this.living()) {
      if (other.faction === actor.faction) continue;
      const d = Math.hypot(other.x - actor.x, other.z - actor.z);
      if (d < bestD) {
        bestD = d;
        best = other;
      }
    }
    return best;
  }

  private hasLos(a: Actor, b: Actor): boolean {
    const origin = this.muzzle(a, false);
    const torso = b.y + (b.crouch ? 0.72 : 1.12);
    const head = b.y + (b.crouch ? 0.96 : 1.48);
    return (
      !sightBlocked(origin.x, origin.y, origin.z, b.x, torso, b.z, this.city.colliders) ||
      !sightBlocked(origin.x, origin.y, origin.z, b.x, head, b.z, this.city.colliders)
    );
  }

  private turretSees(origin: THREE.Vector3, target: Actor): boolean {
    const torso = target.y + (target.crouch ? 0.72 : 1.12);
    const head = target.y + (target.crouch ? 0.96 : 1.48);
    return (
      !sightBlocked(origin.x, origin.y, origin.z, target.x, torso, target.z, this.city.colliders) ||
      !sightBlocked(origin.x, origin.y, origin.z, target.x, head, target.z, this.city.colliders)
    );
  }

  private shotIsClear(actor: Actor): boolean {
    if (actor.aimX !== null && actor.aimY !== null && actor.aimZ !== null) {
      const origin = this.muzzle(actor, false);
      return !sightBlocked(origin.x, origin.y, origin.z, actor.aimX, actor.aimY, actor.aimZ, this.city.colliders);
    }
    const target = this.bestTarget(actor);
    return Boolean(target && this.hasLos(actor, target));
  }

  private flankPoint(actor: Actor, threat: Actor): { x: number; z: number } {
    const dx = threat.x - actor.x;
    const dz = threat.z - actor.z;
    const len = Math.hypot(dx, dz) || 1;
    const side = actor.strafe || 1;
    return {
      x: actor.x + (-dz / len) * side * 4.5 + (dx / len) * 1.6,
      z: actor.z + (dx / len) * side * 4.5 + (dz / len) * 1.6,
    };
  }

  private flankHidden(actor: Actor, threat: Actor): void {
    const flank = this.flankPoint(actor, threat);
    actor.goalX = flank.x;
    actor.goalZ = flank.z;
  }

  private sideInBase(faction: "blue" | "red", base: BaseState): boolean {
    if (this.ai3v3) {
      return this.commanders().some(
        (unit) => unit.alive && unit.faction === faction && Math.hypot(unit.x - base.def.x, unit.z - base.def.z) <= base.def.radius,
      );
    }
    if (faction === "blue") return this.player.alive && Math.hypot(this.player.x - base.def.x, this.player.z - base.def.z) <= base.def.radius;
    return this.commander.alive && Math.hypot(this.commander.x - base.def.x, this.commander.z - base.def.z) <= base.def.radius;
  }

  private checkEnd(): void {
    if (this.ai3v3) {
      const blueAlive = this.commanders().filter((c) => c.faction === "blue" && c.alive).length;
      const redAlive = this.commanders().filter((c) => c.faction === "red" && c.alive).length;
      if (redAlive === 0 && blueAlive > 0) {
        this.duelEndReason = "elimination";
        this.finish(true);
        return;
      }
      if (blueAlive === 0 && redAlive > 0) {
        this.duelEndReason = "elimination";
        this.finish(false);
        return;
      }
    }
    const redHome = this.bases.find((b) => b.def.id === "red-hq");
    const blueHome = this.bases.find((b) => b.def.id === "blue-hq");
    if (redHome?.owner === "blue") {
      this.duelEndReason = "hq";
      this.score.blue.hqBonus = SCORE_HQ_BONUS;
      this.finish(true);
      return;
    }
    if (blueHome?.owner === "red") {
      this.duelEndReason = "hq";
      this.score.red.hqBonus = SCORE_HQ_BONUS;
      this.finish(false);
      return;
    }
    if (!this.aiDuel && !this.ai3v3 && this.time >= MATCH_SECONDS) {
      this.duelEndReason = "time";
      const blue = this.teamScore("blue", true).total;
      const red = this.teamScore("red", true).total;
      if (blue === red) this.finishDraw();
      else this.finish(blue > red);
    }
  }

  private finish(won: boolean): void {
    if (this.ended) return;
    this.ended = true;
    this.winner = won ? "blue" : "red";
    this.stats.won = won;
    const blue = this.teamScore("blue", true);
    const red = this.teamScore("red", true);
    if (this.spectator()) {
      if (this.ai3v3) {
        const reason = this.duelEndReason === "hq" ? "captured the enemy headquarters" : "eliminated every enemy commander";
        this.log("end", `${won ? "Blue" : "Red"} ${reason}. Match over.`);
      } else if (this.duelEndReason === "first-death") {
        this.log("end", `Duel stopped at the first commander elimination. ${won ? "Blue" : "Red"} scored the elimination.`);
      } else if (this.duelEndReason === "time") {
        this.log("end", `Time expired. ${won ? "Blue" : "Red"} wins on score, ${blue.total} to ${red.total}.`);
      } else {
        const side = won ? this.duel.blue : this.duel.red;
        side.coins += 120;
        this.log("end", `${won ? "Blue" : "Red"} captured the enemy headquarters. Match over. Score ${blue.total} to ${red.total}.`);
      }
    } else {
      this.award(won ? COIN_VICTORY : COIN_DEFEAT, won ? "Victory" : "Defeat", "result");
      if (won && this.time < MATCH_SECONDS) {
        // Early Victory Time Bonus: proportional to the share of the 10-minute timer left.
        const bonus = earlyWinBonus(this.time, MATCH_SECONDS);
        if (bonus > 0) this.award(bonus, "Early victory", "timeBonus");
      }
      writeSave(this.save);
      this.log("end", `${won ? "Blue" : "Red"} wins. Score ${blue.total} to ${red.total}.`);
    }
    if (document.pointerLockElement) document.exitPointerLock();
    this.onEnd(this.stats, this.save);
  }

  private finishDraw(): void {
    if (this.ended) return;
    this.ended = true;
    this.winner = "draw";
    this.stats.won = false;
    const blue = this.teamScore("blue", true);
    this.log("end", `Time expired. Draw at ${blue.total}.`);
    if (!this.spectator()) writeSave(this.save);
    if (document.pointerLockElement) document.exitPointerLock();
    this.onEnd(this.stats, this.save);
  }

  private teamScore(faction: "blue" | "red", includeEndBases: boolean): TeamScore {
    const side = this.score[faction];
    const endBases = includeEndBases ? this.bases.filter((base) => base.owner === faction).length : 0;
    const endBasePoints = endBases * SCORE_END_BASE;
    const capturePoints = side.captures * SCORE_CAPTURE;
    const killPoints = side.commanderKills * SCORE_COMMANDER_KILL + side.botKills * SCORE_BOT_KILL;
    const deathPoints = side.commanderDeaths * SCORE_COMMANDER_DEATH;
    return {
      endBases,
      endBasePoints,
      captures: side.captures,
      capturePoints,
      commanderKills: side.commanderKills,
      botKills: side.botKills,
      killPoints,
      commanderDeaths: side.commanderDeaths,
      deathPoints,
      hqBonus: side.hqBonus,
      total: endBasePoints + capturePoints + killPoints + deathPoints + side.hqBonus,
    };
  }

  private syncSpawnPicker(): void {
    const picker = $("spawn-picker");
    if (this.player.alive || this.spectator()) {
      if (picker.childElementCount) picker.innerHTML = "";
      this.spawnPickerKey = "";
      return;
    }
    this.keepSpawnChoice();
    const bases = this.friendlyBases("blue");
    const key = `${this.spawnChoice}|${bases.map((base) => `${base.def.id}:${base.contested ? 1 : 0}`).join(",")}`;
    if (key === this.spawnPickerKey) return;
    this.spawnPickerKey = key;
    picker.innerHTML = bases
      .map((base) => {
        const selected = base.def.id === this.spawnChoice ? " selected" : "";
        const pressed = base.contested || this.commanders().some((unit) => unit.alive && unit.faction !== "blue" && Math.hypot(unit.x - base.def.x, unit.z - base.def.z) <= base.def.radius);
        const badge = pressed ? "<em>CONTESTED</em>" : "";
        return `<button class="spawn-pick${selected}" type="button" data-base="${base.def.id}"><span>${base.def.name}</span>${badge}</button>`;
      })
      .join("");
  }

  private clockText(): string {
    const left = Math.max(0, Math.ceil(MATCH_SECONDS - this.time));
    const minutes = Math.floor(left / 60);
    const seconds = left % 60;
    return `${minutes}:${seconds.toString().padStart(2, "0")}`;
  }

  /** Add match coins, enforcing the per-match cap. The coin-multiplier upgrade applies but cannot exceed the cap. */
  private award(base: number, label: string, kind: keyof MatchStats["coinBreakdown"]): void {
    if (this.spectator()) return;
    const wanted = Math.round(base * coinMultiplier(this.save));
    const level = this.save.upgrades.coins;
    // Only the early-victory bonus may use the top share of the cap, so a timer win stays well below it.
    const isBonus = kind === "timeBonus";
    const limit = isBonus ? matchCoinCap(level) : nonBonusCoinCap(level);
    const used = isBonus ? this.stats.coins : this.stats.coins - this.stats.coinBreakdown.timeBonus;
    const amount = Math.max(0, Math.min(wanted, limit - used));
    if (amount <= 0) return;
    this.save.coins += amount;
    this.stats.coins += amount;
    this.stats.coinBreakdown[kind] += amount;
    writeSave(this.save);
    this.floater(`+${amount} ${label}`);
  }

  private floater(text: string): void {
    const el = document.createElement("div");
    el.className = "floater";
    el.textContent = text;
    el.style.left = `${46 + Math.random() * 8}%`;
    el.style.top = "42%";
    el.style.color = text.includes("+") && text.includes(" ") ? "#ffe08a" : "#ffffff";
    $("floaters").appendChild(el);
    window.setTimeout(() => el.remove(), 900);
  }

  private announce(text: string): void {
    $("announce").textContent = text;
    this.announceTimer = 3.2;
  }

  private actorById(id: number): Actor | null {
    return [this.player, this.commander, ...this.extraCommanders, ...this.bots].find((actor) => actor?.id === id) ?? null;
  }

  private killWeaponLabel(weapon: string): string {
    if (weapon in WEAPONS) return WEAPONS[weapon as WeaponId].name;
    if (weapon === "turret") return "Turret";
    if (weapon === "grenade") return "Grenade";
    if (weapon === "car") return "Car Explosion";
    if (weapon === "propane" || weapon === "propane-large") return "Propane";
    if (weapon === "rocket") return "Rocket Launcher";
    if (weapon === "artillery") return "Artillery";
    if (weapon === "fall") return "Fall";
    return "Impact";
  }

  private killCamName(killer: Actor): string {
    if (killer.kind === "commander") return killer.faction === "red" ? "Red Commander" : "Blue Commander";
    if (killer.kind === "bot") return killer.faction === "red" ? "Red Bot" : "Blue Bot";
    return killer.label || "Enemy";
  }

  private enemyKiller(): Actor | null {
    const killer = this.player.lastHitBy ? this.actorById(this.player.lastHitBy) : null;
    if (!killer || killer.id === this.player.id || killer.faction === this.player.faction) return null;
    return killer;
  }

  private finitePose(x: number, y: number, z: number, yaw: number, pitch: number): boolean {
    return [x, y, z, yaw, pitch].every((value) => Number.isFinite(value));
  }

  private replayActors(): Actor[] {
    return [this.player, this.commander, ...this.extraCommanders, ...this.bots].filter((actor) => Boolean(actor));
  }

  private recordReplay(): void {
    const recordingClip = Boolean(this.killCam && this.time <= this.killCam.clipEnd + 0.05);
    if (!recordingClip && this.time < this.replaySampleAt) {
      this.trimReplayBuffer();
      return;
    }
    if (this.time >= this.replaySampleAt || recordingClip && this.replayFrames.at(-1)?.t !== this.time) {
      this.replaySampleAt = this.time + 1 / REPLAY_HZ;
      this.replayFrames.push({
        t: this.time,
        units: this.replayActors().map((actor) => ({
          id: actor.id,
          x: actor.x,
          y: actor.y,
          z: actor.z,
          yaw: actor.kind === "player" ? this.yaw : actor.yaw,
          pitch: actor.kind === "player" ? this.pitch : actor.pitch,
          crouch: actor.kind === "player" ? this.crouch : actor.crouch,
          alive: actor.alive,
          turretId: actor.turretId,
          flash: actor.flash > 0,
        })),
        turrets: this.turrets.map((turret) => ({
          id: turret.id,
          yaw: turret.yaw,
          pitch: turret.model.head.rotation.x,
          flash: turret.flash > 0,
        })),
        cars: this.cars.map((car) => ({ id: car.id, wrecked: car.wrecked })),
        tanks: this.tanks.map((tank) => ({ id: tank.id, alive: tank.alive })),
      });
    }
    this.trimReplayBuffer();
  }

  private trimReplayBuffer(): void {
    if (this.killCam) return;
    const keepAfter = this.time - REPLAY_SECONDS - REPLAY_AFTERMATH - 0.4;
    this.replayFrames = this.replayFrames.filter((frame) => frame.t >= keepAfter);
    this.replayShots = this.replayShots.filter((shot) => shot.t >= keepAfter);
    this.replayBlasts = this.replayBlasts.filter((blast) => blast.t >= keepAfter);
  }

  private beginKillCam(): void {
    const killer = this.enemyKiller();
    const enemyFaction = this.player.lastHitFaction && this.player.lastHitFaction !== this.player.faction ? this.player.lastHitFaction : null;
    const weaponKey = this.pendingBlow?.weapon ?? (killer?.turretId ? "turret" : killer?.weapon) ?? "impact";
    const earliest = this.replayFrames[0]?.t ?? this.time;
    this.replayShownShots.clear();
    this.replayShownBlasts.clear();
    this.clearReplayFx();
    this.killCam = {
      killerId: killer?.id ?? null,
      name: killer ? this.killCamName(killer) : enemyFaction === "red" ? "Red" : enemyFaction === "blue" ? "Blue" : "Environment",
      weapon: this.killWeaponLabel(weaponKey),
      deathAt: this.time,
      clipStart: Math.max(earliest, this.time - REPLAY_SECONDS),
      clipEnd: this.time + REPLAY_AFTERMATH,
      complete: false,
      x: this.player.x,
      y: this.player.y + 1.62,
      z: this.player.z,
      yaw: Number.isFinite(this.yaw) ? this.yaw : 0,
      pitch: Number.isFinite(this.pitch) ? this.pitch : 0,
      explosive: ["grenade", "rocket", "car", "propane", "propane-large", "mortar", "artillery"].includes(weaponKey),
      gun: null,
      gunFlash: false,
    };
    this.recordReplay();
  }

  private lerpAngle(a: number, b: number, t: number): number {
    let delta = b - a;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    return a + delta * t;
  }

  private replayFrameAt(time: number): { frame: ReplayFrame; next: ReplayFrame; alpha: number } | null {
    if (!this.replayFrames.length) return null;
    let index = 0;
    while (index < this.replayFrames.length - 1 && this.replayFrames[index + 1].t <= time) index += 1;
    const frame = this.replayFrames[index];
    const next = this.replayFrames[Math.min(index + 1, this.replayFrames.length - 1)];
    const span = next.t - frame.t;
    const alpha = span > 0.0001 ? Math.max(0, Math.min(1, (time - frame.t) / span)) : 0;
    return { frame, next, alpha };
  }

  private sampleReplayUnit(frame: ReplayFrame, next: ReplayFrame, alpha: number, id: number): ReplayUnit | null {
    const a = frame.units.find((unit) => unit.id === id);
    const b = next.units.find((unit) => unit.id === id) ?? a;
    if (!a || !b) return a ?? null;
    return {
      id,
      x: a.x + (b.x - a.x) * alpha,
      y: a.y + (b.y - a.y) * alpha,
      z: a.z + (b.z - a.z) * alpha,
      yaw: this.lerpAngle(a.yaw, b.yaw, alpha),
      pitch: a.pitch + (b.pitch - a.pitch) * alpha,
      crouch: alpha < 0.5 ? a.crouch : b.crouch,
      alive: alpha < 1 ? a.alive : b.alive,
      turretId: alpha < 0.5 ? a.turretId : b.turretId,
      flash: a.flash || b.flash,
    };
  }

  private clearReplayFx(): void {
    for (const fx of this.replayFx) {
      this.scene.remove(fx.mesh);
      fx.mesh.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const material = obj.material;
          if (Array.isArray(material)) material.forEach((item) => item.dispose());
          else material.dispose();
        }
      });
    }
    this.replayFx = [];
  }

  private spawnReplayTracer(shot: ReplayShot): void {
    const start = new THREE.Vector3(shot.ax, shot.ay, shot.az);
    const end = new THREE.Vector3(shot.bx, shot.by, shot.bz);
    const delta = end.clone().sub(start);
    const length = delta.length();
    if (length < 0.08) return;
    // Replay tracers are fatter, fully opaque and live longer than live ones so the lethal shot reads clearly.
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.03, length, 6, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xfff2b0, transparent: true, opacity: 1, depthWrite: false, fog: false }),
    );
    mesh.position.copy(start).add(end).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
    this.scene.add(mesh);
    this.replayFx.push({ mesh, until: shot.t + 0.32 });
    // Muzzle flash at the start and an impact spark at the end of the beam.
    const flash = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffe08a, fog: false }));
    flash.position.copy(start);
    this.scene.add(flash);
    this.replayFx.push({ mesh: flash, until: shot.t + 0.1 });
    const spark = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffd070, transparent: true, opacity: 0.95, fog: false }));
    spark.position.copy(end);
    this.scene.add(spark);
    this.replayFx.push({ mesh: spark, until: shot.t + 0.28 });
  }

  private spawnReplayBlast(blast: ReplayBlast): void {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(Math.max(0.8, blast.radius * 0.28), 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xffb15a, transparent: true, opacity: 0.8 }),
    );
    mesh.position.set(blast.x, blast.y, blast.z);
    this.scene.add(mesh);
    this.replayFx.push({ mesh, until: blast.t + 0.55 });
  }

  private hideForReplay(object: THREE.Object3D): void {
    if (!object.visible) return;
    object.visible = false;
    this.replayHidden.push(object);
  }

  private applyReplayVisuals(): void {
    if (!this.killCam) return;
    const playTime = Math.min(this.killCam.clipEnd, this.killCam.clipStart + Math.max(0, this.time - this.killCam.deathAt));
    this.killCam.complete = this.time >= this.killCam.clipEnd;
    const sample = this.replayFrameAt(playTime);
    this.replayVisuals = [];
    this.replayTurretVisuals = [];
    this.replayHidden = [];
    if (!sample) return;

    for (const actor of this.replayActors()) {
      this.replayVisuals.push({
        id: actor.id,
        visible: actor.model.root.visible,
        x: actor.model.root.position.x,
        y: actor.model.root.position.y,
        z: actor.model.root.position.z,
        yaw: actor.model.root.rotation.y,
        scaleY: actor.model.root.scale.y,
        gunPitch: actor.model.gun.rotation.x,
        flash: actor.model.flash.visible,
        gunVisible: actor.model.gun.visible,
        rigRotX: actor.model.anim.rig.rotation.x,
        rigPos: [actor.model.anim.rig.position.x, actor.model.anim.rig.position.y, actor.model.anim.rig.position.z],
      });
      const pose = this.sampleReplayUnit(sample.frame, sample.next, sample.alpha, actor.id);
      if (!pose || !this.finitePose(pose.x, pose.y, pose.z, pose.yaw, pose.pitch)) {
        actor.model.root.visible = false;
        continue;
      }
      const wide = actor.kind === "bot" ? 1 : 1.12;
      actor.model.root.scale.set(wide, pose.crouch ? wide * 0.68 : wide, wide);
      actor.model.root.position.set(pose.x, pose.y, pose.z);
      actor.model.root.rotation.y = pose.yaw;
      actor.model.gun.rotation.x = -pose.pitch;
      actor.model.flash.visible = pose.flash;
      // Replay bodies use the recorded pose: upright (never the live dead pose) until the lethal hit, then the fall.
      const anim = actor.model.anim;
      const sinceDeath = actor.id === this.player.id ? playTime - this.killCam.deathAt : pose.alive ? -1 : 1;
      const fallT = sinceDeath <= 0 ? 0 : Math.min(1, sinceDeath / DEATH_FALL);
      const ease = fallT * fallT * (3 - 2 * fallT);
      anim.rig.rotation.x = -ease * 1.42;
      anim.rig.position.set(0, 0.14 * ease, -0.25 * ease);
      anim.legL.rotation.x = anim.legR.rotation.x = ease * 0.3;
      anim.armL.rotation.x = anim.armR.rotation.x = -0.9 - 0.4 * ease;
      anim.torso.rotation.x = 0;
      actor.model.gun.visible = ease < 0.01;
      const isKiller = this.killCam.killerId === actor.id;
      const showVictim = actor.id === this.player.id;
      actor.model.root.visible = !isKiller && (pose.alive || showVictim);
    }

    for (const turret of this.turrets) {
      this.replayTurretVisuals.push({
        id: turret.id,
        yaw: turret.model.head.rotation.y,
        pitch: turret.model.head.rotation.x,
        flash: turret.model.flash.visible,
      });
      const a = sample.frame.turrets.find((item) => item.id === turret.id);
      const b = sample.next.turrets.find((item) => item.id === turret.id) ?? a;
      if (!a || !b) continue;
      turret.model.head.rotation.y = this.lerpAngle(a.yaw, b.yaw, sample.alpha);
      turret.model.head.rotation.x = a.pitch + (b.pitch - a.pitch) * sample.alpha;
      turret.model.flash.visible = a.flash || b.flash;
    }

    for (const car of this.cars) {
      const state = (sample.alpha < 0.5 ? sample.frame : sample.next).cars.find((item) => item.id === car.id);
      if (!state) continue;
      if (car.intact.visible === state.wrecked) {
        this.replayHidden.push(car.intact, car.wreck);
        car.intact.visible = !state.wrecked;
        car.wreck.visible = state.wrecked;
      }
    }
    for (const tank of this.tanks) {
      const state = (sample.alpha < 0.5 ? sample.frame : sample.next).tanks.find((item) => item.id === tank.id);
      if (!state) continue;
      if (tank.mesh.visible !== state.alive) {
        this.replayHidden.push(tank.mesh);
        tank.mesh.visible = state.alive;
      }
    }

    for (const tracer of this.tracers) this.hideForReplay(tracer.line);
    for (const blast of this.blasts) {
      this.hideForReplay(blast.fire);
      this.hideForReplay(blast.core);
      this.hideForReplay(blast.smoke);
    }
    for (const nade of this.grenadesLive) this.hideForReplay(nade.mesh);
    for (const rocket of this.rockets) this.hideForReplay(rocket.mesh);

    this.replayShots.forEach((shot, index) => {
      if (shot.t < this.killCam!.clipStart || shot.t > playTime || this.replayShownShots.has(index)) return;
      this.replayShownShots.add(index);
      this.spawnReplayTracer(shot);
    });
    this.replayBlasts.forEach((blast, index) => {
      if (blast.t < this.killCam!.clipStart || blast.t > playTime || this.replayShownBlasts.has(index)) return;
      this.replayShownBlasts.add(index);
      this.spawnReplayBlast(blast);
    });
    for (const fx of this.replayFx) fx.mesh.visible = playTime <= fx.until;

    this.aimReplayCamera(sample.frame, sample.next, sample.alpha);
  }

  private aimReplayCamera(frame: ReplayFrame, next: ReplayFrame, alpha: number): void {
    if (!this.killCam) return;
    const killerId = this.killCam.killerId;
    const killer = killerId != null ? this.sampleReplayUnit(frame, next, alpha, killerId) : null;
    let x = this.player.x;
    let y = this.player.y + 2.4;
    let z = this.player.z;
    let yaw = this.yaw;
    let pitch = -0.18;
    let lookX = this.player.x;
    let lookY = this.player.y + 1.1;
    let lookZ = this.player.z;
    let chase = !killer;
    if (killer && this.finitePose(killer.x, killer.y, killer.z, killer.yaw, killer.pitch)) {
      const turretPose = killer.turretId
        ? (() => {
            const a = frame.turrets.find((item) => item.id === killer.turretId);
            const b = next.turrets.find((item) => item.id === killer.turretId) ?? a;
            if (!a || !b) return null;
            return { yaw: this.lerpAngle(a.yaw, b.yaw, alpha), pitch: -(a.pitch + (b.pitch - a.pitch) * alpha) };
          })()
        : null;
      x = killer.x;
      z = killer.z;
      y = killer.y + (turretPose ? 1.52 : killer.crouch ? 1.15 : 1.62);
      yaw = turretPose?.yaw ?? killer.yaw;
      pitch = turretPose?.pitch ?? killer.pitch;
      chase = false;
      const playTime = Math.min(this.killCam.clipEnd, this.killCam.clipStart + Math.max(0, this.time - this.killCam.deathAt));
      if (this.killCam.explosive) {
        // Grenade / rocket / propane kills: look from the thrower toward the blast that killed the player.
        let best: ReplayBlast | null = null;
        for (const blast of this.replayBlasts) {
          if (blast.t < this.killCam.deathAt - 1.5 || blast.t > this.killCam.deathAt + 0.3) continue;
          const d = Math.hypot(blast.x - this.player.x, blast.z - this.player.z);
          if (!best || d < Math.hypot(best.x - this.player.x, best.z - this.player.z)) best = blast;
        }
        if (best) {
          const dx = best.x - x;
          const dz = best.z - z;
          const dy = best.y + 0.6 - y;
          yaw = Math.atan2(dx, dz);
          pitch = Math.atan2(dy, Math.hypot(dx, dz));
        }
      }
      // Show the killer's own weapon as a first-person viewmodel, firing in time with the recorded shots.
      const killerActor = this.actorById(killerId!);
      this.killCam.gun = turretPose || this.killCam.explosive || !killerActor ? null : killerActor.weapon;
      this.killCam.gunFlash = this.replayShots.some((s) => s.t <= playTime && playTime - s.t < 0.08 && Math.hypot(s.ax - x, s.az - z) < 2.5);
    } else {
      const victim = this.sampleReplayUnit(frame, next, alpha, this.player.id);
      if (victim && this.finitePose(victim.x, victim.y, victim.z, victim.yaw, victim.pitch)) {
        lookX = victim.x;
        lookY = victim.y + 1.1;
        lookZ = victim.z;
        x = victim.x - Math.sin(victim.yaw) * 4.2;
        y = victim.y + 2.5;
        z = victim.z - Math.cos(victim.yaw) * 4.2;
      }
    }
    if (!this.finitePose(x, y, z, yaw, pitch)) return;
    this.killCam.x = x;
    this.killCam.y = y;
    this.killCam.z = z;
    this.killCam.yaw = yaw;
    this.killCam.pitch = Math.max(-1.2, Math.min(1.2, pitch));
    this.camera.up.set(0, 1, 0);
    this.camera.position.set(x, y, z);
    if (chase) this.camera.lookAt(lookX, lookY, lookZ);
    else {
      this.camera.lookAt(
        x + Math.sin(yaw) * Math.cos(pitch),
        y + Math.sin(pitch),
        z + Math.cos(yaw) * Math.cos(pitch),
      );
    }
  }

  private restoreReplayVisuals(): void {
    for (const saved of this.replayVisuals) {
      const actor = this.actorById(saved.id);
      if (!actor) continue;
      actor.model.root.visible = saved.visible;
      actor.model.root.position.set(saved.x, saved.y, saved.z);
      actor.model.root.rotation.y = saved.yaw;
      actor.model.root.scale.y = saved.scaleY;
      actor.model.gun.rotation.x = saved.gunPitch;
      actor.model.flash.visible = saved.flash;
      actor.model.gun.visible = saved.gunVisible;
      actor.model.anim.rig.rotation.x = saved.rigRotX;
      actor.model.anim.rig.position.set(saved.rigPos[0], saved.rigPos[1], saved.rigPos[2]);
    }
    for (const saved of this.replayTurretVisuals) {
      const turret = this.turrets.find((item) => item.id === saved.id);
      if (!turret) continue;
      turret.model.head.rotation.y = saved.yaw;
      turret.model.head.rotation.x = saved.pitch;
      turret.model.flash.visible = saved.flash;
    }
    for (const object of this.replayHidden) object.visible = true;
    for (const car of this.cars) {
      car.intact.visible = !car.wrecked;
      car.wreck.visible = car.wrecked;
    }
    for (const tank of this.tanks) tank.mesh.visible = tank.alive;
    for (const fx of this.replayFx) fx.mesh.visible = false;
    this.replayVisuals = [];
    this.replayTurretVisuals = [];
    this.replayHidden = [];
  }

  private render(): void {
    const replaying = Boolean(this.killCam && !this.player.alive && !this.spectator() && !this.overhead);
    if (replaying) this.applyReplayVisuals();
    const eye = this.player.y + (this.crouch ? 1.15 : 1.62);
    const look = new THREE.Vector3(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
    const nowMs = performance.now();
    const rdt = Math.min(0.1, Math.max(0.001, (nowMs - (this.renderLast || nowMs - 16)) / 1000));
    this.renderLast = nowMs;
    // Sprint FOV kick eases in and out instead of snapping (ADS keeps its own smoothing via adsT).
    const sprintKick = this.overhead || replaying ? 0 : this.sprinting ? 7 : 0;
    this.fovCur += (70 + sprintKick - this.fovCur) * Math.min(1, 8 * rdt);
    const baseFov = this.overhead ? 50 : replaying ? 70 : this.fovCur;
    const zoomed = !this.overhead && !replaying && !this.spectator() && this.adsT > 0.001;
    const targetFov = zoomed ? baseFov + (this.adsFov() - baseFov) * this.adsT : baseFov;
    const fpView = this.firstPerson || Boolean(this.mannedTurret) || (zoomed && this.adsT > 0.35);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }
    if (this.sun && this.qp.shadows && this.player) {
      // Shadow camera follows the player, snapped to shadow texels so edges do not shimmer.
      const texel = (SHADOW_EXTENT * 2) / this.qp.shadows;
      const tx = Math.round(this.player.x / texel) * texel;
      const tz = Math.round(this.player.z / texel) * texel;
      this.sun.target.position.set(tx, 0, tz);
      this.sun.position.set(tx + 30, 50, tz - 20);
    }
    if (replaying) {
      this.camera.up.set(0, 1, 0);
    } else if (this.overhead) {
      this.camera.up.set(0, 0, -1);
      this.camera.position.set(0, 156, 0);
      this.camera.lookAt(0, 0, 0);
    } else if (this.spectator()) {
      const live = this.commanders().filter((c) => c.alive);
      const focus = live.length ? live : this.commanders();
      const avgX = focus.reduce((sum, c) => sum + c.x, 0) / focus.length;
      const avgZ = focus.reduce((sum, c) => sum + c.z, 0) / focus.length;
      const fx = this.debugFocus ? this.debugFocus.x : this.fightFocus ? this.fightFocus.x * 0.65 + avgX * 0.35 : avgX;
      const fz = this.debugFocus ? this.debugFocus.z : this.fightFocus ? this.fightFocus.z * 0.65 + avgZ * 0.35 : avgZ;
      if (this.debugFocus) this.camera.position.set(this.debugFocus.cx, this.debugFocus.cy, this.debugFocus.cz);
      else this.camera.position.set(fx + 11, 13.5, fz - 15);
      this.camera.lookAt(fx, this.debugFocus ? 1.05 : 1.5, fz);
    } else if (fpView) {
      if (this.mannedTurret) {
        // Gunner view: just behind and above the receiver, clear of the gun shield.
        const t = this.mannedTurret;
        this.camera.position.set(t.x - Math.sin(this.yaw) * 0.42, t.y + TURRET_BARREL_Y + 0.52, t.z - Math.cos(this.yaw) * 0.42);
      } else {
        this.camera.position.set(this.player.x, eye - this.landDip, this.player.z);
        if (this.headBob && !replaying) {
          const spd = this.grounded && !this.ladder && !this.mantle ? Math.hypot(this.mvx, this.mvz) * (this.sprinting ? 1.5 : 1) : 0;
          this.bobAmt += (Math.min(1.4, spd) - this.bobAmt) * Math.min(1, 9 * rdt);
          this.bobPhase += rdt * (6 + 5 * this.bobAmt);
          const amp = 0.022 * this.bobAmt * (1 - this.adsT * 0.8);
          const side = Math.cos(this.yaw);
          const sideZ = -Math.sin(this.yaw);
          const lateral = Math.cos(this.bobPhase) * amp * 0.6;
          this.camera.position.x += side * lateral;
          this.camera.position.z += sideZ * lateral;
          this.camera.position.y += Math.abs(Math.sin(this.bobPhase)) * amp * 1.4 - amp * 0.7;
        }
      }
      this.camera.lookAt(this.camera.position.clone().add(look));
    } else {
      const indoor = this.indoorShell();
      const back = this.mannedTurret ? 4.4 : indoor ? 2.15 : 5.1;
      const shoulder = 0.85;
      const desired = new THREE.Vector3(
        this.player.x - Math.sin(this.yaw) * back + Math.cos(this.yaw) * shoulder,
        eye + (this.mannedTurret ? 0.72 : 1.15) - this.pitch * 1.1,
        this.player.z - Math.cos(this.yaw) * back - Math.sin(this.yaw) * shoulder,
      );
      const head = new THREE.Vector3(this.player.x, eye, this.player.z);
      const offset = desired.clone().sub(head);
      const dist = offset.length();
      offset.normalize();
      let allowed = dist;
      for (const box of collidersAlong(this.city.colliders, head.x, head.z, desired.x, desired.z, 0.3)) {
        const t = rayAabb(head.x, head.y, head.z, offset.x, offset.y, offset.z, box, dist);
        if (t !== null) allowed = Math.min(allowed, Math.max(0.4, t - 0.2));
      }
      this.camera.position.copy(head).add(offset.multiplyScalar(allowed));
      for (const box of collidersNear(this.city.colliders, this.camera.position.x - 0.3, this.camera.position.x + 0.3, this.camera.position.z - 0.3, this.camera.position.z + 0.3)) {
        const p = this.camera.position;
        if (p.x > box.minX && p.x < box.maxX && p.z > box.minZ && p.z < box.maxZ && p.y > box.minY && p.y < boxTopAt(box, p.x, p.z)) {
          this.camera.position.lerp(head, 0.72);
        }
      }
      if (indoor) {
        const inset = 0.42;
        this.camera.position.x = Math.max(indoor.minX + inset, Math.min(indoor.maxX - inset, this.camera.position.x));
        this.camera.position.z = Math.max(indoor.minZ + inset, Math.min(indoor.maxZ - inset, this.camera.position.z));
        this.camera.position.y = Math.min(this.camera.position.y, indoor.roofY - 0.28);
        this.camera.position.y = Math.max(this.camera.position.y, this.player.y + 0.85);
      }
      const aim = head.clone().add(look.multiplyScalar(8));
      aim.y += 0.15;
      this.camera.lookAt(aim);
    }
    if (this.shake > 0 && !replaying && !this.overhead && !this.spectator()) {
      const s = this.shake;
      this.camera.position.x += (Math.random() - 0.5) * 0.22 * s;
      this.camera.position.y += (Math.random() - 0.5) * 0.22 * s;
      this.camera.position.z += (Math.random() - 0.5) * 0.22 * s;
      this.camera.rotateZ((Math.random() - 0.5) * 0.05 * s);
    }
    const replayGun = replaying && this.killCam ? this.killCam.gun : null;
    this.viewmodel.visible = replayGun
      ? true
      : fpView && !this.scoped() && this.player.alive && !this.mannedTurret && !this.mannedMortar && !this.overhead && !this.killCam;
    if (this.viewmodel.visible) {
      const held = replayGun ?? this.currentWeapon().id;
      if (this.viewmodel.userData.weapon !== held) setViewmodelWeapon(this.viewmodel, held);
      const reloadLen = Math.max(0.2, WEAPONS[held].reload);
      poseViewmodel(this.viewmodel, replayGun ? 0 : this.adsT, !replayGun && this.player.reload > 0 ? 1 - this.player.reload / reloadLen : -1, this.minigunAngle);
      if (this.headBob && !replayGun) {
        // Weapon sway: the gun lags behind look changes and rides the walk cycle.
        let dyaw = this.yaw - this.lastYaw;
        if (dyaw > Math.PI) dyaw -= Math.PI * 2;
        if (dyaw < -Math.PI) dyaw += Math.PI * 2;
        const dpitch = this.pitch - this.lastPitch;
        const kk = Math.min(1, 10 * rdt);
        this.swayX += (Math.max(-0.05, Math.min(0.05, dyaw * 0.6)) - this.swayX) * kk;
        this.swayY += (Math.max(-0.04, Math.min(0.04, -dpitch * 0.6)) - this.swayY) * kk;
        const hip = 1 - this.adsT * 0.85;
        this.viewmodel.position.x += (this.swayX + Math.cos(this.bobPhase) * 0.006 * this.bobAmt) * hip;
        this.viewmodel.position.y += (this.swayY - Math.abs(Math.sin(this.bobPhase)) * 0.008 * this.bobAmt) * hip;
        this.viewmodel.rotation.z += this.swayX * 1.2 * hip;
      }
    }
    this.lastYaw = this.yaw;
    this.lastPitch = this.pitch;
    this.landDip = Math.max(0, this.landDip - rdt * 0.5 - this.landDip * rdt * 4);
    const muzzleFlash = this.viewmodel.getObjectByName("muzzle-flash");
    if (muzzleFlash) muzzleFlash.visible = this.viewmodel.visible && (replayGun ? Boolean(this.killCam?.gunFlash) : this.viewFlash > 0);
    if (!replaying) this.player.model.root.visible = this.player.alive && !fpView;
    this.sky.position.copy(this.camera.position);
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
    if (replaying) this.restoreReplayVisuals();
  }

  private syncHud(): void {
    if (!this.player) return;
    const hp = Math.max(0, this.player.hp);
    ($("health-fill") as HTMLElement).style.width = `${(hp / this.player.maxHp) * 100}%`;
    $("health-text").textContent = `HP ${Math.ceil(hp)}`;
    const shieldMax = Math.max(1, this.player.maxShield);
    ($("shield-fill") as HTMLElement).style.width = `${(this.player.shield / shieldMax) * 100}%`;
    $("shield-text").textContent = `SHD ${Math.ceil(this.player.shield)}`;
    const weapon = this.currentWeapon();
    const def = WEAPONS[this.spectator() ? "carbine" : weapon.id];
    $("weapon-name").textContent = def.name;
    $("ammo-text").textContent = this.spectator()
      ? `BLUE ${this.commanders().filter((c) => c.faction === "blue" && c.alive).length} · RED ${this.commanders().filter((c) => c.faction === "red" && c.alive).length}`
      : this.player.reload > 0
        ? "RELOADING"
        : weapon.id === "minigun"
          ? `${weapon.mag} · G ${this.grenadeCount}`
          : `${weapon.mag} / ${reserveText(weapon)} · G ${this.grenadeCount}`;
    const gunLive = this.player.alive && !this.spectator() && !this.mannedTurret && !this.mannedMortar && !this.killCam;
    const reloading = gunLive && this.player.reload > 0;
    const empty = gunLive && !reloading && weapon.mag <= 0;
    const ammoEl = $("ammo-text");
    ammoEl.classList.toggle("empty", empty);
    ammoEl.classList.toggle("low", gunLive && !empty && weapon.mag / def.mag < 0.25);
    const warn = $("ammo-warn");
    warn.classList.toggle("hidden", !empty);
    if (empty) warn.textContent = weapon.reserve > 0 || hasUnlimitedReserve(weapon.id) ? "RELOAD" : "EMPTY";
    $("reload-ring").classList.toggle("hidden", !reloading);
    if (reloading) {
      const frac = Math.max(0, Math.min(1, 1 - this.player.reload / Math.max(0.2, def.reload)));
      ($("reload-arc") as unknown as SVGElement).style.strokeDashoffset = String(175.93 * (1 - frac));
    }
    const swapBtn = $("btn-swap");
    const nextWeapon = this.weapons.length > 1 ? this.weapons[(this.slot + 1) % this.weapons.length] : undefined;
    swapBtn.textContent = nextWeapon ? WEAPONS[nextWeapon.id].name.toUpperCase().slice(0, 7) : "SWAP";
    swapBtn.classList.toggle("disabled", this.hasMinigun() || !nextWeapon);
    const nadeBtn = $("btn-grenade");
    nadeBtn.textContent = `NADE ${this.grenadeCount}`;
    $("match-clock").textContent = this.clockText();
    const blueScore = this.teamScore("blue", true);
    const redScore = this.teamScore("red", true);
    $("match-score").textContent = `BLUE ${blueScore.total} · RED ${redScore.total}`;
    $("sprint-flag").classList.toggle("hidden", !this.sprinting);
    const action = $("btn-action");
    const showAction = Boolean(this.actionLabel) && this.player.alive && !this.spectator();
    action.classList.toggle("hidden", !showAction);
    action.textContent = this.healing ? "HEALING" : this.actionLabel || "ACTION";
    $("health-fill").parentElement?.classList.toggle("healing", this.healing);
    $("desktop-hint").classList.toggle("hidden", showAction || this.touchMode);
    $("hitmarker").classList.toggle("hidden", this.hitTimer <= 0 && this.headTimer <= 0);
    $("hitmarker").classList.toggle("head", this.headTimer > 0);
    $("damage-vignette").classList.toggle("on", this.hurtTimer > 0);
    this.syncTactical();
    $("respawn").classList.toggle("hidden", this.player.alive || this.spectator());
    const killCamOn = Boolean(this.killCam) && !this.player.alive && !this.spectator();
    $("killcam").classList.toggle("hidden", !killCamOn);
    if (killCamOn && this.killCam) {
      $("killcam").textContent = this.killCam.complete
        ? `KILL CAM REPLAY — ${this.killCam.name} (${this.killCam.weapon}) · REPLAY COMPLETE`
        : `KILL CAM REPLAY — ${this.killCam.name} (${this.killCam.weapon})`;
    }
    $("crosshair").classList.toggle("hidden", killCamOn);
    $("touch").classList.toggle("hidden", !this.touchMode || !this.running || !this.player.alive || this.spectator());
    $("respawn-time").textContent = `Redeploy in ${Math.max(0, this.playerRespawn).toFixed(1)}`;
    this.syncSpawnPicker();
    if (this.announceTimer <= 0 && $("announce").textContent) $("announce").textContent = "";

    const strip = $("base-strip");
    strip.innerHTML = this.bases
      .map((b) => {
        const lock = b.locked ? " 🔒" : "";
        return `<span class="base-chip ${b.owner}">${b.def.name}${lock}</span>`;
      })
      .join("");

    const inside = this.bases.find(
      (b) => this.player.alive && Math.hypot(this.player.x - b.def.x, this.player.z - b.def.z) <= b.def.radius,
    );
    const cap = $("capture-hud");
    if (inside) {
      cap.classList.remove("hidden");
      $("capture-name").textContent = inside.def.name;
      $("capture-status").textContent = inside.locked
        ? "Locked — clear their other bases"
        : inside.contested
          ? "Contested"
          : inside.owner === "blue"
            ? "Secured"
            : inside.capturing === "blue"
              ? capturePhase(inside.owner, "blue") === "neutralize"
                ? "NEUTRALIZING"
                : "CAPTURING"
              : inside.owner === "neutral"
                ? "Neutral — stand to capture"
                : "Stand to neutralize";
      const arc = $("capture-arc") as unknown as SVGCircleElement;
      const amount = inside.owner === "blue" ? 1 : inside.capturing === "blue" ? inside.progress : 0;
      arc.style.strokeDashoffset = String(188.4 * (1 - amount));
    } else cap.classList.add("hidden");

    this.drawMinimap();
    $("btn-mute").textContent = this.save.muted ? "OFF" : "SND";
    this.refreshAutoButton();
    if (this.spectator()) {
      const blueAlive = this.commanders().filter((c) => c.faction === "blue" && c.alive).length;
      const redAlive = this.commanders().filter((c) => c.faction === "red" && c.alive).length;
      $("duel-banner").textContent = this.ai3v3
        ? `3V3  ${this.time.toFixed(0)}s  ·  BLUE ${blueAlive}/3  ·  RED ${redAlive}/3  ·  NO BOTS  ·  NO REVIVES`
        : this.aiMatch
          ? `AI MATCH  ${this.clockText()}  ·  BLUE ${blueScore.total}  ·  RED ${redScore.total}  ·  BOTS ${this.bots.filter((b) => b.alive).length}`
          : `AI DUEL  ${this.time.toFixed(0)}s  ·  BLUE ${Math.ceil(Math.max(0, this.player.hp))} HP  ·  RED ${Math.ceil(Math.max(0, this.commander.hp))} HP  ·  NO BOTS`;
    }
  }

  private syncTactical(): void {
    const live = this.player.alive && !this.spectator();
    // ADS button, crosshair tightening and sniper scope
    $("btn-ads").classList.toggle("on", this.ads);
    $("crosshair").classList.toggle("ads", this.adsT > 0.5);
    $("scope").classList.toggle("hidden", !(live && this.scoped()));
    // Spawn protection shimmer
    const protectedNow = live && this.player.protectUntil > this.time;
    $("protect-shimmer").classList.toggle("on", protectedNow);
    // Directional damage arcs
    this.arcs = this.arcs.filter((a) => this.time - a.born < ARC_SECONDS);
    const arcHost = $("damage-arcs");
    while (arcHost.children.length < this.arcs.length) {
      const el = document.createElement("i");
      el.className = "dmg-arc";
      arcHost.appendChild(el);
    }
    for (let i = 0; i < arcHost.children.length; i++) {
      const el = arcHost.children[i] as HTMLElement;
      const arc = this.arcs[i];
      if (!arc || !live) {
        el.style.opacity = "0";
        continue;
      }
      // Angles are measured from straight ahead; the arc ring is rotated clockwise on screen.
      const deg = (-arc.angle * 180) / Math.PI;
      el.style.transform = `rotate(${deg.toFixed(1)}deg)`;
      el.style.opacity = String(Math.max(0, 1 - (this.time - arc.born) / ARC_SECONDS).toFixed(2));
    }
    // Kill feed
    this.feed = this.feed.filter((f) => this.time - f.born < FEED_SECONDS);
    const feedKey = this.feed.map((f) => `${f.born}:${f.text}:${(this.time - f.born > FEED_SECONDS - 1) ? 1 : 0}`).join("|");
    if (feedKey !== this.feedKey) {
      this.feedKey = feedKey;
      $("killfeed").innerHTML = this.feed
        .map((f) => {
          const fade = this.time - f.born > FEED_SECONDS - 1 ? " fade" : "";
          return `<div class="feed-row ${f.killer}${fade}">${f.text}</div>`;
        })
        .join("");
    }
    // Squad pills
    for (const order of ["follow", "attack", "hold"] as SquadOrder[]) {
      $(`squad-${order}`).classList.toggle("on", this.squadOrder === order && this.squadIds.size > 0);
    }
    $("squad-strip").classList.toggle("hidden", !live || !this.touchMode);
    // Streak button
    const streakBtn = $("btn-streak");
    const reward = this.uavReady ? "UAV" : this.minigunReady ? "MINIGUN" : this.artilleryReady ? "ARTILLERY" : "";
    const uavLeft = Math.max(0, this.uavUntil - this.time);
    streakBtn.classList.toggle("hidden", !live || (!reward && uavLeft <= 0));
    streakBtn.textContent = reward ? `${reward} [Q]` : `UAV ${Math.ceil(uavLeft)}s`;
    streakBtn.classList.toggle("ready", Boolean(reward));
    $("streak-count").textContent = live && this.streak > 0 ? `STREAK ${this.streak}` : "";
    // Parachutes are single use: shown only while one is carried, cleared as soon as it opens.
    $("chute-ind").textContent = live && this.chuteEquipped && !this.chuteOpen ? "PARACHUTE" : "";
  }

  private enemyRevealed(unit: Actor): boolean {
    if (this.time < this.uavUntil) return true;
    for (const friend of this.living()) {
      if (friend.faction === unit.faction) continue;
      if (Math.hypot(friend.x - unit.x, friend.z - unit.z) < 30) return true;
    }
    return false;
  }

  private drawMinimap(): void {
    const canvas = $("minimap") as HTMLCanvasElement;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "rgba(10,14,18,0.85)";
    ctx.fillRect(0, 0, w, h);
    const scale = (w - 16) / (this.city.half * 2);
    // True top-down view: world x -> -canvas x, world z -> -canvas y (Blue HQ at the bottom, left stays left).
    const tx = (x: number) => w / 2 - x * scale;
    const tz = (z: number) => h / 2 - z * scale;
    ctx.fillStyle = "rgba(255,255,255,0.07)";
    for (const r of this.city.roads) ctx.fillRect(tx(r.x + r.w / 2), tz(r.z + r.d / 2), r.w * scale, r.d * scale);
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.strokeRect(6, 6, w - 12, h - 12);
    for (const base of this.bases) {
      ctx.fillStyle = base.owner === "blue" ? "#3d8bfd" : base.owner === "red" ? "#e24b4b" : "#d5dde6";
      ctx.beginPath();
      ctx.arc(tx(base.def.x), tz(base.def.z), base.def.home ? 5 : 4, 0, Math.PI * 2);
      ctx.fill();
      if (base.locked) {
        ctx.fillStyle = "#f2f5f8";
        ctx.fillRect(tx(base.def.x) - 2, tz(base.def.z) - 2, 4, 4);
      }
    }
    const fogged = !this.spectator();
    const uav = this.time < this.uavUntil;
    if (uav) {
      // Radar sweep line
      const a = (this.time * 2.2) % (Math.PI * 2);
      ctx.strokeStyle = "rgba(120,255,170,0.35)";
      ctx.beginPath();
      ctx.moveTo(w / 2, h / 2);
      ctx.lineTo(w / 2 + Math.cos(a) * w * 0.7, h / 2 + Math.sin(a) * h * 0.7);
      ctx.stroke();
      ctx.strokeStyle = "rgba(120,255,170,0.5)";
      ctx.strokeRect(6, 6, w - 12, h - 12);
    }
    for (const bot of this.bots) {
      if (!bot.alive) continue;
      const enemy = bot.faction !== this.player.faction;
      if (fogged && enemy && !this.enemyRevealed(bot)) continue;
      ctx.fillStyle = bot.faction === "blue" ? "#8cbcff" : "#ff9a9a";
      ctx.fillRect(tx(bot.x) - 1.5, tz(bot.z) - 1.5, 3, 3);
      if (this.squadIds.has(bot.id)) {
        ctx.strokeStyle = "#ffffff";
        ctx.strokeRect(tx(bot.x) - 3, tz(bot.z) - 3, 6, 6);
      }
      if (uav && enemy) {
        ctx.strokeStyle = "rgba(255,90,90,0.8)";
        ctx.beginPath();
        ctx.arc(tx(bot.x), tz(bot.z), 4 + 2 * Math.sin(this.time * 6), 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    for (const unit of this.commanders()) {
      if (!unit.alive || unit === this.player) continue;
      const enemy = unit.faction !== this.player.faction;
      if (fogged && enemy && !this.enemyRevealed(unit)) continue;
      ctx.fillStyle = unit.faction === "blue" ? "#9ec5ff" : "#ffd36a";
      ctx.beginPath();
      ctx.arc(tx(unit.x), tz(unit.z), 4, 0, Math.PI * 2);
      ctx.fill();
      if (uav && enemy) {
        ctx.strokeStyle = "rgba(255,90,90,0.9)";
        ctx.beginPath();
        ctx.arc(tx(unit.x), tz(unit.z), 7 + 2 * Math.sin(this.time * 6), 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    if (this.player.alive) {
      ctx.save();
      ctx.translate(tx(this.player.x), tz(this.player.z));
      // Forward is (sin yaw, cos yaw); with x and z both negated on the canvas that is a rotation of -yaw, so
      // turning left (yaw increases) turns the arrow counter-clockwise.
      ctx.rotate(-(this.spectator() ? this.player.yaw : this.yaw));
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.moveTo(0, -6);
      ctx.lineTo(4, 5);
      ctx.lineTo(-4, 5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }
}

function defFalloff(dist: number, range: number): number {
  if (dist < range * 0.55) return 1;
  return Math.max(0.45, 1 - (dist - range * 0.55) / range);
}

