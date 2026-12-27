import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const TAU = Math.PI * 2;
export const ink = 0x20243d, ivory = 0xfff6d8, cherry = 0xf32e42, gold = 0xffb312, teal = 0x00b8a1, steel = 0x8292ae;
export type Point = [number, number, number];

export function add<TObj extends T.Object3D>(group: T.Object3D, child: TObj, x = 0, y = 0, z = 0) {
  child.position.set(x, y, z);
  group.add(child);
  return child;
}

export function mesh(group: T.Object3D, geometry: T.BufferGeometry, material: T.Material, x = 0, y = 0, z = 0) {
  const part = add(group, new T.Mesh(geometry, material), x, y, z);
  part.castShadow = part.receiveShadow = true;
  return part;
}

export function rounded(w: number, h: number, d: number, bevel = .025) {
  return new RoundedBoxGeometry(w, h, d, 1, bevel);
}

export function path(points: Point[], thickness: number, steps = 20) {
  return new T.TubeGeometry(new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p))), steps, thickness, 8);
}

export function relief(shape: T.Shape, thickness: number, bevel: number) {
  const depth = thickness - 2 * bevel;
  return new T.ExtrudeGeometry(shape, {depth, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2})
    .translate(0, 0, -depth / 2);
}

export function star(r: number, count = 5, inner = .53) {
  const shape = new T.Shape();
  for (let i = 0; i < count * 2; i++) {
    const a = i * Math.PI / count;
    const d = r * (i % 2 ? inner : 1);
    const x = Math.sin(a) * d, y = Math.cos(a) * d;
    if (i) shape.lineTo(x, y);
    else shape.moveTo(x, y);
  }
  shape.closePath();
  return shape;
}

/** Bake a set of fixed painted parts into one draw, preserving hard edges. */
export class Sculpt {
  private parts: {geo: T.BufferGeometry; color: T.Color}[] = [];

  piece(geo: T.BufferGeometry, color: T.ColorRepresentation, x = 0, y = 0, z = 0) {
    this.parts.push({ geo, color: new T.Color(color) });
    return geo.translate(x, y, z);
  }

  box(w: number, h: number, d: number, color: number, x = 0, y = 0, z = 0, bevel = .025) {
    return this.piece(rounded(w, h, d, bevel), color, x, y, z);
  }

  orb(r: number, color: number, x = 0, y = 0, z = 0, smooth = true) {
    return this.piece(smooth ? new T.SphereGeometry(r, 18, 12) : new T.DodecahedronGeometry(r), color, x, y, z);
  }

  cyl(r: number, h: number, color: number, y: number, bottom = r, sides = 32) {
    return this.piece(new T.CylinderGeometry(r, bottom, h, sides), color, 0, y);
  }

  lathe(points: [number, number][], color: number) {
    return this.piece(new T.LatheGeometry(points.map(p => new T.Vector2(...p)), 36), color);
  }

  ring(r: number, tube: number, color: number, y: number) {
    return this.piece(new T.TorusGeometry(r, tube, 8, 36).rotateX(-Math.PI / 2), color, 0, y);
  }

  bake() {
    const parts = this.parts.map(({ geo, color }) => {
      const g = geo.index ? geo.toNonIndexed() : geo;
      g.deleteAttribute('uv');
      const n = g.getAttribute('position').count;
      const paint = new Float32Array(3 * n);
      for (let i = 0; i < n; i++) color.toArray(paint, i * 3);
      g.setAttribute('color', new T.BufferAttribute(paint, 3));
      return g;
    });
    this.parts.length = 0;
    return mergeGeometries(parts);
  }

  attach(parent: T.Object3D, material: T.Material, x = 0, y = 0, z = 0) {
    return mesh(parent, this.bake(), material, x, y, z);
  }
}

export function paint(roughness = .36, metalness = .08) {
  return new T.MeshStandardMaterial({ vertexColors: true, roughness, metalness });
}

/** Traversal is for exclusive geometry and materials. Shared maps have their own lifetime. */
export function release(root: T.Object3D) {
  const resources = new Set<T.BufferGeometry | T.Material | T.InstancedMesh>();
  root.traverse(child => {
    if (!(child instanceof T.Mesh)) return;
    if (child instanceof T.InstancedMesh) resources.add(child);
    resources.add(child.geometry);
    for (const mat of Array.isArray(child.material) ? child.material : [child.material]) resources.add(mat);
  });
  for (const resource of resources) resource.dispose();
  root.removeFromParent();
}
