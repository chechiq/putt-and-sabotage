import { ELEVATION, GRID_STEP, HAT_IDS, NET, SHOT, TRAP_IDS, TRAP_SPECS } from '../constants';
import type { BallSnapshot, PlayerAction, PlayerProfile, PuckSnapshot, Snapshot } from '../types';

/** Unreliable Party Box stream. It must never enter the gameplay action queue. */
export interface PartyCursor {
  type: 'cursor';
  playerId: string;
  round: number;
  nx: number;
  ny: number;
}

export function validCursor(data: unknown, from?: string): data is PartyCursor {
  const c = data as PartyCursor | null;
  return c?.type === 'cursor' && typeof c.playerId === 'string' &&
    (from === undefined || from === c.playerId) && Number.isSafeInteger(c.round) && c.round > 0 &&
    [c.nx, c.ny].every(n => Number.isFinite(n) && n >= 0 && n <= 1);
}

export function cleanProfile(p: PlayerProfile | null, id: string): PlayerProfile | null {
  if (!p || typeof p.name !== 'string' || typeof p.color !== 'string' ||
      !/^#[0-9a-f]{6}$/i.test(p.color) || !HAT_IDS.includes(p.hatId) ||
      !['solid','stripe','dots','star'].includes(p.pattern)) return null;
  const name = p.name.replace(/[<>&"'\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,20);
  const customTaunt=typeof p.customTaunt==='string'
    ? p.customTaunt.replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,18) : '';
  return { ...(customTaunt ? {customTaunt} : {}), ...(p.tauntPreset==='modest' ? {tauntPreset:'modest' as const} : {}), id, name:name || 'Игрок', color:p.color, pattern:p.pattern, hatId:p.hatId, bot:null };
}

/** Verify the wire shape here. The host's GameEngine checks the live phase, turn and course. */
export function validAction(a: PlayerAction | null, id: string): a is PlayerAction {
  if (!a || a.playerId !== id) return false;
  switch (a.type) {
    case 'shoot': {
      const dir = a.dir;
      if (!dir || !Number.isFinite(dir.x) || !Number.isFinite(dir.z)) return false;
      const length = Math.hypot(dir.x,dir.z);
      return length > 1e-6 && Number.isFinite(length) &&
        Number.isFinite(a.speed) && a.speed >= SHOT.minSpeed && a.speed <= SHOT.maxSpeed;
    }
    case 'ghost':
    case 'place':
      return !!a.cell && [a.cell.cx,a.cell.cz].every(c => Number.isInteger(c) && Math.abs(c) < 64)
        && Number.isInteger(a.rot) && a.rot>=0 && a.rot<8
        && !!a.trapId && TRAP_IDS.includes(a.trapId) && a.rot%TRAP_SPECS[a.trapId].rotationStep===0
        && (a.type==='ghost'
          ? a.elevation === undefined || (typeof a.elevation === 'number' && Number.isInteger(a.elevation / GRID_STEP)
              && a.elevation >= ELEVATION.min && a.elevation <= ELEVATION.max)
          : Number.isFinite(a.y) && (a.trapId!=='portal' || a.portalRole==='blue' || a.portalRole==='orange'));
    case 'pick': return typeof a.cardUid==='string' && a.cardUid.length<80;
    case 'detonate': return typeof a.trapUid==='string' && a.trapUid.length<80;
    case 'taunt': return [1,2,3,4].includes(a.tauntId);
    case 'hop':
    case 'respawn': return true;
    default: return false;
  }
}

type Tuple = BallSnapshot['p'];
function lerp(a: Tuple,b: Tuple,t: number): Tuple {
  return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
}
function sample<T extends BallSnapshot | PuckSnapshot>(a: T[],b: T[],t: number,dt: number): T[] {
  return a.map(x => {
    const y = b.find(q=>q.id===x.id);
    if (!y || ('m' in x && 'm' in y && (x.m!==y.m || x.teleportSeq!==y.teleportSeq)) ||
      Math.hypot(x.p[0]-y.p[0],x.p[1]-y.p[1],x.p[2]-y.p[2])>2.2) return x;
    const u = 1-t;
    const p = x.p.map((p,i) => (1+2*t)*u*u*p + (1+2*u)*t*t*y.p[i]
      + dt*t*u*(u*x.v[i]-t*y.v[i])) as Tuple;
    return {...x,p,v:lerp(x.v,y.v,t)};
  });
}
function tuple(v: Tuple): boolean {
  return Array.isArray(v) && v.length===3 && v.every(Number.isFinite);
}

/** Per-connection jitter buffer. All clocks here are local performance.now() milliseconds. */
export class SnapshotBuffer {
  private frames: {at:number; frame:Snapshot}[] = [];
  private latest = -1;
  clear(): void { this.frames.length=0; this.latest=-1; }

  push(frame: Snapshot, at: number): boolean {
    if (frame?.type!=='snapshot' || !Number.isSafeInteger(frame.seq) || frame.seq<=this.latest ||
        !Number.isFinite(frame.roundTime) || !Array.isArray(frame.balls) || frame.balls.length>4 ||
        !frame.balls.every(b=>b && Number.isSafeInteger(b.teleportSeq) && b.teleportSeq>=0) ||
        !Array.isArray(frame.pucks) || frame.pucks.length>24 ||
        ![...frame.balls,...frame.pucks].every(x=>x && tuple(x.p) && tuple(x.v))) return false;
    const prev = this.frames.at(-1);
    if (prev && frame.roundTime < prev.frame.roundTime) this.frames.length = 0;
    this.latest=frame.seq;
    // Invalidate only the warped ball in buffered frames. Other players keep their interpolation.
    for (const b of frame.balls) {
      if (prev?.frame.balls.find(old=>old.id===b.id)?.teleportSeq === b.teleportSeq) continue;
      for (const older of this.frames) older.frame = {...older.frame,
        balls:older.frame.balls.map(old=>old.id===b.id ? b : old)};
    }
    this.frames.push({at,frame});
    if (this.frames.length>12) this.frames.shift();
    return true;
  }

  sample(now: number): Snapshot|null {
    const target = now-NET.interpolationDelay*1000;
    while (this.frames.length>1 && this.frames[1]!.at<=target) this.frames.shift();
    const [prev,next] = this.frames;
    if (!prev) return null;
    if (!next || prev.at>=target) return prev.frame;
    const t = (target-prev.at)/(next.at-prev.at);
    const a=prev.frame,b=next.frame;
    return { type:'snapshot',seq:a.seq,roundTime:a.roundTime+(b.roundTime-a.roundTime)*t,
      balls:sample(a.balls,b.balls,t,Math.min(.1,b.roundTime-a.roundTime)), pucks:sample(a.pucks,b.pucks,t,Math.min(.1,b.roundTime-a.roundTime)) };
  }
}
