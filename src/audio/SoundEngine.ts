import { AUDIO } from '../constants';
import { clamp, createRng } from '../core/shared';
import type { ISoundEngine, SoundId, SurfaceType, Vec3 } from '../types';
import { effect, noise, percussion } from './Patches';

type Pose = {position:Vec3; right:Vec3; forward:Vec3};
type Voice = {
  source:AudioBufferSourceNode;
  level:GainNode;
  panner:StereoPannerNode;
  intensity:number;
  position?:Vec3;
};
type Bed = {source:AudioBufferSourceNode; level:GainNode};

// Filter cutoff, resonance, roll texture rate, loudness.
const surfaces:Record<SurfaceType,[number,number,number,number]>={
  grass:[1180,.65,.79,.38], wood:[632,3.8,1.1,.42], ice:[4420,1.9,1.38,.13], glue:[309,4.7,.45,.56],
};
const smooth=(parameter:AudioParam,target:number,t:number,seconds=.026)=>{
  parameter.setTargetAtTime(target,t,seconds);
};

function loop(ctx:AudioContext,buffer:AudioBuffer,destination:AudioNode):Bed {
  const source=ctx.createBufferSource();
  const level=ctx.createGain();
  level.gain.value=0;
  source.buffer=buffer;
  source.loop=true;
  source.connect(level).connect(destination);
  source.start();
  return {source,level};
}

function createMixer(ctx:AudioContext) {
  const compressor=ctx.createDynamicsCompressor();
  compressor.threshold.value=-16;
  compressor.knee.value=12;
  compressor.ratio.value=4;
  compressor.attack.value=.004;
  compressor.release.value=.13;
  const master=ctx.createGain();
  master.gain.value=0;
  compressor.connect(master).connect(ctx.destination);
  const convolver=ctx.createConvolver();
  convolver.buffer=noise(ctx,AUDIO.reverbTime,'impulse');
  const wet=ctx.createGain();
  wet.gain.value=.18;
  convolver.connect(wet).connect(compressor);
  const effects=ctx.createGain();
  effects.connect(compressor);
  effects.connect(convolver);
  const park=loop(ctx,noise(ctx,12,'park'),compressor);
  const hurry=loop(ctx,percussion(ctx),effects);
  const rollPan=ctx.createStereoPanner();
  const filter=ctx.createBiquadFilter();
  filter.type='lowpass';
  filter.connect(rollPan).connect(effects);
  const roll=loop(ctx,noise(ctx,1,'roll'),filter);
  return {master,effects,park,hurry,roll,rollPan,filter,compressor,convolver,wet};
}

/** Three source slots are reserved for the continuous park, roll and countdown buses. */
export class SoundEngine implements ISoundEngine {
  private ctx?:AudioContext;
  private mixer?:ReturnType<typeof createMixer>;
  private readonly voices=new Set<Voice>();
  private readonly lastPlayed=new Map<SoundId,number>();
  private readonly buffers=new Map<SoundId,AudioBuffer>();
  private readonly rng=createRng(90713);
  private master=.8;
  private ambience=.4;
  private effects=.8;
  private hurry=false;
  private park=false;
  private pose?:Pose;
  private disposed=false;

  async unlock() {
    if(this.disposed || typeof AudioContext==='undefined') return;
    try {
      const ctx=this.ctx??=new AudioContext({latencyHint:'interactive'});
      if(ctx.state!=='running') await ctx.resume();
      if(this.disposed || this.mixer) return;
      this.mixer=createMixer(ctx);
      this.updateLevels();
    } catch (error) {
      // Autoplay restrictions can be lifted by the next user gesture.
      this.ctx?.close().catch(()=>undefined);
      this.ctx=undefined;
      this.mixer=undefined;
      throw error;
    }
  }

  private spatial(position?:Vec3) {
    if(!position || !this.pose) return {pan:0,volume:1};
    const {position:p,right,forward}=this.pose;
    const dx=position.x-p.x, dy=position.y-p.y, dz=position.z-p.z;
    const across=right.x*dx+right.y*dy+right.z*dz;
    const depth=forward.x*dx+forward.y*dy+forward.z*dz;
    const distance=Math.hypot(dx,dy,dz);
    const pan=clamp(across/Math.max(1,Math.hypot(across,depth))*1.55,-.94,.94);
    return {pan,volume:1/(1+Math.max(0,distance-6)*.071)*(depth<0?.65:1)};
  }

  setListener(position:Vec3,right:Vec3,forward:Vec3) {
    this.pose={position,right,forward};
    if(!this.ctx) return;
    const t=this.ctx.currentTime;
    for(const v of this.voices) {
      if(!v.position) continue;
      const {pan,volume}=this.spatial(v.position);
      smooth(v.panner.pan,pan,t);
      smooth(v.level.gain,volume*v.intensity,t);
    }
  }

  private release(v:Voice) {
    v.source.onended=null;
    v.source.disconnect();
    v.panner.disconnect();
    v.level.disconnect();
    this.voices.delete(v);
  }

  play(id:SoundId,options?:{position?:Vec3;intensity?:number}) {
    const {ctx,mixer}=this;
    if(!ctx || !mixer || ctx.state!=='running' || this.master*this.effects===0) return;
    const t=ctx.currentTime;
    if(t-(this.lastPlayed.get(id)??-1)<AUDIO.soundCooldown) return;
    this.lastPlayed.set(id,t);
    if(this.voices.size>=AUDIO.maxVoices-3) {
      const oldest=this.voices.values().next().value!;
      oldest.source.stop();
      this.release(oldest);
    }
    const position=options?.position ? {...options.position} : undefined;
    const power=clamp(options?.intensity??.85,0,1);
    const intensity=id==='stroke' ? .35+power*.78 : power;
    const {pan,volume}=this.spatial(position);
    const source=ctx.createBufferSource();
    const level=ctx.createGain();
    const panner=ctx.createStereoPanner();
    const buffer=this.buffers.get(id)??effect(ctx,id);
    this.buffers.set(id,buffer);
    source.buffer=buffer;
    source.playbackRate.value=id==='stroke' ? .8+power*.38 :
      id==='score_tick' ? .91+power*.56 : this.rng.range(.974,1.026);
    panner.pan.value=pan;
    level.gain.value=volume*intensity;
    source.connect(level).connect(panner).connect(mixer.effects);
    const v={source,panner,level,position,intensity};
    this.voices.add(v);
    source.onended=()=>this.release(v);
    source.start();
  }

  setRolling(surface:SurfaceType|null,speed:number,position:Vec3) {
    if(!this.ctx || !this.mixer) return;
    const {roll,filter,rollPan}=this.mixer;
    const t=this.ctx.currentTime;
    if(!surface || speed<.14) {
      smooth(roll.level.gain,0,t,.023);
      return;
    }
    const [cutoff,q,rate,gain]=surfaces[surface];
    const {pan,volume}=this.spatial(position);
    const velocity=clamp(speed/13,0,1);
    smooth(filter.frequency,cutoff*(.49+velocity*.88),t,.056);
    smooth(filter.Q,q,t,.053);
    smooth(roll.source.playbackRate,rate*(.39+velocity*1.41),t,.043);
    smooth(rollPan.pan,pan,t);
    smooth(roll.level.gain,gain*volume*Math.sqrt(velocity),t,.036);
  }

  private updateLevels() {
    if(!this.ctx || !this.mixer) return;
    const t=this.ctx.currentTime;
    const {master,effects,park,hurry}=this.mixer;
    smooth(master.gain,this.master,t,.016);
    smooth(effects.gain,this.effects,t);
    smooth(park.level.gain,this.park ? this.ambience*.51 : 0,t,.22);
    smooth(hurry.level.gain,this.hurry ? .57 : 0,t,.051);
  }

  setHurry(active:boolean) {
    if(active===this.hurry) return;
    this.hurry=active;
    this.updateLevels();
  }

  setAmbience(active:boolean) {
    if(active===this.park) return;
    this.park=active;
    this.updateLevels();
  }

  setVolumes(master:number,ambience:number,effects:number) {
    this.master=clamp(master,0,1);
    this.ambience=clamp(ambience,0,1);
    this.effects=clamp(effects,0,1);
    this.updateLevels();
  }

  dispose() {
    if(this.disposed) return;
    this.disposed=true;
    for(const v of this.voices) {
      v.source.stop();
      this.release(v);
    }
    if(this.mixer) {
      const {master,effects,park,hurry,roll,rollPan,filter,compressor,convolver,wet}=this.mixer;
      for(const bed of [park,hurry,roll]) {
        bed.source.stop();
        bed.source.disconnect();
        bed.level.disconnect();
      }
      for(const node of [master,effects,rollPan,filter,compressor,convolver,wet]) node.disconnect();
      this.mixer=undefined;
    }
    this.buffers.clear();
    this.lastPlayed.clear();
    this.ctx?.close().catch(()=>undefined);
    this.ctx=undefined;
  }
}
