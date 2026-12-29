/**
 * Shot prediction for the dotted line and the bots. A light copy of the ball dynamics (sliding, rolling, damping,
 * slopes, forces of placed objects) over the terrain geometry: no Rapier calls, no side effects.
 */
import { BALL, CUP, MATERIALS, PHYSICS, SHOT, TRAPS } from '../constants';
import { clamp } from '../core/shared';
import type { AimPreview, PhysicsTuning, Vec2, Vec3 } from '../types';
import {
  blackHoleDistance, blackHolePull, boostVelocity, bumperVelocity, fromTrapSpace, inFanStream, inFlatZone, inSawReach,
  inWindmillReach, pistonVelocity, portalPartner, spikeGap, springVelocity, toTrapSpace, touchesPortal, type TrapFrame,
} from '../traps/effects';
import { pistonPunching, trapMotion } from '../traps/motion';
import { obstacleContact, type Terrain } from './Terrain';

const DT = 1 / 60;
const MAX_TIME = 12;
const POINT_SPACING = 0.25;
/** A crossing faster than chord / this is a lip-out: the time a ball needs to fall by its radius. */
const CUP_FALL_TIME = Math.sqrt((2 * BALL.radius) / -PHYSICS.gravity);
const GROUND_TOLERANCE = 0.02;
const CLIFF = 0.2;

/** Decelerates a vector by a constant amount, then by viscous damping. */
function slowDown(v: Vec3, constant: number, damping: number): void {
  const speed = Math.hypot(v.x, v.y, v.z);
  const k = speed <= constant ? 0 : (1 - constant / speed) / (1 + DT * damping);
  v.x *= k;
  v.y *= k;
  v.z *= k;
}

function groundNormal(terrain: Terrain, x: number, z: number, height: number, time: number): Vec3 {
  if (!terrain.hasSlopes) return { x: 0, y: 1, z: 0 };
  const e = 0.03;
  // One-sided differences against the void; a cliff is not a gradient.
  const gradient = (a: number | null, b: number | null): number => {
    const da = a === null || Math.abs(a - height) > CLIFF ? null : height - a;
    const db = b === null || Math.abs(b - height) > CLIFF ? null : b - height;
    if (da !== null && db !== null) return (da + db) / (2 * e);
    return (da ?? db ?? 0) / e;
  };
  const gx = gradient(terrain.groundHeight(x - e, z, time, height+CLIFF), terrain.groundHeight(x + e, z, time, height+CLIFF));
  const gz = gradient(terrain.groundHeight(x, z - e, time, height+CLIFF), terrain.groundHeight(x, z + e, time, height+CLIFF));
  const k = 1 / Math.hypot(gx, 1, gz);
  return { x: -gx * k, y: k, z: -gz * k };
}

/**
 * `points` stops at the wall hit after `maxBounces` reflections; `estimatedStop`, `hitsHazard` and `endsInVoid`
 * describe the whole shot.
 */
export function previewShot(
  terrain: Terrain, tuning: PhysicsTuning, origin: Vec3, dir: Vec2, power: number, maxBounces: number,
  startTime = 0, forceMultiplier = 1,
): AimPreview {
  const points: Vec3[] = [{ ...origin }];
  const length = Math.hypot(dir.x, dir.z);
  const result: AimPreview = { points, estimatedStop: { ...origin }, hitsHazard: false, endsInVoid: false };
  if (length < 1e-6) return result;

  const { cup } = terrain.course;
  const speed = clamp(power, SHOT.minSpeed, tuning.maxShotSpeed);
  const p = { ...origin };
  let v: Vec3 = { x: (dir.x / length) * speed, y: 0, z: (dir.z / length) * speed };
  /** Surface speed of the spin; equal to v when the ball rolls without slipping. */
  let u: Vec3 = { x: 0, y: 0, z: 0 };
  let bounces = 0;
  let drawing = true;
  let sinceLastPoint = 0;
  let clearance = 0;
  let boostReady = 0;
  let springReady = 0;
  let pistonReady = 0;
  let portalReady = 0;
  let grounded = false;
  let normal: Vec3 = { x: 0, y: 1, z: 0 };

  const startHeight = terrain.groundHeight(p.x, p.z, startTime, p.y);
  if (startHeight !== null) {
    normal = groundNormal(terrain, p.x, p.z, startHeight, startTime);
    grounded = p.y - BALL.radius / normal.y - startHeight < GROUND_TOLERANCE + BALL.groundProbe;
  }
  if (grounded) {
    const vn = v.x * normal.x + v.z * normal.z;
    v = { x: v.x - normal.x * vn, y: -normal.y * vn, z: v.z - normal.z * vn };
    const k = speed / Math.hypot(v.x, v.y, v.z);
    v = { x: v.x * k, y: v.y * k, z: v.z * k };
  }
  const bounce = (): void => {
    if (!drawing) return;
    points.push({ ...p });
    (result.bounces ??= []).push(points[points.length - 1]);
    sinceLastPoint = 0;
    bounces++;
    if (bounces > maxBounces) drawing = false;
  };

  for (let time = 0; time < MAX_TIME; time += DT) {
    // --- friction and damping
    const overlay = terrain.overlayAt(p);
    if (grounded) {
      const ice = overlay === 'ice';
      const factor = overlay === 'glue' ? MATERIALS.glue.dampingMultiplier : 1;
      const slip = { x: v.x - u.x, y: v.y - u.y, z: v.z - u.z };
      const slipSpeed = Math.hypot(slip.x, slip.y, slip.z);
      if (slipSpeed > 1e-6) {
        const mu = ice ? MATERIALS.ice.friction : MATERIALS.ground.friction;
        const k = Math.min(-PHYSICS.gravity * normal.y * mu * DT, slipSpeed / 3.5) / slipSpeed;
        v = { x: v.x - slip.x * k, y: v.y - slip.y * k, z: v.z - slip.z * k };
        u = { x: u.x + slip.x * k * 2.5, y: u.y + slip.y * k * 2.5, z: u.z + slip.z * k * 2.5 };
      }
      const rolling = ice ? 0 : tuning.rollingResistance * DT;
      slowDown(v, rolling, ice ? MATERIALS.ice.linearDamping : tuning.linearDamping * factor);
      slowDown(u, rolling, ice ? MATERIALS.ice.linearDamping : tuning.angularDamping * factor);
    }

    // --- placed objects
    let pushed = false;
    for (const trap of terrain.traps) {
      const { trapId } = trap.state;
      if (trapId === 'fan') {
        if (!inFanStream(trap, p)) continue;
        v.x += trap.forward.x * TRAPS.fan.acceleration * forceMultiplier * DT;
        v.z += trap.forward.z * TRAPS.fan.acceleration * forceMultiplier * DT;
        pushed = true;
      } else if (trapId === 'blackhole') {
        const pull = blackHolePull(trap, p, cup);
        if (pull) {
          v.x += pull.x * DT;
          v.z += pull.z * DT;
          pushed = true;
        }
        if (blackHoleDistance(trap, p) < TRAPS.blackhole.deathRadius) {
          result.hitsHazard = true;
          points.push({ ...p });
          result.estimatedStop = { ...p };
          return result;
        }
      } else if (trapId === 'saw') {
        if (inSawReach(trap, p)) result.hitsHazard = true;
      } else if (trapId === 'windmill') {
        if (inWindmillReach(trap, p)) result.hitsHazard = true;
      } else if (trapId === 'spring_pad') {
        if ((!grounded && !(trap.state.floating && v.y<=0)) || time < springReady || !inFlatZone(trap, p)) continue;
        v = springVelocity(trap, v);
        u = { ...v, y: 0 };
        springReady = time + TRAPS.spring_pad.cooldown;
      } else if (trapId === 'spike_trap') {
        if (spikeGap(trap, p) <= 0 && trapMotion(trapId, startTime + time).offset > 0) {
          result.hitsHazard = true;
          if (drawing) points.push({ ...p });
          result.estimatedStop = { ...p };
          return result;
        }
      } else if (trapId === 'piston') {
        if (time < pistonReady || !pistonPunching(startTime + time)) continue;
        const { gloveCenter, hx, hy, hz, extendTime } = TRAPS.piston;
        const local = toTrapSpace(trap, p);
        const x = gloveCenter.x + trapMotion(trapId, startTime + time).offset;
        if (Math.hypot(
          Math.max(0, Math.abs(local.x - x) - hx),
          Math.max(0, Math.abs(local.y - gloveCenter.y) - hy),
          Math.max(0, Math.abs(local.z) - hz),
        ) > BALL.radius) continue;
        result.hitsHazard = true;
        v = pistonVelocity(trap, v, forceMultiplier);
        u = { ...v, y: 0 };
        pistonReady = time + extendTime;
      } else if (trapId === 'boost') {
        if (time < boostReady || !inFlatZone(trap, p)) continue;
        v = boostVelocity(trap, v);
        u = { ...v };
        boostReady = time + TRAPS.boost.cooldown;
      } else if (trapId === 'portal') {
        if (time < portalReady || !touchesPortal(trap, p)) continue;
        const exit = portalPartner(trap, terrain.traps);
        if (!exit) continue;
        if (drawing) points.push({ ...p });
        const target = portalExit(terrain, exit);
        const exitSpeed = Math.max(TRAPS.portal.minExitSpeed, Math.hypot(v.x, v.z));
        Object.assign(p, target);
        v = { x: exit.forward.x * exitSpeed, y: 0, z: exit.forward.z * exitSpeed };
        u = { ...v };
        portalReady = time + TRAPS.portal.cooldown;
        clearance = 0;
        if (drawing) points.push({ ...p });
      }
    }

    // --- motion
    v.y += PHYSICS.gravity * DT;
    const old = { ...p };
    p.x += v.x * DT;
    p.y += v.y * DT;
    p.z += v.z * DT;

    // Sample the platform where it will be on contact. A clear overpass is
    // not ground, but the front of a deck that clips the ball is a wall.
    const instant = startTime + time + DT;
    const ceiling = Math.max(old.y,p.y) + BALL.radius + .24;
    let height = terrain.groundHeight(p.x, p.z, instant, ceiling);
    if (height !== null && height - (p.y - BALL.radius) > CLIFF + Math.abs(v.y) * DT) {
      // The high side of a ramp, or the course seen from below.
      const blockedX = (terrain.groundHeight(p.x, old.z, instant, ceiling) ?? -Infinity) > old.y - BALL.radius + CLIFF;
      const blockedZ = (terrain.groundHeight(old.x, p.z, instant, ceiling) ?? -Infinity) > old.y - BALL.radius + CLIFF;
      if (blockedX) v.x *= -MATERIALS.trapSolid.restitution;
      if (blockedZ) v.z *= -MATERIALS.trapSolid.restitution;
      u = { ...v };
      Object.assign(p, old);
      height = terrain.groundHeight(p.x, p.z, instant, ceiling);
      bounce();
    }
    grounded = false;
    if (height !== null) {
      normal = groundNormal(terrain, p.x, p.z, height, instant);
      const rest = height + BALL.radius / normal.y;
      if (p.y <= rest + 1e-4) {
        p.y = rest;
        grounded = true;
        const vn = v.x * normal.x + v.y * normal.y + v.z * normal.z;
        if (vn < 0) {
          const k = vn * (vn < -1 ? 1 + MATERIALS.ground.restitution : 1);
          v = { x: v.x - normal.x * k, y: v.y - normal.y * k, z: v.z - normal.z * k };
        }
      }
    } else if (p.y < terrain.lowestY - 1) {
      result.endsInVoid = true;
      break;
    }

    // --- cup
    const planar = Math.hypot(v.x, v.z);
    const cx = p.x - cup.x;
    const cz = p.z - cup.z;
    const cupDistance = Math.hypot(cx, cz);
    if (grounded && cupDistance < CUP.radius && Math.abs(p.y - BALL.radius - cup.y) < 0.1) {
      const side = planar > 1e-6 ? Math.abs(cx * v.z - cz * v.x) / planar : 0;
      const chord = 2 * Math.sqrt(Math.max(0, CUP.radius ** 2 - side ** 2));
      if (planar * CUP_FALL_TIME < chord) {
        points.push({ x: cup.x, y: cup.y + BALL.radius, z: cup.z });
        result.estimatedStop = { x: cup.x, y: cup.y - CUP.depth + BALL.radius, z: cup.z };
        return result;
      }
    }

    // --- walls and solid objects; skipped while the ball cannot have reached the nearest one
    clearance -= planar * DT;
    if (clearance <= 0) {
      let nearest = Infinity;
      for (const o of terrain.obstacles) {
        const c = obstacleContact(o, p.x, p.z);
        const gap = c.distance - BALL.radius;
        nearest = Math.min(nearest, gap);
        if (gap >= 0 || p.y - BALL.radius > o.top - 0.02 || p.y + BALL.radius < o.bottom) continue;
        const vn = v.x * c.nx + v.z * c.nz;
        p.x -= c.nx * gap;
        p.z -= c.nz * gap;
        if (vn >= 0) continue;
        if (o.trap?.state.trapId === 'bumper') {
          v = bumperVelocity({ x: c.nx, z: c.nz }, v, forceMultiplier);
        } else {
          // Wall friction works against the sliding along the wall and the spin that climbs it. Measured in Rapier: the
          // friction limit follows the approach speed, without the restitution part.
          const along = v.z * c.nx - v.x * c.nz;
          const slip = Math.hypot(along, u.x * c.nx + u.z * c.nz);
          const push = -vn * (1 + o.restitution);
          const loss = slip > 1e-6 ? (Math.min(o.friction * -vn, slip / 3.5) * along) / slip : 0;
          v.x += c.nx * push + c.nz * loss;
          v.z += c.nz * push - c.nx * loss;
        }
        u = { x: v.x, y: 0, z: v.z };
        if (vn < -0.3) bounce();
      }
      clearance = Math.max(0, nearest);
    }

    if (drawing) {
      sinceLastPoint += planar * DT;
      if (sinceLastPoint >= POINT_SPACING) {
        points.push({ ...p });
        sinceLastPoint = 0;
      }
    }
    if (grounded && !pushed && normal.y > 0.9985 && Math.hypot(v.x, v.z) < BALL.sleepSpeed) break;
  }
  if (drawing) points.push({ ...p });
  result.estimatedStop = { ...p };
  return result;
}

/** Ball centre in front of a portal, pulled back when a wall stands closer than the usual offset. */
export function portalExit(terrain: Terrain, exit: TrapFrame): Vec3 {
  let offset: number = TRAPS.portal.exitOffset;
  const y = exit.state.position.y + BALL.radius;
  const at = (d: number): Vec3 => fromTrapSpace(exit, { x: d, y: BALL.radius, z: 0 });
  const blocked = (d: number): boolean => {
    const q = at(d);
    return terrain.obstacles.some((o) =>
      y - BALL.radius < o.top && y + BALL.radius > o.bottom && obstacleContact(o, q.x, q.z).distance < BALL.radius);
  };
  while (offset > 0 && blocked(offset)) offset = Math.max(0, offset - 0.05);
  const target = at(offset);
  const height = terrain.groundHeight(target.x, target.z, undefined, y);
  if (height !== null) target.y = Math.max(target.y, height + BALL.radius);
  return target;
}
