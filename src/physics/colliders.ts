/** Rapier collider factories. Also used directly by the restitution tests. */
import RAPIER from '@dimforge/rapier3d-compat';
import { BALL, CUP, MATERIALS, TRAP_SPECS } from '../constants';
import { yawOf } from '../core/shared';
import type { ColliderSpec, CourseDefinition, Quat, TrapState, Vec3 } from '../types';
import { fromTrapSpace, type TrapFrame } from '../traps/effects';
import type { Obstacle } from './Terrain';

const GROUP_STATIC = 1;
const GROUP_BALL = 2;
const GROUP_GHOST = 4;
const groups = (member: number, filter: number): number => (member << 16) | filter;

export const GROUPS = {
  static: groups(GROUP_STATIC, 0xffff),
  ball: groups(GROUP_BALL, GROUP_STATIC | GROUP_BALL),
  /** Collides with the world but not with balls. */
  ghost: groups(GROUP_GHOST, GROUP_STATIC),
  groundProbe: groups(GROUP_BALL, GROUP_STATIC),
} as const;

/** Walls reach below the surface, so nothing slips under them. */
const WALL_SINK = 0.2;

export function yawQuat(yaw: number): Quat {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

function asStatic(desc: RAPIER.ColliderDesc, material: { restitution: number; friction: number }): RAPIER.ColliderDesc {
  return desc
    .setRestitution(material.restitution)
    .setFriction(material.friction)
    .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
    .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
    .setCollisionGroups(GROUPS.static);
}

/** All levels go into one trimesh with shared vertices: no seams, no phantom bumps. */
export function groundDesc(course: CourseDefinition): RAPIER.ColliderDesc {
  const vertices: number[] = [];
  const indices: number[] = [];
  for (const mesh of course.surfaceMeshes) {
    const base = vertices.length / 3;
    for (const v of mesh.vertices) vertices.push(v);
    for (const i of mesh.indices) indices.push(base + i);
  }
  const desc = RAPIER.ColliderDesc.trimesh(
    new Float32Array(vertices), new Uint32Array(indices), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES,
  );
  return asStatic(desc, MATERIALS.ground);
}

export function cupFloorDesc(cup: Vec3): RAPIER.ColliderDesc {
  const half = CUP.octagonRadius + 0.05;
  return asStatic(RAPIER.ColliderDesc.cuboid(half, CUP.floorThickness / 2, half), MATERIALS.cupFloor)
    .setTranslation(cup.x, cup.y - CUP.depth - CUP.floorThickness / 2, cup.z);
}

export function wallDesc(wall: Obstacle): RAPIER.ColliderDesc {
  const hy = (wall.top - wall.bottom + WALL_SINK) / 2;
  return asStatic(RAPIER.ColliderDesc.cuboid(wall.hx, hy, wall.hz), MATERIALS.wall)
    .setTranslation(wall.x, wall.top - hy, wall.z)
    .setRotation(yawQuat(Math.atan2(-wall.axis.z, wall.axis.x)));
}

export function ballDesc(): RAPIER.ColliderDesc {
  return RAPIER.ColliderDesc.ball(BALL.radius)
    .setDensity(BALL.density)
    .setRestitution(BALL.restitution)
    .setFriction(BALL.friction)
    .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Average)
    .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Average);
}

function shapeDesc(spec: ColliderSpec): RAPIER.ColliderDesc {
  const { shape } = spec;
  switch (shape.kind) {
    case 'box': return RAPIER.ColliderDesc.cuboid(shape.hx, shape.hy, shape.hz);
    case 'cylinder': return RAPIER.ColliderDesc.cylinder(shape.hh, shape.radius);
    case 'ball': return RAPIER.ColliderDesc.ball(shape.radius);
    case 'wedge': {
      const x = shape.length / 2;
      const z = shape.width / 2;
      const h = shape.height;
      const hull = RAPIER.ColliderDesc.convexHull(new Float32Array([
        -x, 0, -z, -x, 0, z, x, 0, -z, x, 0, z, x, h, -z, x, h, z,
      ]));
      if (!hull) throw new Error('The ramp wedge is degenerate');
      return hull;
    }
  }
}

/** Fixed bodies of a trap, in world space. Sensors are evaluated analytically and get no collider. */
export function trapSolidDescs(trap: TrapFrame): RAPIER.ColliderDesc[] {
  return TRAP_SPECS[trap.state.trapId].colliders
    .filter((c) => c.role === 'solid')
    .map((c) => {
      const p = fromTrapSpace(trap, c.offset);
      return asStatic(shapeDesc(c), c).setTranslation(p.x, p.y, p.z).setRotation(yawQuat(yawOf(trap.state.rot)));
    });
}

/** Windmill blades, relative to a kinematic body at the trap position. */
export function windmillBladeDescs(): RAPIER.ColliderDesc[] {
  return TRAP_SPECS.windmill.colliders.map((c) =>
    asStatic(shapeDesc(c), c).setTranslation(c.offset.x, c.offset.y, c.offset.z));
}

export function windmillRotation(state: TrapState, angle: number): Quat {
  return yawQuat(yawOf(state.rot) + angle);
}
