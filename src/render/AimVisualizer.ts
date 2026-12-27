import * as T from 'three';
import { BALL, RULES } from '../constants';
import type { AimView, BallState, CourseDefinition, Vec3 } from '../types';

const white = 0xfffce9;
const projected = `
  void main(){
    gl_Position=projectionMatrix * modelViewMatrix * vec4(position,1.);
  }`;

/** Disposal only for unique, non-factory-owned meshes. */
export function release(root: T.Object3D): void {
  root.traverse(node => {
    if (node instanceof T.Mesh || node instanceof T.Line) {
      node.geometry.dispose();
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      for (const material of materials) material.dispose();
      if (node instanceof T.InstancedMesh) node.dispose();
    }
  });
  root.removeFromParent();
}

export class AimVisualizer {
  readonly root = new T.Group();
  private readonly dots = new T.InstancedMesh(new T.IcosahedronGeometry(.043, 1),
    new T.MeshBasicMaterial({ color: white, toneMapped: false }), 180);
  private readonly power = new T.Mesh(new T.PlaneGeometry(1.6, 1.6),
    new T.ShaderMaterial({
      uniforms: { amount: { value: 0 } },
      transparent: true, depthWrite: false,
      vertexShader: `varying vec2 v; ${projected.replace('gl_Position', 'v=position.xy;gl_Position')}`,
      fragmentShader: `
        varying vec2 v;
        uniform float amount;
        void main(){
          float r=length(v);
          float theta=fract(atan(v.x,v.y)/6.2831853+1.);
          vec3 warm=mix(vec3(.16,.97,.99),vec3(1.,.86,.19),smoothstep(.15,.65,amount));
          warm=mix(warm,vec3(1.,.24,.08),smoothstep(.75,1.,amount));
          float fill=step(theta,amount);
          float ring=1.-smoothstep(.043,.056,abs(r-.56));
          float glow=1.-smoothstep(.05,.21,abs(r-.56));
          gl_FragColor=vec4(mix(vec3(.09,.2,.29),warm,fill), max(ring,glow*.52));
        }`,
    }));
  private readonly hop = new T.Mesh(new T.RingGeometry(.285, .32, 48),
    new T.MeshBasicMaterial({ color: 0x7affff, toneMapped: false, transparent: true, opacity: .9, side: T.DoubleSide }));
  private readonly tip = new T.Mesh(new T.TorusGeometry(.14,.02,6,36),
    new T.MeshBasicMaterial({ color: white, toneMapped: false }));

  constructor() {
    this.root.add(this.dots, this.power, this.hop, this.tip);
    this.dots.frustumCulled = false;
    this.power.rotation.x = this.hop.rotation.x = this.tip.rotation.x = -Math.PI / 2;
    this.hop.visible = false;
    this.set(null);
  }

  updateHop(ball: BallState | undefined, t: number): void {
    this.hop.visible = !!ball?.hopAvailable && ball.mode === 'active' && !ball.asleep;
    if (!ball || !this.hop.visible) return;
    this.hop.position.copy(ball.position);
    this.hop.position.y -= .107;
    this.hop.scale.setScalar(1 + .08 * Math.cos(t * 9));
  }

  /** The controller passes PhysicsWorld.raycastAimPreview with the two-bounce limit. */
  set(aim: AimView | null): void {
    this.power.visible = this.dots.visible = this.tip.visible = !!aim;
    if (!aim) return;
    this.power.position.copy(aim.origin);
    this.power.position.y -= BALL.radius - .045;
    this.power.material.uniforms.amount!.value = aim.power01;
    const { points, hitsHazard, endsInVoid } = aim.preview;
    this.tip.material.color.setHex(endsInVoid || hitsHazard ? 0xff514b : 0xffda28);
    this.tip.position.copy(points[points.length - 1] ?? aim.origin);
    let count = 0, gap = .29;
    const start = new T.Vector3(), end = new T.Vector3(), point = new T.Vector3();
    const matrix = new T.Matrix4();
    for (let i = 1; i < points.length; i++) {
      start.copy(points[i - 1]!);
      end.copy(points[i]!);
      const length = start.distanceTo(end);
      while (gap <= length && count < this.dots.instanceMatrix.count) {
        point.lerpVectors(start, end, gap / length);
        this.dots.setMatrixAt(count++, matrix.makeTranslation(point));
        gap += .26;
      }
      gap -= length;
    }
    this.dots.count = count;
    this.dots.instanceMatrix.needsUpdate = true;
  }

  dispose(): void { release(this.root); }
}

/** Rasterize the grid in world metres directly on the course triangles, including slopes. */
export class BuildOverlay {
  readonly root = new T.Group();
  private readonly grid: T.Mesh<T.BufferGeometry, T.ShaderMaterial>;
  private readonly link = new T.Line(new T.BufferGeometry(), new T.LineDashedMaterial({
    color: 0xfffbad, dashSize: .22, gapSize: .10, toneMapped: false,
  }));

  constructor(course: CourseDefinition) {
    const vertices: number[] = [];
    const forbidden: number[] = [];
    for (const {vertices: p, indices} of course.surfaceMeshes) {
      for (let i = 0; i < indices.length; i += 3) {
        const ids = [indices[i]! * 3, indices[i+1]! * 3, indices[i+2]! * 3];
        const cx = ids.reduce((a,j) => a+p[j]!, 0) / 3;
        const cz = ids.reduce((a,j) => a+p[j+2]!, 0) / 3;
        const x=Math.floor(cx), z=Math.floor(cz);
        const blocked = course.noBuildZones.some(b => x+1>b.minX && x<b.maxX && z+1>b.minZ && z<b.maxZ);
        for (const j of ids) {
          vertices.push(p[j]!, p[j+1]!+.021, p[j+2]!);
          forbidden.push(Number(blocked));
        }
      }
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
    geometry.setAttribute('blocked', new T.Float32BufferAttribute(forbidden, 1));
    this.grid = new T.Mesh(geometry, new T.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: {
        tee: { value: new T.Vector2(course.tee.x, course.tee.z) },
        cup: { value: new T.Vector2(course.cup.x, course.cup.z) },
        cursor: { value: new T.Vector2() }, time: { value: 0 },
      },
      vertexShader: `
        attribute float blocked;
        varying vec3 v;
        void main() {
          v=vec3(position.xz, blocked);
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader: `
        varying vec3 v;
        uniform vec2 tee,cup,cursor;
        uniform float time;
        void main(){
          vec2 uv=abs(fract(v.xy+.5)-.5)/max(fwidth(v.xy),vec2(.0001));
          float line=1.-smoothstep(.25,1.05,min(uv.x,uv.y));
          float fade=1.-smoothstep(1.,6.,distance(v.xy,cursor));
          float d=min(distance(v.xy,tee)-${RULES.noBuildTeeRadius.toFixed(2)},distance(v.xy,cup)-${RULES.noBuildCupRadius.toFixed(2)});
          float rim=1.-smoothstep(.04,.085,abs(d));
          float blocked=max(v.z,1.-step(.0,d));
          float alpha=line*(.2+.65*fade);
          float pulse=.75+.2*sin(time*4.);
          gl_FragColor=vec4(mix(vec3(.95,1.,.99),vec3(1.,.14,.19),max(rim,blocked)),
                            max(alpha,pulse*max(.34*blocked,rim)));
        }`,
    }));
    this.link.visible = false;
    this.link.frustumCulled = false;
    this.root.add(this.grid, this.link);
    this.root.visible = false;
  }

  update(t: number): void { this.grid.material.uniforms.time!.value = t; }

  cursor(point: Vec3 | null, portal?: Vec3): void {
    this.link.visible = !!portal && !!point;
    if (!point) return;
    this.grid.material.uniforms.cursor!.value.set(point.x, point.z);
    if (!portal) return;
    const a = new T.Vector3().copy(portal), b = new T.Vector3().copy(point);
    a.y += .45; b.y += .45;
    const mid = a.clone().lerp(b, .5);
    mid.y += 1.2 + a.distanceTo(b)*.23;
    const path = new T.QuadraticBezierCurve3(a, mid, b);
    const points = path.getPoints(48);
    this.link.geometry.setFromPoints(points);
    const attr = this.link.geometry.getAttribute('lineDistance');
    if (!attr) this.link.computeLineDistances();
    else {
      let total = 0;
      for (let i=1; i<points.length; i++) attr.setX(i, total += points[i].distanceTo(points[i-1]));
      attr.needsUpdate = true;
    }
  }

  dispose(): void { release(this.root); }
}
