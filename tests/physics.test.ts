import {placementPose} from '../src/core/BuildGrid';
import {trapSolidDescs} from '../src/physics/colliders';
import {trapFrame,fromTrapSpace,toTrapSpace} from '../src/traps/effects';
import RAPIER from '@dimforge/rapier3d-compat';
import { afterEach, describe, expect, it } from 'vitest';
import { BALL, CUP, MATERIALS, PHYSICS, SHOT, TIMERS, TRAPS } from '../src/constants';
import { COURSES } from '../src/core/CourseDefinitions';
import { cellFromPoint, footprintCenter, rotatedFootprint } from '../src/core/shared';
import { ballDesc, cupFloorDesc } from '../src/physics/colliders';
import { PhysicsWorld } from '../src/physics/PhysicsWorld';
import { trapMotion } from '../src/traps/motion';
import type { BallState, Cell, CourseId, PhysicsEvent, RotStep, TrapId, TrapState, Vec2, Vec3 } from '../src/types';

const R = BALL.radius;
const worlds: PhysicsWorld[] = [];

afterEach(() => {
  for (const world of worlds.splice(0)) world.dispose();
});

async function createWorld(courseId: CourseId = 'meadow', traps: TrapState[] = []): Promise<PhysicsWorld> {
  const world = await PhysicsWorld.create();
  worlds.push(world);
  world.loadCourse(COURSES[courseId]);
  world.setTraps(traps);
  return world;
}

function trap(trapId: TrapId, cx: number, cz: number, rot: RotStep = 0, extra: Partial<TrapState> = {}): TrapState {
  // Legacy scenarios specify the lower corner in metres. Keep every world-space
  // shot and obstacle exactly where it was before the half-grid migration.
  const extent = rotatedFootprint(trapId,rot);
  const cell: Cell = cellFromPoint(trapId,{x:cx+extent.x/2,z:cz+extent.z/2},rot);
  const centre = footprintCenter(trapId, cell, rot);
  return {
    uid: `${trapId}-${cx}-${cz}`, trapId, ownerId: 'owner', cell, rot,
    position: { x: centre.x, y: 0, z: centre.z }, ...extra,
  };
}

const at = (x: number, z: number, y = 0): Vec3 => ({ x, y: y + R, z });
const vel = (x: number, z: number): Vec3 => ({ x, y: 0, z });

function ballOf(world: PhysicsWorld, id = 'a'): BallState {
  const ball = world.getBall(id);
  if (!ball) throw new Error(`no ball ${id}`);
  return ball;
}

/** Puts a ball in motion, rolling without slipping. */
function launch(world: PhysicsWorld, position: Vec3, velocity: Vec3, id = 'a'): void {
  if (!world.getBall(id)) world.addBall(id, position);
  world.setBallState(id, { position, velocity });
}

function run(world: PhysicsWorld, seconds: number, each?: (events: PhysicsEvent[]) => boolean | void): PhysicsEvent[] {
  const all: PhysicsEvent[] = [];
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    const events = world.stepFixed();
    all.push(...events);
    if (each?.(events)) break;
  }
  return all;
}

const ofType = <T extends PhysicsEvent['type']>(events: PhysicsEvent[], type: T): Extract<PhysicsEvent, { type: T }>[] =>
  events.filter((e): e is Extract<PhysicsEvent, { type: T }> => e.type === type);
const planar = (v: Vec3): number => Math.hypot(v.x, v.z);

describe('rolling', () => {
  const lines: { name: string; course: CourseId; from: Vec2; to: Vec2 }[] = [
    { name: 'meadow, tee side to cup side', course: 'meadow', from: { x: -11.7, z: 0.4 }, to: { x: 11.6, z: 0.4 } },
    { name: 'meadow, diagonal', course: 'meadow', from: { x: -11.7, z: -1.7 }, to: { x: -4.5, z: 5.5 } },
    { name: 'islands, across the bridge', course: 'islands', from: { x: -12.7, z: 0.4 }, to: { x: 12.6, z: 0.4 } },
    { name: 'bastion, courtyard', course: 'bastion', from: { x: -10.7, z: 7.3 }, to: { x: 10.6, z: 7.3 } },
  ];
  for (const { name, course, from, to } of lines) {
    for (const speed of [2, 6, 12]) {
      it(`${name} at ${speed} m/s: vertical jump below 0.01 m`, async () => {
        const world = await createWorld(course);
        world.setTuning({ linearDamping: 0, angularDamping: 0, rollingResistance: 0 });
        const length = Math.hypot(to.x - from.x, to.z - from.z);
        launch(world, at(from.x, from.z), vel(((to.x - from.x) / length) * speed, ((to.z - from.z) / length) * speed));
        let jump = 0;
        let travelled = 0;
        run(world, length / speed + 1, () => {
          const { position } = ballOf(world);
          travelled = Math.hypot(position.x - from.x, position.z - from.z);
          if (travelled >= length) return true;
          jump = Math.max(jump, Math.abs(position.y - R));
          return false;
        });
        console.log(`ROLL ${name} ${speed} m/s: ${jump.toFixed(5)} m`);
        expect(travelled).toBeGreaterThanOrEqual(length);
        expect(jump).toBeLessThan(0.01);
      });
    }
  }

  it('stays on the bastion slope while rolling down', async () => {
    const world = await createWorld('bastion');
    launch(world, at(-7.3, -3.5, 1.6), vel(0, 2));
    let lift = 0;
    run(world, 4, () => {
      const { x, y, z } = ballOf(world).position;
      if (z > 3.5) return true;
      const e = 0.05;
      const slope = (world.getSurfaceHeightAt(x, z + e)! - world.getSurfaceHeightAt(x, z - e)!) / (2 * e);
      lift = Math.max(lift, y - world.getSurfaceHeightAt(x, z)! - R * Math.hypot(1, slope));
      return false;
    });
    console.log(`SLOPE lift ${lift.toFixed(5)}`);
    expect(ballOf(world).position.z).toBeGreaterThan(3.5);
    expect(lift).toBeLessThan(0.01);
  });

  it('a 10 m/s shot stops in about 3 s and a full shot covers about 14 m', async () => {
    const world = await createWorld('islands');
    const shot = (speed: number): { time: number; distance: number } => {
      world.resetRound();
      world.addBall('a', at(-12.5, 0.4));
      expect(world.shoot('a', { x: 1, z: 0 }, speed)).toBe(true);
      const events = run(world, 10, (e) => ofType(e, 'ball_stopped').length > 0);
      expect(ofType(events, 'ball_stopped')).toHaveLength(1);
      return { time: world.roundTime, distance: ballOf(world).position.x + 12.5 };
    };
    const medium = shot(10);
    const full = shot(SHOT.maxSpeed);
    console.log('SHOT 10', medium, 'SHOT 14', full);
    expect(medium.time).toBeGreaterThan(2);
    expect(medium.time).toBeLessThan(4);
    expect(full.distance).toBeGreaterThan(11);
    expect(full.distance).toBeLessThan(18);
  });
});

describe('restitution', () => {
  it('limits impulse transfer on a fast ball collision', async () => {
    const world = await createWorld();
    world.addBall('a', at(-8, 0.5));
    world.addBall('b', at(-6, 0.5));
    run(world, 1.6);
    launch(world, at(-7, 0.5), vel(19, 0));
    let peak = 0;
    const events = run(world, 0.3, () => {
      peak = Math.max(peak, planar(ballOf(world, 'b').velocity));
    });
    expect(ofType(events, 'ball_bumped')).toHaveLength(1);
    expect(peak).toBeGreaterThan(9);
    expect(peak).toBeLessThanOrEqual(BALL.maxContactDelta + 0.01);
  });

  it('ball against ball is 0.52', async () => {
    const world = await createWorld();
    world.addBall('a', at(-8, 0.5));
    world.addBall('b', at(-6, 0.5));
    run(world, 1.6);
    launch(world, at(-7, 0.5), vel(5, 0));
    let before = 0;
    let after = 0;
    const events = run(world, 1, (e) => {
      const hit = ofType(e, 'ball_bumped').length > 0;
      const relative = ballOf(world, 'b').velocity.x - ballOf(world).velocity.x;
      if (relative > 0) after = relative;
      else if (!hit) before = -relative;
      return after > 0;
    });
    console.log(`E ball-ball ${(after / before).toFixed(3)}`);
    expect(ofType(events, 'ball_bumped')[0]).toMatchObject({ playerId: 'b', byPlayerId: 'a' });
    expect(Math.abs(after / before - 0.52)).toBeLessThan(0.05);
  });

  for (const speed of [3, 6, 12]) {
    it(`ball against wall is 0.52 at ${speed} m/s`, async () => {
      const world = await createWorld();
      launch(world, at(-11, 0.5), vel(-speed, 0));
      let before = 0;
      let after = 0;
      const events = run(world, 1, () => {
        const { x } = ballOf(world).velocity;
        if (x > 0) after = x;
        else before = -x;
        return after > 0;
      });
      console.log(`E ball-wall ${speed}: ${(after / before).toFixed(3)}`);
      expect(ofType(events, 'wall_hit')).toHaveLength(1);
      expect(Math.abs(after / before - 0.52)).toBeLessThan(0.05);
    });
  }

  it('ball against the cup floor is 0.08', async () => {
    await createWorld();
    const world = new RAPIER.World({ x: 0, y: PHYSICS.gravity, z: 0 });
    world.timestep = PHYSICS.step / PHYSICS.substeps;
    world.createCollider(cupFloorDesc({ x: 0, y: CUP.depth, z: 0 }));
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 1, 0).setCcdEnabled(true));
    world.createCollider(ballDesc(), body);
    let before = 0;
    let after = 0;
    for (let i = 0; i < 240 && after === 0; i++) {
      world.step();
      const { y } = body.linvel();
      if (y > 0) after = y;
      else before = Math.max(before, -y);
    }
    world.free();
    console.log(`E ball-cup-floor ${(after / before).toFixed(3)} (impact ${before.toFixed(2)} m/s)`);
    expect(before).toBeGreaterThan(4);
    expect(Math.abs(after / before - MATERIALS.cupFloor.restitution)).toBeLessThan(0.05);
  });
});

describe('cup', () => {
  for (const speed of [1, 2, 3, 4]) {
    it(`takes the ball at ${speed} m/s from 8 directions`, async () => {
      const world = await createWorld();
      const { cup } = COURSES.meadow;
      const missed: number[] = [];
      for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4;
        const dir = { x: Math.cos(angle), z: Math.sin(angle) };
        world.resetRound();
        launch(world, at(cup.x - dir.x * 0.6, cup.z - dir.z * 0.6), vel(dir.x * speed, dir.z * speed));
        const goals = ofType(run(world, 2, (e) => ofType(e, 'goal').length > 0), 'goal');
        if (goals.length === 0) missed.push(i * 45);
        else expect(ballOf(world).mode).toBe('finished');
      }
      console.log(`CUP ${speed} m/s: ${8 - missed.length}/8, missed ${JSON.stringify(missed)}`);
      expect(missed).toEqual([]);
    });
  }

  it('does not take a ball that flies over at full speed', async () => {
    const world = await createWorld();
    const { cup } = COURSES.meadow;
    launch(world, at(cup.x, cup.z + 1.5), vel(0, -12));
    expect(ofType(run(world, 0.25), 'goal')).toHaveLength(0);
  });
});

describe('walls', () => {
  it('a 14 m/s ball never passes through', async () => {
    const world = await createWorld();
    const { bounds } = COURSES.meadow;
    for (let i = 0; i < 12; i++) {
      const angle = Math.PI / 2 + ((i + 0.5) / 12) * Math.PI;
      world.resetRound();
      // The left half of the meadow is closed on three sides.
      launch(world, at(-9, 2), vel(Math.cos(angle) * 14, Math.sin(angle) * 14));
      let out = 0;
      const events = run(world, 1, () => {
        const { x, z } = ballOf(world).position;
        out = Math.max(out, bounds.minX + R - x, z - (bounds.maxZ - R), -2 + R - z);
      });
      expect(ofType(events, 'wall_hit').length).toBeGreaterThan(0);
      expect(out).toBeLessThan(0.05);
    }
  });
});

describe('courses', () => {
  it('bastion heights: terrace, slope, courtyard and void', async () => {
    const world = await createWorld('bastion');
    expect(world.getSurfaceHeightAt(-7.5, -7.5)).toBeCloseTo(1.6, 5);
    expect(world.getSurfaceHeightAt(0, 6)).toBeCloseTo(0, 5);
    expect(world.getSurfaceHeightAt(-7, 0)).toBeCloseTo(0.8, 5);
    expect(world.getSurfaceHeightAt(-7, -1)!).toBeGreaterThan(world.getSurfaceHeightAt(-7, 1)!);
    expect(world.getSurfaceHeightAt(-7, -3)).toBeCloseTo(1.6, 5);
    expect(world.getSurfaceHeightAt(-7, 3)).toBeCloseTo(0, 5);
    expect(world.getSurfaceHeightAt(5, -5)).toBeNull();
    expect(world.getSurfaceHeightAt(-10, 0)).toBeNull();
    expect(world.getSurfaceHeightAt(12, 6)).toBeNull();
    expect(world.getSurfaceTypeAt(5, -5)).toBeNull();
  });

  for (const course of Object.values(COURSES)) {
    it(`${course.id}: tee, cup and waypoints lie on the surface and the graph reaches the cup`, () => {
      const { minX, maxX, minZ, maxZ } = course.bounds;
      expect([minX + maxX, minZ + maxZ]).toEqual([0, 0]);
      expect(course.getSurfaceHeightAt(course.tee.x, course.tee.z)).toBe(course.tee.y);
      expect(course.getSurfaceHeightAt(course.cup.x, course.cup.z)).toBe(course.cup.y);
      const byId = new Map(course.waypoints.map((w) => [w.id, w]));
      const seen = new Set<string>();
      const visit = (id: string): void => {
        if (seen.has(id)) return;
        seen.add(id);
        const w = byId.get(id);
        expect(w, id).toBeDefined();
        expect(course.getSurfaceHeightAt(w!.x, w!.z), id).not.toBeNull();
        w!.next.forEach(visit);
      };
      visit('tee');
      expect(seen.size).toBe(course.waypoints.length);
      expect(seen.has('cup')).toBe(true);
    });
  }
});

describe('traps', () => {
  it('carries a resting ball on the kinematic deck over a gap, then removes the collider',async()=>{
    const world=await createWorld('fork',[trap('moving_platform',-1,-1)]);
    world.addBall('a',at(0,0));
    for(let i=0;i<60;i++)world.stepFixed();
    expect(ballOf(world).position.x).toBeCloseTo(2.2,1);
    expect(ballOf(world).grounded).toBe(true);
    expect(world.getSurfaceHeightAt(2,0)).toBe(0);
    expect(world.getSurfaceHeightAt(0,0)).toBeNull();
    expect(world.canShoot('a')).toBe(true);
    for(let i=0;i<120;i++)world.stepFixed();
    expect(ballOf(world).position.x).toBeCloseTo(-2.2,1);
    expect(ballOf(world).grounded).toBe(true);
    world.setRoundTime(3);
    expect(world.getSurfaceHeightAt(-2,0)).toBe(0);
    world.setTraps([]);
    expect(world.getSurfaceHeightAt(-2,0)).toBeNull();
  });
  it('matches analytical triggers to the tilted Rapier sensor in both directions',async()=>{
    await createWorld('bastion');
    for(const id of ['ice','glue','boost','spike_trap'] as const){
      const pose=placementPose(COURSES.bastion,[],id,{cx:-14,cz:0},1);
      const frame=trapFrame({...trap(id,0,0,1),...pose});
      const [desc]=trapSolidDescs(frame);
      expect(desc.isSensor).toBe(true);
      expect(desc.rotation).toMatchObject(pose.tilt!);
      const p=toTrapSpace(frame,fromTrapSpace(frame,{x:.18,y:.2,z:-.28}));
      expect(p.x).toBeCloseTo(.18);
      expect(p.y).toBeCloseTo(.2);
      expect(p.z).toBeCloseTo(-.28);
    }
  });
  it('lands on a raised bridge and rebounds off the wall on top', async()=>{
    const bridge=trap('wood_bridge',-1.5,-.75,0,{position:{x:0,y:1,z:0}});
    const wall=trap('wood_wall',0,0,2,{position:{x:1,y:1,z:0}});
    const world=await createWorld('fork',[bridge,wall]);
    launch(world,at(-1,0,1.05),vel(5,0));
    const events=Array.from({length:28},()=>world.stepFixed()).flat();
    expect(events.some(e=>e.type==='wall_hit')).toBe(true);
    expect(ballOf(world).velocity.x).toBeLessThan(0);
    expect(ballOf(world).surface).toBe('wood');
  });
  it('ramp throws the ball into the air', async () => {
    const world = await createWorld('meadow', [trap('ramp', -8, 0)]);
    launch(world, at(-9, 0.5), vel(12, 0));
    let top = 0;
    run(world, 1, () => { top = Math.max(top, ballOf(world).position.y); });
    expect(top).toBeGreaterThan(TRAPS.ramp.height + R + 0.1);
    expect(ballOf(world).position.x).toBeGreaterThan(-6);
  });

  it('boost pushes along its arrows and never beyond the cap', async () => {
    const world = await createWorld('meadow', [trap('boost', -8, 0)]);
    launch(world, at(-8.5, 0.5), vel(3, 0));
    let top = 0;
    const events = run(world, 0.6, () => { top = Math.max(top, planar(ballOf(world).velocity)); });
    expect(ofType(events, 'trap_touched')[0]).toMatchObject({ trapId: 'boost', ownerId: 'owner' });
    expect(top).toBeGreaterThan(7.5);
    launch(world, at(-8.5, 0.5), vel(14, 0));
    top = 0;
    run(world, 0.3, () => { top = Math.max(top, planar(ballOf(world).velocity)); });
    expect(top).toBeLessThanOrEqual(TRAPS.boost.maxSpeed + 0.01);
  });

  it('ice does not slow the ball down', async () => {
    const world = await createWorld('meadow', [trap('ice', -9, 0), trap('ice', -7, 0)]);
    expect(world.getSurfaceTypeAt(-8, 1)).toBe('ice');
    launch(world, at(-8.9, 1), vel(4, 0));
    run(world, 0.8);
    expect(ballOf(world).surface).toBe('ice');
    expect(planar(ballOf(world).velocity)).toBeGreaterThan(3.85);
  });

  it('glue stops the ball much earlier than grass', async () => {
    const world = await createWorld('meadow', [trap('glue', -9, 0)]);
    expect(world.getSurfaceTypeAt(-8, 1)).toBe('glue');
    launch(world, at(-8.9, 1), vel(4, 0));
    const events = run(world, 3);
    expect(ballOf(world).position.x).toBeLessThan(-7);
    const touches = ofType(events, 'trap_touched');
    expect(touches.length).toBeGreaterThan(0);
    for (let i = 1; i < touches.length; i++) expect(touches[i]!.time - touches[i - 1]!.time).toBeGreaterThan(0.24);
  });

  it('bumper kicks the ball away at 7 m/s', async () => {
    const world = await createWorld('meadow', [trap('bumper', -6, 0)]);
    launch(world, at(-7.5, 0.5), vel(3, 0));
    let back = 0;
    const events = run(world, 1, () => { back = Math.max(back, -ballOf(world).velocity.x); });
    expect(ofType(events, 'trap_touched')).toHaveLength(1);
    expect(back).toBeGreaterThan(6.5);
  });

  it('fan blows a resting ball away', async () => {
    const world = await createWorld('meadow', [trap('fan', -9, 1)]);
    world.addBall('a', at(-7, 1.5));
    const events = run(world, 1.5);
    expect(ballOf(world).position.x).toBeGreaterThan(-5);
    const touches = ofType(events, 'trap_touched');
    expect(touches.length).toBeGreaterThan(1);
    expect(touches.length).toBeLessThanOrEqual(7);
  });

  it('windmill blades knock a resting ball', async () => {
    const world = await createWorld('meadow', [trap('windmill', -8, 1)]);
    world.addBall('a', at(-7.5 + 0.4, 1.5 + 0.35));
    const events = run(world, 2);
    expect(ofType(events, 'trap_touched')[0]).toMatchObject({ trapId: 'windmill' });
    expect(Math.hypot(ballOf(world).position.x + 7.5, ballOf(world).position.z - 1.5)).toBeGreaterThan(0.6);
  });

  it('saw kills: touch first, then death, then respawn after a second at the last shot point', async () => {
    const world = await createWorld('meadow', [trap('saw', -8, 1)]);
    world.addBall('a', at(-9.5, 1.5));
    world.shoot('a', { x: 1, z: 0 }, 6);
    const events = run(world, 3);
    const types = events.map((e) => e.type);
    const death = types.indexOf('ball_died');
    expect(types[death - 1]).toBe('trap_touched');
    expect(events[death]).toMatchObject({ cause: 'saw' });
    const respawn = ofType(events, 'ball_respawned')[0]!;
    expect(respawn.time - events[death]!.time).toBeCloseTo(TIMERS.respawnDelay, 1);
    expect(respawn.position.x).toBeCloseTo(-9.5, 2);
    expect(ballOf(world).canShoot).toBe(true);
  });

  it('cannon fires every 2.8 s after a telegraph, the puck knocks the ball', async () => {
    const cannon = trap('cannon', -11, 1);
    const world = await createWorld('meadow', [cannon]);
    world.addBall('a', at(-7, 1.5));
    run(world, 2.5);
    expect(world.getTrapMotion(cannon.uid)!.telegraph).toBeGreaterThan(0.3);
    let speed = 0;
    let pucks = 0;
    const events = run(world, 3.5, () => {
      speed = Math.max(speed, planar(ballOf(world).velocity));
      pucks = Math.max(pucks, world.getPucks().length);
    });
    const shots = ofType(events, 'cannon_fired');
    expect(shots).toHaveLength(2);
    expect(shots[0]!.time).toBeCloseTo(2.8, 1);
    expect(pucks).toBeGreaterThan(0);
    expect(speed).toBeGreaterThan(TRAPS.cannon.knockSpeed * 0.9);
    expect(ofType(events, 'trap_touched')[0]).toMatchObject({ trapId: 'cannon', ownerId: 'owner' });
    expect(ofType(events, 'ball_died')).toHaveLength(0);
  });

  it('a puck lives 3 s', async () => {
    // Shots at 2.8 and 5.6 s; the first puck is gone at 5.8 s.
    // Fire through the gap between the two permanent deflectors.
    const world = await createWorld('meadow', [trap('cannon', -11, 0)]);
    run(world, 2.75);
    expect(world.getPucks()).toHaveLength(0);
    run(world, 2.95);
    expect(world.getPucks()).toHaveLength(2);
    run(world, 0.2);
    expect(world.getPucks()).toHaveLength(1);
  });

  const pair = { pairUid: 'p1-owner' };
  it('portal keeps the speed along the exit, works both ways and has a cooldown', async () => {
    const blue = trap('portal', -8, 0, 0, { ...pair, portalRole: 'blue' });
    const orange = trap('portal', 5, -2, 6, { ...pair, portalRole: 'orange' });
    const world = await createWorld('meadow', [blue, orange]);
    launch(world, at(-8.5, 0.5), vel(5, 0));
    let exitVelocity: Vec3 | null = null;
    const events = run(world, 0.4, (e) => {
      if (ofType(e, 'portal_used').length > 0) exitVelocity = ballOf(world).velocity;
    });
    const used = ofType(events, 'portal_used');
    expect(used).toHaveLength(1);
    expect(ballOf(world).teleportSeq).toBe(1);
    expect(used[0]).toMatchObject({ fromUid: blue.uid, toUid: orange.uid });
    // rot 6 faces +Z.
    expect(exitVelocity!.z).toBeGreaterThan(4);
    expect(Math.abs(exitVelocity!.x)).toBeLessThan(0.1);

    // Straight back into the exit: ignored during the cooldown, accepted after it.
    launch(world, at(5.5, -1.5), vel(0, 0));
    const again: number[] = [];
    run(world, 1.2, (e) => { for (const u of ofType(e, 'portal_used')) again.push(u.time); });
    expect(again.length).toBeGreaterThan(0);
    expect(again[0]! - used[0]!.time).toBeGreaterThanOrEqual(TRAPS.portal.cooldown - 1e-6);
    for (let i = 1; i < again.length; i++) {
      expect(again[i]! - again[i - 1]!).toBeGreaterThanOrEqual(TRAPS.portal.cooldown - 1e-6);
    }
  });

  it('a slow ball leaves the portal with the minimum push', async () => {
    const world = await createWorld('meadow', [trap('portal', -8, 0, 0, pair), trap('portal', 5, -2, 6, pair)]);
    launch(world, at(-8, 0.5), vel(1, 0));
    let speed = 0;
    run(world, 0.5, (e) => { if (ofType(e, 'portal_used').length) speed = planar(ballOf(world).velocity); });
    expect(speed).toBeCloseTo(TRAPS.portal.minExitSpeed, 1);
  });

  it('a portal without its partner does nothing', async () => {
    const world = await createWorld('meadow', [
      trap('portal', -8, 0, 0, { pairUid: 'p1' }), trap('portal', 5, -2, 6, { pairUid: 'p2' }),
    ]);
    launch(world, at(-8.5, 0.5), vel(5, 0));
    expect(ofType(run(world, 0.6), 'portal_used')).toHaveLength(0);
    expect(ballOf(world).position.x).toBeGreaterThan(-7);
  });

  it('black hole pulls and kills', async () => {
    const world = await createWorld('meadow', [trap('blackhole', -8, 1)]);
    world.addBall('a', at(-6.2, 1.5));
    const events = run(world, 3);
    expect(ofType(events, 'ball_died')[0]).toMatchObject({ cause: 'blackhole' });
    expect(events[events.findIndex((e) => e.type === 'ball_died') - 1]).toMatchObject({ type: 'trap_touched', trapId: 'blackhole' });
  });

  it('black hole does not pull within 1 m of the cup', async () => {
    const { cup } = COURSES.meadow;
    // 2 m from the cup: the closest allowed place.
    const world = await createWorld('meadow', [trap('blackhole', 7, -3)]);
    world.addBall('a', at(cup.x - 0.9, cup.z));
    run(world, 2);
    expect(ballOf(world).position.x).toBeCloseTo(cup.x - 0.9, 3);
    world.addBall('b', at(cup.x - 1.15, cup.z));
    run(world, 1);
    expect(ballOf(world, 'b').position.x).toBeLessThan(cup.x - 1.2);
  });

  it('coin has one carrier and returns when the carrier dies', async () => {
    const world = await createWorld('meadow', [trap('gold_coin', -8, 1)]);
    launch(world, at(-8.5, 1.5), vel(3, 0));
    const first = run(world, 1);
    expect(ofType(first, 'coin_taken')).toHaveLength(1);
    expect(ballOf(world).hasCoin).toBe(true);
    launch(world, at(-8.5, 1.5), vel(3, 0), 'b');
    expect(ofType(run(world, 1), 'coin_taken')).toHaveLength(0);
    expect(world.requestRespawn('a')).toBe(true);
    const events = run(world, 0.1);
    expect(ofType(events, 'ball_died')[0]).toMatchObject({ cause: 'manual' });
    expect(ofType(events, 'coin_returned')).toHaveLength(1);
    launch(world, at(-8.5, 1.5), vel(3, 0), 'b');
    expect(ofType(run(world, 1), 'coin_taken')[0]).toMatchObject({ playerId: 'b' });
  });

  it('despawning a scorer does not respawn the coin in the same round', async () => {
    const world = await createWorld('meadow', [trap('gold_coin', -8, 1)]);
    const { cup } = COURSES.meadow;
    launch(world, at(-8.5, 1.5), vel(3, 0));
    run(world, 1);
    launch(world, at(cup.x - 0.6, cup.z), vel(2, 0));
    expect(ofType(run(world, 1), 'goal')[0]).toMatchObject({ hasCoin: true });
    world.removeBall('a');
    launch(world, at(-8.5, 1.5), vel(3, 0), 'b');
    expect(run(world, 1).some(e => e.type === 'coin_returned' || e.type === 'coin_taken')).toBe(false);
    world.resetRound();
    launch(world, at(-8.5, 1.5), vel(3, 0), 'b');
    expect(ofType(run(world, 1), 'coin_taken')).toHaveLength(1);
  });

  it('motion depends on roundTime only', () => {
    expect(trapMotion('saw', 1.3)).toEqual(trapMotion('saw', 1.3));
    expect(trapMotion('cannon', 2.2).telegraph).toBe(0);
    expect(trapMotion('cannon', 2.55).telegraph).toBeCloseTo(0.5, 5);
    expect(Math.abs(trapMotion('saw', 0.714).offset)).toBeCloseTo(TRAPS.saw.travel, 2);
  });
});

describe('shots', () => {
  it('a ball kept moving in a fan stream may shoot after 6 s, not earlier', async () => {
    const world = await createWorld('meadow', [trap('fan', -10, 1)]);
    world.addBall('a', at(-8, 1.5));
    expect(world.shoot('a', { x: 1, z: 0 }, 2)).toBe(true);
    let first = 0;
    run(world, 7, () => {
      // Something keeps throwing the ball back into the wind.
      if (ballOf(world).position.x > -6) world.setBallState('a', { position: at(-8, 1.5), velocity: vel(1, 0) });
      if (world.canShoot('a')) first ||= world.roundTime;
      return first > 0;
    });
    expect(first).toBeGreaterThanOrEqual(SHOT.forceTime - 0.02);
    expect(first).toBeLessThan(SHOT.forceTime + 0.1);
    expect(world.shoot('a', { x: 1, z: 0 }, 5)).toBe(true);
  });

  it('is refused while the ball rolls, hop works once per stroke and rises 0.37 m', async () => {
    const world = await createWorld();
    world.addBall('a', at(-10, 1));
    expect(world.hop('a')).toBe(false);
    world.shoot('a', { x: 1, z: 0 }, 8);
    run(world, 0.2);
    expect(world.shoot('a', { x: 1, z: 0 }, 8)).toBe(false);
    expect(world.hop('a')).toBe(true);
    let top = 0;
    run(world, 0.9, () => { top = Math.max(top, ballOf(world).position.y - R); });
    expect(top).toBeGreaterThan(0.34);
    expect(top).toBeLessThan(0.38);
    expect(world.hop('a')).toBe(false);
  });

  it('spawned balls ignore each other until they part', async () => {
    const world = await createWorld();
    world.addBall('a');
    world.addBall('b');
    const events = run(world, 2);
    expect(ofType(events, 'ball_bumped')).toHaveLength(0);
    const { tee } = COURSES.meadow;
    expect(ballOf(world).position.x).toBeCloseTo(tee.x, 3);
    expect(ballOf(world, 'b').position.x).toBeCloseTo(tee.x, 3);
    world.shoot('a', { x: 1, z: 0 }, 5);
    run(world, 3);
    expect(ballOf(world, 'b').position.x).toBeCloseTo(tee.x, 3);
    // Apart now, so they collide.
    launch(world, at(tee.x + 1.5, tee.z), vel(-4, 0));
    expect(ofType(run(world, 1), 'ball_bumped')[0]).toMatchObject({ playerId: 'b', byPlayerId: 'a' });
  });

  it('falls into the void and respawns next to an occupied safe point', async () => {
    const world = await createWorld('islands');
    world.addBall('a', at(0, 0.5));
    world.shoot('a', { x: 0, z: 1 }, 6);
    const fall = run(world, 1.6, (e) => ofType(e, 'ball_died').length > 0);
    expect(ofType(fall, 'ball_died')[0]).toMatchObject({ cause: 'void' });
    expect(ofType(fall, 'near_miss')).toHaveLength(0);
    world.addBall('b', at(0, 0.5));
    const respawn = ofType(run(world, 1.2), 'ball_respawned')[0]!;
    expect(ballOf(world).teleportSeq).toBe(1);
    const gap = Math.hypot(respawn.position.x, respawn.position.z - 0.5);
    expect(gap).toBeGreaterThan(2 * R);
    expect(gap).toBeLessThan(0.8);
  });

  it('does not replace a checkpoint on an exposed lip or above the deck', async () => {
    const world = await createWorld('islands');
    const safe = at(0, 0.5);
    world.addBall('a', safe);
    launch(world, at(0, 1.8), vel(0, 0));
    run(world, 0.5);
    expect(ballOf(world).asleep).toBe(true);
    expect(ballOf(world).lastSafePosition).toEqual(safe);
    expect(world.shoot('a', { x: 0, z: 1 }, 4)).toBe(true);
    expect(ofType(run(world, 2), 'ball_respawned')[0]?.position).toEqual(safe);
    world.addBall('a', at(0, 1, 0.5));
    expect(ballOf(world).lastSafePosition.x).toBe(COURSES.islands.tee.x);
  });

  it('never counts an exposed edge as a near miss', async () => {
    const world = await createWorld();
    launch(world, at(4, 2.85), vel(6, 0));
    const near = ofType(run(world, 1), 'near_miss');
    expect(near).toHaveLength(0);
  });

  it('does not reward a slow pass near a saw', async () => {
    const world = await createWorld('meadow', [trap('saw', -8, 1)]);
    launch(world, at(-7.3, 1.5 + 0.04 + R + 0.1), vel(2.5, 0));
    expect(ofType(run(world, 2), 'near_miss')).toHaveLength(0);
  });

  it('reports a near miss with the saw only once', async () => {
    const world = await createWorld('meadow', [trap('saw', -8, 1)]);
    launch(world, at(-9, 1.5 + 0.04 + R + 0.1), vel(4, 0));
    const events = run(world, 2);
    expect(ofType(events, 'ball_died')).toHaveLength(0);
    expect(ofType(events, 'near_miss').map((e) => e.cause)).toEqual(['saw']);
  });
});

describe('aim preview', () => {
  const cases: { name: string; course: CourseId; traps: TrapState[]; from: Vec3; dir: Vec2; speed: number }[] = [
    { name: 'flat', course: 'meadow', traps: [], from: at(-10.5, 2.5), dir: { x: 1, z: 0.1 }, speed: 7 },
    { name: 'short bank shot', course: 'meadow', traps: [], from: at(-8, 2.5), dir: { x: -0.4, z: 1 }, speed: 10 },
    { name: 'long bank shot', course: 'meadow', traps: [], from: at(-10.5, 0), dir: { x: 1, z: -1 }, speed: 12 },
    { name: 'slope', course: 'bastion', traps: [], from: at(-7.5, -7.5, 1.6), dir: { x: 0, z: 1 }, speed: 6 },
    { name: 'glue', course: 'meadow', traps: [trap('glue', -8, 2)], from: at(-10.5, 2.5), dir: { x: 1, z: 0 }, speed: 8 },
    { name: 'boost', course: 'meadow', traps: [trap('boost', -9, 0)], from: at(-10.5, 0.5), dir: { x: 1, z: 0 }, speed: 4 },
  ];
  for (const { name, course, traps, from, dir, speed } of cases) {
    it(`${name}: predicts the stop`, async () => {
      const world = await createWorld(course, traps);
      world.addBall('a', from);
      const preview = world.raycastAimPreview(from, dir, speed, SHOT.previewBounces);
      expect(world.getBall('a')!.position).toEqual(from);
      world.shoot('a', dir, speed);
      const events = run(world, 12, (e) => ofType(e, 'ball_stopped').length > 0);
      expect(ofType(events, 'ball_stopped')).toHaveLength(1);
      const stop = ballOf(world).position;
      const error = Math.hypot(stop.x - preview.estimatedStop.x, stop.z - preview.estimatedStop.z);
      const path = Math.hypot(stop.x - from.x, stop.z - from.z);
      console.log(`AIM ${name}: error ${error.toFixed(2)} m, displacement ${path.toFixed(2)} m`);
      expect(error).toBeLessThan(0.6);
      expect(preview.endsInVoid).toBe(false);
      expect(preview.hitsHazard).toBe(false);
    });
  }

  it('flags the void and hazards', async () => {
    const world = await createWorld('islands', [trap('saw', -8, 0)]);
    expect(world.raycastAimPreview(at(0, 0.5), { x: 0, z: 1 }, 6, 2).endsInVoid).toBe(true);
    const saw = world.raycastAimPreview(at(-10, 0.5), { x: 1, z: 0 }, 6, 2);
    expect(saw.hitsHazard).toBe(true);
  });

  it('100 previews are cheap and leave the simulation untouched', async () => {
    const traps = [trap('fan', -9, 1), trap('blackhole', -5, 3), trap('bumper', -7, 0), trap('ramp', 4, -2), trap('ice', 7, 0)];
    const world = await createWorld('meadow', traps);
    const twin = await createWorld('meadow', traps);
    for (const w of [world, twin]) {
      w.addBall('a');
      w.shoot('a', { x: 1, z: -0.2 }, 9);
    }
    const started = performance.now();
    for (let i = 0; i < 100; i++) {
      const angle = (i / 100) * Math.PI * 2;
      world.raycastAimPreview(at(-10.5, 2.5), { x: Math.cos(angle), z: Math.sin(angle) }, 3 + (i % 4) * 3.5, 2);
    }
    const elapsed = performance.now() - started;
    console.log(`PREVIEW 100 calls: ${elapsed.toFixed(1)} ms`);
    expect(elapsed).toBeLessThan(250);
    run(world, 2);
    run(twin, 2);
    expect(ballOf(world).position).toEqual(ballOf(twin).position);
  });
});

describe('time', () => {
  it('update clamps long frames, keeps the remainder and interpolates', async () => {
    const world = await createWorld();
    launch(world, at(-10, 1), vel(6, 0));
    world.update(1);
    expect(world.roundTime).toBeCloseTo(PHYSICS.maxFrameDelta, 6);
    const x0 = ballOf(world).position.x;
    world.update(PHYSICS.step / 2);
    const x1 = ballOf(world).position.x;
    expect(world.roundTime).toBeCloseTo(PHYSICS.maxFrameDelta, 6);
    expect(x1).toBeGreaterThan(x0);
  });
});

describe('built-in obstacles and micro-hop', () => {
  for (const course of Object.values(COURSES)) {
    if (course.id === 'coliseum') continue;
    it(course.id + ' has tall rails and permanent deflectors in the preview and simulation', async () => {
      const gates = course.walls.filter(w => w.thickness === 0.4);
      expect(gates.length).toBeGreaterThanOrEqual(2);
      expect(gates.length).toBeLessThanOrEqual(3);
      expect(course.walls.every(w => w.height >= 0.55)).toBe(true);
      const w = gates[0];
      const yaw = Math.atan2(w.to.z-w.from.z, w.to.x-w.from.x);
      const dir = { x: -Math.sin(yaw), z: Math.cos(yaw) };
      const start = at((w.from.x + w.to.x)/2 - dir.x, (w.from.z + w.to.z)/2 - dir.z, w.y);
      const world = await createWorld(course.id);
      world.addBall('a', start);
      const stop = world.raycastAimPreview(start, dir, 3, 2).estimatedStop;
      expect((stop.x-start.x)*dir.x+(stop.z-start.z)*dir.z).toBeLessThan(0.7);
      world.shoot('a',dir,3);
      expect(ofType(run(world, 1), 'wall_hit').length).toBeGreaterThan(0);
    });
  }

  it('can roll up each arena ramp and cross onto the elevated podium', async () => {
    const world = await createWorld('coliseum');
    expect(COURSES.coliseum.walls.every(w => w.height >= 0.55)).toBe(true);
    for (const [x, z] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      launch(world, at(6*x, 6*z), vel(-9*x, -9*z));
      run(world, 1.5, () => {
        const p = ballOf(world).position;
        return p.x*x + p.z*z < 1;
      });
      const p = ballOf(world).position;
      expect(p.x*x + p.z*z).toBeLessThan(1);
      expect(p.y).toBeCloseTo(R + 0.7, 1);
    }
  });

  it('rejects checkpoints too close to fractional bridge lips and diagonal arena edges', async () => {
    const arena = await createWorld('coliseum');
    arena.addBall('a', at(6.8, 6.8));
    expect(ballOf(arena).lastSafePosition.x).toBe(COURSES.coliseum.tee.x);
    const fork = await createWorld('fork');
    fork.addBall('a', at(0, 3.8));
    expect(ballOf(fork).lastSafePosition.x).toBe(COURSES.fork.tee.x);
    fork.addBall('b', at(0, 3.7));
    expect(ballOf(fork, 'b').lastSafePosition.x).toBe(0);
  });

  it('clears a low moving saw when timed at the apex', async () => {
    const world=await createWorld('meadow',[trap('saw',-8,1)]);
    world.addBall('a',at(-6.75,-0.5));
    world.shoot('a',{x:0,z:1},9.5);
    expect(world.hop('a')).toBe(true);
    expect(ballOf(world).velocity.y).toBe(3.5);
    expect(ofType(run(world,0.42),'ball_died')).toHaveLength(0);
    expect(ballOf(world).position.z).toBeGreaterThan(2);
  });

  it('cannot hop over an outer rail at full power', async () => {
    const world=await createWorld();
    world.addBall('a',at(-9,0));
    world.shoot('a',{x:-1,z:0},14);
    world.hop('a');
    const events=run(world,0.65);
    expect(ofType(events,'wall_hit')).toHaveLength(1);
    expect(ballOf(world).position.x).toBeGreaterThan(-11.8);
  });
});

describe('new contraptions and modifiers', () => {
  it('launches a rolling ball from a spring along the rotated arrow', async () => {
    const world = await createWorld('meadow', [trap('spring_pad', -8, 1, 6)]);
    launch(world, at(-8.5, 1.5), vel(3, 0));
    const events = run(world, 1, e => ofType(e, 'trap_touched').length > 0);
    expect(ofType(events, 'trap_touched')[0]).toMatchObject({ trapId: 'spring_pad', ownerId: 'owner' });
    expect(ballOf(world).velocity.y).toBeGreaterThan(8);
    expect(ballOf(world).velocity.z).toBeCloseTo(2, 1);
    let maxY = 0;
    run(world, 1, () => { maxY = Math.max(maxY, ballOf(world).position.y - R); });
    expect(maxY).toBeCloseTo(2, 1);
  });

  for (const turbo of [false, true]) {
    it('kinematic piston hits once during punch, turbo=' + turbo, async () => {
      const world = await createWorld('meadow', [trap('piston', -9, 0)]);
      world.setTurbo(turbo);
      world.addBall('a', at(-7, 0.5));
      const events = run(world, 0.55);
      const touches = ofType(events, 'trap_touched');
      expect(touches).toHaveLength(1);
      expect(touches[0]).toMatchObject({ trapId: 'piston', ownerId: 'owner' });
      expect(touches[0].time).toBeGreaterThan(0.45);
      expect(ballOf(world).velocity.x).toBeCloseTo(12 * (turbo ? 1.35 : 1), 0);
      expect(ofType(run(world, 1), 'trap_touched')).toHaveLength(0);
    });
  }

  it('only extended spikes kill, and the checkpoint stays outside the grate', async () => {
    const world = await createWorld('meadow', [trap('spike_trap', -8, 1)]);
    world.addBall('a', at(-7.5, 1.5));
    expect(ofType(run(world, 2.08), 'ball_died')).toHaveLength(0);
    const events = run(world, 0.05);
    expect(events[0]).toMatchObject({ type: 'trap_touched', trapId: 'spike_trap', ownerId: 'owner' });
    expect(events[1]).toMatchObject({ type: 'ball_died', cause: 'spike_trap' });
    expect(ballOf(world).lastSafePosition.x).toBe(COURSES.meadow.tee.x);
  });

  it('a correctly timed hop clears extended spikes', async () => {
    const world = await createWorld('meadow', [trap('spike_trap', -8, 1)]);
    world.setRoundTime(2.15);
    world.addBall('a', at(-9.5, 1.5));
    world.shoot('a', { x: 1, z: 0 }, 10);
    expect(world.hop('a')).toBe(true);
    expect(ofType(run(world, 0.4), 'ball_died')).toHaveLength(0);
    expect(ballOf(world).position.x).toBeGreaterThan(-6);
  });

  it('honours disabled ball collisions and hop after the ghost grace time', async () => {
    const world = await createWorld();
    world.setBallCollisions(false);
    world.setHopEnabled(false);
    world.addBall('a', at(-8, 0.5));
    world.addBall('b', at(-6, 0.5));
    run(world, 1.6);
    world.shoot('a', { x: 1, z: 0 }, 8);
    expect(world.hop('a')).toBe(false);
    expect(ofType(run(world, 1), 'ball_bumped')).toHaveLength(0);
    expect(ballOf(world, 'b').position.x).toBeCloseTo(-6);
    expect(ballOf(world).position.x).toBeGreaterThan(-6);
  });
});
