/**
 * Every tunable number of the game. Units: metres, seconds, m/s, radians unless a name says otherwise.
 * Local axes of a placed object: "forward" is local +X at rot 0; rot is counted in 45 degree steps around +Y
 * (forward = (cos yaw, 0, -sin yaw)). Footprint w runs along local X, d along local Z.
 */
import type { CourseId, HatId, TauntId, TrapId, TrapSpec } from './types';

const DEG = Math.PI / 180;

export const PHYSICS = {
  gravity: -16.5,
  step: 1 / 60,
  substeps: 2,
  maxFrameDelta: 0.05,
  killY: -5.5,
} as const;

export const BALL = {
  radius: 0.18,
  density: 1,
  linearDamping: 0.48,
  angularDamping: 0.65,
  friction: 0.42,
  restitution: 0.52,
  /** Constant deceleration while grounded, m/s^2. */
  rollingResistance: 0.9,
  sleepSpeed: 0.16,
  sleepTime: 0.25,
  /** A probe this far below the ball still counts as grounded. */
  groundProbe: 0.05,
  safeEdgeGap: 0.35,
  /** Maximum velocity transfer per impact for equal-mass balls. */
  maxContactDelta: 11,
  maxContactLift: 3.5,
} as const;

export const SHOT = {
  minSpeed: 0.8,
  maxSpeed: 14,
  /** A shot is allowed when speed stayed below slowSpeed for slowTime, or after forceTime since the last stroke. */
  slowSpeed: 0.35,
  slowTime: 0.3,
  forceTime: 6,
  previewBounces: 2,
  /** UI slingshot, CSS pixels. */
  dragFullPowerPx: 260,
  dragCancelPx: 18,
} as const;

export const HOP = { velocityY: 3.5, perStroke: 1 } as const;

/** Static colliders use the Min combine rule against the ball (Average), so these are the effective values. */
export const MATERIALS = {
  ground: { restitution: 0.3, friction: 0.42 },
  wall: { restitution: 0.52, friction: 0.2 },
  cupFloor: { restitution: 0.08, friction: 0.9 },
  trapSolid: { restitution: 0.52, friction: 0.42 },
  ice: { restitution: 0.3, friction: 0.01, linearDamping: 0.03 },
  glue: { restitution: 0.05, friction: 0.42, dampingMultiplier: 8 },
} as const;

export const GRID_STEP = 0.5;
export const BUILD_MARGIN = 4;
export const ELEVATION = { min: -0.5, max: 3 } as const;
const surfaces = new Set<TrapId>(['wood_bridge','moving_platform','ramp','boost','ice','glue','spring_pad']);
export function layerOf(id:TrapId) { return surfaces.has(id) ? 'surface' : 'prop'; }

export const COURSE = {
  wallHeight: 0.55,
  wallThickness: 0.25,
  underbellyDepth: 2.5,
  gridSize: GRID_STEP,
} as const;

export const CUP = {
  radius: 0.34,
  octagonRadius: 0.354,
  depth: 0.48,
  floorThickness: 0.1,
  /** Goal when the ball centre is below the surface by this much and within the cup radius. */
  goalDepth: 0.22,
  flagRiseDistance: 1.8,
} as const;

export const TIMERS = {
  partyBox: 12,
  build: 18,
  play: 50,
  turn: 15,
  rollLimit: 10,
  hurry: 15,
  score: 7,
  tiebreaker: 60,
  respawnDelay: 1.0,
  spawnGhostTime: 1.5,
  spawnGhostDistance: 0.8,
  attribution: 3.5,
  tauntCooldown: 3,
} as const;

export const RULES = {
  strokeLimit: 8,
  maxPlayers: 4,
  targetScores: [300, 500, 800],
  defaultTargetScore: 500,
  comebackGap: 150,
  noBuildTeeRadius: 0.55,
  noBuildCupRadius: 0.55,
  portalAutoMinDistance: 4,
  portalAutoMaxDistance: 6,
} as const;

export const SCORES = {
  only: 35,
  goal: 100,
  holeInOne: 50,
  comeback: 60,
  coin: 45,
  first: 30,
  sniper: 25,
  trapKill: 20,
  ramKill: 15,
  nearMiss: 5,
} as const;

export const NEAR_MISS = {
  cooldown: 4,
  maxPerRound: 2,
  surviveTime: 0.6,
  hazardGap: 0.25,
  blackHoleMin: 0.45,
  blackHoleMax: 0.85,
  minSpeed: 2.5,
} as const;

export const PARTY_BOX = {
  minCards: 6,
  maxCards: 6,
  /** Rounds 1..n favour the friendly set. */
  easyRounds: 2,
  easyMultiplier: 4,
  hardMultiplier: 3,
  easySet: ['ramp', 'bumper', 'fan', 'boost', 'ice', 'portal', 'gold_coin', 'spring_pad'] as TrapId[],
  hardSet: ['saw', 'cannon', 'blackhole', 'windmill', 'fan', 'glue', 'piston', 'spike_trap'] as TrapId[],
} as const;

export const TRAPS = {
  moving_platform: { travel: 2.2, period: 4, friction: 0.85 },
  ramp: { length: 2, width: 1, angle: 25 * DEG, height: 0.9326, sink: 0.015 },
  boost: { impulseSpeed: 6, maxSpeed: 16, cooldown: 0.35 },
  ice: { height: 0.02 },
  glue: { height: 0.02 },
  bumper: { radius: 0.4, height: 0.55, kickSpeed: 7 },
  fan: { windLength: 4.8, windWidth: 1.4, windHeight: 1.6, acceleration: 9 },
  windmill: { bladeRadius: 0.48, bladeThickness: 0.12, bladeHeight: 0.5, angularSpeed: 2.4 },
  saw: { bladeRadius: 0.42, bladeThickness: 0.08, bladeCenterY: -0.105, travel: 0.55, speed: 2.2, spin: 18 },
  cannon: {
    period: 2.8, telegraph: 0.5, puckRadius: 0.2, puckHeight: 0.14, puckSpeed: 9, knockSpeed: 6,
    puckLife: 3.0, puckMaxBounces: 2, poolSize: 24, muzzleHeight: 0.2, muzzleOffset: 0.62,
  },
  portal: { triggerRadius: 0.38, minExitSpeed: 3, cooldown: 0.45, exitOffset: 0.6 },
  blackhole: { pullRadius: 3.4, deathRadius: 0.45, acceleration: 14, cupSafeRadius: 1.0 },
  spring_pad: { velocityY: 8.2, forwardBoost: 2, cooldown: 0.5 },
  piston: {
    period: 2.4, telegraph: 0.45, extendTime: 0.15, holdTime: 0.08, retractTime: 0.54,
    reach: 1.8, kickSpeed: 12, gloveCenter: { x: 0.28, y: 0.32, z: 0 }, hx: 0.2, hy: 0.28, hz: 0.36,
  },
  spike_trap: { period: 3.6, safeTime: 1.5, telegraph: 0.6, height: 0.24, halfWidth: 0.47 },
  goldCoin: { radius: 0.35, hoverHeight: 0.35 },
  bomb: { radius: 2.5, superRadius: 4.5 },
} as const;

const solid = MATERIALS.trapSolid;

export const TRAP_SPECS: Record<TrapId, TrapSpec> = {
  wood_bridge: {
    id: 'wood_bridge', name: 'Мост', hint: 'Соединяет берега над пропастью', category: 'helper',
    footprint: { w: 3, d: 1.5 }, rotationStep: 1, pivotY: 0, hazardWeight: 0, effectRadius: 0, boxWeight: 1.3, lethal: false,
    colliders: [{ role: 'solid', shape: { kind: 'box', hx: 1.5, hy: 0.1, hz: 0.75 }, offset: { x: 0, y: -0.1, z: 0 }, ...MATERIALS.ground }],
  },
  wood_wall: {
    id: 'wood_wall', name: 'Стена', hint: 'От неё можно сыграть рикошетом', category: 'hazard',
    footprint: { w: 2, d: 0.45 }, rotationStep: 1, pivotY: 0, hazardWeight: 0.35, effectRadius: 0, boxWeight: 1, lethal: false,
    colliders: [{ role: 'solid', shape: { kind: 'box', hx: 1, hy: 0.39, hz: 0.225 }, offset: { x: 0, y: 0.39, z: 0 }, ...MATERIALS.wall }],
  },
  moving_platform: {
    id: 'moving_platform', name: 'Платформа', hint: 'Перевозит мяч через пропасть', category: 'helper',
    footprint: { w: 2, d: 2 }, rotationStep: 1, pivotY: 0, hazardWeight: 0.1, effectRadius: TRAPS.moving_platform.travel, boxWeight: 1, lethal: false,
    colliders: [{ role: 'kinematic', shape: { kind: 'box', hx: 1, hy: 0.12, hz: 1 }, offset: { x: 0, y: -0.12, z: 0 }, restitution: 0.08, friction: TRAPS.moving_platform.friction }],
  },
  spring_pad: {
    id: 'spring_pad', name: 'Батут', hint: 'Запускает мяч вверх и вперёд', category: 'helper',
    footprint: { w: 1, d: 1 }, rotationStep: 1, pivotY: 0, hazardWeight: 0.3, effectRadius: 0, boxWeight: 1, lethal: false,
    colliders: [{ role: 'sensor', shape: { kind: 'box', hx: 0.47, hy: 0.04, hz: 0.47 }, offset: { x: 0, y: 0.04, z: 0 }, restitution: 0, friction: 0 }],
  },
  piston: {
    id: 'piston', name: 'Поршень', hint: 'Бьёт вперёд каждые 2,4 с', category: 'hazard',
    footprint: { w: 1, d: 1 }, rotationStep: 1, pivotY: 0, hazardWeight: 0.8, effectRadius: TRAPS.piston.reach, boxWeight: 1, lethal: false,
    colliders: [
      { role: 'solid', shape: { kind: 'box', hx: 0.28, hy: 0.31, hz: 0.4 }, offset: { x: -0.2, y: 0.31, z: 0 }, ...solid },
      { role: 'kinematic', shape: { kind: 'box', hx: TRAPS.piston.hx, hy: TRAPS.piston.hy, hz: TRAPS.piston.hz }, offset: TRAPS.piston.gloveCenter, restitution: 0, friction: 0 },
    ],
  },
  spike_trap: {
    id: 'spike_trap', name: 'Шипы', hint: 'После вспышек вырастают шипы', category: 'hazard',
    footprint: { w: 1, d: 1 }, rotationStep: 1, pivotY: 0, hazardWeight: 1, effectRadius: 0, boxWeight: 0.9, lethal: true,
    colliders: [{
      role: 'sensor', shape: { kind: 'box', hx: TRAPS.spike_trap.halfWidth, hy: TRAPS.spike_trap.height / 2, hz: TRAPS.spike_trap.halfWidth },
      offset: { x: 0, y: TRAPS.spike_trap.height / 2, z: 0 }, restitution: 0, friction: 0,
    }],
  },
  ramp: {
    id: 'ramp', name: 'Трамплин', hint: 'Подбрасывает мяч в воздух', category: 'helper',
    footprint: { w: 2, d: 1 }, rotationStep: 1, pivotY: 0, hazardWeight: 0.2, effectRadius: 0, boxWeight: 1.2, lethal: false,
    colliders: [{ role: 'solid', shape: { kind: 'wedge', length: 2, height: TRAPS.ramp.height, width: 1 }, offset: { x: 0, y: -TRAPS.ramp.sink, z: 0 }, restitution: 0.3, friction: 0.42 }],
  },
  boost: {
    id: 'boost', name: 'Ускоритель', hint: 'Пинает мяч по стрелкам', category: 'helper',
    footprint: { w: 2, d: 1 }, rotationStep: 1, pivotY: 0, hazardWeight: 0.3, effectRadius: 0, boxWeight: 1.2, lethal: false,
    colliders: [{ role: 'sensor', shape: { kind: 'box', hx: 0.95, hy: 0.2, hz: 0.45 }, offset: { x: 0, y: 0.2, z: 0 }, restitution: 0, friction: 0 }],
  },
  ice: {
    id: 'ice', name: 'Лёд', hint: 'Мяч скользит и не тормозит', category: 'surface',
    footprint: { w: 2, d: 2 }, rotationStep: 1, pivotY: 0, hazardWeight: 0.4, effectRadius: 0, boxWeight: 1, lethal: false,
    colliders: [{ role: 'sensor', shape: { kind: 'box', hx: 1, hy: 0.15, hz: 1 }, offset: { x: 0, y: 0.15, z: 0 }, restitution: 0.3, friction: 0.01 }],
  },
  glue: {
    id: 'glue', name: 'Клей', hint: 'Мяч вязнет', category: 'surface',
    footprint: { w: 2, d: 2 }, rotationStep: 1, pivotY: 0, hazardWeight: 0.5, effectRadius: 0, boxWeight: 1, lethal: false,
    colliders: [{ role: 'sensor', shape: { kind: 'box', hx: 1, hy: 0.15, hz: 1 }, offset: { x: 0, y: 0.15, z: 0 }, restitution: 0.05, friction: 0.42 }],
  },
  bumper: {
    id: 'bumper', name: 'Бампер', hint: 'Отшвыривает мяч', category: 'hazard',
    footprint: { w: 1, d: 1 }, rotationStep: 1, pivotY: 0, hazardWeight: 0.5, effectRadius: 0, boxWeight: 1.2, lethal: false,
    colliders: [{ role: 'solid', shape: { kind: 'cylinder', radius: TRAPS.bumper.radius, hh: TRAPS.bumper.height / 2 }, offset: { x: 0, y: TRAPS.bumper.height / 2, z: 0 }, restitution: 0.52, friction: 0.2 }],
  },
  fan: {
    id: 'fan', name: 'Вентилятор', hint: 'Сдувает мяч', category: 'hazard',
    footprint: { w: 1, d: 1 }, rotationStep: 1, pivotY: 0, hazardWeight: 0.6, effectRadius: TRAPS.fan.windLength, boxWeight: 1, lethal: false,
    colliders: [
      { role: 'solid', shape: { kind: 'box', hx: 0.25, hy: 0.5, hz: 0.45 }, offset: { x: -0.1, y: 0.5, z: 0 }, ...solid },
      { role: 'sensor', shape: { kind: 'box', hx: 2.4, hy: 0.8, hz: 0.7 }, offset: { x: 2.55, y: 0.8, z: 0 }, restitution: 0, friction: 0 },
    ],
  },
  windmill: {
    id: 'windmill', name: 'Мельница', hint: 'Лопасти сбивают мяч', category: 'hazard',
    footprint: { w: 1, d: 1 }, rotationStep: 1, pivotY: 0, hazardWeight: 0.6, effectRadius: 0, boxWeight: 1, lethal: false,
    colliders: [
      { role: 'kinematic', shape: { kind: 'box', hx: 0.48, hy: 0.25, hz: 0.06 }, offset: { x: 0, y: 0.27, z: 0 }, ...solid },
      { role: 'kinematic', shape: { kind: 'box', hx: 0.06, hy: 0.25, hz: 0.48 }, offset: { x: 0, y: 0.27, z: 0 }, ...solid },
    ],
  },
  saw: {
    id: 'saw', name: 'Пила', hint: 'Пилит мячи насмерть', category: 'hazard',
    footprint: { w: 2, d: 1 }, rotationStep: 1, pivotY: 0, hazardWeight: 1, effectRadius: 0, boxWeight: 0.9, lethal: true,
    colliders: [{ role: 'kinematic', shape: { kind: 'cylinder', radius: TRAPS.saw.bladeRadius, hh: TRAPS.saw.bladeThickness / 2 }, offset: { x: 0, y: TRAPS.saw.bladeCenterY, z: 0 }, restitution: 0.3, friction: 0.2 }],
  },
  cannon: {
    id: 'cannon', name: 'Шайбомёт', hint: 'Стреляет шайбами', category: 'hazard',
    footprint: { w: 1, d: 1 }, rotationStep: 1, pivotY: 0, hazardWeight: 0.8, effectRadius: 8, boxWeight: 0.9, lethal: false,
    colliders: [{ role: 'solid', shape: { kind: 'box', hx: 0.4, hy: 0.35, hz: 0.35 }, offset: { x: 0, y: 0.35, z: 0 }, ...solid }],
  },
  portal: {
    id: 'portal', name: 'Порталы', hint: 'Вход и выход, ставь два', category: 'special',
    footprint: { w: 1, d: 1 }, rotationStep: 1, pivotY: 0, hazardWeight: 0.4, effectRadius: 0, boxWeight: 1, lethal: false,
    colliders: [{ role: 'sensor', shape: { kind: 'cylinder', radius: TRAPS.portal.triggerRadius, hh: 0.4 }, offset: { x: 0, y: 0.4, z: 0 }, restitution: 0, friction: 0 }],
  },
  blackhole: {
    id: 'blackhole', name: 'Чёрная дыра', hint: 'Затягивает и убивает', category: 'hazard',
    footprint: { w: 1, d: 1 }, rotationStep: 1, pivotY: 0, hazardWeight: 1, effectRadius: TRAPS.blackhole.pullRadius, boxWeight: 0.8, lethal: true,
    colliders: [{ role: 'sensor', shape: { kind: 'ball', radius: TRAPS.blackhole.pullRadius }, offset: { x: 0, y: 0.25, z: 0 }, restitution: 0, friction: 0 }],
  },
  gold_coin: {
    id: 'gold_coin', name: 'Золотая монета', hint: 'Донеси до лунки: +45', category: 'special',
    footprint: { w: 1, d: 1 }, rotationStep: 1, pivotY: 0, hazardWeight: 0, effectRadius: 0, boxWeight: 0.8, lethal: false,
    colliders: [{ role: 'sensor', shape: { kind: 'ball', radius: TRAPS.goldCoin.radius }, offset: { x: 0, y: TRAPS.goldCoin.hoverHeight, z: 0 }, restitution: 0, friction: 0 }],
  },
  bomb: {
    id: 'bomb', name: 'Бомба', hint: 'Сносит чужие ловушки', category: 'special',
    footprint: { w: 1, d: 1 }, rotationStep: 1, pivotY: 0, hazardWeight: 0, effectRadius: TRAPS.bomb.radius, boxWeight: 0.6, lethal: false,
    colliders: [],
  },
};

export const SUPER_BOMB_NAME = 'Супер-бомба';
export const TRAP_IDS = Object.keys(TRAP_SPECS) as TrapId[];

export const COURSE_IDS: CourseId[] = ['meadow', 'islands', 'bastion', 'fork', 'coliseum'];
export const HAT_IDS: HatId[] = ['none', 'cap', 'tophat', 'crown', 'propeller', 'viking', 'duck', 'halo'];
export const PLAYER_COLORS = ['#ff5a4f', '#3fa7ff', '#ffc83d', '#58d26b', '#b06bff', '#ff8ad1'] as const;
const classic: Record<TauntId,string> = { 1:'ЛОХ!', 2:'КРЫСА!', 3:'СЮДА!', 4:'МИМО!' };
const modest: Record<TauntId,string> = { 1:'КРАСИВО!', 2:'ПОДЛО!', 3:'ОЙ ВСЁ!', 4:'ГГ!' };
export function tauntLines(p?: { tauntPreset?:string; customTaunt?:string }) {
  const lines=p?.tauntPreset==='modest' ? modest : classic;
  return p?.customTaunt ? {...lines,4:p.customTaunt} : lines;
}
export const NET = {
  peerPrefix: 'puttsabotage-',
  codeAlphabet: 'ABCDEFGHJKMNPQRSTUVWXYZ23456789',
  codeLength: 4,
  snapshotHz: 30,
  ghostHz: 10,
  interpolationDelay: 0.06,
  connectTimeout: 12,
  stunUrls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478'],
} as const;

export const AUDIO = { maxVoices: 16, soundCooldown: 0.04, reverbTime: 0.45 } as const;

export const BUILD_INPUT = { rotateClickMs: 200, rotateClickPx: 6 } as const;

export const DEFAULT_OPTIONS = {
  botCount: 3, difficulty: 'normal', turns: false, doubleStart: false, collisions: true, turbo: false,
} as const;

export const BOTS = { aimDirections: 24, aimPowers: 4 } as const;
