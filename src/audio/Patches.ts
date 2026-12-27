import type { SoundId } from '../types';
import { createRng } from '../core/shared';

const TAU = Math.PI * 2;
const RATE = 32000;
type Wave = 'sine' | 'wood' | 'reed' | 'metal' | 'noise';
type Partial = [wave: Wave, startHz: number, endHz: number, seconds: number,
  level: number, delay?: number, attack?: number];

function chime(notes:number[], spacing=.086):Partial[] {
  return notes.map((hz,i)=>['metal', hz, hz*.998, .38, .32, i*spacing]);
}

/** A gesture is mixed down to one voice before playback, including all its echoes. */
const patches:Record<SoundId,Partial[]> = {
  stroke: [['noise',7400,2200,.044,.46],['wood',822,435,.132,.57],['sine',192,83,.145,.32]],
  hop: [['sine',312,991,.176,.45],['noise',630,1650,.124,.18]],
  wall: [['wood',323,184,.115,.56],['noise',4520,904,.058,.36]],
  clack: [['metal',1460,823,.083,.46],['wood',678,447,.103,.38],['noise',8530,3271,.036,.34]],
  land: [['sine',185,65,.164,.46],['noise',2710,895,.128,.54]],
  cup: [['wood',937,590,.106,.42],['wood',507,321,.21,.56,.052],
    ['metal',1092,926,.16,.28,.126],['noise',2400,1900,.264,.14]],
  fanfare: chime([590,741,990,1323]),
  death: [['reed',377,78,.51,.31],['noise',5200,190,.37,.31],['sine',103,43,.34,.36,.069]],
  respawn: [['sine',582,985,.21,.31],['sine',795,1230,.28,.35,.102]],
  ramp: [['wood',176,357,.176,.38],['noise',740,3180,.318,.29]],
  boost: [['noise',330,7500,.41,.42,0,.053],['sine',152,700,.33,.32]],
  ice: [['noise',3690,9880,.45,.16],['metal',1384,1299,.44,.17],['metal',2015,1924,.31,.12,.034]],
  glue: [['sine',137,593,.145,.5],['sine',96,511,.144,.45,.096],['sine',181,666,.1,.24,.221]],
  bumper: [['sine',682,263,.225,.6],['metal',1503,743,.236,.3,.012]],
  fan: [['noise',363,1840,.54,.73,0,.07],['reed',81,168,.36,.18]],
  windmill: [['noise',2000,412,.32,.6,0,.018],['wood',313,185,.18,.47,.03]],
  saw: [['noise',8053,2130,.34,.38],['reed',455,184,.38,.28],['metal',1240,1317,.28,.16]],
  cannon: [['sine',127,42,.316,.58],['noise',6100,380,.21,.61],['wood',278,91,.19,.41]],
  cannon_telegraph: [['sine',545,1046,.49,.28,0,.37],['sine',1090,2092,.44,.12,0,.34]],
  portal: [['sine',210,1277,.32,.31],['sine',1322,211,.37,.29,.097],['noise',350,4500,.49,.28]],
  blackhole: [['reed',180,34,.72,.28,0,.06],['sine',411,67,.57,.34],['noise',2590,177,.62,.48]],
  coin: chime([1120,1680],.066),
  bomb: [['noise',6650,80,.92,.79],['sine',132,27,.56,.76],['noise',987,350,.71,.61,.12]],
  place: [['wood',443,216,.14,.53],['noise',3698,707,.059,.37],['wood',739,656,.14,.23,.043]],
  rotate: [['wood',836,579,.077,.32],['wood',1265,1076,.069,.17,.036]],
  near_miss: [['noise',1300,5810,.145,.34],['sine',1024,485,.172,.143]],
  taunt1: [['reed',480,259,.156,.35],['reed',593,280,.174,.35,.162],['reed',604,394,.185,.34,.317]],
  taunt2: [['wood',332,191,.29,.38],['reed',233,164,.31,.29,.219]],
  taunt3: [['sine',622,1334,.16,.43],['reed',951,352,.28,.29,.111]],
  taunt4: [['sine',674,1104,.194,.33],['sine',855,1480,.215,.34,.191]],
  ui_click: [['wood',788,432,.097,.34],['sine',1237,866,.075,.19,.018]],
  ui_hover: [['sine',937,1142,.067,.137]],
  ui_error: [['reed',270,192,.148,.27],['reed',233,135,.172,.22,.123]],
  countdown: [['sine',933,913,.155,.33],['wood',1399,1259,.082,.14]],
  score_tick: [['wood',780,772,.189,.35],['metal',1570,1540,.163,.16]],
  trombone: [['reed',263,222,.32,.31],['reed',221,181,.32,.32,.264],['reed',184,98,.77,.39,.525,.05]],
  victory: [...chime([392,589,740,880,1176,1480],.101),['wood',294,294,.63,.36,.402]],
};

function mix(samples:Float32Array, layer:Partial, seed:number) {
  const [wave,start,end,duration,level,delay=0,attack=.002]=layer;
  const rng=createRng(seed);
  const count=Math.floor(duration*RATE), offset=Math.round(delay*RATE);
  let angle=0, low=0;
  const slope=Math.log(end/start);
  for(let i=0;i<count && i+offset<samples.length;i++) {
    const t=i/count;
    const hz=start*Math.exp(slope*t);
    angle+=hz*TAU/RATE;
    let v=Math.sin(angle);
    switch(wave) {
      case 'sine': break;
      case 'wood': v=.77*v+.23*Math.sin(2.87*angle); break;
      case 'reed': v=Math.tanh(1.7*v+.42*Math.sin(angle*2)+.18*Math.sin(angle*4)); break;
      case 'metal': v=.68*v+.24*Math.sin(2.003*angle)+.08*Math.sin(4.21*angle); break;
      case 'noise':
        low+=(rng.range(-1,1)-low)*(1-Math.exp(-TAU*hz/RATE));
        v=low;
        break;
    }
    const a=attack/duration;
    const envelope=t<a ? t/a : ((1-t)/(1-a))**(wave==='reed'?1.1:2.55);
    samples[offset+i]+=level*v*envelope;
  }
}

export function effect(ctx:BaseAudioContext,id:SoundId) {
  const layers=patches[id];
  const duration=Math.max(...layers.map(l=>l[3]+(l[5]??0)));
  const buffer=ctx.createBuffer(1,Math.ceil(duration*RATE),RATE);
  const samples=buffer.getChannelData(0);
  layers.forEach((l,i)=>mix(samples,l,i*7+113));
  for(let i=0;i<samples.length;i++) samples[i]=Math.tanh(samples[i]);
  return buffer;
}

export function percussion(ctx:BaseAudioContext) {
  const buffer=ctx.createBuffer(1,Math.round(RATE*1.6),RATE);
  const samples=buffer.getChannelData(0);
  for(let i=0;i<8;i++) {
    const offset=i*.2;
    if(i%2===0) mix(samples,['sine',193,54,.155,.39,offset],i+21);
    else mix(samples,['noise',7180,3300,.055,.15,offset],i+92);
    if(i===2 || i===6) mix(samples,['wood',467,278,.119,.23,offset],i);
    if(i===7) mix(samples,['wood',512,299,.074,.19,offset+.09],i);
  }
  return buffer;
}

export function noise(ctx:BaseAudioContext,seconds:number,mode:'park'|'roll'|'impulse') {
  const rng=createRng(346);
  // Unlike AudioBufferSourceNode, ConvolverNode cannot resample its impulse.
  const sampleRate=mode==='impulse'?ctx.sampleRate:RATE;
  const buffer=ctx.createBuffer(mode==='roll'?1:2,Math.round(seconds*sampleRate),sampleRate);
  for(let k=0;k<buffer.numberOfChannels;k++) {
    const samples=buffer.getChannelData(k);
    let low=0;
    for(let i=0;i<samples.length;i++) {
      const t=i/samples.length;
      const v=rng.range(-1,1);
      if(mode==='impulse') samples[i]=v*(1-t)**3;
      else if(mode==='roll') samples[i]=v*(.76+.15*Math.sin(TAU*t*43)+.09*Math.sin(TAU*t*87));
      else {
        low+=.07*(v-low);
        samples[i]=low*(.55+.24*Math.cos(TAU*t*3)+.15*Math.sin(TAU*t*7+k));
      }
    }
    if(mode==='park') {
      // Soft pairs of bird chirps spatially separated in the two channels.
      for(const at of [1.32,6.48,10.07]) {
        const gain=k===0?.054:.025;
        const start=at+rng.range(0,.01);
        mix(samples,['sine',1756,2588,.17,gain,start,.049],1);
        mix(samples,['sine',2355,1977,.156,gain,start+.187,.02],2);
      }
    }
  }
  return buffer;
}
