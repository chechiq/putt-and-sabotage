/** Course plus placed objects as 2D geometry: ground height, obstacles and open edges without touching Rapier. */
import { BALL, COURSE, MATERIALS, TRAP_SPECS, TRAPS } from '../constants';
import type { CourseDefinition, SurfaceType, TrapState, Vec2, Vec3 } from '../types';
import { inFlatZone, toTrapSpace, trapFrame, type TrapFrame } from '../traps/effects';

/** Upright obstacle: an oriented rectangle, or a circle when `radius` is set. */
export interface Obstacle {
  x: number;
  z: number;
  axis: Vec2;
  hx: number;
  hz: number;
  radius: number | null;
  bottom: number;
  top: number;
  restitution: number;
  friction: number;
  trap: TrapFrame | null;
}

export interface Contact { distance: number; nx: number; nz: number }

/** Distance from a point to the obstacle outline (negative inside) and the outward normal. */
export function obstacleContact(o: Obstacle, x: number, z: number): Contact {
  const dx = x - o.x;
  const dz = z - o.z;
  if (o.radius !== null) {
    const d = Math.hypot(dx, dz);
    if (d < 1e-6) return { distance: -o.radius, nx: 1, nz: 0 };
    return { distance: d - o.radius, nx: dx / d, nz: dz / d };
  }
  const ax = o.axis.x;
  const az = o.axis.z;
  const lx = dx * ax + dz * az;
  const lz = -dx * az + dz * ax;
  const ox = Math.abs(lx) - o.hx;
  const oz = Math.abs(lz) - o.hz;
  const sx = lx < 0 ? -1 : 1;
  const sz = lz < 0 ? -1 : 1;
  let nx: number;
  let nz: number;
  let distance: number;
  if (ox > 0 && oz > 0) {
    distance = Math.hypot(ox, oz);
    nx = (sx * ox) / distance;
    nz = (sz * oz) / distance;
  } else if (ox > oz) {
    distance = ox;
    nx = sx;
    nz = 0;
  } else {
    distance = oz;
    nx = 0;
    nz = sz;
  }
  return { distance, nx: nx * ax - nz * az, nz: nx * az + nz * ax };
}

export class Terrain {
  readonly traps: readonly TrapFrame[];
  readonly walls: readonly Obstacle[];
  /** Walls and solid trap bodies. Ramps are part of the ground instead. */
  readonly obstacles: readonly Obstacle[];
  /** Exposed pieces of the surface border without a wall. */
  readonly openEdges: readonly { a: Vec2; b: Vec2 }[];
  readonly hasSlopes: boolean;
  readonly lowestY: number;
  readonly course: CourseDefinition;
  private readonly ramps: readonly TrapFrame[];
  private readonly overlays: readonly TrapFrame[];

  constructor(course: CourseDefinition, traps: readonly TrapState[]) {
    this.course = course;
    this.traps = traps.map(trapFrame);
    this.ramps = this.traps.filter((t) => t.state.trapId === 'ramp');
    this.overlays = this.traps.filter((t) => t.state.trapId === 'ice' || t.state.trapId === 'glue');
    this.walls = course.walls.map(wallObstacle);
    this.obstacles = [...this.walls, ...this.traps.flatMap(trapObstacles)];
    this.openEdges = course.exposedEdges ?? findOpenEdges(course, this.walls);
    this.hasSlopes = this.ramps.length > 0 || course.noBuildZones.length > 0;
    this.lowestY = Math.min(...course.surfaceMeshes.map((m) => m.y));
  }

  /** Course surface plus ramp tops. null means void. */
  groundHeight(x: number, z: number): number | null {
    let height = this.course.getSurfaceHeightAt(x, z);
    for (const ramp of this.ramps) {
      const p = toTrapSpace(ramp, { x, y: 0, z });
      if (Math.abs(p.x) > TRAPS.ramp.length / 2 || Math.abs(p.z) > TRAPS.ramp.width / 2) continue;
      const top = ramp.state.position.y - TRAPS.ramp.sink + TRAPS.ramp.height * (p.x / TRAPS.ramp.length + 0.5);
      if (height === null || top > height) height = top;
    }
    return height;
  }

  /** Ice or glue under a ball at this position, null when there is none. */
  overlayAt(ball: Vec3): 'ice' | 'glue' | null {
    const trapId = this.overlayTrapAt(ball)?.state.trapId;
    return trapId === 'ice' || trapId === 'glue' ? trapId : null;
  }

  overlayTrapAt(ball: Vec3): TrapFrame | null {
    return this.overlays.find((t) => inFlatZone(t, ball)) ?? null;
  }

  surfaceTypeAt(x: number, z: number): SurfaceType | null {
    const y = this.course.getSurfaceHeightAt(x, z);
    if (y === null) return null;
    return this.overlayAt({ x, y: y + BALL.radius, z }) ?? this.course.getBaseSurfaceAt(x, z);
  }

  distanceToOpenEdge(x: number, z: number): number {
    let best = Infinity;
    for (const { a, b } of this.openEdges) {
      const dx = b.x - a.x, dz = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
      best = Math.min(best, Math.hypot(x - a.x - t * dx, z - a.z - t * dz));
    }
    return best;
  }
}

function wallObstacle(w: CourseDefinition['walls'][number]): Obstacle {
  const dx = w.to.x - w.from.x;
  const dz = w.to.z - w.from.z;
  const length = Math.hypot(dx, dz);
  return {
    x: (w.from.x + w.to.x) / 2,
    z: (w.from.z + w.to.z) / 2,
    axis: { x: dx / length, z: dz / length },
    hx: length / 2,
    hz: w.thickness / 2,
    radius: null,
    bottom: w.y,
    top: w.y + w.height,
    restitution: MATERIALS.wall.restitution,
    friction: MATERIALS.wall.friction,
    trap: null,
  };
}

function trapObstacles(trap: TrapFrame): Obstacle[] {
  const { state } = trap;
  if (state.trapId === 'ramp') return [];
  const result: Obstacle[] = [];
  for (const c of TRAP_SPECS[state.trapId].colliders) {
    if (c.role !== 'solid' || (c.shape.kind !== 'box' && c.shape.kind !== 'cylinder')) continue;
    const hy = c.shape.kind === 'box' ? c.shape.hy : c.shape.hh;
    result.push({
      x: state.position.x + c.offset.x * trap.forward.x + c.offset.z * trap.side.x,
      z: state.position.z + c.offset.x * trap.forward.z + c.offset.z * trap.side.z,
      axis: trap.forward,
      hx: c.shape.kind === 'box' ? c.shape.hx : c.shape.radius,
      hz: c.shape.kind === 'box' ? c.shape.hz : c.shape.radius,
      radius: c.shape.kind === 'cylinder' ? c.shape.radius : null,
      bottom: state.position.y + c.offset.y - hy,
      top: state.position.y + c.offset.y + hy,
      restitution: c.restitution,
      friction: c.friction,
      trap,
    });
  }
  return result;
}

/** Scans the metre grid for borders between surface and void that no wall covers. */
function findOpenEdges(course: CourseDefinition, walls: readonly Obstacle[]): { a: Vec2; b: Vec2 }[] {
  const edges: { a: Vec2; b: Vec2 }[] = [];
  const { minX, maxX, minZ, maxZ } = course.bounds;
  const probe = 0.05;
  const solid = (x: number, z: number): boolean => course.getSurfaceHeightAt(x, z) !== null;
  const covered = (x: number, z: number): boolean =>
    walls.some((w) => obstacleContact(w, x, z).distance < COURSE.wallThickness / 2);
  for (let x = minX; x <= maxX; x++) {
    for (let z = minZ; z <= maxZ; z++) {
      if (z < maxZ && solid(x - probe, z + 0.5) !== solid(x + probe, z + 0.5) && !covered(x, z + 0.5)) {
        edges.push({ a: { x, z }, b: { x, z: z + 1 } });
      }
      if (x < maxX && solid(x + 0.5, z - probe) !== solid(x + 0.5, z + probe) && !covered(x + 0.5, z)) {
        edges.push({ a: { x, z }, b: { x: x + 1, z } });
      }
    }
  }
  return edges;
}
