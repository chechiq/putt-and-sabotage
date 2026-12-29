/** Trap motion as pure functions of roundTime: identical for every client, the renderer and the physics. */
import { TRAPS } from '../constants';
import type { TrapId, TrapMotion } from '../types';

/** Visual only: the turbine has no blade collider. */
const FAN_BLADE_SPEED = 16;

export function trapMotion(trapId: TrapId, roundTime: number): TrapMotion {
  switch (trapId) {
    case 'moving_platform': {
      const { travel, period } = TRAPS.moving_platform;
      return {angle:0, offset:travel * Math.sin(roundTime * 2 * Math.PI / period), telegraph:0};
    }
    case 'windmill': return { angle: roundTime * TRAPS.windmill.angularSpeed, offset: 0, telegraph: 0 };
    case 'saw': return { angle: roundTime * TRAPS.saw.spin, offset: sawOffset(roundTime), telegraph: 0 };
    case 'fan': return { angle: roundTime * FAN_BLADE_SPEED, offset: 0, telegraph: 0 };
    case 'cannon': return { angle: 0, offset: 0, telegraph: cannonTelegraph(roundTime) };
    case 'piston': {
      const { period, telegraph, reach, extendTime, holdTime, retractTime } = TRAPS.piston;
      const phase = cycleTime(roundTime, period);
      if (phase < telegraph) return { angle: 0, offset: 0, telegraph: phase / telegraph };
      const t = phase - telegraph;
      const retract = Math.min(1, Math.max(0, (t - extendTime - holdTime) / retractTime));
      const fraction = Math.min(1, t / extendTime) - retract * retract * (3 - 2 * retract);
      return { angle: 0, offset: reach * fraction, telegraph: 0 };
    }
    case 'spike_trap': {
      const { period, safeTime, telegraph, height } = TRAPS.spike_trap;
      const phase = cycleTime(roundTime, period);
      const extended = phase >= safeTime + telegraph;
      return { angle: 0, offset: extended ? height : 0, telegraph: extended ? 0 : Math.max(0, (phase - safeTime) / telegraph) };
    }
    default: return { angle: 0, offset: 0, telegraph: 0 };
  }
}

/** Eliminate accumulated fixed-step error at exact cycle transitions. */
function cycleTime(time: number, period: number): number {
  const phase = time - Math.floor(time / period + 1e-9) * period;
  return Math.round(phase * 1e9) / 1e9;
}

export function pistonPunching(time: number): boolean {
  const { period, telegraph, extendTime } = TRAPS.piston;
  const phase = cycleTime(time, period);
  return phase >= telegraph && phase <= telegraph + extendTime;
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
