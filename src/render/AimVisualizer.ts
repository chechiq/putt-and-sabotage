import * as T from 'three';
import { GRID_STEP, RULES } from '../constants';
import { relief } from '../assets/Sculpt';
import { Putter } from './Putter';
import type { AimView, BallState, CourseDefinition, Vec3 } from '../types';

const white = 0xfffce9;
const green = new T.Color(0x00e79c), gold = new T.Color(0xffbf11), red = new T.Color(0xf92045);
const segments = 10;

function chevron(length: number, width: number, notch: number) {
  const shape = new T.Shape();
  shape.moveTo(0,-width);
  shape.lineTo(length,-width);
  shape.lineTo(length+notch,0);
  shape.lineTo(length,width);
  shape.lineTo(0,width);
  shape.lineTo(notch,0);
  shape.closePath();
  return relief(shape,.034,.006).rotateX(-Math.PI/2);
}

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
  private readonly putter = new Putter();
  private readonly dots = new T.InstancedMesh(new T.IcosahedronGeometry(.032, 1),
    new T.MeshBasicMaterial({ color: white, toneMapped: false }), 180);
  private readonly power = new T.Group();
  private readonly bars = new T.InstancedMesh(chevron(.103,.111,.065),
    new T.MeshBasicMaterial({toneMapped:false}), segments);
  private readonly arrow = new T.Mesh(chevron(.11,.222,.21),
    new T.MeshStandardMaterial({roughness:.36, emissiveIntensity:2.1}));
  private readonly bounces = new T.InstancedMesh(
    new T.TorusGeometry(.181,.024,6,36).rotateX(-Math.PI/2),
    new T.MeshBasicMaterial({color:0xffc33c,toneMapped:false}), 3);
  private readonly hop = new T.Mesh(new T.RingGeometry(.285, .32, 48),
    new T.MeshBasicMaterial({ color: 0x7affff, toneMapped: false, transparent: true, opacity: .9, side: T.DoubleSide }));
  private readonly tip = new T.Mesh(new T.TorusGeometry(.14,.02,6,36),
    new T.MeshBasicMaterial({ color: white, toneMapped: false }));

  constructor() {
    this.power.add(this.bars,this.arrow);
    this.root.add(this.dots, this.power, this.hop, this.tip,this.putter.root,this.bounces);
    this.dots.frustumCulled = this.bounces.frustumCulled = this.bars.frustumCulled = false;
    this.hop.rotation.x = this.tip.rotation.x = -Math.PI / 2;
    const matrix = new T.Matrix4(), tint = new T.Color();
    for (let i=0; i<segments; i++) {
      const ratio = i/(segments-1);
      this.bars.setMatrixAt(i,matrix.makeScale(1,1,.65+ratio*.52)
        .setPosition(.52+i*.16,.096*ratio*ratio,0));
      tint.copy(green).lerp(gold,Math.min(1,ratio*1.65)).lerp(red,Math.max(0,ratio*2.5-1.5));
      this.bars.setColorAt(i,tint);
    }
    this.hop.visible = false;
    this.set(null);
  }

  strike(): void { this.putter.strike(); }

  update(ball: BallState | undefined, t: number, dt: number): void {
    this.putter.update(dt);
    this.hop.visible = !!ball?.hopAvailable && ball.mode === 'active' && !ball.asleep;
    if (!ball || !this.hop.visible) return;
    this.hop.position.copy(ball.position);
    this.hop.position.y -= .107;
    this.hop.scale.setScalar(1 + .08 * Math.cos(t * 9));
  }

  /** The controller passes PhysicsWorld.raycastAimPreview with the two-bounce limit. */
  set(aim: AimView | null): void {
    this.putter.aim(aim);
    this.power.visible = this.dots.visible = this.tip.visible = this.bounces.visible = !!aim;
    if (!aim) return;
    this.power.position.copy(aim.origin);
    this.power.position.y -= .018;
    const { points, hitsHazard, endsInVoid, bounces = [] } = aim.preview;
    const next = points[1] ?? aim.origin;
    const rise = next.y-aim.origin.y;
    const run = Math.hypot(next.x-aim.origin.x,next.z-aim.origin.z);
    const pitch = run > .01 ? T.MathUtils.clamp(Math.atan2(rise,run),-.46,.46) : 0;
    this.power.rotation.set(0,Math.atan2(-aim.dir.z,aim.dir.x),pitch,'YXZ');
    this.bars.count = Math.max(1,Math.ceil(segments*aim.power01));
    const ratio = this.bars.count/segments;
    this.arrow.position.set(.52+.16*this.bars.count,.096*ratio*ratio,0);
    this.bars.getColorAt(this.bars.count-1,this.arrow.material.color);
    this.arrow.material.emissive.copy(this.arrow.material.color);
    this.tip.material.color.setHex(endsInVoid || hitsHazard ? 0xff514b : 0xffda28);
    this.tip.position.copy(points[points.length - 1] ?? aim.origin);
    let count = 0, gap = this.arrow.position.x+.45;
    const start = new T.Vector3(), end = new T.Vector3(), point = new T.Vector3();
    const matrix = new T.Matrix4();
    this.bounces.count = Math.min(bounces.length,this.bounces.instanceMatrix.count);
    for (let i=0; i<this.bounces.count; i++) {
      const hit = bounces[i];
      this.bounces.setMatrixAt(i,matrix.makeTranslation(hit.x,hit.y,hit.z));
    }
    this.bounces.instanceMatrix.needsUpdate = true;
    for (let i = 1; i < points.length; i++) {
      start.copy(points[i - 1]!);
      end.copy(points[i]!);
      const length = start.distanceTo(end);
      if (length > 1 || length < 1e-5) continue; // portal discontinuity or duplicate contact
      while (gap <= length && count < this.dots.instanceMatrix.count) {
        point.lerpVectors(start, end, gap / length);
        this.dots.setMatrixAt(count++, matrix.makeTranslation(point));
        gap += .32 + Math.min(.38,count*.008);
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
  private readonly guide = new T.Mesh(new T.CylinderGeometry(.042,.042,1,8),
    new T.MeshBasicMaterial({color:0xffff68,depthTest:false,transparent:true,opacity:.94}));
  private readonly guideOutline = new T.Mesh(new T.CylinderGeometry(.076,.076,1,8),
    new T.MeshBasicMaterial({color:0x152941,depthTest:false,transparent:true,opacity:.88}));
  private readonly foot = new T.Mesh(new T.RingGeometry(.171,.243,26).rotateX(-Math.PI/2),
    new T.MeshBasicMaterial({color:0x94fff7,depthTest:false,transparent:true,side:T.DoubleSide}));
  private readonly voidGrid: T.Mesh<T.PlaneGeometry,T.ShaderMaterial>;
  private readonly link = new T.Line(new T.BufferGeometry(), new T.LineDashedMaterial({
    color: 0xfffbad, dashSize: .22, gapSize: .10, toneMapped: false,
  }));

  constructor(course: CourseDefinition) {
    const vertices: number[] = [];
    for (const {vertices: p, indices} of course.surfaceMeshes) {
      for (const index of indices) {
        const j=index*3;
        vertices.push(p[j],p[j+1]+.021,p[j+2]);
      }
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
    this.grid = new T.Mesh(geometry, new T.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: {
        tee: { value: new T.Vector2(course.tee.x, course.tee.z) },
        cup: { value: new T.Vector2(course.cup.x, course.cup.z) },
        cursor: { value: new T.Vector2() }, time: { value: 0 },
      },
      vertexShader: `
        varying vec2 v;
        void main() {
          v=(modelMatrix*vec4(position,1.)).xz;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader: `
        varying vec2 v;
        uniform vec2 tee,cup,cursor;
        uniform float time;
        void main(){
          vec2 cells=v/${GRID_STEP.toFixed(2)};
          vec2 uv=abs(fract(cells+.5)-.5)/max(fwidth(cells),vec2(.0001));
          float line=1.-smoothstep(.25,1.05,min(uv.x,uv.y));
          float fade=1.-smoothstep(1.,6.,distance(v.xy,cursor));
          float d=min(distance(v.xy,tee)-${RULES.noBuildTeeRadius.toFixed(2)},distance(v.xy,cup)-${RULES.noBuildCupRadius.toFixed(2)});
          float rim=1.-smoothstep(.04,.085,abs(d));
          float blocked=1.-step(.0,d);
          float alpha=line*(.125+.44*fade);
          float pulse=.75+.2*sin(time*4.);
          gl_FragColor=vec4(mix(vec3(.95,1.,.99),vec3(1.,.14,.19),max(rim,blocked)),
                            max(alpha,pulse*max(.34*blocked,rim)));
          #ifdef VOID_GRID
            gl_FragColor.a *= 1.-smoothstep(.75,2.4,distance(v,cursor));
          #endif
          #include <colorspace_fragment>
        }`,
    }));
    this.voidGrid=new T.Mesh(new T.PlaneGeometry(5,5).rotateX(-Math.PI/2),this.grid.material.clone());
    this.voidGrid.material.defines = {VOID_GRID:1};
    this.voidGrid.material.uniforms = this.grid.material.uniforms;
    this.guideOutline.renderOrder=7;
    this.guide.renderOrder=this.foot.renderOrder=8;
    this.guideOutline.visible=this.voidGrid.visible=this.guide.visible=this.foot.visible=false;
    this.link.visible = false;
    this.link.frustumCulled = false;
    this.root.add(this.grid,this.voidGrid,this.guideOutline,this.guide,this.foot,this.link);
    this.root.visible = false;
  }

  update(t: number): void { this.grid.material.uniforms.time!.value = t; }

  cursor(point: Vec3 | null, ground: number | null, deck: number, portal?: Vec3): void {
    this.link.visible = !!portal && !!point;
    this.voidGrid.visible = !!point && ground===null;
    this.guideOutline.visible=this.guide.visible=this.foot.visible = !!point && (ground===null || Math.abs(ground-point.y)>.08);
    if (!point) return;
    this.voidGrid.position.set(point.x,deck-.018,point.z);
    const footY = ground ?? Math.min(deck-.25,point.y-1.6);
    this.guide.position.set(point.x,(point.y+footY)/2,point.z);
    this.guide.scale.y = Math.abs(point.y-footY);
    this.guideOutline.position.copy(this.guide.position);
    this.guideOutline.scale.copy(this.guide.scale);
    this.foot.position.set(point.x,footY+.018,point.z);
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
