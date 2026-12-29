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
    // The visual well lives in one metre cell. Leave that cell to the eight
    // convex rim pieces, so the solver never contacts a thin triangle lip.
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const triangle = mesh.indices.subarray(i, i + 3);
      if (triangle.every(v => Math.abs(mesh.vertices[v * 3] - course.cup.x) <= 0.5
        && Math.abs(mesh.vertices[v * 3 + 2] - course.cup.z) <= 0.5)) continue;
      for (const v of triangle) indices.push(base + v);
    }
  }
  const desc = RAPIER.ColliderDesc.trimesh(
    new Float32Array(vertices), new Uint32Array(indices), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES,
  );
  return asStatic(desc, MATERIALS.ground);
}

/** Extrude the eight sectors between the octagon and its one-metre cell. */
export function cupRimDescs(cup: Vec3): RAPIER.ColliderDesc[] {
  const rays = Array.from({ length: 8 }, (_, i) => {
    const x = Math.cos(i * Math.PI / 4), z = Math.sin(i * Math.PI / 4);
    const edge = 0.5 / Math.max(Math.abs(x), Math.abs(z));
    return [CUP.octagonRadius, edge].flatMap(r => [x * r, 0, z * r, x * r, -CUP.depth, z * r]);
  });
  return rays.map((ray, i) => {
    const hull = RAPIER.ColliderDesc.convexHull(new Float32Array([...ray, ...rays[(i + 1) % 8]]));
    if (!hull) throw new Error('Invalid cup rim');
    return asStatic(hull, MATERIALS.cupFloor).setTranslation(cup.x, cup.y, cup.z);
  });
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

export function platformDesc(){
  const spec=TRAP_SPECS.moving_platform.colliders[0];
  return asStatic(shapeDesc(spec),spec).setTranslation(0,spec.offset.y,0)
    .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Max);
}

/** Tilted sensors share their local axes with the analytical contact tests. */
export function trapSolidDescs(trap: TrapFrame): RAPIER.ColliderDesc[] {
  return TRAP_SPECS[trap.state.trapId].colliders
    .filter((c) => c.role === 'solid' || (c.role==='sensor' && trap.state.tilt))
    .map((c) => {
      const p = fromTrapSpace(trap, c.offset);
      return asStatic(shapeDesc(c), c).setSensor(c.role==='sensor').setTranslation(p.x, p.y, p.z)
        .setRotation(trap.state.tilt??yawQuat(yawOf(trap.state.rot)));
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
