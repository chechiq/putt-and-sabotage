/** Pure helpers shared by every module: seeded RNG and grid maths. Owned by the lead. */
import { GRID_STEP, TRAP_SPECS } from '../constants';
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

/** Axis-aligned extent in metres, including diagonal rotations. */
export function rotatedFootprint(trapId: TrapId, rot: RotStep): Vec2 {
  const { w, d } = TRAP_SPECS[trapId].footprint;
  if (rot % 2) return { x:(w+d)*Math.SQRT1_2, z:(w+d)*Math.SQRT1_2 };
  return rot % 4 === 2 ? { x: d, z: w } : { x: w, z: d };
}

export function footprintCenter(_trapId: TrapId, cell: Cell, _rot: RotStep): Vec2 {
  return { x:cell.cx*GRID_STEP, z:cell.cz*GRID_STEP };
}

export function cellFromPoint(_trapId: TrapId, point: Vec2, _rot: RotStep): Cell {
  return { cx:Math.round(point.x/GRID_STEP)||0, cz:Math.round(point.z/GRID_STEP)||0 };
}

export function nextRotation(trapId: TrapId, rot: RotStep): RotStep {
  return ((rot + TRAP_SPECS[trapId].rotationStep) % 8) as RotStep;
}

export function dist2D(a: Vec2 | Vec3, b: Vec2 | Vec3): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}
