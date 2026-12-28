import { AUDIO, TIMERS } from '../constants';
import { clamp, createRng } from '../core/shared';
import type { ISoundEngine, SoundId, SurfaceType, Vec3 } from '../types';
import { effect, heartbeat, noise } from './Patches';

type Pose = { position: Vec3; right: Vec3; forward: Vec3 };
type Voice = {
  id: SoundId;
  source: AudioBufferSourceNode;
  level: GainNode;
  panner: StereoPannerNode;
  intensity: number;
  position?: Vec3;
};
type Bed = { source: AudioBufferSourceNode; level: GainNode };

// Filter cutoff, resonance, roll texture rate, loudness.
const surfaces: Record<SurfaceType, [number, number, number, number]> = {
  grass: [1180, 0.65, 0.79, 0.27],
  wood: [632, 2.4, 1.1, 0.3],
  ice: [3520, 1.4, 1.38, 0.09],
  glue: [309, 3.1, 0.45, 0.4],
};
const smooth = (parameter: AudioParam, target: number, t: number, seconds = 0.026) => {
  parameter.setTargetAtTime(target, t, seconds);
};

function loop(ctx: AudioContext, buffer: AudioBuffer, destination: AudioNode): Bed {
  const source = ctx.createBufferSource();
  const level = ctx.createGain();
  level.gain.value = 0;
  source.buffer = buffer;
  source.loop = true;
  source.connect(level).connect(destination);
  source.start();
  return { source, level };
}

function createMixer(ctx: AudioContext) {
  const warmth = ctx.createBiquadFilter();
  warmth.type = 'highshelf';
  warmth.frequency.value = 3200;
  warmth.gain.value = -6;
  const safety = ctx.createBiquadFilter();
  safety.type = 'lowpass';
  safety.frequency.value = 8500;
  safety.Q.value = -3;
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -16;
  compressor.knee.value = 12;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.004;
  compressor.release.value = 0.12;
  const master = ctx.createGain();
  master.gain.value = 0;
  warmth.connect(safety).connect(compressor).connect(master).connect(ctx.destination);
  const convolver = ctx.createConvolver();
  convolver.buffer = noise(ctx, AUDIO.reverbTime, 'impulse');
  const wet = ctx.createGain();
  wet.gain.value = 0.14;
  convolver.connect(wet).connect(warmth);
  const effects = ctx.createGain();
  effects.connect(warmth);
  effects.connect(convolver);
  const park = loop(ctx, noise(ctx, 12, 'park'), warmth);
  const pulse = heartbeat(ctx);
  const pulseFilter = ctx.createBiquadFilter();
  pulseFilter.type = 'lowpass';
  pulseFilter.frequency.value = 1700;
  const pulsePan = ctx.createStereoPanner();
  pulseFilter.connect(pulsePan).connect(effects);
  const rollPan = ctx.createStereoPanner();
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.connect(rollPan).connect(effects);
  const roll = loop(ctx, noise(ctx, 1, 'roll'), filter);
  return {
    master,
    effects,
    park,
    pulse,
    pulseFilter,
    pulsePan,
    roll,
    rollPan,
    filter,
    compressor,
    convolver,
    wet,
    warmth,
    safety,
  };
}

/** Three source slots are reserved for the continuous park, roll and countdown buses. */
export class SoundEngine implements ISoundEngine {
  private ctx?: AudioContext;
  private mixer?: ReturnType<typeof createMixer>;
  private readonly voices = new Set<Voice>();
  private readonly lastPlayed = new Map<SoundId, number>();
  private readonly buffers = new Map<SoundId, AudioBuffer>();
  private readonly rng = createRng(90713);
  private master = 0.8;
  private ambience = 0.4;
  private effects = 0.8;
  private hurry?: Bed;
  private park = false;
  private pose?: Pose;
  private disposed = false;

  async unlock() {
    if (this.disposed || typeof AudioContext === 'undefined') return;
    try {
      const ctx = (this.ctx ??= new AudioContext({ latencyHint: 'interactive' }));
      if (ctx.state !== 'running') await ctx.resume();
      if (this.disposed || this.mixer) return;
      this.mixer = createMixer(ctx);
      this.updateLevels();
    } catch (error) {
      // Autoplay restrictions can be lifted by the next user gesture.
      this.ctx?.close().catch(() => undefined);
      this.ctx = undefined;
      this.mixer = undefined;
      throw error;
    }
  }

  private spatial(position?: Vec3, id?: SoundId) {
    if (!position || !this.pose) return { pan: 0, volume: id === 'fan' ? 0 : 1 };
    const { position: p, right, forward } = this.pose;
    const dx = position.x - p.x,
      dy = position.y - p.y,
      dz = position.z - p.z;
    const across = right.x * dx + right.y * dy + right.z * dz;
    const depth = forward.x * dx + forward.y * dy + forward.z * dz;
    const distance = Math.hypot(dx, dy, dz);
    const pan = clamp((across / Math.max(1, Math.hypot(across, depth))) * 1.55, -0.94, 0.94);
    // The follow camera sits 7.2 m from the active ball. Fade the air out
    // entirely past 12 m so other lanes never fill the mix with hiss.
    const falloff =
      id === 'fan' ? clamp((12 - distance) / 5, 0, 1) ** 2 : 1 / (1 + Math.max(0, distance - 6) * 0.071);
    return { pan, volume: falloff * (depth < 0 ? 0.65 : 1) };
  }

  setListener(position: Vec3, right: Vec3, forward: Vec3) {
    this.pose = { position, right, forward };
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const v of this.voices) {
      if (!v.position) continue;
      const { pan, volume } = this.spatial(v.position, v.id);
      smooth(v.panner.pan, pan, t);
      smooth(v.level.gain, volume * v.intensity, t);
    }
  }

  private release(v: Voice) {
    v.source.onended = null;
    v.source.disconnect();
    v.panner.disconnect();
    v.level.disconnect();
    this.voices.delete(v);
  }

  play(id: SoundId, options?: { position?: Vec3; intensity?: number }) {
    const { ctx, mixer } = this;
    if (!ctx || !mixer || ctx.state !== 'running' || this.master * this.effects === 0) return;
    const t = ctx.currentTime;
    const position = options?.position ? { ...options.position } : undefined;
    const { pan, volume } = this.spatial(position, id);
    if (volume === 0) return;
    const cooldown = id === 'fan' ? 0.36 : id === 'ui_hover' ? 0.11 : AUDIO.soundCooldown;
    if (t - (this.lastPlayed.get(id) ?? -1) < cooldown) return;
    this.lastPlayed.set(id, t);
    if (this.voices.size >= AUDIO.maxVoices - 3) {
      const oldest = this.voices.values().next().value!;
      oldest.source.stop();
      this.release(oldest);
    }
    const power = clamp(options?.intensity ?? 0.85, 0, 1);
    const intensity = id === 'stroke' ? 0.3 + power * 0.78 : power;
    const source = ctx.createBufferSource();
    const level = ctx.createGain();
    const panner = ctx.createStereoPanner();
    const buffer = this.buffers.get(id) ?? effect(ctx, id);
    this.buffers.set(id, buffer);
    source.buffer = buffer;
    source.playbackRate.value =
      id === 'stroke' ? 1 : id === 'score_tick' ? 0.93 + power * 0.18 : this.rng.range(0.986, 1.014);
    panner.pan.value = pan;
    level.gain.value = volume * intensity;
    source.connect(level).connect(panner).connect(mixer.effects);
    const v = { id, source, panner, level, position, intensity };
    this.voices.add(v);
    source.onended = () => this.release(v);
    source.start();
  }

  setRolling(surface: SurfaceType | null, speed: number, position: Vec3) {
    if (!this.ctx || !this.mixer) return;
    const { roll, filter, rollPan } = this.mixer;
    const t = this.ctx.currentTime;
    if (!surface || speed < 0.14) {
      smooth(roll.level.gain, 0, t, 0.023);
      return;
    }
    const [cutoff, q, rate, gain] = surfaces[surface];
    const { pan, volume } = this.spatial(position);
    const velocity = clamp(speed / 13, 0, 1);
    smooth(filter.frequency, cutoff * (0.49 + velocity * 0.88), t, 0.056);
    smooth(filter.Q, q, t, 0.053);
    smooth(roll.source.playbackRate, rate * (0.39 + velocity * 1.41), t, 0.043);
    smooth(rollPan.pan, pan, t);
    smooth(roll.level.gain, gain * volume * Math.sqrt(velocity), t, 0.036);
  }

  private updateLevels() {
    if (!this.ctx || !this.mixer) return;
    const t = this.ctx.currentTime;
    const { master, effects, park } = this.mixer;
    smooth(master.gain, this.master, t, 0.016);
    smooth(effects.gain, this.effects, t);
    smooth(park.level.gain, this.park ? this.ambience * 0.38 : 0, t, 0.22);
  }

  setHurry(active: boolean, secondsLeft: number = TIMERS.hurry) {
    const { ctx, mixer } = this;
    if (!ctx || !mixer) return;
    const t = ctx.currentTime;
    if (!active || secondsLeft <= 0) {
      if (this.hurry) {
        smooth(this.hurry.level.gain, 0, t, 0.01);
        this.hurry.source.stop(t + 0.055);
        this.hurry = undefined;
      }
      return;
    }
    if (this.hurry || ctx.state !== 'running') return;
    const source = ctx.createBufferSource();
    const level = ctx.createGain();
    source.buffer = mixer.pulse;
    level.gain.value = 0;
    source.connect(level).connect(mixer.pulseFilter);
    source.onended = () => {
      source.disconnect();
      level.disconnect();
    };
    // A goal with less than 15 s remaining jumps straight to the matching beat.
    source.start(t, Math.max(0, TIMERS.hurry - secondsLeft));
    smooth(level.gain, 1, t, 0.009);
    this.hurry = { source, level };
  }

  setAmbience(active: boolean) {
    if (active === this.park) return;
    this.park = active;
    this.updateLevels();
  }

  setVolumes(master: number, ambience: number, effects: number) {
    this.master = clamp(master, 0, 1);
    this.ambience = clamp(ambience, 0, 1);
    this.effects = clamp(effects, 0, 1);
    this.updateLevels();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const v of this.voices) {
      v.source.stop();
      this.release(v);
    }
    if (this.mixer) {
      const {
        master,
        effects,
        park,
        pulseFilter,
        pulsePan,
        roll,
        rollPan,
        filter,
        compressor,
        convolver,
        wet,
        warmth,
        safety,
      } = this.mixer;
      for (const bed of [park, this.hurry, roll]) {
        if (!bed) continue;
        bed.source.stop();
        bed.source.disconnect();
        bed.level.disconnect();
      }
      for (const node of [
        master,
        effects,
        pulseFilter,
        pulsePan,
        rollPan,
        filter,
        compressor,
        convolver,
        wet,
        warmth,
        safety,
      ])
        node.disconnect();
      this.hurry = undefined;
      this.mixer = undefined;
    }
    this.buffers.clear();
    this.lastPlayed.clear();
    this.ctx?.close().catch(() => undefined);
    this.ctx = undefined;
  }
}
