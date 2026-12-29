import * as T from 'three';
import { BALL, TRAPS, TRAP_SPECS } from '../constants';
import type { BallModel, CourseDefinition, IAssetFactory, PlayerProfile, TrapId, TrapModel } from '../types';
import { buildCourse } from './CourseModel';
import { ProceduralTextures } from './ProceduralTextures';
import { add, release } from './Sculpt';
import { crateTemplate, flagTemplate, hatTemplate, pennantTemplate, puckTemplate, skyDome } from './Toys';
import { animateTrap, trapTemplate } from './TrapModels';

type Appearance = Pick<PlayerProfile,'color'|'hatId'|'pattern'>;

/** Thumbnails use the actual game meshes and lights in a second, small offscreen context. */
class IconStudio {
  private readonly renderer = new T.WebGLRenderer({alpha:true,antialias:true});
  private readonly scene = new T.Scene();
  private readonly camera = new T.OrthographicCamera(-1,1,1,-1,.01,60);
  private readonly cache = new Map<string,string>();

  constructor() {
    this.renderer.setSize(160,160,false);
    this.renderer.toneMapping=T.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure=1.1;
    this.scene.add(new T.HemisphereLight(0xfffaff,0xd4cbee,1.98));
    add(this.scene,new T.DirectionalLight(0xfff0ce,2.7),2,3,3);
    add(this.scene,new T.DirectionalLight(0xbde4ff,2.2),-2,2,-3);
  }

  get(key:string, generate:()=>{root:T.Object3D;dispose():void}, side:number, up:number) {
    const cached=this.cache.get(key);
    if(cached) return cached;
    const model = generate();
    try {
      this.scene.add(model.root);
      this.camera.position.set(side,up,1).setLength(8);
      this.camera.lookAt(0,0,0);
      this.camera.updateMatrixWorld();
      this.camera.zoom=1;
      this.camera.updateProjectionMatrix();
      model.root.updateMatrixWorld(true);
      const projected = new T.Box3();
      const p=new T.Vector3();
      // Project actual vertices; a transformed object AABB would leave too much space.
      model.root.traverseVisible(o=>{
        if(!(o instanceof T.Mesh)) return;
        const pos=o.geometry.getAttribute('position');
        for(let i=0;i<pos.count;i++) {
          projected.expandByPoint(p.fromBufferAttribute(pos,i).applyMatrix4(o.matrixWorld).project(this.camera));
        }
      });
      const center=projected.getCenter(new T.Vector3());
      const size=projected.getSize(new T.Vector3());
      const offset=center.setZ(0).applyQuaternion(this.camera.quaternion);
      this.camera.position.add(offset);
      this.camera.zoom=1.84/Math.max(size.x,size.y,.01);
      this.camera.updateProjectionMatrix();
      this.renderer.render(this.scene,this.camera);
      const url=this.renderer.domElement.toDataURL('image/png');
      // Configurable colours should never grow the thumbnail cache without bound.
      if(this.cache.size>=120) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(key,url);
      return url;
    } finally { model.dispose(); }
  }

  dispose() {
    this.cache.clear();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

export class AssetFactory implements IAssetFactory {
  private readonly maps = new ProceduralTextures();
  private readonly templates = new Map<string,T.Object3D>();
  private readonly sphere = new T.SphereGeometry(BALL.radius,48,32);
  private studio?: IconStudio;

  private cached(key:string, create:()=>T.Object3D) {
    let source=this.templates.get(key);
    if(!source) {
      source=create();
      this.templates.set(key,source);
    }
    return source;
  }

  createBall(profile: Appearance):BallModel {
    const root=new T.Group();
    const map=this.maps.ball(profile.pattern,profile.color);
    const skin=new T.MeshPhysicalMaterial({
      map,bumpMap:this.maps.dimples,bumpScale:.00165,roughness:.275,
      clearcoat:.7, clearcoatRoughness:.15,
    });
    const body=add(root,new T.Mesh(this.sphere,skin));
    body.castShadow=body.receiveShadow=true;
    const hat=add(root,this.cached('hat:'+profile.hatId,()=>hatTemplate(profile.hatId)).clone());
    return {
      root,body,hat,
      dispose() {
        root.removeFromParent();
        map.dispose();
        skin.dispose();
      },
    };
  }

  private model(id:TrapId,variant:boolean) {
    const template=this.cached('trap:'+id+':'+variant,()=>trapTemplate(id,this.maps,variant));
    return animateTrap(template.clone());
  }

  createTrap(id:TrapId,ownerColor:string,portalRole?:'blue'|'orange'):TrapModel {
    const model=this.model(id,portalRole==='orange');
    const {w,d}=TRAP_SPECS[id].footprint;
    const pennant=add(model.root,this.cached('pennant',pennantTemplate).clone(),-.48*w,0,-.46*d);
    const cloth=pennant.getObjectByName('owner') as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>;
    const mat=cloth.material=cloth.material.clone();
    mat.color.set(ownerColor);
    return {
      ...model,
      dispose() { mat.dispose(); model.dispose(); },
    };
  }

  createPuck() {
    const puck=this.cached('puck',puckTemplate).clone();
    puck.castShadow=true;
    return puck;
  }

  createCourse(course:CourseDefinition) { return buildCourse(course,this.maps); }

  // Singletons retain their per-instance update closures across course switches.
  createFlag(color:string) { return this.cached('flag:'+color,()=>flagTemplate(color)); }
  createCrate() { return this.cached('crate',()=>crateTemplate(this.maps)); }
  createSky() { return this.cached('sky',skyDome); }

  createTrapIcon(id:TrapId,superBomb:boolean) {
    const studio=this.studio??=new IconStudio();
    const isFlat=['boost','ice','glue'].includes(id);
    return studio.get(id+':'+superBomb,()=>{
      const model=this.model(id,superBomb && id==='bomb');
      for (const name of ['air','gravity']) {
        const range=model.root.getObjectByName(name);
        if(range) range.visible=false;
      }
      if (id==='spring_pad') model.pulse();
      const offset=id==='spike_trap'?TRAPS.spike_trap.height:id==='piston'?.26:0;
      model.update({angle:.42,offset,telegraph:.72},.08);
      if(id==='portal') {
        const second=this.cached('trap:portal:true',()=>trapTemplate(id,this.maps,true)).clone();
        model.root.position.z=-.49;
        add(model.root,second,-.28,0,.98);
      }
      return model;
    },id==='portal'?2.15:id==='fan'||id==='cannon'?1.5:.48,isFlat?1.32:.63);
  }

  createBallIcon(profile:Appearance) {
    return (this.studio??=new IconStudio()).get(
      [profile.color,profile.pattern,profile.hatId].join(':'),()=>this.createBall(profile),.31,.28);
  }

  /** Called after scene instances have been detached. Keep only the persistent
   * lobby props and the bounded PNG cache between matches. */
  releaseMatch() {
    for (const [key,source] of this.templates) {
      if (key==='sky' || key==='crate' || key.startsWith('flag:')) continue;
      release(source);
      this.templates.delete(key);
    }
    this.maps.dimples.dispose();
    this.maps.hazard.dispose();
    this.sphere.dispose();
  }

  dispose() {
    this.studio?.dispose();
    this.studio=undefined;
    this.maps.dispose();
    this.sphere.dispose();
    for(const source of this.templates.values()) release(source);
    this.templates.clear();
  }
}
