import { GRID_STEP, RULES, TRAP_SPECS, TRAP_IDS, DEFAULT_OPTIONS } from '../src/constants';
import { COURSES } from '../src/core/CourseDefinitions';
import { trapMotion } from '../src/traps/motion';
import { springVelocity, trapFrame } from '../src/traps/effects';
import { describe, expect, it } from 'vitest';
import { getSurfaceHeightAt, placementPose, trapPosition, autoPortalExit, bombTargets, placementError } from '../src/core/BuildGrid';
import { GameStateMachine } from '../src/core/GameStateMachine';
import { cardWeight, dealCards } from '../src/core/PartyBox';
import { attributeDeath, scoreRound, type RoundEntry } from '../src/core/Scoring';
import { cellFromPoint, createRng, nextRotation } from '../src/core/shared';
import type {
  CourseDefinition, GameEvent, GameMode, PartyCard, PlayerId, PlayerProfile, RotStep, ScoreReason,
  TrapId, TrapState, Vec3,
} from '../src/types';

const at = (x: number, z: number): Vec3 => ({ x, y: 0, z });

/** Flat 20x20 square with a step at z >= 7 and a no-build strip at x in [2, 3]. */
it('has five sampled courses with legal tees, cups, exclusions and routes', () => {
  expect(Object.keys(COURSES)).toHaveLength(5);
  for (const c of Object.values(COURSES)) {
    for (const p of [c.tee,c.cup]) expect(c.getSurfaceHeightAt(p.x,p.z)).toBeCloseTo(p.y);
    expect(c.getSurfaceHeightAt(c.bounds.maxX+1,0)).toBeNull();
    expect(c.waypoints.length).toBeGreaterThan(2);
    if(c.id==='coliseum')expect(c.noBuildZones).toEqual([]);
    else expect(c.noBuildZones.length).toBeGreaterThan(0);
    for (const z of c.noBuildZones) {
      const cell = {cx:Math.round(z.minX+z.maxX),cz:Math.round(z.minZ+z.maxZ)};
      expect(placementError(c,[], 'bumper',cell,0)).not.toBeNull();
    }
  }
  expect(COURSES.fork.getSurfaceHeightAt(0,0)).toBeNull();
  expect(COURSES.fork.getSurfaceHeightAt(0,4.09)).toBe(0);
  expect(COURSES.coliseum.getSurfaceHeightAt(0,0)).toBe(.7);
  expect(COURSES.coliseum.getSurfaceHeightAt(8,8)).toBeNull();
});

it('cycles piston and spikes on the shared round clock and launches along the pad', () => {
  for (const n of [0,1,100]) {
    const piston = (t:number) => trapMotion('piston',n*2.4+t);
    const spikes = (t:number) => trapMotion('spike_trap',n*3.6+t);
    expect(piston(.3).telegraph).toBeGreaterThan(0);
    expect(piston(.45).offset).toBe(0);
    expect(piston(.61).offset).toBeCloseTo(1.8);
    expect(piston(1.3).offset).toBeCloseTo(0);
    expect(spikes(1.4).offset).toBe(0);
    expect(spikes(1.8).telegraph).toBeCloseTo(.5);
    expect(spikes(2.1).offset).toBeGreaterThan(0);
    expect(spikes(3.6).offset).toBe(0);
  }
  const pad=trapFrame({uid:'s',ownerId:'a',position:at(0,0),trapId:'spring_pad',cell:{cx:0,cz:0},rot:2});
  const v=springVelocity(pad,at(1,0));
  expect(v.y).toBe(8.2);
  expect(v.z).toBeCloseTo(-2);
});

function fakeCourse(): CourseDefinition {
  const inside = (x: number, z: number): boolean => Math.abs(x) <= 10 && Math.abs(z) <= 10;
  return {
    id: 'meadow', name: 'Тест', description: '', bounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 10 },
    tee: at(-8, 0), teeYaw: 0, cup: at(8, 0), surfaceMeshes: [], walls: [],
    noBuildZones: [{ minX: 2, maxX: 3, minZ: -10, maxZ: 10 }], waypoints: [],
    getSurfaceHeightAt: (x, z) => (inside(x, z) ? (z >= 7.5 ? 1 : 0) : null),
    getBaseSurfaceAt: (x, z) => (inside(x, z) ? 'grass' : null),
  };
}

const profile = (id: string): PlayerProfile => ({ id, name: id, color: '#fff', pattern: 'solid', hatId: 'none', bot: null });

function start(n = 3, mode: GameMode = 'solo', seed = 1, targetScore = 500): GameStateMachine {
  const m = new GameStateMachine();
  m.startMatch(
    { mode, courseId: 'meadow', targetScore, hopEnabled: true, ...DEFAULT_OPTIONS, botCount:0, seed },
    ['a', 'b', 'c', 'd'].slice(0, n).map(profile),
    fakeCourse(),
  );
  return m;
}

const P = (m: GameStateMachine, id: PlayerId) => m.state.players.find((p) => p.id === id)!;

/** Puts the wanted items into the players' hands and opens the build phase. */
function build(m: GameStateMachine, items: Partial<Record<PlayerId, TrapId | 'super'>>): void {
  expect(m.state.phase).toBe('PARTY_BOX');
  m.state.cards = m.state.players.map((p, i): PartyCard => {
    const item = items[p.id] ?? 'bumper';
    return { uid: `k${i}`, trapId: item === 'super' ? 'bomb' : item, superBomb: item === 'super', takenBy: null };
  });
  for (let i = 0; i < m.state.players.length; i++) {
    const id = m.state.players[i]!.id;
    expect(m.pickCard(id, `k${m.state.players.findIndex((p) => p.id === id)}`)).toBe(true);
  }
}

/** Skips picking and building, leaving the machine in PLAY_PHASE. */
function toPlay(m: GameStateMachine): void {
  while (m.state.phase === 'PARTY_BOX' || m.state.phase === 'BUILD_PHASE') m.tick(100);
  expect(m.state.phase).toBe('PLAY_PHASE');
}

it('restores guest course validation and rejects stale portal endpoints', () => {
  const host = start(2,'online');
  build(host,{a:'fan',b:'portal'});
  const guest = new GameStateMachine();
  guest.loadState(host.state);
  const a = {playerId:'b',trapId:'portal',cell:{cx:0,cz:0},rot:0,y:0,portalRole:'blue'} as const;
  expect(guest.validatePlacement(a)).toEqual({ok:true,needsSecond:true});
  expect(host.placeTrap(a)).toEqual({ok:true,needsSecond:true});
  guest.loadState(host.state);
  const b = {...a,cell:{cx:2,cz:0}};
  expect(guest.validatePlacement(b)).toEqual({ok:false,error:'portal_step'});
  expect(guest.validatePlacement({...b,portalRole:'orange'})).toEqual({ok:true,needsSecond:false});
  expect(guest.validatePlacement({...a,playerId:'a',trapId:'fan'})).toEqual({ok:false,error:'occupied'});
});

it('keeps build simultaneous and rotates the 15 second clock after a shot or timeout',()=>{
  const m=start(2);
  m.state.config.turns=true;
  build(m,{a:'fan',b:'bumper'});
  expect(m.state.turnId).toBeNull();
  m.tick(19);
  expect(m.state.timeLeft).toBe(15);
  expect([m.mayShoot('a'),m.mayShoot('b')]).toEqual([true,false]);
  stroke(m,'a');
  expect(m.mayShoot('a')).toBe(false);
  stop(m,'a');
  expect(m.mayShoot('b')).toBe(true);
  m.tick(15);
  expect(P(m,'b').strokes).toBe(1);
  expect(m.mayShoot('a')).toBe(true);
  goal(m,'a');
  expect([m.state.turnId,m.state.hurry]).toEqual(['b',false]);
  for(let i=0;i<7;i++) m.tick(15);
  expect(m.state.phase).toBe('SCORE_PHASE');
  const normal=start(2);
  toPlay(normal);
  expect([normal.mayShoot('a'),normal.mayShoot('b')]).toEqual([true,true]);
});

it('preserves the built course on chaos rematch, resets scores and avoids UID collisions',()=>{
  const m=start(2);
  build(m,{a:'fan',b:'portal'});
  m.placeTrap({playerId:'a',cell:{cx:0,cz:0},rot:0});
  m.placeTrap({playerId:'b',cell:{cx:2,cz:2},rot:0});
  m.placeTrap({playerId:'b',cell:{cx:8,cz:4},rot:0});
  P(m,'a').score=100;
  m.rematch(3,true);
  expect(m.state.traps.length).toBe(3);
  expect(P(m,'a').score).toBe(0);
  build(m,{a:'fan',b:'portal'});
  m.placeTrap({playerId:'a',cell:{cx:-3,cz:-3},rot:0});
  m.placeTrap({playerId:'b',cell:{cx:8,cz:8},rot:0});
  m.placeTrap({playerId:'b',cell:{cx:10,cz:10},rot:0});
  expect(new Set(m.state.traps.map(t=>t.uid)).size).toBe(6);
  m.rematch(4);
  expect(m.state.traps).toHaveLength(0);
  m.state.config.doubleStart=true;
  m.rematch(5);
  expect(m.state.traps).toHaveLength(2);
});

const base = (playerId: string, time: number) => ({ time, playerId, position: at(0, 0) });
const stroke = (m: GameStateMachine, id: string, time = 0) => m.handlePhysicsEvent({ type: 'stroke', speed: 5, ...base(id, time) });
const stop = (m: GameStateMachine, id: string, time = 0) => m.handlePhysicsEvent({ type: 'ball_stopped', ...base(id, time) });
const goal = (m: GameStateMachine, id: string, time = 0, hasCoin = false) =>
  m.handlePhysicsEvent({ type: 'goal', hasCoin, ...base(id, time) });
const die = (m: GameStateMachine, id: string, time = 0, cause: 'void' | 'manual' = 'void') =>
  m.handlePhysicsEvent({ type: 'ball_died', cause, ...base(id, time) });
const respawn = (m: GameStateMachine, id: string) => m.handlePhysicsEvent({ type: 'ball_respawned', ...base(id, 0) });
const touch = (m: GameStateMachine, id: string, ownerId: string, time: number) =>
  m.handlePhysicsEvent({ type: 'trap_touched', trapUid: 'x', trapId: 'saw', ownerId, ...base(id, time) });
const bump = (m: GameStateMachine, id: string, byPlayerId: string, time: number) =>
  m.handlePhysicsEvent({ type: 'ball_bumped', byPlayerId, speed: 3, ...base(id, time) });
const nearMiss = (m: GameStateMachine, id: string, time: number) =>
  m.handlePhysicsEvent({ type: 'near_miss', cause: 'saw', ...base(id, time) });
const score = (m: GameStateMachine, id: string) => m.state.lastResult!.segments[id]!.map((s) => [s.reason, s.points]);
const ofType = <T extends GameEvent['type']>(events: GameEvent[], type: T) =>
  events.filter((e): e is Extract<GameEvent, { type: T }> => e.type === type);

const entry = (id: string, patch: Partial<RoundEntry> = {}): RoundEntry => ({
  id, finished: false, finishOrder: null, strokes: 3, hasCoin: false, isComebackEligible: false,
  nearMisses: 0, trapKills: 0, ramKills: 0, ...patch,
});
const points = (r: ReturnType<typeof scoreRound>, id: string, reason: ScoreReason) =>
  r.segments[id]!.find((s) => s.reason === reason)?.points;

describe('round scoring', () => {
  it('awards only the sole finisher, never a practice run',()=>{
    const a=entry('a',{finished:true,finishOrder:0});
    expect(points(scoreRound([a,entry('b')]),'a','only')).toBe(35);
    expect(points(scoreRound([a]),'a','only')).toBeUndefined();
    expect(points(scoreRound([a,entry('b',{finished:true}),entry('c')]),'a','only')).toBeUndefined();
  });

  it('pays every row of the table', () => {
    const r = scoreRound([
      entry('a', { finished: true, finishOrder: 0, strokes: 1, hasCoin: true, isComebackEligible: true,
        trapKills: 2, ramKills: 1, nearMisses: 2 }),
      entry('b', { finished: true, finishOrder: 1 }),
      entry('c', { trapKills: 1, ramKills: 2, nearMisses: 1, hasCoin: true }),
    ]);
    expect(r.outcome).toBe('partial');
    expect(Object.fromEntries(r.segments.a!.map((s) => [s.reason, s.points]))).toEqual({
      goal: 100, holeInOne: 50, comeback: 60, coin: 45, first: 30, sniper: 25, trapKill: 40, ramKill: 15, nearMiss: 10,
    });
    expect(r.segments.b).toEqual([{ reason: 'goal', points: 100 }]);
    expect(Object.fromEntries(r.segments.c!.map((s) => [s.reason, s.points]))).toEqual({
      trapKill: 20, ramKill: 30, nearMiss: 5,
    });
  });

  it('pays every tied sniper', () => {
    const r = scoreRound([
      entry('a', { finished: true, finishOrder: 0 }), entry('b', { finished: true, finishOrder: 1 }), entry('c'),
    ]);
    expect([points(r, 'a', 'sniper'), points(r, 'b', 'sniper'), points(r, 'c', 'sniper')]).toEqual([25, 25, undefined]);
  });

  it('pays nothing when everyone finished, except the coin', () => {
    const r = scoreRound([
      entry('a', { finished: true, finishOrder: 0, strokes: 1, trapKills: 3, nearMisses: 1 }),
      entry('b', { finished: true, finishOrder: 1, hasCoin: true }),
    ]);
    expect(r.outcome).toBe('too_easy');
    expect(r.segments).toEqual({ a: [], b: [{ reason: 'coin', points: 45 }] });
  });

  it('pays nothing when nobody finished', () => {
    const r = scoreRound([entry('a', { trapKills: 2, ramKills: 1, nearMisses: 2 }), entry('b', { hasCoin: true })]);
    expect(r).toEqual({ outcome: 'impassable', segments: { a: [], b: [] } });
  });
});

describe('attribution', () => {
  const victim = { id: 'a', lastTrapOwnerId: 'b', lastTrapTime: 10, lastBumpedByPlayerId: 'c', lastBumpedTime: 11 };

  it('gives the more recent contact the credit inside 3.5 s', () => {
    expect(attributeDeath(victim, 12)).toEqual({ playerId: 'c', kind: 'ramKill' });
    expect(attributeDeath({ ...victim, lastTrapTime: 11.5 }, 12)).toEqual({ playerId: 'b', kind: 'trapKill' });
    expect(attributeDeath(victim, 14.5)).toEqual({ playerId: 'c', kind: 'ramKill' });
    expect(attributeDeath(victim, 14.6)).toBeNull();
    expect(attributeDeath({ ...victim, lastBumpedByPlayerId: null }, 13.5)).toEqual({ playerId: 'b', kind: 'trapKill' });
    expect(attributeDeath({ ...victim, lastBumpedByPlayerId: null }, 13.6)).toBeNull();
  });

  it('gives nothing for killing yourself', () => {
    expect(attributeDeath({ ...victim, lastTrapOwnerId: 'a', lastTrapTime: 11.5 }, 12)).toBeNull();
  });

  it('counts strokes and credits from physics events', () => {
    const m = start();
    toPlay(m);
    stroke(m, 'a');
    m.handlePhysicsEvent({ type: 'coin_taken', trapUid: 'g', ...base('a', 1) });
    touch(m, 'a', 'b', 1);
    die(m, 'a', 2);
    expect(P(m, 'a')).toMatchObject({ strokes: 2, hasCoin: false });
    expect(P(m, 'b').stats.trapKills).toBe(1);
    bump(m, 'a', 'c', 5);
    die(m, 'a', 6);
    expect(P(m, 'c').stats.ramKills).toBe(1);
    die(m, 'a', 7);
    expect(P(m, 'c').stats.ramKills).toBe(1);
    touch(m, 'a', 'b', 8);
    die(m, 'a', 8, 'manual');
    expect(P(m, 'a').strokes).toBe(5);
    expect(P(m, 'b').stats.trapKills).toBe(1);
  });

  it('caps near misses at two per round', () => {
    const m = start();
    toPlay(m);
    nearMiss(m,'a',0);
    nearMiss(m,'a',3.99);
    expect(P(m,'a').nearMisses).toBe(1);
    for (let i = 1; i < 10; i++) nearMiss(m, 'a', 4*i);
    goal(m, 'b');
    m.tick(100);
    expect(score(m, 'a')).toEqual([['nearMiss', 10]]);
    expect(ofType(m.drainEvents(), 'near_miss_credit')).toHaveLength(2);
  });
});

describe('play phase', () => {
  it('starts the hurry timer at the first goal without extending it', () => {
    const m = start();
    toPlay(m);
    expect(m.state.timeLeft).toBe(50);
    m.tick(5);
    goal(m, 'a', 5);
    expect([m.state.timeLeft, m.state.hurry]).toEqual([15, true]);
    m.tick(8);
    goal(m, 'b', 13);
    expect(m.state.timeLeft).toBe(7);
    m.tick(7);
    expect(m.state.phase).toBe('SCORE_PHASE');
    expect(ofType(m.drainEvents(), 'hurry')).toHaveLength(1);

    const late = start();
    toPlay(late);
    late.tick(40);
    goal(late, 'a', 40);
    expect(late.state.timeLeft).toBe(10);
  });

  it('retires a player out of strokes only once the ball stops, so the last shot counts', () => {
    const m = start(2);
    toPlay(m);
    for (let i = 0; i < 8; i++) {
      expect(m.mayShoot('a')).toBe(true);
      stroke(m, 'a');
      if (i < 7) stop(m, 'a');
    }
    expect([P(m, 'a').retired, m.mayShoot('a')]).toEqual([false, false]);
    goal(m, 'a');
    expect(P(m, 'a').finished).toBe(true);

    for (let i = 0; i < 8; i++) stroke(m, 'b');
    expect(m.state.phase).toBe('PLAY_PHASE');
    die(m, 'b');
    expect(P(m, 'b').retired).toBe(true);
    respawn(m, 'b');
    expect(P(m, 'b').retired).toBe(true);
    expect(m.state.phase).toBe('SCORE_PHASE');
  });

  it('flags comeback players at round start', () => {
    const m = start(2);
    toPlay(m);
    stroke(m, 'a');
    goal(m, 'a');
    m.tick(100);
    expect(P(m, 'b').isComebackEligible).toBe(false);
    m.tick(7);
    expect(P(m, 'a').score).toBe(100 + 50 + 30 + 25 + 35);
    expect([P(m, 'a').isComebackEligible, P(m, 'b').isComebackEligible]).toEqual([false, true]);
  });
});

describe('director', () => {
  const deal = (seed: number, patch: Partial<Parameters<typeof dealCards>[1]> = {}) =>
    dealCards(createRng(seed), { round: 4, impassableStreak: 0, tooEasyStreak: 0, hasTraps: true, ...patch });
  const seeds = Array.from({ length: 40 }, (_, i) => i);

  it('deals six distinct cards and reacts to streaks', () => {
    for (const s of seeds) {
      const count=deal(s).filter(c=>['wood_bridge','wood_wall','ramp','moving_platform','spring_pad'].includes(c.trapId)).length;
      expect([1,2]).toContain(count);
      expect(deal(s).some(c=>c.trapId==='bomb')).toBe(true);
      expect(deal(s).some(c=>TRAP_SPECS[c.trapId].category==='hazard')).toBe(true);
      expect(new Set(deal(s).map(c=>c.trapId)).size).toBe(6);
      const once = deal(s, { impassableStreak: 1 });
      expect(new Set(once.map(c=>c.trapId)).size).toBe(6);
      expect(once.some((c) => c.trapId === 'bomb' && !c.superBomb)).toBe(true);
      expect(once.some((c) => c.trapId === 'ramp')).toBe(true);
      expect(deal(s, { impassableStreak: 2 }).some((c) => c.superBomb)).toBe(true);
      expect(deal(s, { tooEasyStreak: 2 }).some((c) => c.trapId === 'gold_coin')).toBe(true);
      expect(deal(s).some((c) => c.superBomb)).toBe(false);
    }
  });

  it('weights the friendly set early and the hard set after two easy rounds', () => {
    const input = { round: 1, impassableStreak: 0, tooEasyStreak: 0, hasTraps: true };
    const late = { ...input, round: 3 };
    expect(cardWeight('ramp', input)).toBeGreaterThan(cardWeight('ramp', late));
    for (const id of ['saw', 'cannon', 'blackhole', 'windmill', 'fan', 'glue'] as TrapId[]) {
      expect(cardWeight(id, { ...late, tooEasyStreak: 2 })).toBeGreaterThan(cardWeight(id, late));
      expect(cardWeight(id, { ...late, tooEasyStreak: 1 })).toBe(cardWeight(id, late));
    }
  });

  it('tracks the streaks across rounds', () => {
    const m = start(2);
    for (let round = 1; round <= 2; round++) {
      toPlay(m);
      m.tick(100);
      expect(m.state.impassableStreak).toBe(round);
      m.tick(7);
    }
    expect(m.state.cards.some((c) => c.superBomb)).toBe(true);
    toPlay(m);
    goal(m, 'a');
    goal(m, 'b');
    expect([m.state.impassableStreak, m.state.tooEasyStreak]).toEqual([0, 1]);
  });
});

const trap = (uid: string, trapId: TrapId, cx: number, cz: number, patch: Partial<TrapState> = {}): TrapState => ({
  uid, trapId, ownerId: 'a', cell: { cx:2*cx, cz:2*cz }, rot: 0, position: at(cx,cz), ...patch,
});

describe('building', () => {
  const course = fakeCourse();
  const err = (trapId: TrapId, cx: number, cz: number, rot: RotStep = 0, traps: TrapState[] = []) =>
    placementError(course, traps, trapId, { cx, cz }, rot);

  it('snaps centres to half metres on fractional edges and protects only the spawn and cup',()=>{
    expect(GRID_STEP).toBe(.5);
    expect([RULES.noBuildCupRadius,RULES.noBuildTeeRadius]).toEqual([.55,.55]);
    const cell=cellFromPoint('bumper',{x:-.56,z:3.58},0);
    expect(cell).toEqual({cx:-1,cz:7});
    expect(placementError(COURSES.fork,[],'bumper',cell,0)).toBeNull();
    expect(trapPosition(COURSES.fork,'bumper',cell,0)).toEqual(at(-.5,3.5));
    expect(err('bumper',-15,0)).toBe('tee');
    expect(err('bumper',15,0)).toBe('cup');
    for(const x of [-14,14])expect(err('bumper',x,0)).toBeNull();
    expect(err('blackhole',-13,0)).toBeNull();
    expect(err('bumper',5,4)).toBe('no_build_zone');
    expect(err('ramp',0,4)).toBeNull();
    expect(err('ramp',3,4)).toBe('no_build_zone');
    expect(err('ice',-2,15)).toBeNull();
    expect(err('bumper',0,0,0,[trap('s','saw',-1,0)])).toBe('occupied');
    expect(err('saw',-1,-1,2,[trap('s','bumper',-1,0)])).toBe('occupied');
  });

  it('allows diagonal pieces, touching edges and rejects non-grid transforms',()=>{
    for(const id of TRAP_IDS){
      expect(err(id,-2,2,1)).toBeNull();
      expect(nextRotation(id,7)).toBe(0);
      expect(nextRotation(id,0)).toBe(1);
    }
    expect(err('wood_wall',1,1,1,[trap('w','wood_wall',0,0,{rot:1})])).toBeNull();
    expect(err('ramp',-2.2,2,2)).toBe('bad_target');
    expect(err('ice',0,0,8 as RotStep)).toBe('bad_rotation');
  });

  it('validates elevation, both layers, bombs and the four metre margin over void',()=>{
    for(const y of [0,1,-.5,3]){
      const m=start(4);
      build(m,{a:'wood_bridge',b:'saw',c:'ice',d:'bomb'});
      const req={cell:{cx:28,cz:0},rot:0 as const,playerId:'a'};
      expect(err('ramp',29,0)).toBe('void');
      for(const invalid of [-1,.3,3.5,NaN])expect(m.validatePlacement({...req,y:invalid}).ok).toBe(false);
      expect(m.placeTrap({...req,y}).ok).toBe(true);
      expect(getSurfaceHeightAt(course,m.state.traps,14,0)).toBe(y);
      expect(m.placeTrap({...req,playerId:'b'}).ok).toBe(true);
      expect(m.state.traps.map(t=>t.position.y)).toEqual([y,y]);
      expect(m.placeTrap({...req,playerId:'c'})).toEqual({ok:false,error:'occupied'});
      expect(m.detonate('d',m.state.traps[0].uid).ok).toBe(true);
      expect(m.state.traps).toHaveLength(0);
    }
  });

  it('shares ramp heights and inclines the sensor on course and player slopes',()=>{
    for(const id of ['boost','ice','glue','spike_trap'] as const){
      const cell={cx:-14,cz:0};
      expect(placementError(COURSES.bastion,[],id,cell,1)).toBeNull();
      expect(placementPose(COURSES.bastion,[],id,cell,1).tilt).toBeDefined();
    }
    const ramps=[trap('r','ramp',0,0)];
    expect(err('spike_trap',0,0,0,ramps)).toBeNull();
    const pose=placementPose(course,ramps,'spike_trap',{cx:0,cz:0},0);
    expect(pose.position.y).toBeCloseTo(.4513);
    expect(pose.tilt?.z).toBeCloseTo(Math.sin(25*Math.PI/360));
    expect(err('wood_bridge',0,0,0,ramps)).toBe('occupied');
  });

  it('defines 19 items and samples a platform at its current position',()=>{
    expect(TRAP_IDS).toHaveLength(19);
    expect(TRAP_SPECS.wood_bridge.footprint).toEqual({w:3,d:1.5});
    expect(TRAP_SPECS.wood_wall.colliders[0].shape).toMatchObject({hx:1,hy:.39,hz:.225});
    expect(TRAP_SPECS.moving_platform.colliders[0]).toMatchObject({role:'kinematic',friction:.85,shape:{hx:1,hz:1}});
    const traps=[trap('m','moving_platform',0,0)];
    for(const t of [1,5,9]){
      expect(trapMotion('moving_platform',t).offset).toBeCloseTo(2.2);
      expect(getSurfaceHeightAt(COURSES.fork,traps,2,0,t)).toBe(0);
      expect(getSurfaceHeightAt(COURSES.fork,traps,0,0,t)).toBeNull();
      expect(getSurfaceHeightAt(COURSES.fork,traps,-2,0,t+2)).toBe(0);
    }
  });

  it('places through the machine and loses the item on timeout', () => {
    const m = start(2);
    expect(m.placeTrap({ playerId: 'a', cell: { cx: 0, cz: 0 }, rot: 0 })).toEqual({ ok: false, error: 'wrong_phase' });
    build(m, {});
    expect(m.placeTrap({ playerId: 'a', cell: { cx: 0, cz: 0 }, rot: 0 })).toEqual({ ok: true, needsSecond: false });
    expect(m.placeTrap({ playerId: 'a', cell: { cx: 0, cz: 3 }, rot: 0 })).toEqual({ ok: false, error: 'no_item' });
    expect(m.placeTrap({ playerId: 'b', cell: { cx: 0, cz: 0 }, rot: 0 })).toEqual({ ok: false, error: 'occupied' });
    m.drainEvents();
    m.tick(18);
    expect(ofType(m.drainEvents(), 'item_lost')).toMatchObject([{ playerId: 'b', trapId: 'bumper' }]);
    expect(m.state.phase).toBe('PLAY_PHASE');
    expect(m.state.traps).toHaveLength(1);
  });

  it('places a portal pair in two calls', () => {
    const m = start(2);
    build(m, { a: 'portal' });
    expect(m.placeTrap({ playerId: 'a', cell: { cx: -2, cz: 0 }, rot: 0 })).toEqual({ ok: true, needsSecond: true });
    expect(m.placeTrap({ playerId: 'a', cell: { cx: 0, cz: 3 }, rot: 1 })).toEqual({ ok: true, needsSecond: false });
    const [blue, orange] = m.state.traps;
    expect([blue!.portalRole, orange!.portalRole]).toEqual(['blue', 'orange']);
    expect(blue!.pairUid).toBe(orange!.pairUid);
    expect(P(m, 'a').buildDone).toBe(true);
  });

  it('places the second portal automatically on timeout', () => {
    const m = start(2);
    build(m, { a: 'portal' });
    m.placeTrap({ playerId: 'a', cell: { cx: -2, cz: 0 }, rot: 0 });
    m.tick(18);
    const [blue, orange] = m.state.traps;
    expect(orange!.portalRole).toBe('orange');
    const d = Math.hypot(orange!.position.x - blue!.position.x, orange!.position.z - blue!.position.z);
    expect(d).toBeGreaterThanOrEqual(4);
    expect(d).toBeLessThanOrEqual(6);
    expect(placementError(course, [blue!], 'portal', orange!.cell, orange!.rot)).toBeNull();
  });

  it('removes the first portal when there is no exit', () => {
    const blue = trap('p', 'portal', 0, 0, { pairUid: 'q', portalRole: 'blue' });
    const nowhere = { ...course, getSurfaceHeightAt: (x: number, z: number) => (Math.hypot(x, z) < 2 ? 0 : null) };
    expect(autoPortalExit(nowhere, [blue], blue, createRng(1))).toBeNull();

    const m = new GameStateMachine();
    m.startMatch(start(2).state.config, [profile('a'), profile('b')], nowhere);
    build(m, { a: 'portal' });
    expect(m.placeTrap({ playerId: 'a', cell: { cx: 0, cz: 0 }, rot: 0 }).ok).toBe(true);
    m.drainEvents();
    m.tick(18);
    expect(m.state.traps).toEqual([]);
    expect(ofType(m.drainEvents(), 'item_lost').map((e) => e.trapId)).toContain('portal');
  });

  it('bombs within the radius and takes both portal halves', () => {
    const traps = [
      trap('1', 'bumper', 0, 0), trap('2', 'saw', 2, 0), trap('3', 'fan', 4, 0),
      trap('4', 'portal', 1, 1, { pairUid: 'q', portalRole: 'blue' }),
      trap('5', 'portal', -8, 6, { pairUid: 'q', portalRole: 'orange' }),
    ];
    expect(bombTargets(traps, '1', 2.5)).toEqual(['1', '2', '4', '5']);
    expect(bombTargets(traps, '1', 4.5)).toEqual(['1', '2', '3', '4', '5']);
    expect(bombTargets(traps, 'nope', 4.5)).toEqual([]);

    const m = start(2);
    build(m, { b: 'super' });
    m.placeTrap({ playerId: 'a', cell: { cx: 0, cz: 0 }, rot: 0 });
    expect(m.placeTrap({ playerId: 'b', cell: { cx: 0, cz: 3 }, rot: 0 })).toEqual({ ok: false, error: 'bad_target' });
    expect(m.detonate('b', 'nope')).toEqual({ ok: false, error: 'bad_target' });
    m.drainEvents();
    expect(m.detonate('b', m.state.traps[0]!.uid)).toEqual({ ok: true, needsSecond: false });
    expect(m.state.traps).toEqual([]);
    expect(ofType(m.drainEvents(), 'traps_destroyed')).toMatchObject([{ superBomb: true }]);
    expect(m.state.phase).toBe('PLAY_PHASE');
  });
});

describe('simultaneous rounds', () => {
  for (const mode of ['solo', 'online'] as const) {
    it(mode + ' lets everyone shoot and race for the same card', () => {
      const m = start(4, mode);
      const uid = m.state.cards[0].uid;
      expect(m.pickCard('b', uid)).toBe(true);
      expect(m.pickCard('a', uid)).toBe(false);
      m.tick(12);
      m.tick(18);
      stroke(m, 'b');
      expect(m.mayShoot('a')).toBe(true);
      expect(m.mayShoot('c')).toBe(true);
      expect(m.state.timeLeft).toBe(50);
    });
  }
});

/** Plays one round that leaves c last, then levels a and b above the target. */
function tied(mode: GameMode = 'solo'): GameStateMachine {
  const m = start(3, mode, 1, 100);
  toPlay(m);
  goal(m, 'a');
  goal(m, 'b');
  m.tick(100);
  expect(m.state.phase).toBe('SCORE_PHASE');
  P(m, 'a').score = 200;
  P(m, 'b').score = 200;
  m.tick(7);
  expect(m.state.phase).toBe('TIEBREAKER');
  return m;
}

describe('match end', () => {
  it('sends only the tied leaders to the tiebreaker; first goal wins', () => {
    const m = tied();
    expect(m.state.tiebreakerIds).toEqual(['a', 'b']);
    expect([m.mayShoot('a'), m.mayShoot('c'), m.state.timeLeft]).toEqual([true, false, 60]);
    goal(m, 'c');
    expect(m.state.phase).toBe('TIEBREAKER');
    goal(m, 'b');
    expect(m.state.phase).toBe('VICTORY');
    expect(m.state.ranking).toEqual(['b', 'a', 'c']);
  });

  it('takes the ball closest to the cup on timeout', () => {
    const before = tied();
    before.setCupDistances({ a: 3, b: 1, c: 0 });
    before.tick(60);
    expect(before.state.ranking[0]).toBe('b');

    const after = tied();
    after.tick(60);
    expect(after.state.phase).toBe('TIEBREAKER');
    after.setCupDistances({ a: 1, b: 3 });
    expect(after.state.ranking[0]).toBe('a');
  });

  it('goes straight to victory with awards, and rematch clears everything', () => {
    const m = start(2, 'solo', 1, 100);
    build(m, {});
    m.placeTrap({ playerId: 'a', cell: { cx: 0, cz: 0 }, rot: 0 });
    m.tick(18);
    stroke(m, 'a');
    bump(m, 'b', 'a', 1);
    die(m, 'b', 2);
    goal(m, 'a', 3);
    m.tick(100);
    m.tick(7);
    expect(m.state.phase).toBe('VICTORY');
    expect(m.state.ranking).toEqual(['a', 'b']);
    expect(m.state.awards).toEqual({ sniper: 'a', rammer: 'a' });

    m.rematch(9);
    expect(m.state).toMatchObject({
      phase: 'PARTY_BOX', round: 1, traps: [], impassableStreak: 0, tooEasyStreak: 0, lastResult: null,
      ranking: [], awards: {}, tiebreakerIds: [],
    });
    for (const p of m.state.players) {
      expect([p.score, p.strokes, ...Object.values(p.stats)]).toEqual(Array(9).fill(0));
    }
  });
});

describe('state', () => {
  const run = (seed: number): string => {
    const m = start(4, 'solo', seed);
    const log: unknown[] = [m.state.cards];
    for (let round = 0; round < 3; round++) {
      build(m, { a: 'portal' });
      m.placeTrap({ playerId: 'a', cell: { cx: -2, cz: -6 + round * 3 }, rot: 0 });
      toPlay(m);
      m.tick(100);
      log.push(m.state.traps);
      m.tick(7);
      log.push(m.state.cards);
    }
    return JSON.stringify(log);
  };

  it('is deterministic by seed', () => {
    expect(run(5)).toBe(run(5));
    expect(run(5)).not.toBe(run(6));
  });

  it('is plain JSON and can be loaded by a guest', () => {
    const m = start(3);
    toPlay(m);
    const copy = JSON.parse(JSON.stringify(m.state));
    expect(copy).toEqual(m.state);
    const guest = new GameStateMachine();
    guest.loadState(copy);
    expect(guest.state).toEqual(m.state);
    expect(guest.mayShoot('a')).toBe(true);
    m.replaceWithBot('b', 'troll');
    expect(P(m, 'b')).toMatchObject({ bot: 'troll', connected: false });
    m.toLobby();
    expect([m.state.phase, m.state.players.length, m.state.traps.length]).toEqual(['LOBBY', 3, 0]);
  });
});
