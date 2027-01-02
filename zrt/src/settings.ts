/** ZRT settings and save data (localStorage only; everything is offline). Separate keys from Urban Front. */
import type { Difficulty } from "./config";
import { DEFAULT_POPULATION, STRESS_MAX, STRESS_MIN } from "./config";

export type Quality = "low" | "medium" | "high";
export const QUALITIES: Quality[] = ["low", "medium", "high"];

export interface Settings {
  difficulty: Difficulty;
  quality: Quality;
  sensitivity: number;
  stress: boolean;
  /** Night mission (Downtown): dark streets, lit buildings, torch, most civilians asleep indoors. */
  night: boolean;
  /** Auto-fire: null = default (on for touch devices only), like Urban Front. */
  autoFire: boolean | null;
  population: number;
  coins: number;
  bestStars: Record<Difficulty, number>;
}

const KEY = "zrt-settings-v1";

export function autoQuality(): Quality {
  if (typeof window === "undefined") return "low";
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const cores = navigator.hardwareConcurrency || 4;
  if (coarse || window.innerWidth < 900) return cores >= 8 ? "medium" : "low";
  return cores >= 8 ? "high" : "medium";
}

export function loadSettings(): Settings {
  const s: Settings = {
    difficulty: "medium",
    quality: autoQuality(),
    sensitivity: 0.9,
    stress: false,
    night: false,
    autoFire: null,
    population: DEFAULT_POPULATION,
    coins: 0,
    bestStars: { easy: 0, medium: 0, hard: 0 },
  };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "{}");
    if (raw.difficulty === "easy" || raw.difficulty === "medium" || raw.difficulty === "hard") s.difficulty = raw.difficulty;
    if (QUALITIES.includes(raw.quality)) s.quality = raw.quality;
    if (typeof raw.sensitivity === "number") s.sensitivity = Math.max(0.3, Math.min(2, raw.sensitivity));
    if (typeof raw.autoFire === "boolean") s.autoFire = raw.autoFire;
    if (typeof raw.stress === "boolean") s.stress = raw.stress;
    if (typeof raw.night === "boolean") s.night = raw.night;
    if (typeof raw.population === "number") s.population = Math.max(STRESS_MIN, Math.min(STRESS_MAX, raw.population));
    if (typeof raw.coins === "number") s.coins = Math.max(0, raw.coins);
    if (raw.bestStars) for (const d of ["easy", "medium", "hard"] as Difficulty[]) s.bestStars[d] = Number(raw.bestStars[d]) || 0;
  } catch {
    /* storage unavailable or corrupt: defaults */
  }
  try {
    if (new URLSearchParams(location.search).get("stress") === "1") s.stress = true;
  } catch {
    /* no location in tests */
  }
  return s;
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}

export interface QualityParams {
  pixelRatio: number;
  /** Radius (m) inside which building interiors are drawn. */
  detailRadius: number;
  /** People beyond this distance are not drawn. */
  peopleRadius: number;
  /** Radius for full (near) crowd AI. */
  nearRadius: number;
  fogFar: number;
  hrtf: boolean;
}

export function qualityParams(q: Quality): QualityParams {
  if (q === "high") return { pixelRatio: 1.75, detailRadius: 110, peopleRadius: 190, nearRadius: 70, fogFar: 330, hrtf: true };
  if (q === "medium") return { pixelRatio: 1.4, detailRadius: 80, peopleRadius: 150, nearRadius: 58, fogFar: 260, hrtf: false };
  return { pixelRatio: 1.0, detailRadius: 55, peopleRadius: 110, nearRadius: 45, fogFar: 190, hrtf: false };
}
