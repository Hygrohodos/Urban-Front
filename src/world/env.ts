/** Build-time environment flags shared by the procedural map builders. Set by `buildMap` before building. */
export const env = { night: false };

/** A lamp the night rig can turn into a real light near the player. */
export interface LampDef {
  x: number;
  y: number;
  z: number;
  color: number;
  range: number;
}
