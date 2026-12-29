/** Sandbox view: plain primitives sized from TRAP_SPECS. Dev only. */
import * as THREE from 'three';
import { BALL, COURSE, CUP, TRAPS, TRAP_SPECS } from '../constants';
import { clamp, footprintCenter, yawOf } from '../core/shared';
import type { AimPreview, BallState, Cell, ColliderShape, CourseDefinition, PuckState, RotStep, TrapId, TrapMotion, TrapState, Vec2, Vec3 } from '../types';

const TRAP_COLORS: Record<TrapId, number> = {
  wood_bridge:0xca8743, wood_wall:0xa75a23, moving_platform:0x18aabb,
  ramp: 0xc98a4b, boost: 0x35d0ff, ice: 0xbfeaff, glue: 0xe0a020, bumper: 0xff4d6d, fan: 0x8fa7c4, windmill: 0xd94f3a,
  saw: 0xc9ced6, cannon: 0x4a4f63, portal: 0x3f7bff, blackhole: 0x5b2a9d, gold_coin: 0xffd23f, bomb: 0x222222,
  spring_pad: 0x12dba7, piston: 0xf54544, spike_trap: 0xe58912,
};

function shapeGeometry(shape: ColliderShape): THREE.BufferGeometry {
  switch (shape.kind) {
    case 'box': return new THREE.BoxGeometry(shape.hx * 2, shape.hy * 2, shape.hz * 2);
    case 'cylinder': return new THREE.CylinderGeometry(shape.radius, shape.radius, shape.hh * 2, 28);
    case 'ball': return new THREE.SphereGeometry(shape.radius, 24, 16);
    case 'wedge': {
      const outline = new THREE.Shape();
      outline.moveTo(-shape.length / 2, 0);
      outline.lineTo(shape.length / 2, 0);
      outline.lineTo(shape.length / 2, shape.height);
      outline.closePath();
      return new THREE.ExtrudeGeometry(outline, { depth: shape.width, bevelEnabled: false }).translate(0, 0, -shape.width / 2);
    }
  }
}

function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (o instanceof THREE.Mesh || o instanceof THREE.Line) {
      o.geometry.dispose();
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) (m as THREE.Material).dispose();
    }
  });
  root.removeFromParent();
}

interface TrapVisual { root: THREE.Group; trap: TrapState; moving: THREE.Group; body: THREE.MeshStandardMaterial | null }

export class SandboxView {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
  private readonly sun = new THREE.DirectionalLight(0xfff2d8, 2.6);
  private readonly raycaster = new THREE.Raycaster();
  private courseRoot = new THREE.Group();
  private surfaces: THREE.Mesh[] = [];
  private trapVisuals: TrapVisual[] = [];
  private readonly balls = new Map<string, THREE.Mesh>();
  private readonly pucks: THREE.Mesh[] = [];
  private readonly ballGeometry = new THREE.IcosahedronGeometry(BALL.radius, 4);
  private readonly puckGeometry = new THREE.CylinderGeometry(TRAPS.cannon.puckRadius, TRAPS.cannon.puckRadius, TRAPS.cannon.puckHeight, 24);
  private readonly puckMaterial = new THREE.MeshStandardMaterial({ color: 0x20232e, roughness: 0.4 });
  private readonly aimMaterial = new THREE.PointsMaterial({ color: 0xffffff, size: 7, sizeAttenuation: false, depthTest: false });
  private readonly aimLine = new THREE.Points(new THREE.BufferGeometry(), this.aimMaterial);
  private readonly stopRing: THREE.Mesh;
  private readonly hopRing: THREE.Mesh;
  private ghost: THREE.Group | null = null;
  private ghostKey = '';
  private readonly target = new THREE.Vector3();
  private yaw = 0;
  private pitch = 0.62;
  private distance = 8;
  overhead = false;

  constructor(private readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    container.appendChild(this.renderer.domElement);
    this.scene.background = new THREE.Color(0x9fd8ff);
    this.scene.add(new THREE.HemisphereLight(0xdff2ff, 0x5a7a48, 1.6), this.sun, this.sun.target);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const s = this.sun.shadow.camera;
    s.left = -16; s.right = 16; s.top = 16; s.bottom = -16; s.far = 60;
    this.sun.shadow.normalBias = 0.03;
    this.sun.position.set(9, 18, 7);

    const ringMaterial = (color: number): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthTest: false });
    this.stopRing = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.2, 32).rotateX(-Math.PI / 2), ringMaterial(0xffffff));
    this.hopRing = new THREE.Mesh(new THREE.RingGeometry(0.26, 0.31, 32).rotateX(-Math.PI / 2), ringMaterial(0x4dffb0));
    this.aimLine.frustumCulled = false;
    this.aimLine.visible = this.stopRing.visible = this.hopRing.visible = false;
    this.scene.add(this.aimLine, this.stopRing, this.hopRing);
    this.resize();
    new ResizeObserver(() => this.resize()).observe(container);
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.container;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  loadCourse(course: CourseDefinition): void {
    disposeTree(this.courseRoot);
    this.courseRoot = new THREE.Group();
    this.surfaces = [];
    for (const mesh of course.surfaceMeshes) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(mesh.vertices, 3));
      geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
      const flat = geometry.toNonIndexed();
      flat.computeVertexNormals();
      geometry.dispose();
      const m = new THREE.Mesh(flat, new THREE.MeshStandardMaterial({ color: mesh.surface === 'wood' ? 0xb98350 : 0x62b04a, roughness: 0.9, side: THREE.DoubleSide }));
      m.receiveShadow = true;
      this.surfaces.push(m);
      this.courseRoot.add(m);
    }
    const wood = new THREE.MeshStandardMaterial({ color: 0xa8683a, roughness: 0.7 });
    for (const w of course.walls) {
      const dx = w.to.x - w.from.x;
      const dz = w.to.z - w.from.z;
      const wall = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(dx, dz), w.height, w.thickness), wood);
      wall.position.set((w.from.x + w.to.x) / 2, w.y + w.height / 2, (w.from.z + w.to.z) / 2);
      wall.rotation.y = -Math.atan2(dz, dx);
      wall.castShadow = wall.receiveShadow = true;
      this.courseRoot.add(wall);
    }
    const { minX, maxX, minZ, maxZ } = course.bounds;
    const lines: THREE.Vector3[] = [];
    const g = COURSE.gridSize;
    for (let x = minX; x < maxX; x += g) {
      for (let z = minZ; z < maxZ; z += g) {
        const y = course.getSurfaceHeightAt(x + g / 2, z + g / 2);
        if (y === null || course.noBuildZones.some((n) => x < n.maxX && x + g > n.minX && z < n.maxZ && z + g > n.minZ)) continue;
        const [a, b, c, d] = [[x, z], [x + g, z], [x + g, z + g], [x, z + g]].map(([px, pz]) => new THREE.Vector3(px, y + 0.008, pz)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
        lines.push(a, b, b, c, c, d, d, a);
      }
    }
    const grid = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(lines), new THREE.LineBasicMaterial({ color: 0x2c5a2a, transparent: true, opacity: 0.25 }));
    this.courseRoot.add(grid);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.7, 8), new THREE.MeshStandardMaterial({ color: 0xffffff }));
    pole.position.set(course.cup.x, course.cup.y + 0.85 - CUP.depth, course.cup.z);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.32), new THREE.MeshStandardMaterial({ color: 0xff3b3b, side: THREE.DoubleSide }));
    flag.position.set(course.cup.x + 0.28, course.cup.y + 1.0, course.cup.z);
    const cupFloor = new THREE.Mesh(new THREE.CircleGeometry(CUP.octagonRadius, 8).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x24301f }));
    cupFloor.position.set(course.cup.x, course.cup.y - CUP.depth, course.cup.z);
    this.courseRoot.add(pole, flag, cupFloor);
    this.scene.add(this.courseRoot);
    this.yaw = course.teeYaw;
    this.target.set(course.tee.x, course.tee.y, course.tee.z);
  }

  private buildTrap(trapId: TrapId, portalRole: TrapState['portalRole'], opacity = 1): Pick<TrapVisual, 'root' | 'moving' | 'body'> {
    const root = new THREE.Group();
    const moving = new THREE.Group();
    root.add(moving);
    let body: THREE.MeshStandardMaterial | null = null;
    for (const c of TRAP_SPECS[trapId].colliders) {
      const sensor = c.role === 'sensor';
      const color = trapId === 'portal' && portalRole === 'orange' ? 0xff8a1f : TRAP_COLORS[trapId];
      const isFlat = trapId === 'ice' || trapId === 'glue' || trapId === 'boost' || trapId === 'spring_pad';
      const isCoin = trapId === 'gold_coin';
      const geometry = isFlat && c.shape.kind === 'box'
        ? new THREE.BoxGeometry(c.shape.hx * 2, 0.02, c.shape.hz * 2)
        : isCoin ? new THREE.CylinderGeometry(0.28, 0.28, 0.06, 28).rotateX(Math.PI / 2)
          : trapId === 'blackhole' ? new THREE.SphereGeometry(TRAPS.blackhole.deathRadius, 24, 16) : shapeGeometry(c.shape);
      if (trapId === 'saw') geometry.rotateX(Math.PI / 2);
      const see = sensor && !isFlat && !isCoin && trapId !== 'blackhole';
      const material = new THREE.MeshStandardMaterial({ color, roughness: 0.45, transparent: see || opacity < 1, opacity: (see ? 0.22 : 1) * opacity, depthWrite: !see });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(c.offset.x, isFlat ? 0.012 : c.offset.y, c.offset.z);
      mesh.castShadow = !see && !isFlat;
      mesh.receiveShadow = true;
      (c.role === 'kinematic' || isCoin || trapId === 'spike_trap' ? moving : root).add(mesh);
      if (c.role === 'solid' || trapId === 'spike_trap') body = material;
    }
    if (['boost', 'fan', 'cannon', 'portal', 'spring_pad', 'piston'].includes(trapId)) root.add(new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(-0.3, 0.06, 0), 0.9, 0xffffff, 0.3, 0.2));
    if (trapId === 'blackhole') {
      const ring = new THREE.Mesh(new THREE.RingGeometry(TRAPS.blackhole.pullRadius - 0.05, TRAPS.blackhole.pullRadius, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x8a4dff, transparent: true, opacity: 0.6 }));
      ring.position.y = 0.02;
      root.add(ring);
    }
    return { root, moving, body };
  }

  setTraps(traps: readonly TrapState[]): void {
    for (const v of this.trapVisuals) disposeTree(v.root);
    this.trapVisuals = traps.map((trap) => {
      const v = this.buildTrap(trap.trapId, trap.portalRole);
      v.root.position.set(trap.position.x, trap.position.y, trap.position.z);
      if(trap.tilt)v.root.quaternion.copy(trap.tilt);
      else v.root.rotation.y = yawOf(trap.rot);
      this.scene.add(v.root);
      return { ...v, trap };
    });
  }

  setGhost(ghost: { trapId: TrapId; cell: Cell; rot: RotStep; y: number; valid: boolean } | null): void {
    const k = ghost ? `${ghost.trapId}|${ghost.valid}` : '';
    if (k !== this.ghostKey) {
      if (this.ghost) disposeTree(this.ghost);
      this.ghost = null;
      this.ghostKey = k;
      if (ghost) {
        this.ghost = this.buildTrap(ghost.trapId, undefined, 0.6).root;
        const { w, d } = TRAP_SPECS[ghost.trapId].footprint;
        const plate = new THREE.Mesh(new THREE.BoxGeometry(w, 0.03, d), new THREE.MeshBasicMaterial({ color: ghost.valid ? 0x39ff77 : 0xff3344, transparent: true, opacity: 0.55 }));
        plate.position.y = 0.03;
        this.ghost.add(plate);
        this.scene.add(this.ghost);
      }
    }
    if (ghost && this.ghost) {
      const c = footprintCenter(ghost.trapId, ghost.cell, ghost.rot);
      this.ghost.position.set(c.x, ghost.y, c.z);
      this.ghost.rotation.y = yawOf(ghost.rot);
    }
  }

  setAim(preview: AimPreview | null, power01 = 0): void {
    this.aimLine.visible = this.stopRing.visible = preview !== null;
    if (!preview) return;
    const dots: THREE.Vector3[] = [];
    let carry = 0;
    for (let i = 1; i < preview.points.length; i++) {
      const a = preview.points[i - 1]!;
      const b = preview.points[i]!;
      const from = new THREE.Vector3(a.x, a.y, a.z);
      const to = new THREE.Vector3(b.x, b.y, b.z);
      const length = from.distanceTo(to);
      for (; carry < length; carry += 0.28) dots.push(from.clone().lerp(to, carry / length));
      carry -= length;
    }
    this.aimLine.geometry.dispose();
    this.aimLine.geometry = new THREE.BufferGeometry().setFromPoints(dots);
    this.aimMaterial.color.setHSL(0.33 * (1 - power01), 1, 0.6);
    const stop = preview.estimatedStop;
    this.stopRing.position.set(stop.x, stop.y - BALL.radius + 0.03, stop.z);
    (this.stopRing.material as THREE.MeshBasicMaterial).color.set(preview.endsInVoid || preview.hitsHazard ? 0xff3344 : 0xffffff);
  }

  /** Horizontal camera axes. */
  axes(): { forward: Vec2; right: Vec2 } {
    const forward = { x: Math.cos(this.yaw), z: -Math.sin(this.yaw) };
    return { forward, right: { x: -forward.z, z: forward.x } };
  }

  orbit(dx: number, dy: number): void {
    this.yaw -= dx * 0.006;
    this.pitch = clamp(this.pitch + dy * 0.005, 0.12, 1.45);
  }

  zoom(delta: number): void {
    this.distance = clamp(this.distance * Math.exp(delta * 0.001), 3, 30);
  }

  pick(clientX: number, clientY: number): Vec3 | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.raycaster.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), this.camera);
    const hit = this.raycaster.intersectObjects(this.surfaces, false)[0];
    return hit ? { x: hit.point.x, y: hit.point.y, z: hit.point.z } : null;
  }

  render(dt: number, followId: string, balls: BallState[], pucks: PuckState[], motionOf: (uid: string) => TrapMotion | null): void {
    const seen = new Set<string>();
    for (const b of balls) {
      seen.add(b.playerId);
      let mesh = this.balls.get(b.playerId);
      if (!mesh) {
        mesh = new THREE.Mesh(this.ballGeometry, new THREE.MeshStandardMaterial({ color: b.playerId === followId ? 0xffffff : 0xff7a3d, roughness: 0.3, flatShading: true }));
        mesh.castShadow = true;
        this.balls.set(b.playerId, mesh);
        this.scene.add(mesh);
      }
      mesh.visible = b.mode !== 'dead';
      mesh.position.set(b.position.x, b.position.y, b.position.z);
      mesh.quaternion.set(b.rotation.x, b.rotation.y, b.rotation.z, b.rotation.w);
      if (b.playerId === followId) {
        if (b.mode !== 'dead') this.target.lerp(mesh.position, 1 - Math.exp(-9 * dt));
        this.hopRing.visible = b.mode === 'active' && b.hopAvailable && !b.asleep;
        this.hopRing.position.set(b.position.x, b.position.y - BALL.radius + 0.03, b.position.z);
      }
    }
    for (const [id, mesh] of this.balls) {
      if (seen.has(id)) continue;
      mesh.removeFromParent();
      (mesh.material as THREE.Material).dispose();
      this.balls.delete(id);
    }
    while (this.pucks.length < pucks.length) {
      const m = new THREE.Mesh(this.puckGeometry, this.puckMaterial);
      m.castShadow = true;
      this.pucks.push(m);
      this.scene.add(m);
    }
    this.pucks.forEach((m, i) => {
      const p = pucks[i];
      m.visible = p !== undefined;
      if (p) m.position.set(p.position.x, p.position.y, p.position.z);
    });
    for (const v of this.trapVisuals) {
      const motion = motionOf(v.trap.uid);
      if (!motion) continue;
      if (v.trap.trapId === 'saw') {
        v.moving.position.x = motion.offset;
        const blade = v.moving.children[0];
        if (blade) blade.rotation.z = motion.angle;
      } else v.moving.rotation.y = motion.angle;
      if (v.trap.trapId === 'piston' || v.trap.trapId==='moving_platform') v.moving.position.x = motion.offset;
      if (v.trap.trapId === 'spike_trap') v.moving.position.y = motion.offset - TRAPS.spike_trap.height + 0.01;
      if (v.trap.trapId === 'cannon' || v.trap.trapId === 'piston' || v.trap.trapId === 'spike_trap') {
        v.body?.emissive.setRGB(motion.telegraph, motion.telegraph * 0.2, 0);
      }
    }
    if (this.overhead) {
      this.camera.position.set(this.target.x * 0.3, 26, 0.01);
      this.camera.lookAt(this.target.x * 0.3, 0, 0);
    } else {
      const h = Math.cos(this.pitch) * this.distance;
      this.camera.position.set(this.target.x - Math.cos(this.yaw) * h, this.target.y + Math.sin(this.pitch) * this.distance, this.target.z + Math.sin(this.yaw) * h);
      this.camera.lookAt(this.target.x, this.target.y + 0.3, this.target.z);
    }
    this.renderer.render(this.scene, this.camera);
  }
}
