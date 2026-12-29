import type { Faction } from "./types";

/** Seconds for one capture pass (neutralize or claim). */
export const CAPTURE_TIME = 7;

export interface CaptureState {
  owner: Faction;
  progress: number;
  capturing: Faction | null;
}

export type CapturePhase = "neutralize" | "capture";

export interface CaptureStep {
  /** Which pass this step advanced: draining an enemy flag, or raising ours. */
  phase: CapturePhase;
  /** Enemy base reached Neutral this step. */
  neutralized: boolean;
  /** Attacker claimed the base this step. */
  captured: boolean;
  /** Owner before this step. */
  previous: Faction;
}

/** Which pass a faction would run on this base right now (null if it already owns it). */
export function capturePhase(owner: Faction, faction: Faction): CapturePhase | null {
  if (owner === faction) return null;
  return owner === "neutral" ? "capture" : "neutralize";
}

/**
 * Advance a capture by `dt` seconds for `faction` standing alone in the base.
 * Enemy-owned: first pass drops the owner to neutral, progress resets, second pass claims it.
 * Neutral: a single pass claims it. Mutates `state`.
 */
export function stepCapture(state: CaptureState, faction: Faction, dt: number, rate = 1): CaptureStep | null {
  const phase = capturePhase(state.owner, faction);
  if (!phase) {
    state.progress = 0;
    state.capturing = null;
    return null;
  }
  if (state.capturing && state.capturing !== faction) state.progress = 0;
  state.capturing = faction;
  state.progress += (dt / CAPTURE_TIME) * rate;
  const step: CaptureStep = { phase, neutralized: false, captured: false, previous: state.owner };
  if (state.progress >= 1) {
    state.progress = 0;
    if (phase === "neutralize") {
      state.owner = "neutral";
      step.neutralized = true;
      // Keep `capturing` so the second pass continues without a reset.
    } else {
      state.owner = faction;
      state.capturing = null;
      step.captured = true;
    }
  }
  return step;
}
