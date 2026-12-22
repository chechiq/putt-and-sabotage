/** Pure helpers shared by every module: seeded RNG and grid maths. Owned by the lead. */
import { TRAP_SPECS } from '../constants';
import type { Cell, Rng, RotStep, TrapId, Vec2, Vec3 } from '../types';

/** mulberry32: the only source of randomness in the simulation and rules. */
export function createRng(seed: number): Rng {
  let s = seed >>> 0;
  const next = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (min, max) => min + (max - min) * next(),
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (items) => {
      if (items.length === 0) throw new Error('pick from an empty list');
      return items[Math.floor(next() * items.length)]!;
    },
  };
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function yawOf(rot: RotStep): number {
  return (rot * Math.PI) / 4;
}

/** Unit forward (local +X) of an object with this rotation. */
export function forwardOf(rot: RotStep): Vec2 {
  const yaw = yawOf(rot);
  return { x: Math.cos(yaw), z: -Math.sin(yaw) };
}

/** Footprint in cells after rotation. 1x1 objects ignore rotation. */
export function rotatedFootprint(trapId: TrapId, rot: RotStep): { x: number; z: number } {
  const { w, d } = TRAP_SPECS[trapId].footprint;
  return rot % 4 === 2 ? { x: d, z: w } : { x: w, z: d };
}

/** `cell` is the min corner of the rotated footprint; cell (cx, cz) covers [cx, cx+1] x [cz, cz+1]. */
export function footprintCells(trapId: TrapId, cell: Cell, rot: RotStep): Cell[] {
  const size = rotatedFootprint(trapId, rot);
  const cells: Cell[] = [];
  for (let x = 0; x < size.x; x++) for (let z = 0; z < size.z; z++) cells.push({ cx: cell.cx + x, cz: cell.cz + z });
  return cells;
}

export function footprintCenter(trapId: TrapId, cell: Cell, rot: RotStep): Vec2 {
  const size = rotatedFootprint(trapId, rot);
  return { x: cell.cx + size.x / 2, z: cell.cz + size.z / 2 };
}

/** Min-corner cell for a footprint centred as close as possible to a world point (cursor). */
export function cellFromPoint(trapId: TrapId, point: Vec2, rot: RotStep): Cell {
  const size = rotatedFootprint(trapId, rot);
  return { cx: Math.round(point.x - size.x / 2), cz: Math.round(point.z - size.z / 2) };
}

export function nextRotation(trapId: TrapId, rot: RotStep): RotStep {
  return ((rot + TRAP_SPECS[trapId].rotationStep) % 8) as RotStep;
}

export function dist2D(a: Vec2 | Vec3, b: Vec2 | Vec3): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}
