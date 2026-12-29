import {structureHeight} from '../core/BuildGrid';
/** Rapier-backed simulation of one course. Fixed step, deterministic for equal inputs, no rendering. */
import RAPIER from '@dimforge/rapier3d-compat';
import { BALL, CUP, HOP, MATERIALS, NEAR_MISS, PHYSICS, SHOT, TIMERS, TRAPS } from '../constants';
import { clamp, yawOf } from '../core/shared';
import type {
  AimPreview, BallCorrection, BallMode, BallState, CourseDefinition, DeathCause, IPhysicsWorld, PhysicsEvent,
  PhysicsTuning, PlayerId, PuckState, Quat, SurfaceType, TrapMotion, TrapState, Vec2, Vec3,
} from '../types';
import {
  blackHoleDistance, blackHolePull, boostVelocity, bumperVelocity, fromTrapSpace, inFanStream, inFlatZone, portalPartner, sawGap,
  inSawReach, pistonVelocity, spikeGap, springVelocity, touchesCoin, touchesPortal, type TrapFrame,
} from '../traps/effects';
import { cannonShotCount, pistonPunching, trapMotion } from '../traps/motion';
import { bouncePuck, PuckPool } from '../traps/pucks';
import { portalExit, previewShot } from './aimPreview';
import {
  ballDesc, cupFloorDesc, cupRimDescs, GROUPS, groundDesc, platformDesc, trapSolidDescs, wallDesc, windmillBladeDescs, windmillRotation, yawQuat,
} from './colliders';
import { obstacleContact, Terrain, type Obstacle } from './Terrain';

function platformPosition(trap:TrapFrame,time:number){
  return fromTrapSpace(trap,{x:trapMotion('moving_platform',time).offset,y:0,z:0});
}

const SUB_DT = PHYSICS.step / PHYSICS.substeps;
const R = BALL.radius;
/** How often a lasting contact (fan, black hole, glue, windmill) repeats `trap_touched`. */
const TOUCH_REFRESH = 0.25;
const BUMPER_COOLDOWN = 0.12;
const PUCK_COOLDOWN = 0.4;
const WALL_HIT_MIN_SPEED = 0.5;
const LAND_MIN_SPEED = 1;
/** Steeper ground than this beats the rolling resistance, so a ball cannot rest there. */
const FLAT_NORMAL_Y = 0.9985;
/** A ball this slow for this long is stuck, even on ice, a slope or in front of a fan: let it rest. */
const STUCK_SPEED = 0.05;
const STUCK_TIME = 1;
type NearMissCause = Extract<PhysicsEvent, { type: 'near_miss' }>['cause'];

type ColliderInfo =
  | { kind: 'ground' }
  | { kind: 'obstacle'; obstacle: Obstacle }
  | { kind: 'windmill'; trap: TrapFrame }
  | { kind: 'saw'; trap: TrapFrame }
  | { kind: 'ball'; ball: Ball };

interface Ball {
  id: PlayerId;
  teleportSeq: number;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  mode: BallMode;
  p: Vec3;
  v: Vec3;
  w: Vec3;
  q: Quat;
  prevP: Vec3;
  prevQ: Quat;
  /** Velocity right before the last substep, for impact speeds. */
  before: Vec3;
  deckVelocity?: Vec3;
  grounded: boolean;
  normal: Vec3;
  overlay: 'ice' | 'glue' | null;
  /** Inside a fan stream or the reach of a black hole. */
  pushed: boolean;
  asleep: boolean;
  sleepTimer: number;
  stuckTimer: number;
  slowTimer: number;
  sinceStroke: number;
  hopAvailable: boolean;
  ghost: boolean;
  ghostTimer: number;
  spawn: Vec3;
  safe: Vec3;
  respawnTimer: number;
  portalTimer: number;
  airTime: number;
  fallSpeed: number;
  /** A wall impact whose rebound has not been seen yet. */
  impact: { nx: number; nz: number; speed: number; ttl: number } | null;
  /** Last `trap_touched` (or kick) per trap uid, on the internal clock. */
  touched: Map<string, number>;
  nearPending: Map<string, { cause: NearMissCause; position: Vec3; timer: number }>;
  /** Hazards already counted since the last stroke. */
  nearDone: Set<string>;
}

interface Coin { trap: TrapFrame; carrier: PlayerId | null }
interface MovingTrap { trap: TrapFrame; body: RAPIER.RigidBody }

function bladePosition(trap: TrapFrame, time: number): Vec3 {
  return fromTrapSpace(trap, { x: trapMotion('saw', time).offset, y: TRAPS.saw.bladeCenterY, z: 0 });
}

function glovePosition(trap: TrapFrame, time: number): Vec3 {
  const { gloveCenter } = TRAPS.piston;
  return fromTrapSpace(trap, { ...gloveCenter, x: gloveCenter.x + trapMotion('piston', time).offset });
}

const zero = (): Vec3 => ({ x: 0, y: 0, z: 0 });
const lengthOf = (v: Vec3): number => Math.hypot(v.x, v.y, v.z);
const copy = (v: Vec3): Vec3 => ({ x: v.x, y: v.y, z: v.z });
const copyQuat = (q: Quat): Quat => ({ x: q.x, y: q.y, z: q.z, w: q.w });
const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => ({
  x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t,
});

function nlerp(a: Quat, b: Quat, t: number): Quat {
  const s = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w < 0 ? -t : t;
  const x = a.x * (1 - t) + b.x * s;
  const y = a.y * (1 - t) + b.y * s;
  const z = a.z * (1 - t) + b.z * s;
  const w = a.w * (1 - t) + b.w * s;
  const k = 1 / Math.max(1e-9, Math.hypot(x, y, z, w));
  return { x: x * k, y: y * k, z: z * k, w: w * k };
}

/** Reduces the length of a vector by `amount`, not below zero. */
function shorten(v: Vec3, amount: number): Vec3 {
  const length = lengthOf(v);
  if (length <= amount) return zero();
  const k = 1 - amount / length;
  return { x: v.x * k, y: v.y * k, z: v.z * k };
}

let rapierReady: Promise<void> | null = null;

export class PhysicsWorld implements IPhysicsWorld {
  static async create(): Promise<PhysicsWorld> {
    rapierReady ??= RAPIER.init();
    await rapierReady;
    return new PhysicsWorld();
  }

  private world: RAPIER.World | null = null;
  private queue: RAPIER.EventQueue | null = null;
  private terrain: Terrain | null = null;
  private time = 0;
  /** Never jumps, unlike roundTime which the network may rewrite. Drives every cooldown. */
  private clock = 0;
  private accumulator = 0;
  private alpha = 1;
  private hopEnabled = true;
  private collideBalls = true;
  private forceMultiplier = 1;
  private readonly balls = new Map<PlayerId, Ball>();
  private readonly infos = new Map<number, ColliderInfo>();
  private trapColliders: RAPIER.Collider[] = [];
  private windmills: MovingTrap[] = [];
  private saws: MovingTrap[] = [];
  private platforms: MovingTrap[] = [];
  private pistons: MovingTrap[] = [];
  private coins: Coin[] = [];
  private readonly pucks = new PuckPool();
  private events: PhysicsEvent[] = [];
  private readonly tuning: PhysicsTuning = {
    maxShotSpeed: SHOT.maxSpeed,
    linearDamping: BALL.linearDamping,
    angularDamping: BALL.angularDamping,
    rollingResistance: BALL.rollingResistance,
  };

  private constructor() {}

  get roundTime(): number { return this.time; }
  get course(): CourseDefinition | null { return this.terrain?.course ?? null; }

  // -------------------------------------------------------------- setup

  loadCourse(course: CourseDefinition): void {
    this.dispose();
    const world = new RAPIER.World({ x: 0, y: PHYSICS.gravity, z: 0 });
    world.timestep = SUB_DT;
    this.world = world;
    this.queue = new RAPIER.EventQueue(true);
    this.terrain = new Terrain(course, []);
    this.infos.set(world.createCollider(groundDesc(course)).handle, { kind: 'ground' });
    for (const desc of cupRimDescs(course.cup)) {
      this.infos.set(world.createCollider(desc).handle, { kind: 'ground' });
    }
    this.infos.set(world.createCollider(cupFloorDesc(course.cup)).handle, { kind: 'ground' });
    for (const wall of this.terrain.walls) {
      this.infos.set(world.createCollider(wallDesc(wall)).handle, { kind: 'obstacle', obstacle: wall });
    }
    this.resetRound();
  }

  setTraps(traps: readonly TrapState[]): void {
    const { world, terrain: old } = this.loaded();
    for (const collider of this.trapColliders) {
      this.infos.delete(collider.handle);
      world.removeCollider(collider, false);
    }
    for (const mill of [...this.windmills, ...this.saws, ...this.pistons, ...this.platforms]) {
      for (let i = 0; i < mill.body.numColliders(); i++) this.infos.delete(mill.body.collider(i).handle);
      world.removeRigidBody(mill.body);
    }
    this.trapColliders = [];
    this.windmills = [];
    this.saws = [];
    this.platforms = [];
    this.pistons = [];
    const terrain = new Terrain(old.course, traps);
    this.terrain = terrain;
    terrain.time=this.time;
    for (const trap of terrain.traps) {
      if(trap.state.trapId==='moving_platform'){
        const p=platformPosition(trap,this.time);
        const body=world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased()
          .setTranslation(p.x,p.y,p.z).setRotation(yawQuat(yawOf(trap.state.rot))));
        this.infos.set(world.createCollider(platformDesc(),body).handle,{kind:'ground'});
        this.platforms.push({body,trap});
        continue;
      }
      if (trap.state.trapId === 'piston') {
        const p = glovePosition(trap, this.time);
        const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased()
          .setTranslation(p.x, p.y, p.z).setRotation(yawQuat(yawOf(trap.state.rot))));
        const { hx, hy, hz } = TRAPS.piston;
        // A sensor with a bounded kick avoids crushing balls between a moving glove and a wall.
        world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setSensor(true).setCollisionGroups(GROUPS.static), body);
        this.pistons.push({ body, trap });
      }
      if (trap.state.trapId === 'saw') {
        const p = bladePosition(trap, this.time);
        const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased()
          .setTranslation(p.x, p.y, p.z).setRotation(yawQuat(yawOf(trap.state.rot))));
        const sensor = RAPIER.ColliderDesc.cylinder(TRAPS.saw.bladeThickness / 2, TRAPS.saw.bladeRadius)
          .setRotation({ x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 })
          .setSensor(true).setCollisionGroups(GROUPS.static);
        this.infos.set(world.createCollider(sensor, body).handle, { kind: 'saw', trap });
        this.saws.push({ body, trap });
        continue;
      }
      if (trap.state.trapId === 'windmill') {
        this.windmills.push(this.createWindmill(world, trap));
        continue;
      }
      const obstacle = terrain.obstacles.find((o) => o.trap === trap);
      for (const desc of trapSolidDescs(trap)) {
        const collider = world.createCollider(desc);
        this.trapColliders.push(collider);
        this.infos.set(collider.handle, obstacle ? { kind: 'obstacle', obstacle } : { kind: 'ground' });
      }
    }
    const carriers = new Map(this.coins.map((c) => [c.trap.state.uid, c.carrier]));
    this.coins = terrain.traps
      .filter((t) => t.state.trapId === 'gold_coin')
      .map((trap) => ({ trap, carrier: carriers.get(trap.state.uid) ?? null }));
  }

  private createWindmill(world: RAPIER.World, trap: TrapFrame): MovingTrap {
    const { position } = trap.state;
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(position.x, position.y, position.z)
      .setRotation(windmillRotation(trap.state, trapMotion('windmill', this.time).angle)));
    for (const desc of windmillBladeDescs()) {
      this.infos.set(world.createCollider(desc, body).handle, { kind: 'windmill', trap });
    }
    return { trap, body };
  }

  resetRound(): void {
    for (const id of [...this.balls.keys()]) this.removeBall(id);
    for (const coin of this.coins) coin.carrier = null;
    this.pucks.clear();
    this.events = [];
    this.clock = 0;
    this.accumulator = 0;
    this.alpha = 1;
    this.setRoundTime(0);
  }

  addBall(playerId: PlayerId, position?: Vec3): void {
    const { world, terrain } = this.loaded();
    this.removeBall(playerId);
    const { tee } = terrain.course;
    const spawn = position ? copy(position) : { x: tee.x, y: tee.y + R, z: tee.z };
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(spawn.x, spawn.y, spawn.z)
      .setCcdEnabled(true)
      .setCanSleep(false));
    const collider = world.createCollider(ballDesc(), body);
    collider.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
    const identity: Quat = { x: 0, y: 0, z: 0, w: 1 };
    const ball: Ball = {
      id: playerId, teleportSeq: 0, body, collider, mode: 'active',
      p: copy(spawn), v: zero(), w: zero(), q: identity, prevP: copy(spawn), prevQ: identity, before: zero(),
      grounded: false, normal: { x: 0, y: 1, z: 0 }, overlay: null, pushed: false,
      asleep: false, sleepTimer: 0, stuckTimer: 0, slowTimer: 0, sinceStroke: 0, hopAvailable: true,
      ghost: true, ghostTimer: TIMERS.spawnGhostTime, spawn: copy(spawn), safe: { ...tee, y: tee.y + R },
      respawnTimer: 0, portalTimer: 0, airTime: 0, fallSpeed: 0, impact: null,
      touched: new Map(), nearPending: new Map(), nearDone: new Set(),
    };
    this.balls.set(playerId, ball);
    this.infos.set(collider.handle, { kind: 'ball', ball });
    this.placeBall(ball, spawn, TIMERS.spawnGhostTime);
    this.rememberSafePosition(ball);
  }

  removeBall(playerId: PlayerId): void {
    const ball = this.balls.get(playerId);
    if (!ball || !this.world) return;
    // A banked coin remains claimed for this round after the scorer despawns.
    if (ball.mode !== 'finished') this.dropCoin(ball);
    this.infos.delete(ball.collider.handle);
    this.world.removeRigidBody(ball.body);
    this.balls.delete(playerId);
  }

  /** Teleport to rest. The ball stays a ghost for `ghostTime` and until it overlaps nobody. */
  private placeBall(ball: Ball, position: Vec3, ghostTime: number): void {
    const { terrain } = this.loaded();
    ball.mode = 'active';
    ball.body.setEnabled(true);
    ball.p = copy(position);
    ball.prevP = copy(position);
    ball.prevQ = ball.q;
    ball.v = zero();
    ball.w = zero();
    ball.deckVelocity=undefined;
    ball.spawn = copy(position);
    ball.body.setTranslation(position, true);
    const height = terrain.groundHeight(position.x,position.z,this.time,position.y);
    ball.grounded = height !== null && Math.abs(position.y - R - height) < BALL.groundProbe;
    ball.normal = { x: 0, y: 1, z: 0 };
    ball.asleep = ball.grounded;
    ball.sleepTimer = 0;
    ball.stuckTimer = 0;
    ball.slowTimer = 0;
    ball.sinceStroke = 0;
    ball.airTime = 0;
    ball.fallSpeed = 0;
    ball.impact = null;
    ball.nearPending.clear();
    this.makeGhost(ball, ghostTime);
  }

  private makeGhost(ball: Ball, time: number): void {
    ball.ghost = true;
    ball.ghostTimer = time;
    ball.spawn = copy(ball.p);
    ball.collider.setCollisionGroups(GROUPS.ghost);
  }

  // -------------------------------------------------------------- stepping

  update(frameDelta: number): PhysicsEvent[] {
    if (!this.world) return [];
    this.accumulator += clamp(frameDelta, 0, PHYSICS.maxFrameDelta);
    while (this.accumulator >= PHYSICS.step - 1e-9) {
      this.accumulator = Math.max(0, this.accumulator - PHYSICS.step);
      this.simulateStep();
    }
    this.alpha = this.accumulator / PHYSICS.step;
    return this.takeEvents();
  }

  stepFixed(): PhysicsEvent[] {
    if (!this.world) return [];
    this.simulateStep();
    this.alpha = 1;
    return this.takeEvents();
  }

  private takeEvents(): PhysicsEvent[] {
    const events = this.events;
    this.events = [];
    return events;
  }

  private simulateStep(): void {
    for (const ball of this.balls.values()) {
      ball.prevP = copy(ball.p);
      ball.prevQ = ball.q;
    }
    this.pucks.snapshotPrevious();
    for (let i = 0; i < PHYSICS.substeps; i++) this.simulateSubstep();
    for (const ball of this.balls.values()) {
      if (ball.mode === 'active') this.updateRest(ball);
      else if (ball.mode === 'dead') this.updateRespawn(ball);
    }
  }

  private simulateSubstep(): void {
    const { world, queue, terrain } = this.loaded();
    const shotsBefore = cannonShotCount(this.time);
    this.time += SUB_DT;
    this.clock += SUB_DT;
    terrain.time=this.time;

    for (const ball of this.balls.values()) if (ball.mode === 'active') this.applyForces(ball, terrain);
    for (const { trap, body } of this.windmills) {
      body.setNextKinematicRotation(windmillRotation(trap.state, trapMotion('windmill', this.time).angle));
    }
    for (const { trap, body } of this.saws) body.setNextKinematicTranslation(bladePosition(trap, this.time));
    for (const { trap, body } of this.pistons) body.setNextKinematicTranslation(glovePosition(trap, this.time));
    for(const {body,trap} of this.platforms)body.setNextKinematicTranslation(platformPosition(trap,this.time));
    world.step(queue);

    for (const ball of this.balls.values()) if (ball.mode === 'active') this.readBody(ball, world);
    queue.drainCollisionEvents((a, b, started) => {
      if (started) this.onContact(a, b);
    });
    this.updatePucks(terrain, cannonShotCount(this.time) > shotsBefore);
    if (this.pistons.length && pistonPunching(this.time)) {
      for (const { trap, body } of this.pistons) {
        world.intersectionPairsWith(body.collider(0), collider => {
          const info = this.infos.get(collider.handle);
          if (info?.kind !== 'ball' || info.ball.mode !== 'active') return;
          const { ball } = info;
          if (!this.touch(ball, trap, TRAPS.piston.extendTime + SUB_DT)) return;
          ball.v = pistonVelocity(trap, ball.v, this.forceMultiplier);
          ball.asleep = false;
          this.matchSpin(ball);
        });
      }
    }
    for (const ball of this.balls.values()) {
      if (ball.mode === 'active') this.interact(ball, terrain);
    }
    this.updateGhosts();
  }

  /** Damping, rolling resistance, wind, gravity wells. Writes the velocities into Rapier once. */
  private applyForces(ball: Ball, terrain: Terrain): void {
    const overlay = terrain.overlayAt(ball.p);
    if (overlay !== ball.overlay) {
      ball.overlay = overlay;
      ball.collider.setFriction(overlay === 'ice' ? MATERIALS.ice.friction : BALL.friction);
      ball.collider.setRestitution(overlay === 'glue' ? MATERIALS.glue.restitution : BALL.restitution);
    }
    // In the air nothing slows the ball down: a hop reaches 0.82 m.
    let linear = 0;
    let angular = 0;
    if (ball.grounded && overlay === 'ice') {
      linear = MATERIALS.ice.linearDamping;
      angular = MATERIALS.ice.linearDamping;
    } else if (ball.grounded) {
      const factor = overlay === 'glue' ? MATERIALS.glue.dampingMultiplier : 1;
      linear = this.tuning.linearDamping * factor;
      angular = this.tuning.angularDamping * factor;
      ball.v = shorten(ball.v, this.tuning.rollingResistance * SUB_DT);
      ball.w = shorten(ball.w, (this.tuning.rollingResistance / R) * SUB_DT);
    }
    ball.body.setLinearDamping(linear);
    ball.body.setAngularDamping(angular);

    ball.pushed = false;
    for (const trap of terrain.traps) {
      const { trapId } = trap.state;
      if (trapId === 'fan') {
        if (!inFanStream(trap, ball.p)) continue;
        ball.v.x += trap.forward.x * TRAPS.fan.acceleration * this.forceMultiplier * SUB_DT;
        ball.v.z += trap.forward.z * TRAPS.fan.acceleration * this.forceMultiplier * SUB_DT;
      } else if (trapId === 'blackhole') {
        const pull = blackHolePull(trap, ball.p, terrain.course.cup);
        if (!pull) continue;
        ball.v.x += pull.x * SUB_DT;
        ball.v.y += pull.y * SUB_DT;
        ball.v.z += pull.z * SUB_DT;
      } else {
        continue;
      }
      ball.pushed = true;
      this.touch(ball, trap, TOUCH_REFRESH);
    }

    if (ball.asleep) {
      if (this.restSpeed(ball) >= BALL.sleepSpeed) {
        ball.asleep = false;
      } else if (!ball.pushed) {
        // Wind and gravity wells must be able to build up speed; a ball pinned to a wall stays slow by itself.
        ball.v = zero();
        ball.w = zero();
      }
    }
    // A resting ball rides with the high-grip belt. Moving balls still roll and
    // collide normally, including the instant they leave the leading edge.
    ball.deckVelocity=undefined;
    if(ball.grounded && !ball.pushed)for(const {trap,body} of this.platforms){
      const h=structureHeight(trap.state,ball.p.x,ball.p.z,this.time-SUB_DT);
      if(h===null||Math.abs(ball.p.y-R-h)>BALL.groundProbe)continue;
      const next=platformPosition(trap,this.time), prev=body.translation();
      const vx=(next.x-prev.x)/SUB_DT,vz=(next.z-prev.z)/SUB_DT;
      const old=body.linvel();
      if(ball.asleep || (ball.sinceStroke>.15 && Math.hypot(ball.v.x-old.x,ball.v.z-old.z)<.25)){
        ball.deckVelocity={x:vx,y:0,z:vz};
        ball.v.x=vx; ball.v.z=vz; ball.w=zero();
        break;
      }
    }
    ball.before = copy(ball.v);
    ball.body.setLinvel(ball.v, true);
    ball.body.setAngvel(ball.w, true);
  }

  private readBody(ball: Ball, world: RAPIER.World): void {
    ball.p = copy(ball.body.translation());
    ball.v = copy(ball.body.linvel());
    ball.w = copy(ball.body.angvel());
    ball.q = copyQuat(ball.body.rotation());
    this.limitBallImpulse(ball, world);
    if (ball.asleep && this.restSpeed(ball) >= BALL.sleepSpeed) ball.asleep = false;
    const wasGrounded = ball.grounded;
    const hit = world.castRayAndGetNormal(
      new RAPIER.Ray(ball.p, { x: 0, y: -1, z: 0 }), R / 0.9 + BALL.groundProbe, true,
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, GROUPS.groundProbe,
    );
    // On a slope the vertical distance to the ground is longer than the radius.
    ball.grounded = hit !== null && hit.normal.y > 0.5 && hit.timeOfImpact <= R / hit.normal.y + BALL.groundProbe;
    if (ball.grounded) ball.normal = copy(hit!.normal);
    if (!ball.grounded) {
      ball.airTime += SUB_DT;
      ball.fallSpeed = Math.max(0, -ball.v.y);
    } else if (!wasGrounded) {
      const speed = Math.max(ball.fallSpeed, -ball.before.y);
      if (ball.airTime > 0.05 && speed > LAND_MIN_SPEED) {
        this.events.push({ type: 'land', time: this.time, playerId: ball.id, speed, position: copy(ball.p) });
      }
      ball.airTime = 0;
      ball.fallSpeed = 0;
    }
    if (ball.impact) this.settleImpact(ball, ball.impact);
  }

  /** Limit the solver's actual impulse, including the frame after a CCD contact starts. */
  private limitBallImpulse(ball: Ball, world: RAPIER.World): void {
    if (ball.ghost) return;
    const { before, v } = ball;
    const delta = Math.hypot(v.x - before.x, v.y - before.y, v.z - before.z);
    const maxY = Math.max(before.y, BALL.maxContactLift);
    if (delta <= BALL.maxContactDelta && v.y <= maxY) return;
    let bumped = false;
    world.contactPairsWith(ball.collider, other => {
      if (this.infos.get(other.handle)?.kind === 'ball') bumped = true;
    });
    if (!bumped) return;
    ball.v = lerp(before, v, Math.min(1, BALL.maxContactDelta / delta));
    ball.v.y = Math.min(maxY, ball.v.y);
    this.matchSpin(ball);
    ball.body.setLinvel(ball.v, true);
    ball.body.setAngvel(ball.w, true);
  }

  /**
   * After a wall hit the ball still spins forward; left alone, that spin eats the rebound and climbs the wall.
   * Match the spin to the new direction once the solver has turned the ball around.
   */
  private settleImpact(ball: Ball, impact: NonNullable<Ball['impact']>): void {
    const outward = ball.v.x * impact.nx + ball.v.z * impact.nz;
    if (outward > impact.speed * 0.25) {
      if (ball.grounded) {
        const lift = ball.v.x * ball.normal.x + ball.v.y * ball.normal.y + ball.v.z * ball.normal.z;
        if (lift > 0) {
          ball.v = {
            x: ball.v.x - ball.normal.x * lift, y: ball.v.y - ball.normal.y * lift, z: ball.v.z - ball.normal.z * lift,
          };
        }
      }
      this.matchSpin(ball);
      ball.impact = null;
    } else if (--impact.ttl <= 0) {
      ball.impact = null;
    }
  }

  /** Spin of a ball that rolls without slipping at its current velocity. */
  private matchSpin(ball: Ball): void {
    const n = ball.normal;
    ball.w = {
      x: (n.y * ball.v.z - n.z * ball.v.y) / R,
      y: (n.z * ball.v.x - n.x * ball.v.z) / R,
      z: (n.x * ball.v.y - n.y * ball.v.x) / R,
    };
  }

  private onContact(handleA: number, handleB: number): void {
    const a = this.infos.get(handleA);
    const b = this.infos.get(handleB);
    if (!a || !b) return;
    if (a.kind === 'ball' && b.kind === 'ball') this.onBallContact(a.ball, b.ball);
    else if (a.kind === 'ball') this.onStaticContact(a.ball, b);
    else if (b.kind === 'ball') this.onStaticContact(b.ball, a);
  }

  private onBallContact(a: Ball, b: Ball): void {
    const dx = b.p.x - a.p.x;
    const dy = b.p.y - a.p.y;
    const dz = b.p.z - a.p.z;
    const d = Math.max(1e-6, Math.hypot(dx, dy, dz));
    const towardsB = (a.before.x * dx + a.before.y * dy + a.before.z * dz) / d;
    const towardsA = -(b.before.x * dx + b.before.y * dy + b.before.z * dz) / d;
    const speed = towardsA + towardsB;
    if (speed <= 0.05) return;
    const [striker, target] = towardsB >= towardsA ? [a, b] : [b, a];
    this.events.push({
      type: 'ball_bumped', time: this.time, playerId: target.id, byPlayerId: striker.id, speed,
      position: lerp(a.p, b.p, 0.5),
    });
  }

  private onStaticContact(ball: Ball, other: ColliderInfo): void {
    if (ball.mode !== 'active') return;
    if (other.kind === 'saw') {
      this.kill(ball, 'saw', other.trap);
    } else if (other.kind === 'windmill') {
      this.touch(ball, other.trap, TOUCH_REFRESH);
    } else if (other.kind === 'obstacle') {
      const c = obstacleContact(other.obstacle, ball.p.x, ball.p.z);
      const trap = other.obstacle.trap;
      if (trap?.state.trapId === 'bumper') {
        this.kickFromBumper(ball, trap, c);
        return;
      }
      const speed = -(ball.before.x * c.nx + ball.before.z * c.nz);
      if (speed < WALL_HIT_MIN_SPEED || ball.p.y - R > other.obstacle.top - 0.05) return;
      ball.impact = { nx: c.nx, nz: c.nz, speed, ttl: 4 };
      this.events.push({ type: 'wall_hit', time: this.time, playerId: ball.id, speed, position: copy(ball.p) });
      this.settleImpact(ball, ball.impact);
    }
  }

  private kickFromBumper(ball: Ball, trap: TrapFrame, normal: { nx: number; nz: number }): void {
    if (!this.touch(ball, trap, BUMPER_COOLDOWN)) return;
    ball.v = bumperVelocity({ x: normal.nx, z: normal.nz }, ball.v, this.forceMultiplier);
    if (ball.grounded) ball.v.y = Math.min(ball.v.y, 0);
    this.matchSpin(ball);
  }

  /** Emits `trap_touched` unless the same trap did so within `cooldown`. */
  private touch(ball: Ball, trap: TrapFrame, cooldown: number): boolean {
    const { uid, trapId, ownerId } = trap.state;
    if (this.clock - (ball.touched.get(uid) ?? -Infinity) < cooldown) return false;
    ball.touched.set(uid, this.clock);
    this.events.push({
      type: 'trap_touched', time: this.time, playerId: ball.id, trapUid: uid, trapId, ownerId, position: copy(ball.p),
    });
    return true;
  }

  private updatePucks(terrain: Terrain, fire: boolean): void {
    this.pucks.step(SUB_DT, terrain);
    if (fire) {
      for (const trap of terrain.traps) {
        if (trap.state.trapId !== 'cannon') continue;
        const position = this.pucks.fire(trap);
        this.events.push({ type: 'cannon_fired', time: this.time, trapUid: trap.state.uid, position });
      }
    }
    const { puckRadius, puckHeight, knockSpeed } = TRAPS.cannon;
    for (const puck of this.pucks.active()) {
      for (const ball of this.balls.values()) {
        if (!puck.alive) break;
        if (ball.mode !== 'active' || Math.abs(ball.p.y - puck.position.y) > R + puckHeight / 2) continue;
        const dx = ball.p.x - puck.position.x;
        const dz = ball.p.z - puck.position.z;
        const distance = Math.hypot(dx, dz);
        const gap = distance - puckRadius - R;
        const key = `puck:${puck.trap.state.uid}`;
        if (gap >= 0) {
          if (gap < NEAR_MISS.hazardGap) this.noteNearMiss(ball, key, 'puck');
          continue;
        }
        if (!puck.alive || !this.touch(ball, puck.trap, PUCK_COOLDOWN)) continue;
        const speed = Math.hypot(puck.velocity.x, puck.velocity.z);
        const nx = distance > 1e-6 ? dx / distance : puck.velocity.x / speed;
        const nz = distance > 1e-6 ? dz / distance : puck.velocity.z / speed;
        // Halfway between the contact normal and the flight direction.
        let kx = nx + puck.velocity.x / speed;
        let kz = nz + puck.velocity.z / speed;
        const k = Math.hypot(kx, kz);
        kx = k > 0.1 ? kx / k : nx;
        kz = k > 0.1 ? kz / k : nz;
        const along = ball.v.x * kx + ball.v.z * kz;
        const add = Math.max(knockSpeed, along) - along;
        ball.v.x += kx * add;
        ball.v.z += kz * add;
        this.matchSpin(ball);
        ball.nearPending.delete(key);
        ball.nearDone.add(key);
        bouncePuck(puck, -nx, -nz);
      }
    }
  }

  // -------------------------------------------------------------- triggers

  private interact(ball: Ball, terrain: Terrain): void {
    const { cup } = terrain.course;
    if (ball.p.y < cup.y - CUP.goalDepth && ball.p.y > cup.y - CUP.depth - R
      && Math.hypot(ball.p.x - cup.x, ball.p.z - cup.z) < CUP.radius) {
      this.finish(ball);
      return;
    }
    if (ball.p.y < PHYSICS.killY) {
      this.kill(ball, 'void');
      return;
    }
    ball.portalTimer = Math.max(0, ball.portalTimer - SUB_DT);
    for (const trap of terrain.traps) {
      switch (trap.state.trapId) {
        case 'spring_pad':
          if ((ball.grounded || (trap.state.floating && ball.v.y<=0)) && inFlatZone(trap, ball.p) && this.touch(ball, trap, TRAPS.spring_pad.cooldown)) {
            ball.v = springVelocity(trap, ball.v);
            ball.grounded = false;
            ball.asleep = false;
            this.matchSpin(ball);
          }
          break;
        case 'spike_trap': {
          if (!trapMotion('spike_trap', this.time).offset) break;
          const gap = spikeGap(trap, ball.p);
          if (gap <= 0) {
            this.kill(ball, 'spike_trap', trap);
            return;
          }
          if (gap < NEAR_MISS.hazardGap) this.noteNearMiss(ball, trap.state.uid, 'spike_trap');
          break;
        }
        case 'saw': {
          const gap = sawGap(trap, ball.p, this.time);
          if (gap <= 0) {
            this.kill(ball, 'saw', trap);
            return;
          }
          if (gap < NEAR_MISS.hazardGap) this.noteNearMiss(ball, trap.state.uid, 'saw');
          break;
        }
        case 'blackhole': {
          const distance = blackHoleDistance(trap, ball.p);
          if (distance < TRAPS.blackhole.deathRadius) {
            this.kill(ball, 'blackhole', trap);
            return;
          }
          if (distance >= NEAR_MISS.blackHoleMin && distance <= NEAR_MISS.blackHoleMax) {
            this.noteNearMiss(ball, trap.state.uid, 'blackhole');
          }
          break;
        }
        case 'boost':
          if (inFlatZone(trap, ball.p) && this.touch(ball, trap, TRAPS.boost.cooldown)) {
            ball.v = boostVelocity(trap, ball.v);
            this.matchSpin(ball);
          }
          break;
        case 'portal':
          if (ball.portalTimer <= 0 && touchesPortal(trap, ball.p)) this.teleport(ball, trap, terrain);
          break;
        case 'gold_coin':
          if (touchesCoin(trap, ball.p)) this.takeCoin(ball, trap);
          break;
        case 'bumper': {
          // Pressed against the mushroom (by a fan, by a wall): Rapier reports no new contact, so check the gap.
          const p = trap.state.position;
          const dx = ball.p.x - p.x;
          const dz = ball.p.z - p.z;
          const d = Math.hypot(dx, dz);
          if (d > 1e-6 && d < TRAPS.bumper.radius + R + 0.01 && ball.p.y - R < p.y + TRAPS.bumper.height - 0.05) {
            this.kickFromBumper(ball, trap, { nx: dx / d, nz: dz / d });
          }
          break;
        }
        default:
      }
    }
    if (ball.overlay === 'glue') {
      const glue = terrain.overlayTrapAt(ball.p);
      if (glue?.state.trapId === 'glue') this.touch(ball, glue, TOUCH_REFRESH);
    }
    this.updateNearMisses(ball, terrain);
  }

  private teleport(ball: Ball, entry: TrapFrame, terrain: Terrain): void {
    const exit = portalPartner(entry, terrain.traps);
    if (!exit) return;
    const from = copy(ball.p);
    const speed = Math.max(TRAPS.portal.minExitSpeed, Math.hypot(ball.v.x, ball.v.z));
    ball.p = portalExit(terrain, exit);
    ball.teleportSeq++;
    // No interpolation across the jump.
    ball.prevP = copy(ball.p);
    ball.v = { x: exit.forward.x * speed, y: 0, z: exit.forward.z * speed };
    ball.normal = { x: 0, y: 1, z: 0 };
    this.matchSpin(ball);
    ball.body.setTranslation(ball.p, true);
    ball.portalTimer = TRAPS.portal.cooldown;
    ball.impact = null;
    ball.asleep = false;
    this.makeGhost(ball, 0);
    this.events.push({
      type: 'portal_used', time: this.time, playerId: ball.id,
      fromUid: entry.state.uid, toUid: exit.state.uid, from, to: copy(ball.p),
    });
  }

  private takeCoin(ball: Ball, trap: TrapFrame): void {
    const coin = this.coins.find((c) => c.trap === trap);
    if (!coin || coin.carrier !== null) return;
    coin.carrier = ball.id;
    this.events.push({
      type: 'coin_taken', time: this.time, playerId: ball.id, trapUid: trap.state.uid, position: copy(ball.p),
    });
  }

  private dropCoin(ball: Ball): void {
    for (const coin of this.coins) {
      if (coin.carrier !== ball.id) continue;
      coin.carrier = null;
      this.events.push({ type: 'coin_returned', time: this.time, playerId: ball.id, trapUid: coin.trap.state.uid });
    }
  }

  private hasCoin(id: PlayerId): boolean {
    return this.coins.some((c) => c.carrier === id);
  }

  // -------------------------------------------------------------- near misses

  private noteNearMiss(ball: Ball, key: string, cause: NearMissCause): void {
    if (ball.nearDone.has(key) || lengthOf(ball.v) <= NEAR_MISS.minSpeed) return;
    ball.nearDone.add(key);
    ball.nearPending.set(key, { cause, position: copy(ball.p), timer: NEAR_MISS.surviveTime });
  }

  private updateNearMisses(ball: Ball, terrain: Terrain): void {
    for (const [key, pending] of ball.nearPending) {
      pending.timer -= SUB_DT;
      // Falling into the void takes longer than 0.6 s, so survival also means standing on something.
      if (pending.timer > 0 || !ball.grounded || terrain.groundHeight(ball.p.x, ball.p.z) === null) continue;
      ball.nearPending.delete(key);
      this.emitNearMiss(ball, pending);
    }
  }

  private emitNearMiss(ball: Ball, pending: { cause: NearMissCause; position: Vec3 }): void {
    this.events.push({
      type: 'near_miss', time: this.time, playerId: ball.id, cause: pending.cause, position: pending.position,
    });
  }

  // -------------------------------------------------------------- life cycle

  private retire(ball: Ball, mode: 'dead' | 'finished'): void {
    ball.mode = mode;
    ball.v = zero();
    ball.w = zero();
    ball.asleep = true;
    ball.impact = null;
    ball.nearPending.clear();
    ball.body.setLinvel(ball.v, false);
    ball.body.setAngvel(ball.w, false);
    ball.body.setEnabled(false);
  }

  private finish(ball: Ball): void {
    for (const pending of ball.nearPending.values()) this.emitNearMiss(ball, pending);
    const hasCoin = this.hasCoin(ball.id);
    this.retire(ball, 'finished');
    this.events.push({ type: 'goal', time: this.time, playerId: ball.id, hasCoin, position: copy(ball.p) });
  }

  private kill(ball: Ball, cause: DeathCause | 'manual', trap?: TrapFrame): void {
    if (trap) this.touch(ball, trap, 0);
    this.retire(ball, 'dead');
    ball.respawnTimer = TIMERS.respawnDelay;
    this.events.push({ type: 'ball_died', time: this.time, playerId: ball.id, cause, position: copy(ball.p) });
    this.dropCoin(ball);
  }

  private updateRespawn(ball: Ball): void {
    ball.respawnTimer -= PHYSICS.step;
    if (ball.respawnTimer > 1e-9) return;
    this.placeBall(ball, this.findFreePoint(ball), 0);
    ball.teleportSeq++;
    ball.portalTimer = 0;
    this.events.push({ type: 'ball_respawned', time: this.time, playerId: ball.id, position: copy(ball.p) });
  }

  /** The safe point itself, else the nearest free one on rings around it. */
  private findFreePoint(ball: Ball): Vec3 {
    const { terrain } = this.loaded();
    const { x, y, z } = ball.safe;
    for (let ring = 0; ring <= 16; ring++) {
      const count = ring === 0 ? 1 : 8 * Math.ceil(ring / 2);
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2;
        const px = x + Math.cos(angle) * ring * 0.25;
        const pz = z + Math.sin(angle) * ring * 0.25;
        const height = terrain.course.getSurfaceHeightAt(px, pz);
        if (height === null || Math.abs(height + R - y) > 1) continue;
        const point = { x: px, y: height + R, z: pz };
        if (this.isFree(ball, point, terrain)) return point;
      }
    }
    return copy(ball.safe);
  }

  private rememberSafePosition(ball: Ball): void {
    if (!ball.grounded || Math.abs(ball.v.y) >= 0.1 || lengthOf(ball.v) >= 0.08) return;
    const { terrain } = this.loaded();
    if (this.safeDeck(ball.p, terrain)) ball.safe = copy(ball.p);
  }

  private safeDeck(p: Vec3, terrain: Terrain): boolean {
    const height = terrain.course.getSurfaceHeightAt(p.x, p.z);
    if (height === null || Math.abs(p.y - R - height) > BALL.groundProbe) return false;
    if (terrain.distanceToOpenEdge(p.x, p.z) <= BALL.safeEdgeGap) return false;
    const { cup } = terrain.course;
    if (Math.hypot(p.x - cup.x, p.z - cup.z) < CUP.radius + R) return false;
    if ((terrain.groundHeight(p.x, p.z) ?? 0) > p.y - R + 0.01) return false;
    for (const trap of terrain.traps) {
      if (trap.state.trapId === 'saw' && inSawReach(trap, p)) return false;
      if (trap.state.trapId === 'spike_trap' && spikeGap(trap, p) <= 0) return false;
      if (trap.state.trapId === 'blackhole' && blackHoleDistance(trap, p) < TRAPS.blackhole.pullRadius) return false;
    }
    return true;
  }

  private isFree(ball: Ball, p: Vec3, terrain: Terrain): boolean {
    if (!this.safeDeck(p, terrain)) return false;
    for (const other of this.balls.values()) {
      if (other === ball || other.mode !== 'active') continue;
      if (Math.hypot(other.p.x - p.x, other.p.y - p.y, other.p.z - p.z) < 2 * R + 0.02) return false;
    }
    return terrain.obstacles.every((o) =>
      p.y - R > o.top || p.y + R < o.bottom || obstacleContact(o, p.x, p.z).distance >= R - 0.005);
  }

  private updateGhosts(): void {
    if (!this.collideBalls) return;
    for (const ball of this.balls.values()) {
      if (!ball.ghost || ball.mode !== 'active') continue;
      ball.ghostTimer -= SUB_DT;
      const moved = Math.hypot(ball.p.x - ball.spawn.x, ball.p.y - ball.spawn.y, ball.p.z - ball.spawn.z);
      if (ball.ghostTimer > 0 && moved < TIMERS.spawnGhostDistance) continue;
      let overlaps = false;
      for (const other of this.balls.values()) {
        if (other === ball || other.ghost || other.mode !== 'active') continue;
        const d = Math.hypot(ball.p.x - other.p.x, ball.p.y - other.p.y, ball.p.z - other.p.z);
        if (d < 2 * R + 0.02) overlaps = true;
      }
      if (overlaps) continue;
      ball.ghost = false;
      ball.collider.setCollisionGroups(GROUPS.ball);
    }
  }

  /** A stationary passenger can aim and complete a turn even during transit. */
  private restSpeed(ball:Ball){
    const deck=ball.deckVelocity;
    return deck?Math.hypot(ball.v.x-deck.x,ball.v.y,ball.v.z-deck.z):lengthOf(ball.v);
  }

  /** Sleep and shot-permission timers, once per step. */
  private updateRest(ball: Ball): void {
    const dt = PHYSICS.step;
    const speed = this.restSpeed(ball);
    ball.sinceStroke += dt;
    ball.slowTimer = speed < SHOT.slowSpeed ? ball.slowTimer + dt : 0;
    if (ball.asleep) return;
    const canRest = ball.grounded && !ball.pushed && ball.overlay !== 'ice' && ball.normal.y > FLAT_NORMAL_Y;
    ball.sleepTimer = canRest && speed < BALL.sleepSpeed ? ball.sleepTimer + dt : 0;
    ball.stuckTimer = speed < STUCK_SPEED ? ball.stuckTimer + dt : 0;
    if (ball.sleepTimer < BALL.sleepTime && ball.stuckTimer < STUCK_TIME) return;
    ball.asleep = true;
    ball.v = ball.deckVelocity ? copy(ball.deckVelocity) : zero();
    ball.w = zero();
    this.rememberSafePosition(ball);
    this.events.push({ type: 'ball_stopped', time: this.time, playerId: ball.id, position: copy(ball.p), lastSafePosition: copy(ball.safe) });
  }

  // -------------------------------------------------------------- player input

  canShoot(playerId: PlayerId): boolean {
    const ball = this.balls.get(playerId);
    if (!ball || ball.mode !== 'active') return false;
    const slow = ball.slowTimer >= SHOT.slowTime - 1e-9;
    return ball.asleep || slow || (ball.grounded && ball.sinceStroke >= SHOT.forceTime - 1e-9);
  }

  shoot(playerId: PlayerId, dir: Vec2, speed: number): boolean {
    const ball = this.balls.get(playerId);
    const length = Math.hypot(dir.x, dir.z);
    if (!ball || !this.canShoot(playerId) || !(length > 1e-6) || !Number.isFinite(length + speed)) return false;
    this.rememberSafePosition(ball);
    const power = clamp(speed, SHOT.minSpeed, this.tuning.maxShotSpeed);
    const n = ball.grounded ? ball.normal : { x: 0, y: 1, z: 0 };
    const dot = (dir.x * n.x + dir.z * n.z) / length;
    const along = { x: dir.x / length - n.x * dot, y: -n.y * dot, z: dir.z / length - n.z * dot };
    const k = power / lengthOf(along);
    ball.v = { x: along.x * k, y: along.y * k, z: along.z * k };
    ball.w = zero();
    ball.asleep = false;
    ball.sleepTimer = 0;
    ball.stuckTimer = 0;
    ball.slowTimer = 0;
    ball.sinceStroke = 0;
    ball.hopAvailable = true;
    ball.nearDone.clear();
    this.events.push({ type: 'stroke', time: this.time, playerId, speed: power, position: copy(ball.p), lastSafePosition: copy(ball.safe) });
    return true;
  }

  hop(playerId: PlayerId): boolean {
    const ball = this.balls.get(playerId);
    if (!ball || !this.hopEnabled || ball.mode !== 'active') return false;
    if (!ball.hopAvailable || !ball.grounded || ball.asleep) return false;
    ball.hopAvailable = false;
    ball.v.y = HOP.velocityY;
    this.events.push({ type: 'hop', time: this.time, playerId, position: copy(ball.p) });
    return true;
  }

  setHopEnabled(enabled: boolean): void { this.hopEnabled = enabled; }

  setBallCollisions(enabled: boolean): void {
    this.collideBalls = enabled;
    if (!enabled) for (const ball of this.balls.values()) this.makeGhost(ball, 0);
  }

  setTurbo(enabled: boolean): void { this.forceMultiplier = enabled ? 1.35 : 1; }

  requestRespawn(playerId: PlayerId): boolean {
    const ball = this.balls.get(playerId);
    if (!ball || ball.mode !== 'active') return false;
    this.kill(ball, 'manual');
    return true;
  }

  // -------------------------------------------------------------- queries

  getBall(playerId: PlayerId): BallState | null {
    const ball = this.balls.get(playerId);
    return ball ? this.ballState(ball) : null;
  }

  getBalls(): BallState[] {
    return [...this.balls.values()].map((b) => this.ballState(b));
  }

  private ballState(ball: Ball): BallState {
    const onSurface = ball.grounded && ball.mode === 'active';
    const base = onSurface ? this.terrain?.surfaceTypeAt(ball.p.x,ball.p.z,ball.p.y) ?? null : null;
    return {
      playerId: ball.id,
      teleportSeq: ball.teleportSeq,
      position: lerp(ball.prevP, ball.p, this.alpha),
      velocity: copy(ball.v),
      rotation: nlerp(ball.prevQ, ball.q, this.alpha),
      mode: ball.mode,
      grounded: onSurface,
      asleep: ball.asleep,
      canShoot: this.canShoot(ball.id),
      hopAvailable: ball.hopAvailable && this.hopEnabled,
      hasCoin: this.hasCoin(ball.id),
      surface: onSurface ? ball.overlay ?? base : null,
      lastSafePosition: copy(ball.safe),
    };
  }

  getPucks(): PuckState[] { return this.pucks.states(this.alpha); }

  getTrapMotion(uid: string): TrapMotion | null {
    const trap = this.terrain?.traps.find((t) => t.state.uid === uid);
    return trap ? trapMotion(trap.state.trapId, this.time) : null;
  }

  getSurfaceTypeAt(x: number, z: number): SurfaceType | null {
    return this.terrain?.surfaceTypeAt(x, z) ?? null;
  }

  getSurfaceHeightAt(x: number, z: number): number | null {
    return this.terrain?.groundHeight(x, z) ?? null;
  }

  raycastAimPreview(origin: Vec3, dir: Vec2, power: number, maxBounces: number): AimPreview {
    return previewShot(this.loaded().terrain, this.tuning, origin, dir, power, maxBounces, this.time, this.forceMultiplier);
  }

  // -------------------------------------------------------------- network and tuning

  /** Also revives a dead or finished ball: the host's word is final. The spin is set to plain rolling. */
  setBallState(playerId: PlayerId, state: BallCorrection): void {
    const ball = this.balls.get(playerId);
    if (!ball) return;
    if (ball.mode !== 'active') {
      ball.mode = 'active';
      ball.body.setEnabled(true);
    }
    ball.p = copy(state.position);
    if (state.teleportSeq !== undefined) ball.teleportSeq = state.teleportSeq;
    ball.prevP = copy(state.position);
    ball.v = copy(state.velocity);
    ball.impact = null;
    ball.asleep = false;
    ball.sleepTimer = 0;
    this.matchSpin(ball);
    ball.body.setTranslation(ball.p, true);
    ball.body.setLinvel(ball.v, true);
    ball.body.setAngvel(ball.w, true);
  }

  setRoundTime(time: number): void {
    this.time = time;
    if(this.terrain)this.terrain.time=time;
    for(const {trap,body} of this.platforms) body.setTranslation(platformPosition(trap,time),true);
    for (const { trap, body } of this.saws) body.setTranslation(bladePosition(trap, time), true);
    for (const { trap, body } of this.pistons) body.setTranslation(glovePosition(trap, time), true);
    // A jump is not motion: teleport the blades instead of sweeping them through the balls.
    for (const { trap, body } of this.windmills) {
      body.setRotation(windmillRotation(trap.state, trapMotion('windmill', time).angle), true);
    }
  }

  getTuning(): PhysicsTuning { return { ...this.tuning }; }
  setTuning(patch: Partial<PhysicsTuning>): void { Object.assign(this.tuning, patch); }

  dispose(): void {
    this.queue?.free();
    this.world?.free();
    this.queue = null;
    this.world = null;
    this.terrain = null;
    this.balls.clear();
    this.infos.clear();
    this.trapColliders = [];
    this.windmills = [];
    this.saws = [];
    this.platforms = [];
    this.pistons = [];
    this.coins = [];
    this.pucks.clear();
    this.events = [];
  }

  private loaded(): { world: RAPIER.World; queue: RAPIER.EventQueue; terrain: Terrain } {
    if (!this.world || !this.queue || !this.terrain) throw new Error('PhysicsWorld: call loadCourse first');
    return { world: this.world, queue: this.queue, terrain: this.terrain };
  }
}
