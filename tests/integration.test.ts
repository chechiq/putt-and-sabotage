import { DEFAULT_OPTIONS } from '../src/constants';
import { describe, expect, it } from 'vitest';
import { pullBack } from '../src/client/Controls';
import { GameEngine } from '../src/core/GameEngine';
import { PhysicsWorld } from '../src/physics/PhysicsWorld';
import { fillBots } from '../src/client/Settings';
import { SHOT } from '../src/constants';

describe('world-space slingshot', () => {
  const start = { x: 2, y: 1.78, z: -3 };
  it('uses the opposite of the projected drag, independently of camera axes and tee level', () => {
    const shot = pullBack(start, { x: 3.08, y: 1.78, z: -4.44 })!;
    expect(shot.dir.x).toBeCloseTo(-0.6);
    expect(shot.dir.z).toBeCloseTo(0.8);
    expect(shot.power01).toBeCloseTo(0.5);
    expect(shot.speed).toBeCloseTo((SHOT.minSpeed + SHOT.maxSpeed) / 2);
  });
  it('handles coincident endpoints and clamps long drags', () => {
    expect(pullBack(start, start)).toBeNull();
    expect(pullBack(start, { ...start, x: 40 })!.speed).toBe(SHOT.maxSpeed);
  });
});

it('removes exhausted balls immediately, respects taunt limits and counts only one celebration',async()=>{
  const engine=new GameEngine(await PhysicsWorld.create());
  try {
    const roster=fillBots([{id:'p1',name:'A',color:'#ffffff',pattern:'solid',hatId:'cap',bot:null}],2);
    engine.startMatch({mode:'solo',seed:1,courseId:'meadow',targetScore:300,hopEnabled:true,...DEFAULT_OPTIONS},roster);
    for(let i=0;i<245;i++) engine.update(.05);
    const taunt={type:'taunt',tauntId:1,playerId:'p1'} as const;
    expect(engine.act(taunt).ok).toBe(true);
    expect(engine.act(taunt).ok).toBe(false);
    engine.state.players[1].strokes=7;
    engine.act({type:'respawn',playerId:roster[1].id});
    engine.update(.05);
    expect(engine.physics.getBall(roster[1].id)).toBeNull();
    for(let i=0;i<64;i++) engine.update(.05);
    expect(engine.physics.getBall(roster[1].id)).toBeNull();
    engine.rules.handlePhysicsEvent({type:'goal',playerId:'p1',time:engine.physics.roundTime,hasCoin:false,position:engine.physics.course!.cup});
    engine.update(.05);
    expect(engine.physics.getBall('p1')).toBeNull();
    expect(engine.act(taunt).ok).toBe(true);
    for(let i=0;i<64;i++) engine.update(.05);
    expect(engine.act(taunt).ok).toBe(false);
  } finally {engine.physics.dispose();}
});

it('replicates simultaneous play and clears the guest and host worlds on rematch', async () => {
  const host = new GameEngine(await PhysicsWorld.create());
  const guest = new GameEngine(await PhysicsWorld.create());
  try {
    const roster = fillBots([{ id: 'p1', name: 'Игрок', color: '#ff5a4f', pattern: 'star', hatId: 'halo', bot: null }]);
    expect(roster.filter((p) => p.bot)).toHaveLength(3);
    host.startMatch(
      { mode: 'online', courseId: 'bastion', targetScore: 300, seed: 55, hopEnabled: true, ...DEFAULT_OPTIONS },
      roster,
    );
    host.update(0);
    guest.receiveMatch(host.state);
    for (let i = 0; i < 241; i++) host.update(0.05);
    guest.receiveMatch(host.state);
    expect(guest.state.phase).toBe('PLAY_PHASE');
    expect(guest.physics.getBalls()).toHaveLength(4);
    for (const p of roster) {
      expect(host.act({ type: 'shoot', playerId: p.id, dir: { x: 0, z: 1 }, speed: 7 }).ok).toBe(true);
    }
    host.update(0.05);
    expect(host.state.players.map((p) => p.strokes)).toEqual([1, 1, 1, 1]);
    host.rematch(56);
    host.update(0);
    guest.receiveMatch(host.state);
    for (const e of [host, guest]) {
      expect(e.state.phase).toBe('PARTY_BOX');
      expect(e.physics.getBalls()).toHaveLength(0);
      expect(e.state.traps).toHaveLength(0);
      e.toLobby();
      expect(e.physics.course).toBeNull();
    }
  } finally {
    host.physics.dispose();
    guest.physics.dispose();
  }
});
