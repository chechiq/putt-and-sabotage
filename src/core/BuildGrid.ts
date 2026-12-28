/** Grid occupancy, placement validation, automatic portal exit and bomb targets. */
import { TRAPS, COURSE, RULES, TRAP_SPECS } from '../constants';
import type {
  Cell, CourseDefinition, PlaceError, Rect, Rng, RotStep, TrapId, TrapState, Vec2, Vec3,
} from '../types';
import { dist2D, footprintCells, footprintCenter } from './shared';

/** Height difference a footprint may span. */
const LEVEL_TOLERANCE = 0.05;
/** Keeps samples off the cell border, where neighbouring surfaces meet. */
const INSET = 0.02;

const cellKey = (c: Cell): string => `${c.cx},${c.cz}`;

export function gridOccupancy(traps: readonly TrapState[]): Map<string, string> {
  const occupied = new Map<string, string>();
  for (const t of traps) for (const c of footprintCells(t.trapId, t.cell, t.rot)) occupied.set(cellKey(c), t.uid);
  return occupied;
}

function cellRect(c: Cell): Rect {
  const g = COURSE.gridSize;
  return { minX: c.cx * g, maxX: (c.cx + 1) * g, minZ: c.cz * g, maxZ: (c.cz + 1) * g };
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minZ < b.maxZ && a.maxZ > b.minZ;
}

function distanceToRect(p: Vec2, r: Rect): number {
  return Math.hypot(Math.max(r.minX - p.x, 0, p.x - r.maxX), Math.max(r.minZ - p.z, 0, p.z - r.maxZ));
}

/** Checks the whole footprint. null means the spot is free. */
export function placementError(
  course: CourseDefinition,
  traps: readonly TrapState[],
  trapId: TrapId,
  cell: Cell,
  rot: RotStep,
): PlaceError | null {
  if (!Number.isInteger(rot) || rot < 0 || rot > 7 || rot % TRAP_SPECS[trapId].rotationStep !== 0) return 'bad_rotation';
  if (!Number.isInteger(cell.cx) || !Number.isInteger(cell.cz)) return 'bad_target';
  const cells = footprintCells(trapId, cell, rot);
  const rects = cells.map(cellRect);

  let low = Infinity;
  let high = -Infinity;
  for (const r of rects) {
    const xs = [r.minX + INSET, (r.minX + r.maxX) / 2, r.maxX - INSET];
    const zs = [r.minZ + INSET, (r.minZ + r.maxZ) / 2, r.maxZ - INSET];
    for (const x of xs) {
      for (const z of zs) {
        const h = course.getSurfaceHeightAt(x, z);
        if (h === null) return 'void';
        low = Math.min(low, h);
        high = Math.max(high, h);
      }
    }
  }
  if (trapId === 'blackhole' && dist2D(footprintCenter(trapId, cell, rot), course.tee) < TRAPS.blackhole.pullRadius) return 'tee';
  if (rects.some((r) => distanceToRect(course.tee, r) < RULES.noBuildTeeRadius)) return 'tee';
  if (rects.some((r) => distanceToRect(course.cup, r) < RULES.noBuildCupRadius)) return 'cup';
  if (rects.some((r) => course.noBuildZones.some((zone) => overlaps(r, zone)))) return 'no_build_zone';
  if (high - low > LEVEL_TOLERANCE) return 'uneven';
  const occupied = gridOccupancy(traps);
  if (cells.some((c) => occupied.has(cellKey(c)))) return 'occupied';
  return null;
}

export function trapPosition(course: CourseDefinition, trapId: TrapId, cell: Cell, rot: RotStep): Vec3 {
  const c = footprintCenter(trapId, cell, rot);
  return { x: c.x, y: course.getSurfaceHeightAt(c.x, c.z) ?? 0, z: c.z };
}

/** A random valid cell 4-6 m from the blue portal, facing the cup. null when there is none. */
export function autoPortalExit(
  course: CourseDefinition,
  traps: readonly TrapState[],
  blue: TrapState,
  rng: Rng,
): { cell: Cell; rot: RotStep } | null {
  const max = RULES.portalAutoMaxDistance;
  const found: { cell: Cell; rot: RotStep }[] = [];
  for (let cx = Math.floor(blue.position.x - max); cx <= blue.position.x + max; cx++) {
    for (let cz = Math.floor(blue.position.z - max); cz <= blue.position.z + max; cz++) {
      const cell = { cx, cz };
      const center = footprintCenter('portal', cell, 0);
      const d = dist2D(center, blue.position);
      if (d < RULES.portalAutoMinDistance || d > max) continue;
      const yaw = Math.atan2(-(course.cup.z - center.z), course.cup.x - center.x);
      const step = TRAP_SPECS.portal.rotationStep;
      const rot = ((((Math.round(yaw / ((step * Math.PI) / 4)) * step) % 8) + 8) % 8) as RotStep;
      if (placementError(course, traps, 'portal', cell, rot) === null) found.push({ cell, rot });
    }
  }
  return found.length ? rng.pick(found) : null;
}

/** Every trap a bomb clicked on `trapUid` destroys. A portal pair always goes together. */
export function bombTargets(traps: readonly TrapState[], trapUid: string, radius: number): string[] {
  const target = traps.find((t) => t.uid === trapUid);
  if (!target) return [];
  const hit = traps.filter((t) => dist2D(t.position, target.position) <= radius);
  const pairs = new Set(hit.map((t) => t.pairUid).filter((p) => p !== undefined));
  return traps
    .filter((t) => hit.includes(t) || (t.pairUid !== undefined && pairs.has(t.pairUid)))
    .map((t) => t.uid);
}
