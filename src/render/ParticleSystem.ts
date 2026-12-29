import * as T from 'three';
import type { Quality, Vec3 } from '../types';
import { createRng } from '../core/shared';
import { release } from './AimVisualizer';

type Kind = 'grass' | 'spark' | 'bubble' | 'wind' | 'debris' | 'smoke' | 'confetti';
const palette: Record<Kind, number[]> = {
  grass: [0x62a928,0x32793e,0xd4e35d], spark: [0xffffaf,0xff8423,0xffd028],
  bubble: [0xffd446,0xff9812], wind: [0xe3fbff], debris: [0x553110,0xf7983c,0x9b6244],
  smoke: [0xbfc4c1,0x848893,0xe6e1d3], confetti: [0xffdc27,0xfb902a,0xffef76,0xfffffb,0xff4a79,0x41ffd3],
};
interface Particle {
  age: number; life: number; kind: Kind; color: T.Color;
  p: T.Vector3; v: T.Vector3; size: number;
}
const CAPACITY = 520;
const UP = new T.Vector3(0,1,0);

export class ParticleSystem {
  readonly root = new T.Group();
  quality: Quality = 'medium';
  private readonly rng = createRng(702589);
  private readonly pool: Particle[] = Array.from({length: CAPACITY}, () => ({
    age: 0, life: 0, kind: 'grass', color: new T.Color(), p: new T.Vector3(), v: new T.Vector3(), size: 0,
  }));
  private next = 0;
  private readonly mesh = new T.InstancedMesh(new T.IcosahedronGeometry(1,0),
    new T.MeshBasicMaterial({toneMapped:false}), CAPACITY);
  private readonly temp = new T.Object3D();
  private readonly labels: { el: HTMLDivElement; p: T.Vector3; age: number }[] = [];
  private readonly rings = Array.from({length: 5}, () => {
    const ring = new T.Mesh(new T.RingGeometry(.94,1,48),
      new T.MeshBasicMaterial({color:0xffffff, transparent:true, depthWrite:false, side:T.DoubleSide}));
    ring.rotation.x = -Math.PI/2;
    ring.visible = false;
    return ring;
  });
  private ringIndex = 0;

  constructor(private readonly container: HTMLElement) {
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.root.add(this.mesh, ...this.rings);
  }

  wave(at: Vec3, color: number, radius: number): void {
    const ring = this.rings[this.ringIndex++ % this.rings.length]!;
    ring.material.color.setHex(color);
    ring.material.opacity = .94;
    ring.position.copy(at);
    ring.position.y += .085;
    ring.scale.setScalar(.05);
    ring.userData.radius = radius;
    ring.visible = true;
  }

  burst(at: Vec3, kind: Kind, count: number, wind?: Vec3): void {
    const { rng } = this;
    const total = Math.ceil(count * ({low:.28,medium:.66,high:1}[this.quality]));
    for (let i=0; i<total; i++) {
      const item = this.pool[this.next++ % CAPACITY]!;
      item.age = 0;
      item.kind = kind;
      item.p.copy(at);
      item.color.setHex(rng.pick(palette[kind]));
      const spread = kind === 'confetti' || kind === 'debris' ? 3 : 1.6;
      item.v.set(rng.range(-spread, spread), rng.range(.8, 3.2), rng.range(-spread, spread));
      item.life = rng.range(.28,.65);
      item.size = rng.range(.02,.055);
      if (kind === 'confetti') {
        item.v.y += 3;
        item.life += .92;
      } else if (kind === 'smoke') {
        item.size *= 5;
        item.life += .35;
      } else if (kind === 'wind' && wind) {
        item.v.copy(wind);
        item.p.y += rng.range(.17,.8);
        item.life = .83;
      } else if (kind === 'grass' && wind) {
        item.v.add(wind).multiplyScalar(.58);
        item.life *= .58;
        item.size *= .68;
      } else if (kind === 'bubble') {
        item.p.x += rng.range(-.8,.8);
        item.p.z += rng.range(-.8,.8);
        item.v.set(0,.72,0);
      }
    }
  }

  callout(at: Vec3, text: string, color: string): void {
    if (this.labels.length >= 10) this.labels.shift()!.el.remove();
    const el = document.createElement('div');
    el.style.cssText = `position:absolute;left:0;top:0;pointer-events:none;z-index:2;
      white-space:nowrap;font:1000 clamp(14px,1.55vw,28px)/1 Arial,sans-serif;
      -webkit-text-stroke:.18em #132843;paint-order:stroke fill;text-shadow:0 .18em #132843;`;
    el.style.color = color;
    el.textContent = text;
    this.container.append(el);
    const p = new T.Vector3().copy(at);
    p.y += .65 + .52*this.labels.filter(a=>a.age < .65 && a.p.distanceTo(p)<2.8).length;
    this.labels.push({el,p,age:0});
  }

  update(dt: number, camera: T.Camera, width: number, height: number): void {
    let count = 0;
    const { temp, mesh } = this;
    for (const item of this.pool) {
      if (item.age >= item.life) continue;
      const {kind,p,v,life} = item;
      item.age += dt;
      const fade = Math.max(0,1-item.age/life);
      if (!['wind','bubble','smoke'].includes(kind)) v.y -= 9.5 * dt;
      p.addScaledVector(v, dt);
      temp.position.copy(p);
      const size = item.size * Math.sqrt(fade);
      temp.scale.setScalar(size);
      if (kind === 'smoke') temp.scale.multiplyScalar(2-fade);
      if (kind === 'confetti' || kind === 'grass') temp.scale.set(size,.2*size,2.1*size);
      if (kind === 'wind' || kind === 'spark') {
        temp.quaternion.setFromUnitVectors(UP,this.vector.copy(v).normalize());
        temp.scale.set(.36*size,kind === 'wind'?6*size:2*size,.36*size);
      } else temp.rotation.set(item.age*8,item.age*6,count+item.age*7);
      temp.updateMatrix();
      mesh.setMatrixAt(count, temp.matrix);
      mesh.setColorAt(count++,item.color);
    }
    mesh.count = count;
    if (count) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
    for (const ring of this.rings) {
      if (!ring.visible) continue;
      const fade = ring.material.opacity = Math.max(0, ring.material.opacity-dt*1.95);
      ring.scale.setScalar(ring.userData.radius*(1-fade*fade));
      ring.visible = fade > 0;
    }
    for (let i=this.labels.length-1;i>=0;i--) {
      const item = this.labels[i]!;
      const t = item.age += dt;
      if (t > 1.45) {
        item.el.remove();
        this.labels.splice(i,1);
        continue;
      }
      const screen = this.vector.copy(item.p).project(camera);
      const x = (1+screen.x)*width*.5, y = (1-screen.y)*height*.5-t*31;
      const scale = 1+.28*Math.sin(Math.min(1,t*5)*Math.PI);
      item.el.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%) scale(${scale}) rotate(-4deg)`;
      item.el.style.opacity = String(Math.abs(screen.z)>1 ? 0 : Math.min(1,(1.45-t)*3));
    }
  }

  private readonly vector = new T.Vector3();

  reset(): void {
    for (const label of this.labels.splice(0)) label.el.remove();
    for (const item of this.pool) item.life = 0;
    for (const ring of this.rings) ring.visible = false;
    this.mesh.count = 0;
  }
  dispose(): void { this.reset(); release(this.root); }
}

/** Short tapered strip in world space, cut at teleports and respawns. */
export class SpeedTrail {
  private readonly samples: T.Vector3[] = [];
  private readonly vertices = new T.BufferAttribute(new Float32Array(20*6),3);
  readonly mesh = new T.Mesh(new T.BufferGeometry(),new T.ShaderMaterial({
    transparent:true, depthWrite:false, side:T.DoubleSide,
    uniforms: {tint:{value:new T.Color()}, turbo:{value:0}},
    vertexShader:`
      varying vec2 trail;
      void main(){
        trail=uv;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }
    `,
    fragmentShader:`
      uniform vec3 tint;
      uniform float turbo;
      varying vec2 trail;
      void main(){
        float side=abs(trail.x*2.-1.);
        float core=1.-smoothstep(.15,.55,side);
        float alpha=(.63+.21*turbo)*(1.-smoothstep(.68,1.,side))*(1.-trail.y);
        gl_FragColor=vec4(mix(tint,vec3(1.),core*.64),alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  }));
  private lastTeleport = -1;
  private readonly side = new T.Vector3();
  private readonly head = new T.Vector3();
  constructor() {
    this.mesh.geometry.setAttribute('position', this.vertices);
    this.mesh.geometry.setAttribute('uv',new T.Float32BufferAttribute(
      Array.from({length:20},(_,i)=>[0,i/19,1,i/19]).flat(),2));
    this.mesh.geometry.setIndex(Array.from({length:19},(_,i)=>[2*i,2*i+1,2*i+2,2*i+2,2*i+1,2*i+3]).flat());
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }
  update(at: Vec3, color: string, fast: boolean, turbo: boolean, teleport: number): void {
    this.head.copy(at);
    if (!fast || teleport!==this.lastTeleport || (this.samples[0] && this.samples[0].distanceTo(this.head)>1.5)) this.samples.length = 0;
    this.lastTeleport=teleport;
    if (fast && (!this.samples[0] || this.samples[0].distanceTo(this.head)>.08)) {
      const next = this.samples.length === 20 ? this.samples.pop()! : new T.Vector3();
      this.samples.unshift(next.copy(at));
    }
    this.mesh.visible = this.samples.length>1;
    if (!this.mesh.visible) return;
    this.mesh.material.uniforms.tint.value.set(turbo?'#fff46a':color);
    this.mesh.material.uniforms.turbo.value=Number(turbo);
    for (let i=0;i<this.samples.length;i++) {
      const p = this.samples[i]!;
      this.side.subVectors(this.samples[Math.max(0,i-1)]!,this.samples[Math.min(i+1,this.samples.length-1)]!)
        .cross(UP).normalize().multiplyScalar((turbo?.17:.129)*(1-i/this.samples.length));
      this.vertices.setXYZ(2*i,p.x+this.side.x,p.y,p.z+this.side.z);
      this.vertices.setXYZ(2*i+1,p.x-this.side.x,p.y,p.z-this.side.z);
    }
    this.vertices.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0,6*(this.samples.length-1));
  }
  dispose(): void { release(this.mesh); }
}
