/** Trap motion as pure functions of roundTime: identical for every client, the renderer and the physics. */
import { TRAPS } from '../constants';
import type { TrapId, TrapMotion } from '../types';

/** Visual only: the turbine has no blade collider. */
const FAN_BLADE_SPEED = 16;

export function trapMotion(trapId: TrapId, roundTime: number): TrapMotion {
  switch (trapId) {
    case 'windmill': return { angle: roundTime * TRAPS.windmill.angularSpeed, offset: 0, telegraph: 0 };
    case 'saw': return { angle: roundTime * TRAPS.saw.spin, offset: sawOffset(roundTime), telegraph: 0 };
    case 'fan': return { angle: roundTime * FAN_BLADE_SPEED, offset: 0, telegraph: 0 };
    case 'cannon': return { angle: 0, offset: 0, telegraph: cannonTelegraph(roundTime) };
    default: return { angle: 0, offset: 0, telegraph: 0 };
  }
}

export function sawOffset(roundTime: number): number {
  return Math.sin(roundTime * TRAPS.saw.speed) * TRAPS.saw.travel;
}

/** 0 outside the telegraph, rising to 1 at the moment of the shot. */
export function cannonTelegraph(roundTime: number): number {
  const { period, telegraph } = TRAPS.cannon;
  const phase = roundTime - Math.floor(roundTime / period) * period;
  return Math.max(0, (phase - (period - telegraph)) / telegraph);
}

/** Shots fired up to and including this moment. The first one leaves after a full period. */
export function cannonShotCount(roundTime: number): number {
  return Math.max(0, Math.floor(roundTime / TRAPS.cannon.period + 1e-6));
}
