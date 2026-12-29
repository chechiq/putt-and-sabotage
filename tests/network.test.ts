import { describe, expect, it } from 'vitest';
import { cleanProfile, SnapshotBuffer, validCursor, validAction } from '../src/net/Protocol';
import type { PlayerProfile, Snapshot } from '../src/types';

const player: PlayerProfile = {id:'p1',name:'<Лена>',bot:'chaotic',hatId:'duck',color:'#f827aa',pattern:'star'};
function frame(seq: number, x: number): Snapshot {
  return {type:'snapshot',seq,roundTime:seq*.04,
    balls:[{teleportSeq:0,id:'p1',p:[x,1,0],v:[0,1,2],m:'active',c:false}],
    pucks:[{id:2,p:[x,0,1],v:[0,0,0],o:'g2'}]};
}

describe('network protocol',()=>{
  it('forces the sender identity and ignores a self-declared bot persona',()=>{
    expect(cleanProfile(player,'g2')).toEqual({...player,id:'g2',bot:null,name:'Лена'});
    expect(cleanProfile({...player,color:'none'},'g2')).toBeNull();
    expect(validAction({type:'respawn',playerId:'p1'},'g2')).toBe(false);
  });
  it('limits shot speed, grid and rotation before invoking game rules',()=>{
    const shot={type:'shoot',playerId:'g2',speed:14,dir:{x:1,z:0}} as const;
    expect(validAction(shot,'g2')).toBe(true);
    expect(validAction({...shot,speed:14.1},'g2')).toBe(false);
    expect(validAction({...shot,dir:{x:NaN,z:1}},'g2')).toBe(false);
    const ghost={type:'ghost',trapId:'boost',playerId:'g2',cell:{cx:1,cz:2},rot:2} as const;
    expect(validAction(ghost,'g2')).toBe(true);
    expect(validAction({...ghost,rot:1,elevation:1.5},'g2')).toBe(true);
    for(const elevation of [.25,3.5,-1,NaN]) expect(validAction({...ghost,elevation},'g2')).toBe(false);
    expect(validAction({...ghost,rot:8 as 1},'g2')).toBe(false);
    const cursor={type:'cursor',playerId:'g2',round:2,nx:.5,ny:.4};
    expect(validCursor(cursor,'g2')).toBe(true);
    expect(validCursor(cursor,'g3')).toBe(false);
    expect(validCursor({...cursor,nx:1.1})).toBe(false);
    expect(validAction({...ghost,cell:{cx:1,cz:2.5}},'g2')).toBe(false);
  });
  it('interpolates 60 ms behind arrival, discards late packets and avoids extrapolation',()=>{
    const buffer=new SnapshotBuffer();
    expect(buffer.sample(0)).toBeNull();
    expect(buffer.push(frame(1,0),100)).toBe(true);
    expect(buffer.push(frame(2,1),140)).toBe(true);
    expect(buffer.push(frame(1,5),150)).toBe(false);
    const sample=buffer.sample(180)!;
    expect(sample.balls[0]!.p[0]).toBeCloseTo(.5);
    expect(sample.pucks[0]!.p[0]).toBeCloseTo(.5);
    expect(sample.roundTime).toBeCloseTo(.06);
    expect(buffer.sample(500)?.seq).toBe(2);
    buffer.clear();
    expect(buffer.sample(600)).toBeNull();
  });
  it('samples teleports and new rounds without crossing the map',()=>{
    const buffer=new SnapshotBuffer();
    buffer.push(frame(1,0),100);
    buffer.push(frame(2,9),140);
    expect(buffer.sample(190)?.balls[0]!.p[0]).toBe(0);
    expect(buffer.sample(210)?.balls[0]!.p[0]).toBe(9);
    const warp=frame(3,8);
    warp.balls[0].teleportSeq=1;
    buffer.push(warp,212);
    expect(buffer.sample(213)?.balls[0].p[0]).toBe(8);
    buffer.push({...frame(4,3),roundTime:0},220);
    expect(buffer.sample(230)?.balls[0]!.p[0]).toBe(3);
  });
});
