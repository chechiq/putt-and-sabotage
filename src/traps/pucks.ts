/** Cannon pucks: a fixed pool, simulated as sliding discs against the terrain geometry. */
import { PHYSICS, TRAPS } from '../constants';
import type { PuckState, Vec3 } from '../types';
import { obstacleContact, type Terrain } from '../physics/Terrain';
import { fromTrapSpace, type TrapFrame } from './effects';

const { puckRadius, puckHeight, puckSpeed, puckLife, puckMaxBounces, poolSize, muzzleHeight, muzzleOffset } = TRAPS.cannon;
/** A rise taller than this is a cliff, not a slope. */
const MAX_STEP = 0.2;

export interface Puck {
  id: number;
  alive: boolean;
  trap: TrapFrame;
  position: Vec3;
  previous: Vec3;
  velocity: Vec3;
  age: number;
  bounces: number;
}

export class PuckPool {
  private readonly slots: (Puck | null)[] = new Array<Puck | null>(poolSize).fill(null);
  private next = 0;

  clear(): void {
    this.slots.fill(null);
    this.next = 0;
  }

  /** Reuses the oldest slot when the pool is full. Returns the muzzle point. */
  fire(trap: TrapFrame): Vec3 {
    const position = fromTrapSpace(trap, { x: muzzleOffset, y: muzzleHeight, z: 0 });
    this.slots[this.next] = {
      id: this.next,
      alive: true,
      trap,
      position,
      previous: { ...position },
      velocity: { x: trap.forward.x * puckSpeed, y: 0, z: trap.forward.z * puckSpeed },
      age: 0,
      bounces: 0,
    };
    this.next = (this.next + 1) % poolSize;
    return { ...position };
  }

  *active(): Generator<Puck> {
    for (const puck of this.slots) if (puck?.alive) yield puck;
  }

  snapshotPrevious(): void {
    for (const puck of this.active()) puck.previous = { ...puck.position };
  }

  step(dt: number, terrain: Terrain): void {
    for (const puck of this.active()) {
      puck.age += dt;
      if (puck.age >= puckLife || puck.position.y < PHYSICS.killY) puck.alive = false;
      else movePuck(puck, dt, terrain);
    }
  }

  states(alpha: number): PuckState[] {
    const result: PuckState[] = [];
    for (const { id, trap, position: p, previous: q, velocity } of this.active()) {
      result.push({
        id,
        ownerId: trap.state.ownerId,
        velocity: { ...velocity },
        position: { x: q.x + (p.x - q.x) * alpha, y: q.y + (p.y - q.y) * alpha, z: q.z + (p.z - q.z) * alpha },
      });
    }
    return result;
  }
}

/** Mirrors the horizontal velocity on a normal; the third bounce removes the puck. */
export function bouncePuck(puck: Puck, nx: number, nz: number): void {
  const vn = puck.velocity.x * nx + puck.velocity.z * nz;
  if (vn >= 0) return;
  puck.velocity.x -= 2 * vn * nx;
  puck.velocity.z -= 2 * vn * nz;
  puck.bounces++;
  if (puck.bounces > puckMaxBounces) puck.alive = false;
}

function movePuck(puck: Puck, dt: number, terrain: Terrain): void {
  const { position: p, velocity: v } = puck;
  const half = puckHeight / 2;
  const rises = (x: number, z: number): boolean => (terrain.groundHeight(x, z) ?? -Infinity) > p.y - half + MAX_STEP;
  let x = p.x + v.x * dt;
  let z = p.z + v.z * dt;
  if (rises(x, z)) {
    if (rises(x, p.z)) bouncePuck(puck, -Math.sign(v.x), 0);
    if (rises(p.x, z)) bouncePuck(puck, 0, -Math.sign(v.z));
    x = p.x;
    z = p.z;
  }
  v.y += PHYSICS.gravity * dt;
  let y = p.y + v.y * dt;
  const ground = terrain.groundHeight(x, z);
  if (ground !== null && y - half < ground && y - half > ground - MAX_STEP - 0.1) {
    // Following the slope keeps the vertical speed, so a puck leaves a ramp in the air.
    v.y = Math.max(0, (ground + half - p.y) / dt);
    y = ground + half;
    if (v.y < 0.5) v.y = 0;
  }
  p.x = x;
  p.y = y;
  p.z = z;
  for (const o of terrain.obstacles) {
    if (y + half < o.bottom || y - half > o.top) continue;
    const c = obstacleContact(o, p.x, p.z);
    if (c.distance >= puckRadius) continue;
    p.x += c.nx * (puckRadius - c.distance);
    p.z += c.nz * (puckRadius - c.distance);
    bouncePuck(puck, c.nx, c.nz);
  }
}
