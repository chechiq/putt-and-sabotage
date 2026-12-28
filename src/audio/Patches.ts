import type { SoundId } from '../types';
import { TIMERS } from '../constants';
import { createRng } from '../core/shared';

const TAU = Math.PI * 2;
const RATE = 32000;
type Wave = 'sine' | 'wood' | 'metal' | 'noise';
type Partial = [
  wave: Wave,
  startHz: number,
  endHz: number,
  seconds: number,
  level: number,
  delay?: number,
  attack?: number,
];

// The higher bending mode of a marimba bar dies away well before its fundamental.
function mallet(hz: number, delay: number, gain: number, length = 0.32): Partial[] {
  return [
    ['sine', hz, hz * 0.998, length, gain, delay, 0.004],
    ['sine', hz * 4, hz * 4, length * 0.22, gain * 0.22, delay],
    ['noise', 1950, 900, 0.014, gain * 0.63, delay, 0.0006],
  ];
}

const boing: Partial[] = [
  ['sine', 156, 63, 0.125, 0.41],
  ['sine', 176, 416, 0.146, 0.25, 0.011, 0.012],
  ['sine', 416, 236, 0.145, 0.15, 0.12, 0.018],
];

/** One buffered voice per gesture, even when several materials resonate together. */
const patches: Record<SoundId | 'spring_pad' | 'piston' | 'spike_trap', Partial[]> = {
  stroke: [
    ['noise', 1800, 1800, 0.01, 0.95, 0, 0.00045],
    ['sine', 210, 70, 0.04, 0.68, 0, 0.0007],
  ],
  hop: [
    ['noise', 420, 1200, 0.135, 0.36, 0, 0.018],
    ['sine', 170, 310, 0.09, 0.22],
  ],
  wall: [
    ['sine', 340, 340, 0.055, 0.32],
    ['sine', 710, 710, 0.055, 0.19],
    ['sine', 1350, 1350, 0.055, 0.11],
  ],
  clack: [
    ['sine', 2100, 2100, 0.025, 0.32, 0, 0.0003],
    ['sine', 3400, 3400, 0.025, 0.24, 0, 0.0003],
  ],
  land: [
    ['sine', 161, 58, 0.122, 0.29],
    ['noise', 1600, 540, 0.086, 0.37],
  ],
  cup: [
    ['wood', 865, 814, 0.068, 0.28],
    ['metal', 1210, 1170, 0.057, 0.17, 0.052],
    ['wood', 577, 529, 0.09, 0.24, 0.093],
    ...mallet(293.66, 0.135, 0.2),
    ...mallet(369.99, 0.16, 0.17),
    ...mallet(440, 0.18, 0.15),
  ],
  fanfare: [...mallet(392, 0, 0.22), ...mallet(587.33, 0.07, 0.19)],
  death: [
    ['noise', 1860, 220, 0.28, 0.32],
    ['sine', 180, 49, 0.31, 0.29, 0.042],
  ],
  respawn: [['noise', 490, 1220, 0.18, 0.18, 0, 0.025], ...mallet(494, 0.04, 0.15, 0.23)],
  ramp: [
    ['wood', 138, 253, 0.12, 0.19],
    ['noise', 740, 1760, 0.2, 0.3],
  ],
  boost: [
    ['noise', 340, 2980, 0.34, 0.36, 0, 0.058],
    ['sine', 110, 255, 0.21, 0.23],
  ],
  ice: [
    ['noise', 2230, 3510, 0.26, 0.15],
    ['metal', 1150, 1090, 0.15, 0.074],
  ],
  glue: [
    ['sine', 126, 385, 0.097, 0.28],
    ['sine', 104, 311, 0.095, 0.25, 0.079],
    ['sine', 177, 442, 0.07, 0.17, 0.207],
  ],
  bumper: boing,
  spring_pad: [...boing, ['metal', 347, 532, 0.21, 0.105, 0.034], ['noise', 520, 1650, 0.23, 0.27, 0.055, 0.02]],
  piston: [
    ['noise', 2800, 640, 0.134, 0.56, 0, 0.006],
    ['sine', 166, 52, 0.13, 0.47, 0.03],
    ['wood', 413, 242, 0.063, 0.22, 0.031],
  ],
  spike_trap: [
    ['noise', 1320, 3100, 0.073, 0.29],
    ['metal', 890, 1034, 0.091, 0.18],
    ['metal', 1150, 1170, 0.06, 0.12, 0.015],
  ],
  fan: [
    ['noise', 260, 1460, 0.61, 0.36, 0, 0.167],
    ['noise', 840, 280, 0.52, 0.33, 0.13, 0.129],
  ],
  windmill: [
    ['noise', 1440, 412, 0.26, 0.34, 0, 0.018],
    ['wood', 313, 185, 0.12, 0.28, 0.03],
  ],
  saw: [
    ['metal', 335, 275, 0.28, 0.17],
    ['metal', 733, 486, 0.155, 0.095],
    ['noise', 3340, 780, 0.145, 0.49, 0.034, 0.008],
  ],
  cannon: [
    ['sine', 104, 43, 0.32, 0.6],
    ['noise', 1110, 174, 0.22, 0.55],
    ['wood', 213, 84, 0.094, 0.28],
  ],
  cannon_telegraph: [
    ['noise', 410, 1180, 0.39, 0.27, 0, 0.24],
    ['wood', 373, 361, 0.065, 0.12, 0.32],
  ],
  portal: [
    ['sine', 187, 592, 0.24, 0.22],
    ['sine', 610, 162, 0.28, 0.19, 0.11],
    ['noise', 330, 1680, 0.39, 0.25],
  ],
  blackhole: [
    ['sine', 183, 38, 0.44, 0.28, 0, 0.044],
    ['noise', 1510, 172, 0.48, 0.42],
  ],
  coin: [...mallet(740, 0, 0.2, 0.19), ...mallet(1108, 0.052, 0.15, 0.182)],
  bomb: [
    ['noise', 1350, 95, 0.65, 0.68],
    ['sine', 93, 34, 0.51, 0.65],
    ['noise', 712, 195, 0.57, 0.48, 0.09],
  ],
  place: [
    ['wood', 419, 285, 0.112, 0.31],
    ['noise', 2100, 784, 0.043, 0.33],
    ['wood', 715, 647, 0.074, 0.18, 0.035],
  ],
  rotate: [
    ['wood', 766, 671, 0.056, 0.19],
    ['wood', 980, 921, 0.043, 0.11, 0.031],
  ],
  near_miss: [
    ['noise', 750, 2810, 0.162, 0.34, 0, 0.041],
    ['noise', 2060, 460, 0.145, 0.32, 0.072, 0.036],
  ],
  // Double slap, cork pop, breathy whistle and hollow coconut knock.
  taunt1: [
    ['noise', 1940, 863, 0.067, 0.41],
    ['wood', 441, 380, 0.069, 0.17],
    ['noise', 1775, 650, 0.094, 0.43, 0.103],
  ],
  taunt2: [
    ['sine', 192, 508, 0.098, 0.28],
    ['noise', 1620, 580, 0.06, 0.25],
    ['sine', 296, 631, 0.063, 0.17, 0.09],
  ],
  taunt3: [
    ['sine', 945, 702, 0.223, 0.118, 0, 0.037],
    ['noise', 1370, 990, 0.205, 0.135, 0, 0.035],
  ],
  taunt4: [
    ['wood', 318, 305, 0.106, 0.23],
    ['wood', 511, 480, 0.123, 0.19, 0.091],
    ['noise', 1630, 670, 0.044, 0.23, 0.093],
  ],
  ui_click: [
    ['wood', 621, 506, 0.066, 0.19],
    ['noise', 1490, 610, 0.017, 0.19],
  ],
  ui_hover: [['wood', 731, 661, 0.039, 0.078]],
  ui_error: [
    ['wood', 249, 200, 0.086, 0.24],
    ['wood', 215, 155, 0.119, 0.23, 0.097],
  ],
  countdown: mallet(522, 0, 0.2, 0.117),
  score_tick: mallet(642, 0, 0.19, 0.125),
  trombone: [
    ['wood', 278, 180, 0.21, 0.23],
    ['sine', 215, 94, 0.37, 0.22, 0.16, 0.011],
  ],
  victory: [
    ...mallet(329.63, 0, 0.27, 0.55),
    ...mallet(415.3, 0.033, 0.21, 0.52),
    ...mallet(493.88, 0.063, 0.2, 0.5),
  ],
};

function mix(samples: Float32Array, layer: Partial, seed: number) {
  const [wave, start, end, duration, level, delay = 0, attack = 0.002] = layer;
  const rng = createRng(seed);
  const count = Math.floor(duration * RATE),
    offset = Math.round(delay * RATE);
  let angle = 0,
    low = 0;
  const slope = Math.log(end / start);
  for (let i = 0; i < count && i + offset < samples.length; i++) {
    const t = i / count;
    const hz = start * Math.exp(slope * t);
    angle += (hz * TAU) / RATE;
    let v = Math.sin(angle);
    switch (wave) {
      case 'sine':
        break;
      case 'wood':
        v = 0.77 * v + 0.23 * Math.sin(2.87 * angle);
        break;
      case 'metal':
        v = 0.68 * v + 0.24 * Math.sin(2.003 * angle) + 0.08 * Math.sin(4.21 * angle);
        break;
      case 'noise':
        low += (rng.range(-1, 1) - low) * (1 - Math.exp((-TAU * hz) / RATE));
        v = low;
        break;
    }
    const a = attack / duration;
    const envelope = t < a ? t / a : ((1 - t) / (1 - a)) ** 2.25;
    samples[offset + i] += level * v * envelope;
  }
}

export function effect(ctx: BaseAudioContext, id: SoundId) {
  const layers = patches[id];
  const duration = Math.max(...layers.map((l) => l[3] + (l[5] ?? 0)));
  const buffer = ctx.createBuffer(1, Math.ceil(duration * RATE), RATE);
  const samples = buffer.getChannelData(0);
  layers.forEach((l, i) => mix(samples, l, i * 7 + 113));
  for (let i = 0; i < samples.length; i++) samples[i] = Math.tanh(samples[i]);
  return buffer;
}

// Render once so the tempo can increase without shifting pitch or scheduling on a frame timer.
export function heartbeat(ctx: BaseAudioContext) {
  const buffer = ctx.createBuffer(1, RATE * TIMERS.hurry, RATE);
  const samples = buffer.getChannelData(0);
  for (let at = 0.18; at < TIMERS.hurry - 0.23;) {
    const tension = Math.max(0, 1 - (TIMERS.hurry - at) / 5);
    const interval = 60 / (76 + 29 * tension);
    const offbeat = at + interval * 0.5;
    mix(samples, ['sine', 95, 48, 0.21, 0.165, at, 0.007], 1);
    if (offbeat + 0.06 < TIMERS.hurry) {
      mix(samples, ['wood', 770, 701, 0.056, 0.076, offbeat], 2);
      mix(samples, ['noise', 1840, 840, 0.016, 0.11, offbeat], Math.floor(at * RATE));
    }
    at += interval;
  }
  return buffer;
}

export function noise(ctx: BaseAudioContext, seconds: number, mode: 'park' | 'roll' | 'impulse') {
  const rng = createRng(346);
  // Unlike AudioBufferSourceNode, ConvolverNode cannot resample its impulse.
  const sampleRate = mode === 'impulse' ? ctx.sampleRate : RATE;
  const buffer = ctx.createBuffer(mode === 'roll' ? 1 : 2, Math.round(seconds * sampleRate), sampleRate);
  for (let k = 0; k < buffer.numberOfChannels; k++) {
    const samples = buffer.getChannelData(k);
    let low = 0;
    for (let i = 0; i < samples.length; i++) {
      const t = i / samples.length;
      const v = rng.range(-1, 1);
      if (mode === 'impulse') {
        // Leave the attack dry. Give the two room walls slightly different delays.
        if (i < sampleRate * (0.012 + k * 0.003)) continue;
        low += 0.47 * (v - low);
        samples[i] = low * (1 - t) ** 3;
      } else if (mode === 'roll')
        samples[i] = v * (0.76 + 0.15 * Math.sin(TAU * t * 43) + 0.09 * Math.sin(TAU * t * 87));
      else {
        low += 0.07 * (v - low);
        samples[i] = low * (0.55 + 0.24 * Math.cos(TAU * t * 3) + 0.15 * Math.sin(TAU * t * 7 + k));
      }
    }
    if (mode === 'park') {
      // Soft pairs of bird chirps spatially separated in the two channels.
      for (const at of [1.32, 6.48, 10.07]) {
        const gain = k === 0 ? 0.054 : 0.025;
        const start = at + rng.range(0, 0.01);
        mix(samples, ['sine', 1756, 2588, 0.17, gain, start, 0.049], 1);
        mix(samples, ['sine', 2355, 1977, 0.156, gain, start + 0.187, 0.02], 2);
      }
    }
  }
  return buffer;
}
