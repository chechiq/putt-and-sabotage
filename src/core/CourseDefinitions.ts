/**
 * The three courses. Each one is described by rectangles on the 1 m grid; the surface trimesh, the perimeter
 * walls and the height lookup are derived from the same cells, so physics, rendering and rules always agree.
 */
import { COURSE, CUP } from '../constants';
import type {
  CourseDefinition, CourseId, Rect, SurfaceMesh, SurfaceType, Vec2, Vec3, WallSegment, Waypoint, WaypointTag,
} from '../types';

/** Rows per metre on a slope: fine facets keep the ball glued to the curve. */
const SLOPE_ROWS = 8;

interface FlatArea { rect: Rect; y: number; surface: SurfaceType }
/** Descends or climbs along Z with a smoothstep profile. */
interface SlopeArea { rect: Rect; yAtMinZ: number; yAtMaxZ: number; surface: SurfaceType }
interface OpenEdge { from: Vec2; to: Vec2 }

interface CourseLayout {
  id: CourseId;
  name: string;
  description: string;
  bounds: Rect;
  tee: Vec2;
  teeYaw: number;
  cup: Vec2;
  flats: FlatArea[];
  slopes: SlopeArea[];
  /** Perimeter pieces without a wall, axis-aligned. */
  openEdges: OpenEdge[];
  deflectors: [number, number, number, number][];
  waypoints: Waypoint[];
}

type Area = FlatArea | SlopeArea;

function isSlope(area: Area): area is SlopeArea {
  return 'yAtMinZ' in area;
}

/** Piecewise linear between the mesh rows, so it matches the trimesh exactly. */
function slopeHeight(slope: SlopeArea, z: number): number {
  const { minZ, maxZ } = slope.rect;
  const rows = (maxZ - minZ) * SLOPE_ROWS;
  const rowHeight = (row: number): number => {
    const t = row / rows;
    return slope.yAtMinZ + (slope.yAtMaxZ - slope.yAtMinZ) * t * t * (3 - 2 * t);
  };
  const r = Math.min(rows, Math.max(0, (z - minZ) * SLOPE_ROWS));
  const row = Math.min(rows - 1, Math.floor(r));
  const y0 = rowHeight(row);
  return y0 + (rowHeight(row + 1) - y0) * (r - row);
}

function areaHeight(area: Area, z: number): number {
  return isSlope(area) ? slopeHeight(area, z) : area.y;
}

/** O(1) lookup of the area under a point. */
class AreaGrid {
  private readonly width: number;
  private readonly depth: number;
  private readonly cells: (Area | null)[];
  private readonly bounds: Rect;

  constructor(bounds: Rect, areas: Area[]) {
    this.bounds = bounds;
    this.width = bounds.maxX - bounds.minX;
    this.depth = bounds.maxZ - bounds.minZ;
    this.cells = new Array<Area | null>(this.width * this.depth).fill(null);
    for (const area of areas) {
      for (let cx = area.rect.minX; cx < area.rect.maxX; cx++) {
        for (let cz = area.rect.minZ; cz < area.rect.maxZ; cz++) {
          this.cells[(cz - bounds.minZ) * this.width + cx - bounds.minX] = area;
        }
      }
    }
  }

  cell(cx: number, cz: number): Area | null {
    const ix = cx - this.bounds.minX;
    const iz = cz - this.bounds.minZ;
    if (ix < 0 || iz < 0 || ix >= this.width || iz >= this.depth) return null;
    return this.cells[iz * this.width + ix] ?? null;
  }

  at(x: number, z: number): Area | null {
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    const area = this.cell(cx, cz);
    if (area) return area;
    // A point exactly on the far border still belongs to the surface.
    const onX = x === cx;
    const onZ = z === cz;
    return (onX ? this.cell(cx - 1, cz) : null)
      ?? (onZ ? this.cell(cx, cz - 1) : null)
      ?? (onX && onZ ? this.cell(cx - 1, cz - 1) : null);
  }
}

class MeshBuilder {
  private readonly vertices: number[] = [];
  private readonly indices: number[] = [];
  private readonly lookup = new Map<string, number>();

  private vertex(x: number, y: number, z: number): number {
    const key = `${x.toFixed(5)}|${y.toFixed(5)}|${z.toFixed(5)}`;
    const known = this.lookup.get(key);
    if (known !== undefined) return known;
    const index = this.vertices.length / 3;
    this.vertices.push(x, y, z);
    this.lookup.set(key, index);
    return index;
  }

  /** Swaps two corners when needed, so the triangle faces up. */
  private floorTriangle(a: number, b: number, c: number): void {
    const v = this.vertices;
    const e1x = v[b * 3]! - v[a * 3]!;
    const e1z = v[b * 3 + 2]! - v[a * 3 + 2]!;
    const e2x = v[c * 3]! - v[a * 3]!;
    const e2z = v[c * 3 + 2]! - v[a * 3 + 2]!;
    if (e1z * e2x - e1x * e2z >= 0) this.indices.push(a, b, c);
    else this.indices.push(a, c, b);
  }

  /** Heights may differ between minZ and maxZ. */
  quad(minX: number, maxX: number, minZ: number, maxZ: number, y0: number, y1: number): void {
    const a = this.vertex(minX, y0, minZ);
    const b = this.vertex(minX, y1, maxZ);
    const c = this.vertex(maxX, y1, maxZ);
    const d = this.vertex(maxX, y0, minZ);
    this.floorTriangle(a, b, c);
    this.floorTriangle(a, c, d);
  }

  /** A 1 m cell with the octagonal cup opening and its well. The cup floor is a separate physics box. */
  cupCell(cx: number, cz: number, y: number, cup: Vec2): void {
    const rim: number[] = [];
    const bottom: number[] = [];
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI) / 4;
      const x = cup.x + Math.cos(angle) * CUP.octagonRadius;
      const z = cup.z + Math.sin(angle) * CUP.octagonRadius;
      rim.push(this.vertex(x, y, z));
      bottom.push(this.vertex(x, y - CUP.depth, z));
    }
    // Corner k sits at the angle 45 + 90k degrees, next to rim vertex 2k + 1.
    const corners = [
      this.vertex(cx + 1, y, cz + 1), this.vertex(cx, y, cz + 1), this.vertex(cx, y, cz), this.vertex(cx + 1, y, cz),
    ];
    for (let k = 0; k < 4; k++) {
      const corner = corners[k]!;
      const after = rim[(2 * k + 2) % 8]!;
      this.floorTriangle(rim[2 * k]!, rim[2 * k + 1]!, corner);
      this.floorTriangle(rim[2 * k + 1]!, after, corner);
      this.floorTriangle(corner, after, corners[(k + 1) % 4]!);
    }
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      // Facing the cup axis.
      this.indices.push(rim[i]!, bottom[i]!, bottom[j]!, rim[i]!, bottom[j]!, rim[j]!);
    }
  }

  build(surface: SurfaceType, y: number): SurfaceMesh {
    return { vertices: new Float32Array(this.vertices), indices: new Uint32Array(this.indices), surface, y };
  }
}

function buildMeshes(layout: CourseLayout): SurfaceMesh[] {
  const builders = new Map<string, { builder: MeshBuilder; surface: SurfaceType; y: number }>();
  const builderFor = (surface: SurfaceType, y: number): MeshBuilder => {
    const key = `${surface}|${y}`;
    let entry = builders.get(key);
    if (!entry) {
      entry = { builder: new MeshBuilder(), surface, y };
      builders.set(key, entry);
    }
    return entry.builder;
  };
  const cupCx = Math.floor(layout.cup.x);
  const cupCz = Math.floor(layout.cup.z);
  for (const flat of layout.flats) {
    const builder = builderFor(flat.surface, flat.y);
    for (let cx = flat.rect.minX; cx < flat.rect.maxX; cx++) {
      for (let cz = flat.rect.minZ; cz < flat.rect.maxZ; cz++) {
        if (cx === cupCx && cz === cupCz) builder.cupCell(cx, cz, flat.y, layout.cup);
        else builder.quad(cx, cx + 1, cz, cz + 1, flat.y, flat.y);
      }
    }
  }
  for (const slope of layout.slopes) {
    const builder = builderFor(slope.surface, Math.min(slope.yAtMinZ, slope.yAtMaxZ));
    const rows = (slope.rect.maxZ - slope.rect.minZ) * SLOPE_ROWS;
    for (let row = 0; row < rows; row++) {
      const z0 = slope.rect.minZ + row / SLOPE_ROWS;
      const z1 = slope.rect.minZ + (row + 1) / SLOPE_ROWS;
      for (let cx = slope.rect.minX; cx < slope.rect.maxX; cx++) {
        builder.quad(cx, cx + 1, z0, z1, slopeHeight(slope, z0), slopeHeight(slope, z1));
      }
    }
  }
  return [...builders.values()].map((entry) => entry.builder.build(entry.surface, entry.y));
}

function isOpen(edges: OpenEdge[], midX: number, midZ: number): boolean {
  return edges.some((e) =>
    midX >= Math.min(e.from.x, e.to.x) && midX <= Math.max(e.from.x, e.to.x)
    && midZ >= Math.min(e.from.z, e.to.z) && midZ <= Math.max(e.from.z, e.to.z));
}

/**
 * Walls stand just outside the surface, so every cell keeps its full metre. Along a slope the wall is stepped
 * per metre and tall enough to reach wallHeight above the higher end.
 */
function buildWalls(layout: CourseLayout, grid: AreaGrid): WallSegment[] {
  const t = COURSE.wallThickness;
  const walls: WallSegment[] = [];
  const { minX, maxX, minZ, maxZ } = layout.bounds;

  const hasWall = (cx: number, cz: number, dx: number, dz: number): boolean =>
    grid.cell(cx, cz) !== null && grid.cell(cx + dx, cz + dz) === null
    && !isOpen(layout.openEdges, cx + 0.5 + dx / 2, cz + 0.5 + dz / 2);
  const span = (cx: number, cz: number, dx: number): { y: number; height: number } => {
    const area = grid.cell(cx, cz)!;
    if (dx === 0) return { y: areaHeight(area, cz + 0.5), height: COURSE.wallHeight };
    const a = areaHeight(area, cz);
    const b = areaHeight(area, cz + 1);
    return { y: Math.min(a, b), height: Math.abs(a - b) + COURSE.wallHeight };
  };

  // Sides facing -Z and +Z: runs along X; they also close the convex corners.
  for (const dz of [-1, 1]) {
    for (let cz = minZ; cz < maxZ; cz++) {
      let cx = minX;
      while (cx < maxX) {
        if (!hasWall(cx, cz, 0, dz)) { cx++; continue; }
        const start = cx;
        const { y, height } = span(cx, cz, 0);
        while (cx < maxX && hasWall(cx, cz, 0, dz) && span(cx, cz, 0).y === y) cx++;
        const z = (dz < 0 ? cz : cz + 1) + (dz * t) / 2;
        const from = start - (hasWall(start, cz, -1, 0) ? t : 0);
        const to = cx + (hasWall(cx - 1, cz, 1, 0) ? t : 0);
        walls.push({ from: { x: from, z }, to: { x: to, z }, y, height, thickness: t });
      }
    }
  }
  for (const dx of [-1, 1]) {
    for (let cx = minX; cx < maxX; cx++) {
      let cz = minZ;
      while (cz < maxZ) {
        if (!hasWall(cx, cz, dx, 0)) { cz++; continue; }
        const start = cz;
        const { y, height } = span(cx, cz, dx);
        do cz++;
        while (cz < maxZ && hasWall(cx, cz, dx, 0) && span(cx, cz, dx).y === y && span(cx, cz, dx).height === height);
        const x = (dx < 0 ? cx : cx + 1) + (dx * t) / 2;
        walls.push({ from: { x, z: start }, to: { x, z: cz }, y, height, thickness: t });
      }
    }
  }
  return walls;
}

function buildCourse(layout: CourseLayout): CourseDefinition {
  const grid = new AreaGrid(layout.bounds, [...layout.flats, ...layout.slopes]);
  const surfacePoint = (p: Vec2): Vec3 => {
    const area = grid.at(p.x, p.z);
    if (!area) throw new Error(`${layout.id}: point ${p.x}, ${p.z} is over the void`);
    return { x: p.x, y: areaHeight(area, p.z), z: p.z };
  };
  // Permanent obstacles share their transforms with the solver, preview and
  // renderer. Only player objects are removable by bombs.
  const gates = layout.deflectors.map(([x, z, endX, endZ]) => ({
    from: { x, z }, to: { x: endX, z: endZ }, y: surfacePoint({ x, z }).y, height: 0.62, thickness: 0.4,
  }));
  const reserved = gates.map(({ from, to, thickness }) => ({
    minX: Math.min(from.x, to.x) - thickness/2, maxX: Math.max(from.x, to.x) + thickness/2,
    minZ: Math.min(from.z, to.z) - thickness/2, maxZ: Math.max(from.z, to.z) + thickness/2,
  }));
  return {
    id: layout.id,
    name: layout.name,
    description: layout.description,
    bounds: layout.bounds,
    tee: surfacePoint(layout.tee),
    teeYaw: layout.teeYaw,
    cup: surfacePoint(layout.cup),
    surfaceMeshes: buildMeshes(layout),
    walls: [...buildWalls(layout, grid), ...gates],
    noBuildZones: [...layout.slopes.map((s) => s.rect), ...reserved],
    waypoints: layout.waypoints,
    getSurfaceHeightAt: (x, z) => {
      const area = grid.at(x, z);
      return area ? areaHeight(area, z) : null;
    },
    getBaseSurfaceAt: (x, z) => grid.at(x, z)?.surface ?? null,
  };
}

const rect = (minX: number, maxX: number, minZ: number, maxZ: number): Rect => ({ minX, maxX, minZ, maxZ });
const wp = (id: string, x: number, z: number, tags: WaypointTag[], next: string[]): Waypoint => ({ id, x, z, tags, next });
/** Yaw whose forward (cos, -sin) points from `from` to `to`. */
const yawTo = (from: Vec2, to: Vec2): number => Math.atan2(-(to.z - from.z), to.x - from.x);

const meadow = buildCourse({
  id: 'meadow',
  deflectors: [[-4.8, 2.8, -3.8, 1.15], [3.3, -0.75, 4.65, -2.35]],
  name: 'Солнечная поляна',
  description: 'Плавный изгиб, узкое место посередине и один открытый край',
  bounds: rect(-12, 12, -6, 6),
  tee: { x: -10.5, z: 2.5 },
  teeYaw: yawTo({ x: -10.5, z: 2.5 }, { x: 0, z: 0 }),
  cup: { x: 9.5, z: -2.5 },
  flats: [
    { rect: rect(-12, -2, -2, 6), y: 0, surface: 'grass' },
    { rect: rect(-2, 2, -2, 2), y: 0, surface: 'grass' },
    { rect: rect(2, 12, -6, 3), y: 0, surface: 'grass' },
  ],
  slopes: [],
  openEdges: [{ from: { x: 2, z: 3 }, to: { x: 12, z: 3 } }],
  waypoints: [
    wp('tee', -10.5, 2.5, ['tee'], ['left', 'chokeIn']),
    wp('left', -6, 1.5, [], ['chokeIn']),
    wp('chokeIn', -2.5, 0.5, ['choke'], ['choke']),
    wp('choke', 0, 0, ['choke'], ['chokeOut']),
    wp('chokeOut', 2.5, -0.5, ['choke'], ['right', 'edge', 'cup']),
    wp('edge', 6, 2, ['edge'], ['cup']),
    wp('right', 6, -1.5, [], ['cup']),
    wp('cup', 9.5, -2.5, ['cup'], []),
  ],
});

const islands = buildCourse({
  id: 'islands',
  deflectors: [[-6.7, -2.8, -5.8, -0.65], [4.1, 1.2, 4.85, 2.85]],
  name: 'Два острова',
  description: 'Два острова и мост без перил над пропастью',
  bounds: rect(-13, 13, -6, 6),
  tee: { x: -11.5, z: -2.5 },
  teeYaw: yawTo({ x: -11.5, z: -2.5 }, { x: 0, z: 0.5 }),
  cup: { x: 10.5, z: 3.5 },
  flats: [
    { rect: rect(-13, -2, -6, 6), y: 0, surface: 'grass' },
    { rect: rect(-2, 2, -1, 2), y: 0, surface: 'wood' },
    { rect: rect(2, 13, -6, 6), y: 0, surface: 'grass' },
  ],
  slopes: [],
  openEdges: [
    { from: { x: -2, z: -1 }, to: { x: 2, z: -1 } },
    { from: { x: -2, z: 2 }, to: { x: 2, z: 2 } },
    { from: { x: -2, z: -3 }, to: { x: -2, z: 4 } },
    { from: { x: 2, z: -3 }, to: { x: 2, z: 4 } },
  ],
  waypoints: [
    wp('tee', -11.5, -2.5, ['tee'], ['left', 'bridgeIn']),
    wp('left', -6.5, -1, [], ['bridgeIn']),
    wp('bridgeIn', -2.5, 0.5, ['choke', 'edge'], ['bridge']),
    wp('bridge', 0, 0.5, ['choke', 'gap', 'edge'], ['bridgeOut']),
    wp('bridgeOut', 2.5, 0.5, ['choke', 'edge'], ['right', 'cup']),
    wp('right', 6.5, 2, [], ['cup']),
    wp('cup', 10.5, 3.5, ['cup'], []),
  ],
});

const bastion = buildCourse({
  id: 'bastion',
  deflectors: [[-6.55, -4.65, -4.4, -5.25], [-3.6, 3.6, -2.9, 5.2], [2, 6.7, 3, 5.15]],
  name: 'Бастион',
  description: 'Старт на террасе, спуск и нижний двор с открытыми углами',
  bounds: rect(-11, 11, -9, 9),
  tee: { x: -7.5, z: -7.5 },
  teeYaw: yawTo({ x: -7.5, z: -7.5 }, { x: -7.5, z: 0 }),
  cup: { x: 8.5, z: 5.5 },
  flats: [
    { rect: rect(-11, -3, -9, -3), y: 1.6, surface: 'grass' },
    { rect: rect(-11, 11, 3, 9), y: 0, surface: 'grass' },
  ],
  slopes: [{ rect: rect(-9, -5, -3, 3), yAtMinZ: 1.6, yAtMaxZ: 0, surface: 'grass' }],
  openEdges: [
    { from: { x: -11, z: 7 }, to: { x: -11, z: 9 } },
    { from: { x: -11, z: 9 }, to: { x: -9, z: 9 } },
    { from: { x: 11, z: 7 }, to: { x: 11, z: 9 } },
    { from: { x: 9, z: 9 }, to: { x: 11, z: 9 } },
    { from: { x: 11, z: 3 }, to: { x: 11, z: 4 } },
    { from: { x: 10, z: 3 }, to: { x: 11, z: 3 } },
  ],
  waypoints: [
    wp('tee', -7.5, -7.5, ['tee'], ['slopeTop']),
    wp('slopeTop', -7, -3.5, ['choke', 'slope'], ['slopeMid']),
    wp('slopeMid', -7, 0, ['choke', 'slope'], ['slopeBottom']),
    wp('slopeBottom', -7, 4, ['slope'], ['corner', 'yard']),
    wp('corner', -7, 7, ['edge'], ['yard']),
    wp('yard', -1, 6, [], ['approach', 'cup']),
    wp('approach', 5, 5.5, [], ['cup']),
    wp('cup', 8.5, 5.5, ['cup'], []),
  ],
});

export const COURSES: Record<CourseId, CourseDefinition> = { meadow, islands, bastion };
