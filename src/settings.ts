/** Player-facing graphics and comfort settings, persisted in localStorage. Everything here is local; no network. */
export type Quality = "low" | "medium" | "high";

export const QUALITY_KEY = "urban-front-quality";
export const BOB_KEY = "urban-front-headbob";

export const QUALITIES: Quality[] = ["low", "medium", "high"];

/** Picks a first-run default from the device: phones get Low, tablets/small laptops Medium, desktops High. */
export function autoQuality(): Quality {
  if (typeof window === "undefined") return "low";
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  if (coarse || window.innerWidth < 900) return cores >= 8 && mem >= 6 ? "medium" : "low";
  return cores >= 8 && mem >= 8 ? "high" : "medium";
}

export function loadQuality(): Quality {
  try {
    const v = localStorage.getItem(QUALITY_KEY);
    if (v === "low" || v === "medium" || v === "high") return v;
  } catch {
    /* storage unavailable */
  }
  return autoQuality();
}

export function saveQuality(q: Quality): void {
  try {
    localStorage.setItem(QUALITY_KEY, q);
  } catch {
    /* storage unavailable */
  }
}

export function loadHeadBob(): boolean {
  try {
    return localStorage.getItem(BOB_KEY) !== "0";
  } catch {
    return true;
  }
}

export function saveHeadBob(on: boolean): void {
  try {
    localStorage.setItem(BOB_KEY, on ? "1" : "0");
  } catch {
    /* storage unavailable */
  }
}

export interface QualityParams {
  toneMapping: boolean;
  shadows: 0 | 1024 | 2048;
  pbr: boolean;
  bloom: boolean;
  fx: number; // particle / decal density multiplier
  pixelRatio: number;
}

export function qualityParams(q: Quality): QualityParams {
  if (q === "high") return { toneMapping: true, shadows: 2048, pbr: true, bloom: true, fx: 1, pixelRatio: 1.6 };
  if (q === "medium") return { toneMapping: true, shadows: 1024, pbr: true, bloom: false, fx: 0.7, pixelRatio: 1.4 };
  return { toneMapping: false, shadows: 0, pbr: false, bloom: false, fx: 0.35, pixelRatio: 1.25 };
}
