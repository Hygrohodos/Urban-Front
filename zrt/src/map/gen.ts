/**
 * Downtown map generator (~400 x 400 m). Pure and deterministic.
 *
 * Layout: a 4x4 grid of 80 m blocks separated by 16 m streets. Two blocks are plazas, two are parks, the other
 * twelve hold four enterable buildings each (48 total). Every building is generated in a canonical local frame
 * (front wall at v = 0, door at u = S/2) and then rotated to face its street:
 *
 *   v=0   front wall + front door (ground level only)
 *   front row   v 0..14.5   : 4 rooms + central lobby
 *   corridor    v 14.5..17.5
 *   back row    v 17.5..S   : U-shaped stairwell + toilet in the left column, 3 back rooms, 1 rear room
 *
 * The stairwell runs from the lowest level (basement if any) up to the roof, where a penthouse opens onto the
 * roof. Each level has a straight lane up to a mid landing and a lane back to the next floor, so the stairs are
 * plain ramps the player and NPCs can walk.
 */
import { mulberry32 } from "../rng";
import { CAR_H, carAabb, placeCars } from "./cars";
import { FOOT_LATERAL, STREET_CENTERS } from "./footpath";
import type {
  Block,
  Box,
  Building,
  BuildingType,
  Door,
  MapData,
  NavData,
  RenderBox,
  Room,
  RoomType,
  Surface,
} from "./types";

export const LEVEL_H = 3.2;
export const WALL_T = 0.3;
export const DOOR_H = 2.4;
export const DOOR_W = 1.3;
const STREET = 16;
const BLOCK = 80;
const PITCH = BLOCK + STREET;
const ORIGIN = -184; // min corner of block (0,0)
const LATTICE = 24;

const FACADES = [0xcfc7b8, 0xb9c4cc, 0xd8bfa6, 0xa9b8a4, 0xc9b3b3, 0xbfc2c7, 0xd6cfa8];
const INTERIOR = 0xe8e4da;
const FLOOR = 0x8d8a82;
const ROOF = 0x5b5f66;

class Gen {
  walls: Box[] = [];
  surfaces: Surface[] = [];
  doors: Door[] = [];
  rooms: Room[] = [];
  buildings: Building[] = [];
  trees: { x: number; z: number }[] = [];
  props: MapData["props"] = [];
  basementFootprints: MapData["basementFootprints"] = [];
  nx: number[] = [];
  ny: number[] = [];
  nz: number[] = [];
  nflag: number[] = [];
  nbld: number[] = [];
  nlevel: number[] = [];
  nlane: number[] = [];
  adj: number[][] = [];
  /** Ground-floor doors on the left / right / back walls (the front door is handled separately). */
  sideDoors: { building: number; door: number; node: number; ox: number; oz: number; nx: number; nz: number }[] = [];

  node(x: number, y: number, z: number, flag: number, b: number, level: number): number {
    this.nx.push(x);
    this.ny.push(y);
    this.nz.push(z);
    this.nflag.push(flag);
    this.nbld.push(b);
    this.nlevel.push(level);
    this.nlane.push(0);
    this.adj.push([]);
    return this.nx.length - 1;
  }

  link(a: number, b: number, door = -1): void {
    const d = Math.hypot(this.nx[a] - this.nx[b], this.ny[a] - this.ny[b], this.nz[a] - this.nz[b]);
    this.adj[a].push(b, door, d);
    this.adj[b].push(a, door, d);
  }
}

interface Gap {
  c: number;
  w: number;
  door: boolean;
}

function genBuilding(
  g: Gen,
  id: number,
  x0: number,
  z0: number,
  S: number,
  facing: 0 | 1 | 2 | 3,
  type: BuildingType,
  floors: number,
  basement: boolean,
  facade: number,
  open: (x: number, z: number) => boolean,
): void {
  const T = WALL_T;
  const H = LEVEL_H;
  const kmin = basement ? -1 : 0;
  const render = { ext: [] as RenderBox[], plain: [] as RenderBox[], inner: [] as RenderBox[] };
  const doorIds: number[] = [];

  // Local (u along the front wall, v into the building) -> world.
  const m = (u: number, v: number): [number, number] => {
    switch (facing) {
      case 0:
        return [x0 + u, z0 + v];
      case 1:
        return [x0 + S - u, z0 + S - v];
      case 2:
        return [x0 + v, z0 + u];
      default:
        return [x0 + S - v, z0 + S - u];
    }
  };
  const rectW = (u0: number, u1: number, v0: number, v1: number): [number, number, number, number] => {
    const a = m(u0, v0);
    const b = m(u1, v1);
    return [Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  };

  type Part = "ext" | "plain" | "inner";
  const solid = (
    u0: number,
    u1: number,
    v0: number,
    v1: number,
    y0: number,
    y1: number,
    part: Part,
    color: number,
    collide = true,
  ): void => {
    if (u1 - u0 < 0.01 || v1 - v0 < 0.01 || y1 - y0 < 0.01) return;
    const [wx0, wx1, wz0, wz1] = rectW(u0, u1, v0, v1);
    if (collide) g.walls.push({ x0: wx0, x1: wx1, z0: wz0, z1: wz1, y0, y1, door: -1, building: id });
    render[part].push({ x0: wx0, x1: wx1, z0: wz0, z1: wz1, y0, y1, color });
  };

  const mkDoor = (uc: number, vc: number, alongU: boolean, level: number, y: number, w: number, front: boolean): number => {
    const [x, z] = m(uc, vc);
    const axis = (alongU ? (facing < 2 ? 0 : 1) : facing < 2 ? 1 : 0) as 0 | 1;
    const did = g.doors.length;
    g.doors.push({
      id: did, x, z, y, axis, w, building: id, level, front,
      openT: 0, openTarget: 0, lastUse: -99, barricadeHp: 0, barricadeProgress: 0, shutHp: 0, nodeA: -1, nodeB: -1,
    });
    const hw = w / 2;
    const ht = T / 2;
    g.walls.push({
      x0: axis === 0 ? x - hw : x - ht,
      x1: axis === 0 ? x + hw : x + ht,
      z0: axis === 0 ? z - ht : z - hw,
      z1: axis === 0 ? z + ht : z + hw,
      y0: y,
      y1: y + DOOR_H,
      door: did,
      building: id,
    });
    doorIds.push(did);
    return did;
  };

  // Wall along u at constant v (thickness T), with gaps. Door gaps get a lintel above.
  const hWall = (v: number, u0: number, u1: number, y0: number, y1: number, gaps: Gap[], part: Part, color: number): void => {
    let cur = u0;
    for (const gp of [...gaps].sort((a, b) => a.c - b.c)) {
      solid(cur, gp.c - gp.w / 2, v - T / 2, v + T / 2, y0, y1, part, color);
      if (gp.door) solid(gp.c - gp.w / 2, gp.c + gp.w / 2, v - T / 2, v + T / 2, y0 + DOOR_H, y1, part, color);
      cur = gp.c + gp.w / 2;
    }
    solid(cur, u1, v - T / 2, v + T / 2, y0, y1, part, color);
  };
  const vWall = (u: number, v0: number, v1: number, y0: number, y1: number, gaps: Gap[], part: Part, color: number): void => {
    let cur = v0;
    for (const gp of [...gaps].sort((a, b) => a.c - b.c)) {
      solid(u - T / 2, u + T / 2, cur, gp.c - gp.w / 2, y0, y1, part, color);
      if (gp.door) solid(u - T / 2, u + T / 2, gp.c - gp.w / 2, gp.c + gp.w / 2, y0 + DOOR_H, y1, part, color);
      cur = gp.c + gp.w / 2;
    }
    solid(u - T / 2, u + T / 2, cur, v1, y0, y1, part, color);
  };

  const nd = (u: number, v: number, y: number, flag: number, level: number): number => {
    const [x, z] = m(u, v);
    return g.node(x, y, z, flag, id, level);
  };
  const addRoom = (type2: RoomType, level: number, u0: number, u1: number, v0: number, v1: number, y: number, node: number): void => {
    const [wx0, wx1, wz0, wz1] = rectW(u0, u1, v0, v1);
    g.rooms.push({ id: g.rooms.length, building: id, level, type: type2, x0: wx0, x1: wx1, z0: wz0, z1: wz1, y, node });
  };
  const prop = (u: number, v: number, du: number, dv: number, h: number, y: number, color: number, part: Part): void => {
    solid(u - du / 2, u + du / 2, v - dv / 2, v + dv / 2, y, y + h, part, color);
  };

  // Layout constants (canonical frame).
  const A = 14.5; // wall between front row and corridor
  const B = 17.5; // wall between corridor and back row
  const uL = S / 2 - 4;
  const uR = S / 2 + 4;
  const pL = uL / 2;
  const pR = (uR + S) / 2;
  const frontRanges: [number, number][] = [
    [T, pL],
    [pL, uL],
    [uR, pR],
    [pR, S - T],
  ];
  const brEdges = [10.55, 0, 0, S - T];
  brEdges[1] = brEdges[0] + (brEdges[3] - brEdges[0]) / 3;
  brEdges[2] = brEdges[0] + ((brEdges[3] - brEdges[0]) * 2) / 3;
  const SHAFT_C = 1.1;
  const TOILET_C = 8.4;
  const LANE_A = 18.4;
  const LANE_B = 19.9;
  const DIV = 19.15;
  const BL_V0 = 23.3;
  const blDoorV = (23.15 + S) / 2;

  // One entrance per exterior side that faces open ground: left/right doors open onto the ends of the corridor, the
  // back door onto the back room that contains the middle of the rear wall. A side that is flush against another
  // building or the map edge gets none.
  const SIDE_V = 16.0;
  const backRoom = [0, 1, 2].find((i) => S / 2 < brEdges[i + 1]) ?? 1;
  const backC = (brEdges[backRoom] + brEdges[backRoom + 1]) / 2;
  const sideOpen = {
    left: open(...m(-3, SIDE_V)),
    right: open(...m(S + 3, SIDE_V)),
    back: open(...m(backC, S + 3)),
  };

  const levelY = (k: number): number => k * H;
  const stairA: number[] = []; // landing node A per level
  const stairB: number[] = [];

  const roomType = (k: number, role: "front" | "back" | "bl"): RoomType => {
    if (k < 0) return role === "back" ? "boiler" : "storage";
    if (k === 0) {
      if (type === "shop") return role === "front" ? "shop" : "backroom";
      if (type === "office") return "office";
      return role === "front" ? "shop" : "apartment";
    }
    return type === "office" ? "office" : "apartment";
  };
  const propColor: Record<string, number> = {
    shop: 0x9a6b3d, backroom: 0x8a7a55, apartment: 0x5d7fb0, office: 0x7b5a3a, storage: 0x8a6a3a, boiler: 0x777777, toilet: 0xdddddd, lobby: 0x6b4a2f,
  };

  for (let k = kmin; k < floors; k++) {
    const y = levelY(k);
    const y1 = y + H;
    const lvlPart: Part = k < 0 ? "inner" : "ext";

    // Exterior walls.
    hWall(T / 2, 0, S, y, y1, k === 0 ? [{ c: S / 2, w: 1.8, door: true }] : [], lvlPart, facade);
    const sg = (on: boolean, c: number, w: number): Gap[] => (k === 0 && on ? [{ c, w, door: true }] : []);
    hWall(S - T / 2, 0, S, y, y1, sg(sideOpen.back, backC, 1.4), lvlPart, facade);
    vWall(T / 2, T, S - T, y, y1, sg(sideOpen.left, SIDE_V, 1.5), lvlPart, facade);
    vWall(S - T / 2, T, S - T, y, y1, sg(sideOpen.right, SIDE_V, 1.5), lvlPart, facade);

    // Floor slab at this level (basement floor, or ground slab with a stair hole).
    const hole = k > kmin;
    const slabRects: [number, number, number, number][] = [];
    if (k === kmin && k < 0) slabRects.push([0, S, 0, S]);
    else if (k > kmin) {
      slabRects.push([0, 1.7, 0, S], [6.1, S, 0, S], [1.7, 6.1, 0, B + 0.15], [1.7, 6.1, 20.65, S]);
    }
    for (const [a, b2, c, d] of slabRects) {
      const [wx0, wx1, wz0, wz1] = rectW(a, b2, c, d);
      g.surfaces.push({ x0: wx0, x1: wx1, z0: wz0, z1: wz1, yLo: y, yHi: y, ax: 0, building: id });
      render.inner.push({ x0: wx0, x1: wx1, z0: wz0, z1: wz1, y0: y - 0.25, y1: y, color: FLOOR });
    }
    if (k === 0 && !basement) {
      solid(T, S - T, T, S - T, -0.1, 0.012, "inner", FLOOR, false);
    }
    void hole;

    // Front-row partitions and wall A (with lobby opening).
    for (const u of [pL, uL, uR, pR]) vWall(u, T, A, y, y1, [], "inner", INTERIOR);
    const gapsA: Gap[] = frontRanges.map(([a, b2]) => ({ c: (a + b2) / 2, w: DOOR_W, door: true }));
    gapsA.push({ c: S / 2, w: uR - uL - T, door: false });
    hWall(A, T, S - T, y, y1, gapsA, "inner", INTERIOR);

    // Wall B (corridor / back row).
    const brCenters = [0, 1, 2].map((i) => (brEdges[i] + brEdges[i + 1]) / 2);
    const gapsB: Gap[] = [SHAFT_C, TOILET_C, ...brCenters].map((c) => ({ c, w: DOOR_W, door: true }));
    hWall(B, T, S - T, y, y1, gapsB, "inner", INTERIOR);

    // Stair shaft, toilet, rear-left room.
    vWall(6.25, B, 20.95, y, y1, [], "inner", INTERIOR);
    hWall(20.8, T, 6.4, y, y1, [], "inner", INTERIOR);
    hWall(23.15, T, 10.7, y, y1, [], "inner", INTERIOR);
    vWall(10.55, B, 23.15, y, y1, [], "inner", INTERIOR);
    vWall(10.55, 23.15, S - T, y, y1, [{ c: blDoorV, w: DOOR_W, door: true }], "inner", INTERIOR);
    vWall(brEdges[1], B, S - T, y, y1, [], "inner", INTERIOR);
    vWall(brEdges[2], B, S - T, y, y1, [], "inner", INTERIOR);

    // Stair flights (lane A up to a mid landing, lane B back to the next floor).
    const yMid = y + H / 2;
    const rampSurf = (v0: number, v1: number, uS: number, yS: number, uE: number, yE: number): void => {
      const [wx0, wx1, wz0, wz1] = rectW(Math.min(uS, uE), Math.max(uS, uE), v0, v1);
      const a = m(uS, (v0 + v1) / 2);
      const b = m(uE, (v0 + v1) / 2);
      const ax: 0 | 1 = Math.abs(a[0] - b[0]) > Math.abs(a[1] - b[1]) ? 0 : 1;
      const aLow = ax === 0 ? a[0] < b[0] : a[1] < b[1];
      g.surfaces.push({ x0: wx0, x1: wx1, z0: wz0, z1: wz1, yLo: aLow ? yS : yE, yHi: aLow ? yE : yS, ax, building: id });
      const steps = 8;
      for (let i = 0; i < steps; i++) {
        const t0 = i / steps;
        const t1 = (i + 1) / steps;
        const su0 = uS + (uE - uS) * t0;
        const su1 = uS + (uE - uS) * t1;
        const top = yS + (yE - yS) * ((t0 + t1) / 2);
        solid(Math.min(su0, su1), Math.max(su0, su1), v0, v1, Math.min(yS, yE) - 0.05, top, "inner", 0x9b978d, false);
      }
    };
    rampSurf(17.65, DIV, 1.7, y, 4.9, yMid);
    rampSurf(DIV, 20.65, 4.9, yMid, 1.7, y1);
    {
      const [wx0, wx1, wz0, wz1] = rectW(4.9, 6.1, 17.65, 20.65);
      g.surfaces.push({ x0: wx0, x1: wx1, z0: wz0, z1: wz1, yLo: yMid, yHi: yMid, ax: 0, building: id });
      render.inner.push({ x0: wx0, x1: wx1, z0: wz0, z1: wz1, y0: yMid - 0.2, y1: yMid, color: FLOOR });
    }
    solid(1.7, 4.9, DIV - 0.06, DIV + 0.06, y, y1 + 1.0, "inner", INTERIOR);

    // Nodes: rooms.
    const rows: { type: RoomType; u0: number; u1: number; v0: number; v1: number; cu: number; cv: number; door: number }[] = [];
    for (const [a, b2] of frontRanges) {
      rows.push({ type: roomType(k, "front"), u0: a, u1: b2, v0: T, v1: A, cu: (a + b2) / 2, cv: 7.3, door: 0 });
    }
    rows.push({ type: "lobby", u0: uL, u1: uR, v0: T, v1: A, cu: S / 2, cv: 7.3, door: -1 });
    for (let i = 0; i < 3; i++) {
      rows.push({ type: roomType(k, "back"), u0: brEdges[i], u1: brEdges[i + 1], v0: B, v1: S - T, cu: brCenters[i], cv: (B + S - T) / 2, door: 1 });
    }
    rows.push({ type: "toilet", u0: 6.4, u1: 10.4, v0: B, v1: 23.15, cu: TOILET_C, cv: 20.3, door: 1 });
    rows.push({ type: roomType(k, "bl"), u0: T, u1: 10.4, v0: BL_V0, v1: S - T, cu: 5.35, cv: (BL_V0 + S - T) / 2, door: -2 });

    const corridorU = new Map<number, number>();
    const corrNode = (u: number): number => {
      const key = Math.round(u * 10);
      let n = corridorU.get(key);
      if (n === undefined) {
        n = nd(u, 16.0, y, 2, k);
        corridorU.set(key, n);
      }
      return n;
    };
    const roomNodes: number[] = [];
    for (const r of rows) {
      const node = nd(r.cu, r.cv, y, 1, k);
      roomNodes.push(node);
      addRoom(r.type, k, r.u0, r.u1, r.v0, r.v1, y, node);
      if (r.type === "lobby") {
        g.link(node, corrNode(S / 2));
        if (k === 0) {
          const did = mkDoor(S / 2, T / 2, true, k, y, 1.8, true);
          const out = nd(S / 2, -1.2, y, 2, k);
          const inn = nd(S / 2, 1.3, y, 2, k);
          g.doors[did].nodeA = out;
          g.doors[did].nodeB = inn;
          g.link(out, inn, did);
          g.link(inn, node);
        }
        continue;
      }
      if (r.door === -2) continue; // linked via the BL/BR1 door below
      // Furniture in the far corner.
      const far = r.door === 0 ? r.v0 + 1.4 : r.v1 - 1.4;
      const pcol = propColor[r.type] ?? 0x888888;
      if (r.type === "toilet") {
        prop(r.u1 - 0.9, r.v1 - 1.0, 0.9, 1.6, 1.8, y, pcol, "inner");
      } else {
        prop(r.u0 + 1.4, far, 1.8, 0.9, r.type === "apartment" ? 0.6 : 0.9, y, pcol, "inner");
      }
      const wallV = r.door === 0 ? A : B;
      const side = r.door === 0 ? -0.9 : 0.9;
      const did = mkDoor(r.cu, wallV, true, k, y, DOOR_W, false);
      const inside = nd(r.cu, wallV + side, y, 2, k);
      const outside = nd(r.cu, wallV - side, y, 2, k);
      g.doors[did].nodeA = outside;
      g.doors[did].nodeB = inside;
      g.link(outside, inside, did);
      g.link(inside, node);
      g.link(outside, corrNode(r.cu));
    }
    // Rear-left room <-> first back room.
    {
      const blNode = roomNodes[roomNodes.length - 1];
      const br1Node = roomNodes[5];
      const did = mkDoor(10.55, blDoorV, false, k, y, DOOR_W, false);
      const a = nd(10.55 - 0.9, blDoorV, y, 2, k);
      const b2 = nd(10.55 + 0.9, blDoorV, y, 2, k);
      g.doors[did].nodeA = a;
      g.doors[did].nodeB = b2;
      g.link(a, b2, did);
      g.link(a, blNode);
      g.link(b2, br1Node);
      const bl = rows[rows.length - 1];
      prop(bl.u0 + 1.4, bl.v1 - 1.4, 1.8, 0.9, 0.9, y, propColor[bl.type] ?? 0x888888, "inner");
    }
    // Back door (into the back room that contains the middle of the rear wall).
    if (k === 0 && sideOpen.back) {
      const did = mkDoor(backC, S - T / 2, true, k, y, 1.4, false);
      const inn = nd(backC, S - 1.3, y, 2, k);
      const out = nd(backC, S + 1.2, y, 2, k);
      g.doors[did].nodeA = out;
      g.doors[did].nodeB = inn;
      g.link(out, inn, did);
      g.link(inn, roomNodes[5 + backRoom]);
      const [ox, oz] = m(backC, S + 1.2);
      const [dx, dz] = m(backC, S - T / 2);
      g.sideDoors.push({ building: id, door: did, node: out, ox, oz, nx: Math.sign(ox - dx), nz: Math.sign(oz - dz) });
    }
    // Left / right doors onto the two ends of the corridor.
    if (k === 0) {
      for (const [on, u, cu, uIn, uOut] of [
        [sideOpen.left, T / 2, SHAFT_C, 1.3, -1.2],
        [sideOpen.right, S - T / 2, S - 1.5, S - 1.3, S + 1.2],
      ] as [boolean, number, number, number, number][]) {
        if (!on) continue;
        const did = mkDoor(u, SIDE_V, false, k, y, 1.5, false);
        const inn = nd(uIn, SIDE_V, y, 2, k);
        const out = nd(uOut, SIDE_V, y, 2, k);
        g.doors[did].nodeA = out;
        g.doors[did].nodeB = inn;
        g.link(out, inn, did);
        g.link(inn, corrNode(cu));
        const [ox, oz] = m(uOut, SIDE_V);
        const [dx, dz] = m(u, SIDE_V);
        g.sideDoors.push({ building: id, door: did, node: out, ox, oz, nx: Math.sign(ox - dx), nz: Math.sign(oz - dz) });
      }
    }
    // Stairwell room + door.
    {
      const did = mkDoor(SHAFT_C, B, true, k, y, DOOR_W, false);
      const corr = nd(SHAFT_C, B - 0.9, y, 2, k);
      const la = nd(SHAFT_C, LANE_A, y, 2, k);
      const lb = nd(SHAFT_C, LANE_B, y, 2, k);
      g.doors[did].nodeA = corr;
      g.doors[did].nodeB = la;
      g.link(corr, la, did);
      g.link(la, lb);
      g.link(corr, corrNode(SHAFT_C));
      stairA[k - kmin] = la;
      stairB[k - kmin] = lb;
      addRoom("stairwell", k, T, 6.1, B, 20.65, y, la);
    }
    // Corridor chain: add fillers where doors are far apart, then link neighbours.
    corrNode(T + 1.5 > SHAFT_C ? SHAFT_C : T + 1.5);
    corrNode(S - 1.5);
    {
      let us = [...corridorU.keys()].sort((a, b2) => a - b2);
      for (let i = 0; i < us.length - 1; i++) {
        const gap = (us[i + 1] - us[i]) / 10;
        if (gap > 6) corrNode((us[i] + us[i + 1]) / 20);
      }
      us = [...corridorU.keys()].sort((a, b2) => a - b2);
      for (let i = 0; i < us.length - 1; i++) g.link(corridorU.get(us[i])!, corridorU.get(us[i + 1])!);
      const cs = us.length ? us : [];
      addRoom("corridor", k, T, S - T, 14.65, 17.35, y, corridorU.get(cs[Math.floor(cs.length / 2)])!);
    }
  }

  // Stair connectivity between levels (nodes on the ramps + mid landings).
  const stairMB: number[] = [];
  for (let k = kmin; k < floors; k++) {
    const y = levelY(k);
    const ma = nd(5.5, LANE_A, y + H / 2, 2, k);
    const mb = nd(5.5, LANE_B, y + H / 2, 2, k);
    g.link(stairA[k - kmin], ma);
    g.link(ma, mb);
    stairMB[k - kmin] = mb;
  }

  // Roof level.
  const yr = levelY(floors);
  {
    const k = floors;
    // Roof slab with the stair hole, parapet and penthouse.
    const rects: [number, number, number, number][] = [[0, 1.7, 0, S], [6.1, S, 0, S], [1.7, 6.1, 0, B + 0.15], [1.7, 6.1, 20.65, S]];
    for (const [a, b2, c, d] of rects) {
      const [wx0, wx1, wz0, wz1] = rectW(a, b2, c, d);
      g.surfaces.push({ x0: wx0, x1: wx1, z0: wz0, z1: wz1, yLo: yr, yHi: yr, ax: 0, building: id });
      render.plain.push({ x0: wx0, x1: wx1, z0: wz0, z1: wz1, y0: yr - 0.25, y1: yr, color: ROOF });
    }
    const PH = 1.1;
    hWall(T / 2, 0, S, yr, yr + PH, [], "plain", 0x8a8f96);
    hWall(S - T / 2, 0, S, yr, yr + PH, [], "plain", 0x8a8f96);
    vWall(T / 2, T, S - T, yr, yr + PH, [], "plain", 0x8a8f96);
    vWall(S - T / 2, T, S - T, yr, yr + PH, [], "plain", 0x8a8f96);
    const PHH = 2.6;
    hWall(B, T, 6.4, yr, yr + PHH, [{ c: SHAFT_C, w: DOOR_W, door: true }], "plain", 0x9aa0a8);
    vWall(6.25, B, 20.95, yr, yr + PHH, [], "plain", 0x9aa0a8);
    hWall(20.8, T, 6.4, yr, yr + PHH, [], "plain", 0x9aa0a8);
    vWall(T / 2, B, 20.95, yr, yr + PHH, [], "plain", 0x9aa0a8);
    solid(0, 6.4, B - T / 2, 20.95, yr + PHH, yr + PHH + 0.3, "plain", 0x70757c);
    solid(1.7, 4.9, DIV - 0.06, DIV + 0.06, yr, yr + 1.0, "inner", INTERIOR);
    // Rooftop clutter off the walking lines.
    for (const [u, v] of [[3.2, 3.2], [S - 3.5, 3.2], [S - 4, S - 4], [12, S - 5]] as [number, number][]) {
      prop(u, v, 1.8, 1.3, 1.1, yr, 0x9aa7b0, "plain");
    }
    // Stairs top out on the roof landing; door to the roof.
    const did = mkDoor(SHAFT_C, B, true, k, yr, DOOR_W, false);
    const la = nd(SHAFT_C, LANE_A, yr, 2, k);
    const lb = nd(SHAFT_C, LANE_B, yr, 2, k);
    const out = nd(SHAFT_C, B - 0.9, yr, 3, k);
    g.doors[did].nodeA = out;
    g.doors[did].nodeB = la;
    g.link(out, la, did);
    g.link(la, lb);
    stairA[k - kmin] = la;
    stairB[k - kmin] = lb;
    const r1 = nd(S / 2, 16.0, yr, 3, k);
    const r2 = nd(S - 6, 16.0, yr, 3, k);
    const r3 = nd(S / 2, 8, yr, 3, k);
    const r4 = nd(S / 2, 26, yr, 3, k);
    g.link(out, r1);
    g.link(r1, r2);
    g.link(r1, r3);
    g.link(r1, r4);
    addRoom("roof", k, T, S - T, T, S - T, yr, r1);
    // Lane B of the last flight ends on the roof landing.
  }
  // Lane B of every flight ends on the next level's landing.
  for (let k = kmin; k < floors; k++) g.link(stairMB[k - kmin], stairB[k + 1 - kmin]);

  const sh = rectW(T, 6.4, B, 20.95);
  const rope = m(3.0, 15.2);
  g.buildings.push({
    id,
    type,
    x0,
    x1: x0 + S,
    z0,
    z1: z0 + S,
    size: S,
    facing,
    floors,
    basement,
    minLevel: kmin,
    levelHeight: H,
    frontDoor: g.doors.findIndex((d) => d.building === id && d.front),
    frontNode: g.doors.find((d) => d.building === id && d.front)!.nodeA,
    roofNode: g.doors.find((d) => d.building === id && d.level === floors)!.nodeA,
    stairNodes: stairA.slice(),
    shaft: { x0: sh[0], x1: sh[1], z0: sh[2], z1: sh[3] },
    ropePoint: { x: rope[0], z: rope[1] },
    render,
    doorIds,
  });
  if (basement) {
    g.basementFootprints.push({ x0, x1: x0 + S, z0, z1: z0 + S });
  }
}

const latCoord = (i: number): number => -192 + LATTICE * i;

export function generateMap(seed = 20260101): MapData {
  const rnd = mulberry32(seed);
  const g = new Gen();
  const blocks: Block[] = [];
  const streetCenters = STREET_CENTERS;

  // Street lattice nodes: every street line carries a node each 24 m; intersections are shared.
  const N = 17;
  const lat: number[][] = Array.from({ length: N }, () => Array(N).fill(-1));
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      if (i % 4 === 0 || j % 4 === 0) {
        lat[i][j] = g.node(latCoord(i), 0, latCoord(j), 0, -1, 0);
        g.nlane[lat[i][j]] = 1;
      }
    }
  }
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      if (lat[i][j] < 0) continue;
      if (i + 1 < N && lat[i + 1][j] >= 0 && j % 4 === 0) g.link(lat[i][j], lat[i + 1][j]);
      if (j + 1 < N && lat[i][j + 1] >= 0 && i % 4 === 0) g.link(lat[i][j], lat[i][j + 1]);
    }
  }
  // Footpath graph: a node line FOOT_LATERAL either side of every street centre line (mid-block nodes every 24 m),
  // joined across the street only between the corner nodes of an intersection, so crossings are square to the road.
  const walkNodes: number[] = [];
  const footMemo = new Map<string, number>();
  const footNode = (x: number, z: number): number => {
    const key = Math.round(x * 10) + "," + Math.round(z * 10);
    let n = footMemo.get(key);
    if (n === undefined) {
      n = g.node(x, 0, z, 0, -1, 0);
      g.nlane[n] = 2;
      footMemo.set(key, n);
      walkNodes.push(n);
    }
    return n;
  };
  for (const axis of [0, 1]) {
    for (const L of streetCenters) {
      for (const side of [-1, 1]) {
        const off = L + side * FOOT_LATERAL;
        if (Math.abs(off) > 197) continue;
        const ts: number[] = [];
        for (let j = 0; j < streetCenters.length; j++) {
          const M = streetCenters[j];
          for (const t of [M - FOOT_LATERAL, M + FOOT_LATERAL]) if (Math.abs(t) <= 197) ts.push(t);
          if (j + 1 < streetCenters.length) for (const k of [24, 48, 72]) ts.push(M + k);
        }
        ts.sort((a, b) => a - b);
        let prev = -1;
        for (const t of ts) {
          const n = axis === 0 ? footNode(off, t) : footNode(t, off);
          if (prev >= 0) g.link(prev, n);
          prev = n;
        }
      }
    }
  }
  /** Link a node to its nearest footpath nodes (so calm walkers can reach it without touching the road). */
  const linkToFoot = (n: number, maxD: number, sameSide: boolean | "x" | "z" = false): void => {
    const near = walkNodes
      .filter((w) => w !== n)
      .map((w) => ({ w, d: Math.hypot(g.nx[w] - g.nx[n], g.nz[w] - g.nz[n]) }))
      .filter((o) => o.d < maxD)
      // Kerb nodes only join the pavement on their own side of the street (no mid-block crossings).
      // ("x" / "z" name the street's normal axis: only pavement within 1.6 m of that coordinate counts as the same side.)
      .filter(
        (o) =>
          !sameSide ||
          (sameSide === "x"
            ? Math.abs(g.nx[o.w] - g.nx[n])
            : sameSide === "z"
              ? Math.abs(g.nz[o.w] - g.nz[n])
              : Math.min(Math.abs(g.nx[o.w] - g.nx[n]), Math.abs(g.nz[o.w] - g.nz[n]))) < 1.6,
      )
      .sort((a, b) => a.d - b.d)
      .slice(0, 2);
    for (const o of near) g.link(n, o.w);
  };
  const nearestLat = (x: number, z: number): number => {
    let best = -1;
    let bd = Infinity;
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        const n = lat[i][j];
        if (n < 0) continue;
        const d = Math.hypot(g.nx[n] - x, g.nz[n] - z);
        if (d < bd) {
          bd = d;
          best = n;
        }
      }
    }
    return best;
  };
  /** Two lattice nodes on the street centre line `sc` (axis 0: z = sc, axis 1: x = sc) nearest to coordinate `c`. */
  const onStreet = (axis: 0 | 1, sc: number, c: number): number[] => {
    const line = Math.round((sc + 192) / LATTICE);
    const f = Math.min(N - 2, Math.max(0, Math.floor((c + 192) / LATTICE)));
    return axis === 0 ? [lat[f][line], lat[f + 1][line]] : [lat[line][f], lat[line][f + 1]];
  };

  let bid = 0;
  const pending: { frontNode: number; building: number; facing: number; bx0: number; bz0: number; bx1: number; bz1: number }[] = [];
  let playerSpawn = { x: 0, z: 0 };
  for (let bj = 0; bj < 4; bj++) {
    for (let bi = 0; bi < 4; bi++) {
      const bx0 = ORIGIN + PITCH * bi;
      const bz0 = ORIGIN + PITCH * bj;
      const bx1 = bx0 + BLOCK;
      const bz1 = bz0 + BLOCK;
      const plaza = (bi === 1 && bj === 2) || (bi === 2 && bj === 1);
      const park = (bi === 0 && bj === 0) || (bi === 3 && bj === 3);
      if (plaza || park) {
        blocks.push({ kind: plaza ? "plaza" : "park", x0: bx0, z0: bz0, x1: bx1, z1: bz1 });
        if (plaza && bi === 1) playerSpawn = { x: bx0 + 40, z: bz0 + 40 };
        const grid: number[][] = [];
        for (let a = 0; a < 4; a++) {
          grid.push([]);
          for (let b = 0; b < 4; b++) grid[a].push(g.node(bx0 + 10 + 20 * a, 0, bz0 + 10 + 20 * b, 0, -1, 0));
        }
        for (let a = 0; a < 4; a++) {
          for (let b = 0; b < 4; b++) {
            if (a < 3) g.link(grid[a][b], grid[a + 1][b]);
            if (b < 3) g.link(grid[a][b], grid[a][b + 1]);
            if (a === 0 || a === 3 || b === 0 || b === 3) {
              const n = grid[a][b];
              const sx = a === 0 ? bx0 - 8 : a === 3 ? bx1 + 8 : null;
              const sz = b === 0 ? bz0 - 8 : b === 3 ? bz1 + 8 : null;
              const closest = (c: number[]): number =>
                c.reduce((p, q) => (Math.hypot(g.nx[q] - g.nx[n], g.nz[q] - g.nz[n]) < Math.hypot(g.nx[p] - g.nx[n], g.nz[p] - g.nz[n]) ? q : p));
              if (sx !== null) g.link(n, closest(onStreet(1, sx, g.nz[n])));
              if (sz !== null) g.link(n, closest(onStreet(0, sz, g.nx[n])));
              linkToFoot(n, 24);
            }
          }
        }
        for (const [ox, oz] of [[20, 20], [60, 20], [20, 60], [60, 60]]) {
          g.trees.push({ x: bx0 + ox, z: bz0 + oz });
          g.walls.push({ x0: bx0 + ox - 0.3, x1: bx0 + ox + 0.3, z0: bz0 + oz - 0.3, z1: bz0 + oz + 0.3, y0: 0, y1: 3, door: -1, building: -1 });
        }
        for (const [ox, oz, w, d] of [[40, 20, 2.2, 0.7], [40, 60, 2.2, 0.7], [20, 40, 0.7, 2.2], [60, 40, 0.7, 2.2]] as number[][]) {
          g.props.push({ x: bx0 + ox, z: bz0 + oz, w, d, h: 0.5, color: 0x7a5a3a });
        }
        continue;
      }
      blocks.push({ kind: "buildings", x0: bx0, z0: bz0, x1: bx1, z1: bz1 });
      for (let qz = 0; qz < 2; qz++) {
        for (let qx = 0; qx < 2; qx++) {
          const S = [30, 32, 34, 36][Math.floor(rnd() * 4)];
          const x0 = qx === 0 ? bx0 + 2 : bx1 - 2 - S;
          const z0 = qz === 0 ? bz0 + 2 : bz1 - 2 - S;
          const faceX = rnd() < 0.5;
          const facing = (faceX ? (qx === 0 ? 2 : 3) : qz === 0 ? 0 : 1) as 0 | 1 | 2 | 3;
          const r = rnd();
          const type: BuildingType = r < 0.4 ? "apartment" : r < 0.7 ? "office" : "shop";
          const floors = 2 + Math.floor(rnd() * 4);
          const basement = rnd() < 0.45;
          const facade = FACADES[Math.floor(rnd() * FACADES.length)];
          genBuilding(g, bid, x0, z0, S, facing, type, floors, basement, facade, (px, pz) =>
            Math.abs(px) < 198 && Math.abs(pz) < 198 && !g.buildings.some((o) => px > o.x0 - 0.5 && px < o.x1 + 0.5 && pz > o.z0 - 0.5 && pz < o.z1 + 0.5),
          );
          const b = g.buildings[bid];
          pending.push({ frontNode: b.frontNode, building: bid, facing, bx0, bz0, bx1, bz1 });
          bid++;
        }
      }
    }
  }

  // Connect each front door to the street through a curb node.
  for (const p of pending) {
    const fx = g.nx[p.frontNode];
    const fz = g.nz[p.frontNode];
    let cx = fx;
    let cz = fz;
    let street: number[];
    if (p.facing === 0) {
      cz = p.bz0 - 1;
      street = onStreet(0, p.bz0 - 8, fx);
    } else if (p.facing === 1) {
      cz = p.bz1 + 1;
      street = onStreet(0, p.bz1 + 8, fx);
    } else if (p.facing === 2) {
      cx = p.bx0 - 1;
      street = onStreet(1, p.bx0 - 8, fz);
    } else {
      cx = p.bx1 + 1;
      street = onStreet(1, p.bx1 + 8, fz);
    }
    const curb = g.node(cx, 0, cz, 0, -1, 0);
    g.nlane[curb] = 2;
    g.link(p.frontNode, curb);
    linkToFoot(curb, 30, p.facing < 2 ? "z" : "x");
    for (const s of street) g.link(curb, s);
  }
  void nearestLat;

  // Side / back doors. Doors facing a street join the kerb exactly like the front doors; doors facing the alley that
  // runs through the middle of the block join the alley's centre line, which opens onto the street at all four ends.
  type Alley = { v: [number, number][]; h: [number, number][]; cx: number; cz: number };
  const alleys = new Map<string, Alley>();
  const alleyOf = (bx0: number, bz0: number): Alley => {
    const key = bx0 + "," + bz0;
    let a = alleys.get(key);
    if (!a) {
      const cx = bx0 + BLOCK / 2;
      const cz = bz0 + BLOCK / 2;
      const mk = (x: number, z: number): number => {
        const n = g.node(x, 0, z, 0, -1, 0);
        g.nlane[n] = 2;
        return n;
      };
      const c = mk(cx, cz);
      const al: Alley = { v: [[cz, c]], h: [[cx, c]], cx, cz };
      const ends: [number, number, 0 | 1, number, "v" | "h", number][] = [
        [cx, bz0 - 1, 0, bz0 - 8, "v", bz0 - 1],
        [cx, bz0 + BLOCK + 1, 0, bz0 + BLOCK + 8, "v", bz0 + BLOCK + 1],
        [bx0 - 1, cz, 1, bx0 - 8, "h", bx0 - 1],
        [bx0 + BLOCK + 1, cz, 1, bx0 + BLOCK + 8, "h", bx0 + BLOCK + 1],
      ];
      for (const [ex, ez, axis, sc, line, coord] of ends) {
        const e = mk(ex, ez);
        linkToFoot(e, 30, axis === 0 ? "z" : "x");
        for (const sn of onStreet(axis, sc, axis === 0 ? ex : ez)) g.link(e, sn);
        al[line].push([coord, e]);
      }
      alleys.set(key, al);
      a = al;
    }
    return a;
  };
  for (const sd of g.sideDoors) {
    const b = g.buildings[sd.building];
    const bi = Math.floor((b.x0 + b.size / 2 - ORIGIN) / PITCH);
    const bj = Math.floor((b.z0 + b.size / 2 - ORIGIN) / PITCH);
    const bx0 = ORIGIN + PITCH * bi;
    const bz0 = ORIGIN + PITCH * bj;
    const edge = sd.nx > 0 ? bx0 + BLOCK : sd.nx < 0 ? bx0 : sd.nz > 0 ? bz0 + BLOCK : bz0;
    const dist = Math.abs((sd.nx !== 0 ? sd.ox : sd.oz) - edge);
    if (dist < 4) {
      // Street side: kerb node 1 m beyond the block edge.
      const cx = sd.nx !== 0 ? edge + sd.nx : sd.ox;
      const cz = sd.nz !== 0 ? edge + sd.nz : sd.oz;
      const curb = g.node(cx, 0, cz, 0, -1, 0);
      g.nlane[curb] = 2;
      g.link(sd.node, curb);
      linkToFoot(curb, 30, sd.nx !== 0 ? "x" : "z");
      const street = sd.nx !== 0 ? onStreet(1, edge + sd.nx * 8, sd.oz) : onStreet(0, edge + sd.nz * 8, sd.ox);
      for (const sn of street) g.link(curb, sn);
    } else {
      const al = alleyOf(bx0, bz0);
      const line = sd.nx !== 0 ? al.v : al.h;
      const n = g.node(sd.nx !== 0 ? al.cx : sd.ox, 0, sd.nx !== 0 ? sd.oz : al.cz, 0, -1, 0);
      g.nlane[n] = 2;
      g.link(sd.node, n);
      line.push([sd.nx !== 0 ? sd.oz : sd.ox, n]);
    }
  }
  for (const al of alleys.values()) {
    for (const line of [al.v, al.h]) {
      line.sort((p, q) => p[0] - q[0]);
      for (let i = 0; i + 1 < line.length; i++) if (line[i][0] !== line[i + 1][0]) g.link(line[i][1], line[i + 1][1]);
    }
  }

  const nav: NavData = {
    x: Float32Array.from(g.nx),
    y: Float32Array.from(g.ny),
    z: Float32Array.from(g.nz),
    flag: Uint8Array.from(g.nflag),
    building: Int16Array.from(g.nbld),
    level: Int8Array.from(g.nlevel),
    lane: Uint8Array.from(g.nlane),
    adj: g.adj,
    count: g.nx.length,
  };
  // Ammo crates: indoors in an apartment, office or shop backroom of every fourth building (never a stairwell), plus
  // three outside (one in each plaza, one on the street).
  const ammoCrates: MapData["ammoCrates"] = [];
  for (const b of g.buildings) {
    if (b.id % 4 !== 1) continue;
    const cands = g.rooms.filter(
      (r) => r.building === b.id && r.level >= 0 && (r.type === "apartment" || r.type === "office" || r.type === "backroom") && r.x1 - r.x0 >= 2.6 && r.z1 - r.z0 >= 2.6,
    );
    if (!cands.length) continue;
    const room = cands[(b.id * 5 + 1) % cands.length];
    const here = g.doors.filter((d) => d.building === b.id && Math.abs(d.y - room.y) < 1.5);
    const corners: [number, number][] = [
      [room.x0 + 0.8, room.z0 + 0.8],
      [room.x1 - 0.8, room.z0 + 0.8],
      [room.x0 + 0.8, room.z1 - 0.8],
      [room.x1 - 0.8, room.z1 - 0.8],
    ];
    const score = (c: [number, number]): number => Math.min(99, ...here.map((d) => Math.hypot(d.x - c[0], d.z - c[1])));
    const best = corners.reduce((p, q) => (score(q) > score(p) ? q : p));
    ammoCrates.push({ x: best[0], y: room.y, z: best[1], building: b.id, indoor: true, room: room.id });
  }
  for (const bl of blocks.filter((q) => q.kind === "plaza")) {
    ammoCrates.push({ x: bl.x0 + 30, y: 0, z: bl.z0 + 50, building: -1, indoor: false, room: -1 });
  }
  ammoCrates.push({ x: 4, y: 0, z: 4, building: -1, indoor: false, room: -1 });

  // Cars on the streets (solid colliders, clear of doors, crates and the player spawn).
  const cars = placeCars({
    doors: g.doors,
    buildings: g.buildings,
    nav,
    streetCenters,
    avoid: [[playerSpawn.x, playerSpawn.z, 6], ...ammoCrates.filter((c) => !c.indoor).map((c): [number, number, number] => [c.x, c.z, 2])],
    rnd,
  });
  for (const c of cars) {
    const bb = carAabb(c);
    g.walls.push({ x0: bb.x0, x1: bb.x1, z0: bb.z0, z1: bb.z1, y0: 0, y1: CAR_H, door: -1, building: -1 });
  }
  return {
    size: 400,
    walls: g.walls,
    surfaces: g.surfaces,
    doors: g.doors,
    rooms: g.rooms,
    buildings: g.buildings,
    blocks,
    trees: g.trees,
    props: g.props,
    nav,
    streetCenters,
    playerSpawn,
    ammoCrates,
    cars,
    basementFootprints: g.basementFootprints,
  };
}
