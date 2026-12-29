import { PerspectiveCamera, Vector3 } from 'three';
import type { CameraMode, CourseDefinition, RenderFrame, TrapState, Vec2, Vec3, WallSegment } from '../types';
import { clamp, forwardOf } from '../core/shared';
import { TRAP_SPECS } from '../constants';

const OVERVIEW = Math.PI / 2;
const HALF_FOV = 22 * Math.PI / 180;
const wrap = (angle: number): number => Math.atan2(Math.sin(angle), Math.cos(angle));

/** Yaw matches the shared course convention (+X forward, +Y rotation). */
export class CameraController {
  readonly camera = new PerspectiveCamera(44, 1, 0.045, 260);
  mode: CameraMode = 'lobby';
  target: string | null = null;
  private first = true;
  private angle = OVERVIEW;
  private pitch = .6;
  private yaw = OVERVIEW;
  private tilt = .6;
  private distance = 25;
  private scale = 1;
  private shiftX = 0;
  private shiftY = 0;
  private shake = 0;
  private readonly center = new Vector3();
  private readonly focus = new Vector3();
  private readonly offset = new Vector3();
  private readonly direction = new Vector3();
  private readonly right = new Vector3();
  private readonly framingPoints: Vector3[] = [];
  private walls: readonly WallSegment[] = [];
  private course!: CourseDefinition;

  load(course: CourseDefinition): void {
    this.course = course;
    this.walls = course.walls;
    this.framingPoints.length = 0;
    for (const mesh of course.surfaceMeshes) {
      for (let i = 0; i < mesh.vertices.length; i += 3) {
        this.framingPoints.push(new Vector3().fromArray(mesh.vertices, i));
      }
    }
    this.offset.set(0, 0, 0);
    this.scale = 1;
  }

  setTraps(traps: readonly TrapState[]): void {
    if (!this.course) return;
    const walls = [...this.course.walls];
    const shape = TRAP_SPECS.wood_wall.colliders[0].shape;
    if (shape.kind === 'box') for (const trap of traps) {
      if (trap.trapId !== 'wood_wall') continue;
      const {x,y,z} = trap.position, f = forwardOf(trap.rot);
      walls.push({
        from: {x:x-f.x*shape.hx,z:z-f.z*shape.hx},
        to: {x:x+f.x*shape.hx,z:z+f.z*shape.hx},
        thickness: 2*shape.hz, height: 2*shape.hy, y,
      });
    }
    this.walls = walls;
  }

  /** Smoothly raise the lens over rails, keeping a hard clearance even at high speed. */
  private clearRails(): void {
    const eye = this.camera.position;
    let minY = eye.y;
    for (const {from,to,thickness,height,y} of this.walls) {
      const top = y+height+.18;
      if (eye.y >= top || eye.y < y-.32) continue;
      const x=to.x-from.x, z=to.z-from.z;
      const dx=eye.x-from.x, dz=eye.z-from.z;
      const along=clamp((dx*x+dz*z)/(x*x+z*z||1),0,1);
      const gap=Math.hypot(dx-along*x,dz-along*z)-thickness*.5;
      const k=clamp((gap-.12)/.94,0,1);
      minY=Math.max(minY,top+(eye.y-top)*k*k*(3-2*k));
    }
    eye.y=minY;
    this.direction.subVectors(this.center,eye).normalize();
  }

  setMode(mode: CameraMode, target: string | null): void {
    this.target = target;
    if (mode === this.mode) return;
    const wasPlaying = this.following();
    if (mode==='overhead' || this.mode==='overhead') this.first=true;
    this.mode = mode;
    this.offset.set(0, 0, 0);
    if (wasPlaying && this.following()) return;
    this.scale = 1;
    this.yaw = mode === 'build' ? OVERVIEW : this.course?.teeYaw ?? 0;
    this.tilt = mode === 'build' ? 1.08 : 25*Math.PI/180;
  }

  private following(): boolean {
    return ['play', 'spectator', 'overhead', 'tiebreaker'].includes(this.mode);
  }

  orbit(dx: number, dy: number): void {
    if (!this.following() && this.mode !== 'build') return;
    this.yaw -= dx * .006;
    this.tilt = clamp(this.tilt + dy * .005, this.mode === 'build' ? .4 : .18, 1.51);
  }

  zoom(delta: number): void {
    this.scale = clamp(this.scale * Math.exp(delta * .001), this.mode === 'build' ? .24 : .52, 2.4);
  }

  pan(right: number, forward: number): void {
    if (this.mode !== 'build') return;
    const { x, z } = this.forward();
    const b = this.course.bounds;
    this.offset.x = clamp(this.offset.x + x * forward - z * right, b.minX, b.maxX);
    this.offset.z = clamp(this.offset.z + z * forward + x * right, b.minZ, b.maxZ);
  }

  forward(): Vec2 {
    return { x: Math.cos(this.angle), z: -Math.sin(this.angle) };
  }

  pose(): { position: Vec3; forward: Vec3; right: Vec3 } {
    return { position: this.camera.position, forward: this.direction, right: this.right };
  }

  impact(strength: number): void {
    this.shake = Math.max(this.shake, clamp(strength, 0, 1));
  }

  /** Fit actual course outline, accounting for perspective foreshortening. */
  private fit(yaw: number, pitch: number, width: number, height: number): number {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const horizontal = 1 / (width * this.camera.aspect * Math.tan(HALF_FOV));
    const vertical = 1 / (height * Math.tan(HALF_FOV));
    let distance = 0;
    for (const p of this.framingPoints) {
      const along = c * p.x - s * p.z;
      const across = s * p.x + c * p.z;
      const y = p.y - this.focus.y;
      const depth = cp * along - sp * y;
      const high = sp * along + cp * y;
      distance = Math.max(distance, (Math.abs(across) + .85) * horizontal - depth,
        (Math.abs(high) + 1.5) * vertical - depth);
    }
    return distance;
  }

  update(frame: RenderFrame, t: number, aspect: number): void {
    const { camera, focus, center, direction, right, mode } = this;
    camera.aspect = aspect;
    let yaw = this.yaw, pitch = this.tilt, sx = 0, sy = 0, distance = 5.35;
    focus.set(0, this.course.tee.y * .5, 0);
    if (mode === 'lobby') {
      const portrait = aspect <= .95;
      yaw = OVERVIEW + .29 + Math.sin(t * .13) * .32;
      pitch = .59;
      sx = portrait ? 0 : .226;
      sy = portrait ? -.25 : .06;
      distance = this.fit(yaw, pitch, portrait ? .88 : .495, portrait ? .28 : .63);
    } else if (mode === 'party') {
      yaw = OVERVIEW + .43 * Math.sin(t * .38);
      pitch = .32;
      focus.set(0, 3.8, 0);
      distance = 9;
      sy = -.18;
    } else if (mode === 'victory') {
      yaw = OVERVIEW + .55 * Math.sin(t * .5);
      pitch = .23;
      focus.set(0, 4.1, 0);
      distance = Math.max(12, 10 / aspect);
      sy = -.05;
    } else if (mode === 'score') {
      yaw = t*.17;
      pitch = .52 + .08*Math.sin(t*.38);
      // Keep the entire winding course visible beside the results on wide screens.
      sx=aspect>=1.4?.247:0;
      distance = this.fit(yaw,pitch,aspect>=1.4?.46:.96,.78);
    } else if (mode === 'build') {
      distance = this.fit(yaw, pitch, .88, .68) * this.scale;
      focus.add(this.offset);
    } else {
      const ball = frame.balls.find(b => b.playerId === (this.target ?? frame.localPlayerId));
      if (mode === 'overhead') {
        pitch = 1.55;
        distance = 18 * this.scale;
      } else {
        distance *= this.scale;
        sy = .17;
      }
      if (ball) {
        const { x, y, z } = ball.position;
        focus.set(x, Math.max(-.5, y), z);
        if (ball.mode === 'dead') focus.copy(ball.lastSafePosition);
      }
    }

    const blend = this.first ? 1 : 1 - Math.exp(-frame.dt * 8);
    this.angle += wrap(yaw - this.angle) * blend;
    this.pitch += (pitch - this.pitch) * blend;
    this.distance += (distance - this.distance) * blend;
    this.shiftX += (sx - this.shiftX) * blend;
    this.shiftY += (sy - this.shiftY) * blend;
    center.lerp(focus, this.first ? 1 : 1 - Math.exp(-frame.dt * (this.following() ? 16 : 9)));
    this.first = false;

    const { x, z } = this.forward();
    right.set(-z, 0, x);
    direction.set(x * Math.cos(this.pitch), -Math.sin(this.pitch), z * Math.cos(this.pitch));
    camera.position.copy(center).addScaledVector(direction, -this.distance);
    camera.position.addScaledVector(right, Math.sin(t * 141) * this.shake * .12);
    camera.position.y += Math.cos(t * 113) * this.shake * .09;
    this.shake *= Math.exp(-frame.dt * 13);
    if (this.following()) this.clearRails();
    camera.lookAt(center);
    // Off-axis frustum keeps the subject centred in the available HUD space.
    camera.setViewOffset(aspect, 1, this.shiftX * aspect, -this.shiftY, aspect, 1);
    camera.updateMatrixWorld();
  }
}
