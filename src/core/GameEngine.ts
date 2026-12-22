/**
 * Headless orchestration of the simulation. No Three.js, no DOM.
 * Gate 1 scope: a single-player sandbox. The match loop on top of IGameStateMachine arrives with wave 2.
 */
import { BALL, TRAPS } from '../constants';
import type { Cell, CourseDefinition, IPhysicsWorld, PhysicsEvent, PlaceError, PlayerId, RotStep, TrapId, TrapState, Vec2, Vec3 } from '../types';
import { placementError, trapPosition } from './BuildGrid';
import { dist2D } from './shared';

export const SANDBOX_PLAYER: PlayerId = 'p1';
export const SANDBOX_DUMMY: PlayerId = 'dummy';

export class GameEngine {
  traps: TrapState[] = [];
  strokes = 0;
  finished = false;
  private trapCounter = 0;
  /** Blue portal waiting for its orange half. */
  private pendingPortal: TrapState | null = null;

  constructor(readonly physics: IPhysicsWorld, public course: CourseDefinition) {
    physics.loadCourse(course);
    this.restart();
  }

  loadCourse(course: CourseDefinition): void {
    this.course = course;
    this.traps = [];
    this.pendingPortal = null;
    this.physics.loadCourse(course);
    this.restart();
  }

  /** Back to the tee; placed objects stay. */
  restart(): void {
    this.strokes = 0;
    this.finished = false;
    this.physics.resetRound();
    this.physics.setTraps(this.activeTraps());
    this.physics.addBall(SANDBOX_PLAYER);
  }

  update(dt: number): PhysicsEvent[] {
    const events = this.physics.update(dt);
    for (const e of events) {
      if (!('playerId' in e) || e.playerId !== SANDBOX_PLAYER) continue;
      if (e.type === 'stroke' || e.type === 'ball_died') this.strokes++;
      else if (e.type === 'goal') this.finished = true;
    }
    return events;
  }

  shoot(dir: Vec2, speed: number): boolean {
    return !this.finished && this.physics.shoot(SANDBOX_PLAYER, dir, speed);
  }

  /** A second ball next to the player's, to feel ball-to-ball hits. */
  addDummy(): boolean {
    const ball = this.physics.getBall(SANDBOX_PLAYER);
    if (!ball || ball.mode !== 'active') return false;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const x = ball.position.x + Math.cos(a) * 1.6;
      const z = ball.position.z + Math.sin(a) * 1.6;
      const y = this.course.getSurfaceHeightAt(x, z);
      if (y === null || Math.abs(y - (ball.position.y - BALL.radius)) > 0.1) continue;
      this.physics.removeBall(SANDBOX_DUMMY);
      this.physics.addBall(SANDBOX_DUMMY, { x, y: y + BALL.radius, z });
      return true;
    }
    return false;
  }

  checkPlacement(trapId: TrapId, cell: Cell, rot: RotStep): PlaceError | null {
    return placementError(this.course, this.traps, trapId, cell, rot);
  }

  /** Debug placement: unlimited items. */
  place(trapId: TrapId, cell: Cell, rot: RotStep): PlaceError | null {
    const error = this.checkPlacement(trapId, cell, rot);
    if (error) return error;
    const trap: TrapState = {
      uid: `t${++this.trapCounter}`, trapId, ownerId: SANDBOX_DUMMY, cell, rot,
      position: trapPosition(this.course, trapId, cell, rot),
    };
    if (trapId === 'portal') {
      trap.portalRole = this.pendingPortal ? 'orange' : 'blue';
      trap.pairUid = this.pendingPortal?.pairUid ?? `pair-${trap.uid}`;
      this.pendingPortal = this.pendingPortal ? null : trap;
    }
    this.traps.push(trap);
    this.physics.setTraps(this.activeTraps());
    return null;
  }

  detonate(point: Vec3, superBomb: boolean): number {
    const radius = superBomb ? TRAPS.bomb.superRadius : TRAPS.bomb.radius;
    const hit = this.traps.filter((t) => dist2D(t.position, point) <= radius);
    const pairs = new Set(hit.map((t) => t.pairUid).filter((p) => p !== undefined));
    const before = this.traps.length;
    this.traps = this.traps.filter((t) => !hit.includes(t) && !(t.pairUid !== undefined && pairs.has(t.pairUid)));
    if (this.pendingPortal && !this.traps.includes(this.pendingPortal)) this.pendingPortal = null;
    this.physics.setTraps(this.activeTraps());
    return before - this.traps.length;
  }

  clearTraps(): void {
    this.traps = [];
    this.pendingPortal = null;
    this.physics.setTraps([]);
  }

  /** A lone portal half does nothing until its pair is placed. */
  private activeTraps(): TrapState[] {
    return this.traps.filter((t) => t !== this.pendingPortal);
  }
}
