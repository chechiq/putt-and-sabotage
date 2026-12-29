import {Vector3} from 'three';
/**
 * Trap areas and forces as plain geometry. The simulation and the aim preview call the same functions,
 * so what the dotted line shows is what the ball does.
 */
import { BALL, TRAP_SPECS, TRAPS } from '../constants';
import { forwardOf } from '../core/shared';
import type { TrapState, Vec2, Vec3 } from '../types';
import { sawOffset } from './motion';

/** Half extent of the flat ice and glue zones; their height comes from the sensor box in TRAP_SPECS. */
const ZONE_TOLERANCE = 0.1;
const BLACK_HOLE_CENTER_Y = 0.25;

/** A placed trap with its axes: forward = local +X, side = local +Z. */
export interface TrapFrame {
  readonly state: TrapState;
  readonly forward: Vec2;
  readonly side: Vec2;
}

export function trapFrame(state: TrapState): TrapFrame {
  const forward = forwardOf(state.rot);
  return { state, forward, side: { x: -forward.z, z: forward.x } };
}

/** World point to trap space: x along forward, y above the surface, z along side. */
export function toTrapSpace(trap: TrapFrame, p: Vec3): Vec3 {
  if(trap.state.tilt){
    const {x,y,z,w}=trap.state.tilt;
    const point=new Vector3().copy(p).sub(trap.state.position).applyQuaternion({x:-x,y:-y,z:-z,w});
    return {x:point.x,y:point.y,z:point.z};
  }
  const dx = p.x - trap.state.position.x;
  const dz = p.z - trap.state.position.z;
  return {
    x: dx * trap.forward.x + dz * trap.forward.z,
    y: p.y - trap.state.position.y,
    z: dx * trap.side.x + dz * trap.side.z,
  };
}

export function fromTrapSpace(trap: TrapFrame, local: Vec3): Vec3 {
  const { position } = trap.state;
  if(trap.state.tilt){
    const {x,y,z}=new Vector3().copy(local).applyQuaternion(trap.state.tilt).add(position);
    return {x,y,z};
  }
  return {
    x: position.x + local.x * trap.forward.x + local.z * trap.side.x,
    y: position.y + local.y,
    z: position.z + local.x * trap.forward.z + local.z * trap.side.z,
  };
}

/** Is the ball centre above the flat zone of an ice, glue or boost trap, with its bottom inside the sensor? */
export function inFlatZone(trap: TrapFrame, ball: Vec3): boolean {
  const shape = TRAP_SPECS[trap.state.trapId].colliders[0]?.shape;
  if (shape?.kind !== 'box') return false;
  const p = toTrapSpace(trap, ball);
  const bottom = p.y - BALL.radius;
  return Math.abs(p.x) <= shape.hx && Math.abs(p.z) <= shape.hz && bottom >= -ZONE_TOLERANCE && bottom <= shape.hy * 2;
}

export function inFanStream(trap: TrapFrame, ball: Vec3): boolean {
  const { windLength, windWidth, windHeight } = TRAPS.fan;
  const p = toTrapSpace(trap, ball);
  // The stream starts at the grille, 0.15 m in front of the centre.
  return p.x >= 0.15 && p.x <= 0.15 + windLength && Math.abs(p.z) <= windWidth / 2 && p.y >= -ZONE_TOLERANCE && p.y <= windHeight;
}

export function blackHoleDistance(trap: TrapFrame, ball: Vec3): number {
  const { position } = trap.state;
  return Math.hypot(position.x - ball.x, position.y + BLACK_HOLE_CENTER_Y - ball.y, position.z - ball.z);
}

/** Fades linearly to zero at the rim. null when out of reach or protected by the cup. */
export function blackHolePull(trap: TrapFrame, ball: Vec3, cup: Vec3): Vec3 | null {
  const { pullRadius, acceleration, cupSafeRadius } = TRAPS.blackhole;
  const distance = blackHoleDistance(trap, ball);
  if (distance >= pullRadius || distance < 1e-6) return null;
  if (Math.hypot(ball.x - cup.x, ball.z - cup.z) < cupSafeRadius) return null;
  const k = (acceleration * (1 - distance / pullRadius)) / distance;
  const { position } = trap.state;
  return {
    x: (position.x - ball.x) * k,
    y: (position.y + BLACK_HOLE_CENTER_Y - ball.y) * k,
    z: (position.z - ball.z) * k,
  };
}

/** Gap between the ball surface and the blade at this moment; negative means contact. */
export function sawGap(trap: TrapFrame, ball: Vec3, roundTime: number): number {
  const { bladeRadius, bladeThickness, bladeCenterY } = TRAPS.saw;
  const p = toTrapSpace(trap, ball);
  const radial = Math.max(0, Math.hypot(p.x - sawOffset(roundTime), p.y - bladeCenterY) - bladeRadius);
  const axial = Math.max(0, Math.abs(p.z) - bladeThickness / 2);
  return Math.hypot(radial, axial) - BALL.radius;
}

/** Everything the blade can reach during its travel, for the aim preview. */
export function inSawReach(trap: TrapFrame, ball: Vec3): boolean {
  const { bladeRadius, bladeThickness, bladeCenterY, travel } = TRAPS.saw;
  const p = toTrapSpace(trap, ball);
  const radial = Math.max(0, Math.hypot(Math.max(0, Math.abs(p.x) - travel), p.y - bladeCenterY) - bladeRadius);
  const axial = Math.max(0, Math.abs(p.z) - bladeThickness / 2);
  return Math.hypot(radial, axial) < BALL.radius;
}

export function inWindmillReach(trap: TrapFrame, ball: Vec3): boolean {
  const p = toTrapSpace(trap, ball);
  return Math.hypot(p.x, p.z) < TRAPS.windmill.bladeRadius + BALL.radius && p.y - BALL.radius < TRAPS.windmill.bladeHeight;
}

export function touchesPortal(trap: TrapFrame, ball: Vec3): boolean {
  const p = toTrapSpace(trap, ball);
  return Math.hypot(p.x, p.z) < TRAPS.portal.triggerRadius && p.y >= -ZONE_TOLERANCE && p.y <= 0.8;
}

export function touchesCoin(trap: TrapFrame, ball: Vec3): boolean {
  const p = toTrapSpace(trap, ball);
  return Math.hypot(p.x, p.y - TRAPS.goldCoin.hoverHeight, p.z) < TRAPS.goldCoin.radius + BALL.radius;
}

/** Both halves of a pair carry the same `pairUid`. A portal without its partner stays inert. */
export function portalPartner(trap: TrapFrame, traps: readonly TrapFrame[]): TrapFrame | null {
  const { uid, pairUid } = trap.state;
  if (pairUid === undefined) return null;
  return traps.find((t) => t.state.trapId === 'portal' && t.state.pairUid === pairUid && t.state.uid !== uid) ?? null;
}

/** Velocity after a boost pad: impulse along the arrows, capped. */
export function boostVelocity(trap: TrapFrame, velocity: Vec3): Vec3 {
  const { impulseSpeed, maxSpeed } = TRAPS.boost;
  const x = velocity.x + trap.forward.x * impulseSpeed;
  const z = velocity.z + trap.forward.z * impulseSpeed;
  const k = Math.min(1, maxSpeed / Math.max(1e-6, Math.hypot(x, z)));
  return { x: x * k, y: velocity.y, z: z * k };
}

/** Pinball kick: at least kickSpeed away from the mushroom, the sideways part is kept. */
export function bumperVelocity(normal: Vec2, velocity: Vec3, multiplier = 1): Vec3 {
  const outward = velocity.x * normal.x + velocity.z * normal.z;
  const add = Math.max(0, TRAPS.bumper.kickSpeed * multiplier - outward);
  return { x: velocity.x + normal.x * add, y: velocity.y, z: velocity.z + normal.z * add };
}

export function springVelocity(trap: TrapFrame, velocity: Vec3): Vec3 {
  const { velocityY, forwardBoost } = TRAPS.spring_pad;
  return { x: velocity.x + trap.forward.x * forwardBoost, y: velocityY, z: velocity.z + trap.forward.z * forwardBoost };
}

export function pistonVelocity(trap: TrapFrame, velocity: Vec3, multiplier: number): Vec3 {
  const { forward } = trap;
  const along = velocity.x * forward.x + velocity.z * forward.z;
  const add = Math.max(0, TRAPS.piston.kickSpeed * multiplier - along);
  return { x: velocity.x + forward.x * add, y: velocity.y, z: velocity.z + forward.z * add };
}

export function spikeGap(trap: TrapFrame, ball: Vec3): number {
  const { halfWidth, height } = TRAPS.spike_trap;
  const p = toTrapSpace(trap, ball);
  return Math.hypot(
    Math.max(0, Math.abs(p.x) - halfWidth),
    Math.max(0, p.y - height, -p.y),
    Math.max(0, Math.abs(p.z) - halfWidth),
  ) - BALL.radius;
}
