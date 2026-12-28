import * as T from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { BALL, CUP, tauntLines, TRAPS } from '../constants';
import { createRng, yawOf, forwardOf, rotatedFootprint } from '../core/shared';
import { trapPosition } from '../core/BuildGrid';
import { trapMotion } from '../traps/motion';
import type {
  AimView, BallModel, CameraMode, CourseDefinition, CourseModel, GhostView, IAssetFactory,
  ISceneManager, PlayerProfile, Quality, RenderFrame, TrapModel, TrapMotion, TrapState, Vec3, VfxEvent,
} from '../types';
import { CameraController } from './CameraController';
import { AimVisualizer, BuildOverlay, release } from './AimVisualizer';
import { ParticleSystem, SpeedTrail } from './ParticleSystem';

interface BallVisual {
  model: BallModel;
  trail: SpeedTrail;
  turboUntil: number;
  shadow: T.Mesh<T.CircleGeometry,T.MeshBasicMaterial>;
}
interface Placed {
  model: TrapModel;
  state: TrapState;
  restore?: () => void;
}
interface Ghost {
  trapId: GhostView["trapId"];
  key: string;
  model: TrapModel;
  tint: (color:string)=>void;
  base: T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>;
  restore: () => void;
}
// Preserve the model's vertex paint, lighting and animated shader details.
function ghostMaterials(root:T.Object3D) {
  const swaps: {mesh:T.Mesh; original:T.Material; preview:T.MeshStandardMaterial; color:T.Color}[]=[];
  root.traverse(mesh=>{
    if(!(mesh instanceof T.Mesh) || Array.isArray(mesh.material)) return;
    mesh.castShadow=false;
    const original=mesh.material;
    if(original instanceof T.ShaderMaterial) return;
    const color=original.color?.clone() ?? new T.Color(0xffffff);
    const preview=new T.MeshStandardMaterial({
      vertexColors:!!original.vertexColors, map:original.map ?? null, side:original.side,
      transparent:true, opacity:.64, depthWrite:false, roughness:.74, emissiveIntensity:.28,
    });
    swaps.push({mesh,original,preview,color});
    mesh.material=preview;
  });
  const owner=new T.Color();
  return {
    tint(value:string) {
      owner.set(value);
      for(const {preview,color} of swaps) {
        preview.color.copy(color).lerp(owner,.65);
        preview.emissive.copy(owner);
      }
    },
    restore() {
      for(const {mesh,original,preview} of swaps) {
        mesh.material=original;
        preview.dispose();
      }
    },
  };
}

function tintObjects(root: T.Object3D, mat: T.Material): () => void {
  const saved = new Map<T.Mesh,T.Material|T.Material[]>();
  root.traverse(obj => {
    if (!(obj instanceof T.Mesh)) return;
    saved.set(obj,obj.material);
    obj.material = mat;
  });
  return () => { for (const [obj,original] of saved) obj.material = original; };
}

function makeClouds(): T.InstancedMesh {
  const rng = createRng(3494);
  const clouds = new T.InstancedMesh(new T.IcosahedronGeometry(1,1),
    new T.MeshStandardMaterial({color:0xffffff,flatShading:true,emissive:0x9fc3ec,emissiveIntensity:.75}), 168);
  const puff = new T.Object3D();
  for (let i=0;i<24;i++) {
    const a = i * Math.PI / 12;
    const r = rng.range(14,48);
    const y = rng.range(-15,-6);
    for (let j=0;j<7;j++) {
      puff.position.set(Math.sin(a)*r + (j-3)*1.25, y + rng.next(), Math.cos(a)*r+rng.range(-1,1));
      puff.scale.set(2.4, rng.range(1,2.4)*(1-Math.abs(j-3)*.14), 2);
      puff.updateMatrix();
      clouds.setMatrixAt(i*7+j, puff.matrix);
    }
  }
  return clouds;
}

export class SceneManager implements ISceneManager {
  private readonly scene = new T.Scene();
  private readonly sun = new T.DirectionalLight(0xffedcb, 2.45);
  private readonly camera = new CameraController();
  private readonly ray = new T.Raycaster();
  private readonly aim = new AimVisualizer();
  private readonly clouds = makeClouds();
  private readonly red = new T.MeshBasicMaterial({ color:0xff2e43, toneMapped:false });
  private renderer!: T.WebGLRenderer;
  private environment!: T.WebGLRenderTarget;
  private container!: HTMLElement;
  private assets!: IAssetFactory;
  private sky!: T.Object3D;
  private flag!: T.Object3D;
  private crate?: T.Object3D;
  private course!: CourseDefinition;
  private island?: CourseModel;
  private overlay?: BuildOverlay;
  private sampler?: CourseDefinition['getSurfaceHeightAt'];
  private fx!: ParticleSystem;
  private quality: Quality = 'medium';
  private surfaces: T.Object3D[] = [];
  private readonly players = new Map<string,PlayerProfile>();
  private readonly balls = new Map<string,BallVisual>();
  private readonly placed = new Map<string,Placed>();
  private readonly ghosts = new Map<string,Ghost>();
  private readonly pucks: T.Object3D[] = [];
  private readonly podium = new T.Group();
  private readonly facing = new T.Mesh(new T.ShapeGeometry(new T.Shape([
    new T.Vector2(-.35,.24),new T.Vector2(-.06,.24),new T.Vector2(.29,0),
    new T.Vector2(-.06,-.24),new T.Vector2(-.35,-.24),new T.Vector2(.01,0)
  ])).rotateX(-Math.PI/2),new T.MeshBasicMaterial({color:0x102e52,depthTest:false,toneMapped:false,transparent:true}));
  private readonly winners: BallModel[] = [];
  private time = 0;
  private hitStop = 0;
  private phase?: RenderFrame['phase'];
  private modeTime = 0;
  private nextAmbient = 0;
  private nextConfetti = 0;
  private width = 0;
  private height = 0;

  init(container: HTMLElement, assets: IAssetFactory): void {
    this.container = container;
    this.assets = assets;
    const renderer = this.renderer = new T.WebGLRenderer({ antialias:true, alpha:false });
    renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none';
    container.append(renderer.domElement);
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = .92;
    renderer.shadowMap.type = T.PCFShadowMap;
    const room = new RoomEnvironment();
    const pmrem = new T.PMREMGenerator(renderer);
    this.environment = pmrem.fromScene(room,.05);
    room.dispose();
    pmrem.dispose();
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = .42;
    this.sun.position.set(-11,21,10);
    this.sun.castShadow = true;
    const shadow = this.sun.shadow;
    Object.assign(shadow.camera,{left:-17,right:17,top:17,bottom:-17,near:.5,far:65});
    shadow.camera.updateProjectionMatrix();
    shadow.bias = -.0005;
    shadow.normalBias = .02;
    shadow.radius = 2;
    this.fx = new ParticleSystem(container);
    this.sky = assets.createSky();
    this.flag = assets.createFlag('#ff3845');
    this.facing.visible=false;
    this.facing.renderOrder=10;
    this.scene.add(this.facing);
    this.scene.add(this.sky, this.sun, this.flag, new T.HemisphereLight(0xe9f9ff,0xffd5a5,1.25),
      this.clouds, this.aim.root, this.fx.root, this.podium);
    if ('createCrate' in assets && typeof assets.createCrate === 'function') {
      const crate: T.Object3D = assets.createCrate();
      this.crate = crate;
      crate.visible = false;
      this.scene.add(crate);
    }
    this.setQuality(this.quality);
  }

  loadCourse(course: CourseDefinition): void {
    this.setPlayers([]);
    for (const puck of this.pucks.splice(0)) puck.removeFromParent();
    this.setTraps([]);
    this.setGhosts([]);
    this.setPodium(null);
    this.fx.reset();
    this.setAim(null);
    this.island?.root.removeFromParent();
    this.island?.dispose();
    this.overlay?.dispose();
    this.overlay = new BuildOverlay(course);
    this.course = course;
    this.island = this.assets.createCourse(course);
    this.surfaces = [];
    this.island.root.traverse(node => { if (node.userData.surface) this.surfaces.push(node); });
    this.scene.add(this.island.root, this.overlay.root);
    this.island.root.updateMatrixWorld(true);
    this.flag.position.copy(course.cup);
    this.camera.load(course);
  }

  setSurfaceSampler(sample: CourseDefinition['getSurfaceHeightAt']): void {
    this.sampler = sample;
  }
  hideCoin(uid: string, hidden: boolean): void {
    const obj = this.placed.get(uid);
    if (obj?.state.trapId === 'gold_coin') obj.model.root.visible = !hidden;
  }

  setPlayers(players: readonly PlayerProfile[]): void {
    for (const {model,trail,shadow} of this.balls.values()) {
      model.root.removeFromParent();
      model.dispose();
      trail.dispose();
      release(shadow);
    }
    this.balls.clear();
    this.players.clear();
    for (const p of players) {
      this.players.set(p.id,p);
      const model = this.assets.createBall(p);
      const shadow = new T.Mesh(new T.CircleGeometry(.21,24),
        new T.MeshBasicMaterial({color:0x153539,transparent:true,opacity:.35,depthWrite:false}));
      shadow.rotation.x = -Math.PI/2;
      model.root.visible = shadow.visible = false;
      const trail = new SpeedTrail();
      this.scene.add(model.root,shadow,trail.mesh);
      this.balls.set(p.id,{model,trail,shadow,turboUntil:0});
    }
  }

  setTraps(traps: readonly TrapState[]): void {
    for (const [uid, obj] of this.placed) {
      if (traps.some(t=>t.uid===uid)) continue;
      obj.restore?.();
      obj.model.root.removeFromParent();
      obj.model.dispose();
      this.placed.delete(uid);
    }
    for (const state of traps) {
      if (this.placed.has(state.uid)) {
        this.hideCoin(state.uid,false);
        continue;
      }
      const color = this.players.get(state.ownerId)?.color ?? '#ffffff';
      const model = this.assets.createTrap(state.trapId,color,state.portalRole);
      model.root.position.copy(state.position);
      model.root.rotation.y = yawOf(state.rot);
      this.scene.add(model.root);
      this.placed.set(state.uid,{state,model});
    }
  }

  private clearGhost(g: Ghost): void {
    g.restore();
    g.model.root.removeFromParent();
    g.model.dispose();
    release(g.base);
  }

  setGhosts(ghosts: readonly GhostView[]): void {
    this.facing.visible=false;
    for (const [id,g] of this.ghosts) {
      if (ghosts.some(v=>v.playerId===id && g.key===v.trapId+v.portalRole)) continue;
      this.clearGhost(g);
      this.ghosts.delete(id);
    }
    let focus: Vec3|null = null;
    let entry: Vec3|undefined;
    for (const v of ghosts) {
      let g = this.ghosts.get(v.playerId);
      if (!g) {
        const model = this.assets.createTrap(v.trapId,v.color,v.portalRole);
        const {tint,restore}=ghostMaterials(model.root);
        const base = new T.Mesh(new T.PlaneGeometry(.96,.96),
          new T.MeshBasicMaterial({transparent:true,opacity:.38,depthWrite:false,toneMapped:false}));
        base.rotation.x = -Math.PI/2;
        g = {trapId:v.trapId,key:v.trapId+v.portalRole, model, tint, restore, base};
        this.scene.add(base,model.root);
        this.ghosts.set(v.playerId,g);
      }
      const pos = trapPosition(this.course,v.trapId,v.cell,v.rot);
      const size = rotatedFootprint(v.trapId,v.rot);
      const color = v.valid===null?v.color:v.valid?'#3eff7e':'#ff2a42';
      g.tint(color);
      g.base.visible = v.valid !== null;
      g.base.material.color.set(color);
      g.base.position.copy(pos);
      g.base.position.y += .045;
      g.base.scale.set(size.x,size.z,1);
      g.model.root.position.copy(pos);
      g.model.root.position.y += .06;
      g.model.root.rotation.y = yawOf(v.rot);
      if (v.valid!==null) {
        focus = pos;
        if (['boost','ramp','portal','fan','cannon','piston','spring_pad'].includes(v.trapId)) {
          this.facing.visible=true;
          this.facing.position.copy(pos);
          this.facing.position.y+=.16;
          this.facing.rotation.y=yawOf(v.rot);
        }
        if (v.portalRole==='orange') {
          for (const {state} of this.placed.values()) {
            if (state.ownerId===v.playerId && state.portalRole==='blue') entry = state.position;
          }
        }
      }
    }
    this.overlay?.cursor(focus,entry);
  }

  highlightTraps(uids: readonly string[]): void {
    for (const [id,obj] of this.placed) {
      if (uids.includes(id)) obj.restore ??= tintObjects(obj.model.root,this.red);
      else if (obj.restore) { obj.restore(); obj.restore = undefined; }
    }
  }
  showBuildZones(visible: boolean): void { if (this.overlay) this.overlay.root.visible = visible; }
  setAim(aim: AimView | null): void { this.aim.set(aim); }
  setCameraMode(mode: CameraMode, targetId: string|null = null): void {
    if (mode!==this.camera.mode) this.modeTime = this.time;
    this.camera.setMode(mode,targetId);
  }
  getCameraForward() { return this.camera.forward(); }
  getCameraPose() { return this.camera.pose(); }
  orbit(dx: number,dy: number): void { this.camera.orbit(dx,dy); }
  zoom(delta: number): void { this.camera.zoom(delta); }
  pan(right: number, forward: number): void { this.camera.pan(right,forward); }

  private cast(x: number,y: number): T.Raycaster {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new T.Vector2((x-r.left)/r.width*2-1, 1-(y-r.top)/r.height*2),this.camera.camera);
    return this.ray;
  }
  pickPlane(clientX: number, clientY: number, y: number): Vec3|null {
    return this.cast(clientX,clientY).ray.intersectPlane(new T.Plane(new T.Vector3(0,1,0),-y),new T.Vector3());
  }
  pickSurface(x: number,y: number): Vec3|null {
    const hit = this.cast(x,y).intersectObjects(this.surfaces,true)[0];
    return hit?.point ?? null;
  }
  pickTrap(x: number,y: number): string|null {
    const ray = this.cast(x,y);
    let id: string|null = null, nearest = Infinity;
    for (const [uid,{model}] of this.placed) {
      const hit = ray.intersectObject(model.root,true)[0];
      if (hit && hit.distance < nearest) {
        nearest = hit.distance;
        id = uid;
      }
    }
    return id;
  }

  setPodium(ranking: readonly PlayerProfile[] | null): void {
    for (const model of this.winners.splice(0)) {
      model.root.removeFromParent();
      model.dispose();
    }
    for (const child of [...this.podium.children]) release(child);
    this.podium.visible = !!ranking;
    this.podium.position.y = 2.45;
    if (!ranking) return;
    this.nextConfetti = 0;
    ranking.slice(0,3).forEach((p,i)=>{
      const h = [1.85,1.3,.88][i]!;
      const x = [0,-1.89,1.89][i]!;
      const mat = new T.MeshStandardMaterial({color:[0xffb716,0xc0eafa,0xe68853][i]!,roughness:.27,metalness:.3});
      const block = new T.Mesh(new RoundedBoxGeometry(1.86,h,1.86,3,.12),mat);
      block.position.set(x,h/2,0);
      block.castShadow=block.receiveShadow=true;
      const model = this.assets.createBall(p);
      model.root.scale.setScalar(3.2);
      model.root.position.set(x,h+BALL.radius*3.2,0);
      this.winners.push(model);
      this.podium.add(block, model.root);
    });
  }

  playVfx(e: VfxEvent): void {
    const {fx,camera} = this;
    switch(e.type) {
      case 'goal':
        fx.burst(e.position,'confetti',110);
        fx.wave(e.position,0xffdb51,1.5);
        break;
      case 'death':
        fx.burst(e.position,'debris',34);
        camera.impact(.72);
        break;
      case 'hop':
        fx.wave(e.position,0x69edfb,.85);
        fx.burst(e.position,'grass',12);
        break;
      case 'impact':
        fx.burst(e.position,e.strength>.57?'spark':'grass',5+e.strength*21);
        if (e.strength>.7) {
          this.hitStop = .04;
          camera.impact(e.strength*.64);
        }
        break;
      case 'portal':
        fx.wave(e.from,0x56deff,1.1);
        fx.wave(e.to,0xff9a35,1.1);
        fx.burst(e.to,'spark',26);
        this.turbo(e.to);
        break;
      case 'explosion':
        fx.burst(e.position,'debris',70);
        fx.burst(e.position,'smoke',46);
        fx.burst(e.position,'spark',56);
        fx.wave(e.position,0xffb128,e.superBomb?TRAPS.bomb.superRadius:TRAPS.bomb.radius);
        camera.impact(1);
        break;
      case 'coin':
        fx.burst(e.position,'spark',24);
        fx.callout(e.position,'МОНЕТА!', '#ffdc35');
        break;
      case 'trap_pulse': {
        const trap = this.placed.get(e.trapUid);
        trap?.model.pulse();
        if (trap?.state.trapId==='boost') this.turbo(trap.state.position);
        break;
      }
      case 'confetti': fx.burst(e.position,'confetti',100); break;
      case 'callout': fx.callout(e.position,e.text,e.color); break;
      case 'taunt': {
        const at = this.balls.get(e.playerId)?.model.root.position;
        if (at) fx.callout(at,tauntLines(this.players.get(e.playerId))[e.tauntId],this.players.get(e.playerId)?.color??'#ffffff');
        break;
      }
    }
  }

  private turbo(at: Vec3): void {
    for (const obj of this.balls.values()) {
      if (obj.model.root.position.distanceTo(at)<1.9) obj.turboUntil = this.time+.95;
    }
  }

  setQuality(quality: Quality): void {
    this.quality = quality;
    if (!this.renderer) return;
    const size = quality==='high'?2048:1024;
    if (this.sun.shadow.mapSize.x!==size) {
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
      this.sun.shadow.mapSize.set(size,size);
    }
    this.renderer.shadowMap.enabled = quality!=='low';
    this.fx.quality = quality;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, {low:.8,medium:1.25,high:2}[quality]));
  }

  private moveBalls(frame: RenderFrame): void {
    const active = frame.phase==='PLAY_PHASE' || frame.phase==='TIEBREAKER';
    const local = frame.balls.find(b=>b.playerId===frame.localPlayerId);
    this.aim.updateHop(active ? local : undefined,this.time);
    let raise = false;
    for (const [id,obj] of this.balls) {
      const {model,trail,shadow} = obj;
      const ball = frame.balls.find(b=>b.playerId===id);
      model.root.visible = shadow.visible = trail.mesh.visible = false;
      if (!active || ball?.mode!=='active') continue;
      const {position:p, velocity:v} = ball;
      // Coincident tee balls should not shimmer through the local player's skin.
      if (local?.mode==='active' && local!==ball && Math.hypot(
        p.x-local.position.x,p.y-local.position.y,p.z-local.position.z)<.025) continue;
      model.root.visible = true;
      model.root.position.copy(p);
      model.body.quaternion.copy(ball.rotation);
      const blend = 1-Math.exp(-11*frame.dt);
      model.hat.rotation.z += (v.x*.019-model.hat.rotation.z)*blend;
      model.hat.rotation.x += (-v.z*.019-model.hat.rotation.x)*blend;
      const ground = this.sampler?.(p.x,p.z) ?? this.course.getSurfaceHeightAt(p.x,p.z);
      if (ground!==null) {
        const altitude = Math.max(0,p.y-ground-BALL.radius);
        shadow.visible = true;
        shadow.position.set(p.x,ground+.018,p.z);
        shadow.material.opacity = .39 / (1 + altitude*1.6);
        shadow.scale.setScalar(1 / (1 + altitude*.42));
      }
      const d = Math.hypot(p.x-this.course.cup.x,p.z-this.course.cup.z);
      if (d<CUP.flagRiseDistance) raise = true;
      trail.update(p,this.players.get(id)!.color,Math.hypot(v.x,v.z)>4.5,obj.turboUntil>this.time);
    }
    this.flag.position.y += (this.course.cup.y+(raise?1.4:0)-this.flag.position.y)*(1-Math.exp(-frame.dt*10));
    this.flag.userData.update?.(this.time);
    while (this.pucks.length<frame.pucks.length) {
      const puck = this.assets.createPuck();
      this.scene.add(puck);
      this.pucks.push(puck);
    }
    this.pucks.forEach((mesh,i)=>{
      const puck = frame.pucks[i];
      mesh.visible = active && !!puck;
      if (puck) mesh.position.copy(puck.position);
    });
  }

  render(frame: RenderFrame, motion: (uid:string)=>TrapMotion|null): void {
    const {dt,phase} = frame;
    this.time += dt;
    if (this.phase!==phase) {
      this.phase = phase;
      if (phase==='SCORE_PHASE'||phase==='VICTORY'||phase==='PARTY_BOX') this.fx.reset();
      if (phase==='PARTY_BOX' || phase==='PLAY_PHASE' || phase==='TIEBREAKER') {
        for (const uid of this.placed.keys()) this.hideCoin(uid,false);
      }
    }
    if (this.hitStop>0) {
      this.hitStop -= dt;
      if (this.hitStop>0) return;
    }
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h || !this.course) return;
    if (this.width!==w || this.height!==h) {
      this.width = w;
      this.height = h;
      this.renderer.setSize(w,h,false);
    }
    const t = this.time;
    this.camera.update(frame,t,w/h);
    const camera = this.camera.camera;
    const focus = phase==='PLAY_PHASE'||phase==='TIEBREAKER'
      ? frame.balls.find(b=>b.playerId===this.camera.target)?.position : undefined;
    this.island?.root.userData.clearView(camera.position,focus);
    this.sky.position.copy(camera.position);
    this.clouds.rotation.y = .012*t;
    this.island?.update(t);
    this.overlay?.update(t);
    this.moveBalls(frame);
    for (const g of this.ghosts.values()) g.model.update(trapMotion(g.trapId,frame.roundTime),frame.roundTime);
    for (const [uid,{model,state}] of this.placed) {
      model.update(motion(uid)??trapMotion(state.trapId,frame.roundTime),frame.roundTime);
      if (t<this.nextAmbient) continue;
      if (state.trapId==='fan') {
        const f = forwardOf(state.rot);
        this.fx.burst(state.position,'wind',2,{x:f.x*5.7,y:0,z:f.z*5.7});
      } else if (state.trapId==='glue') this.fx.burst(state.position,'bubble',1);
    }
    if (t>=this.nextAmbient) this.nextAmbient = t+.16;
    if (this.crate) {
      this.crate.visible = this.camera.mode==='party';
      if (this.crate.visible) {
        this.crate.position.set(0,2.95+.09*Math.sin(t*3),0);
        this.crate.rotation.y = .22*Math.sin(t);
        this.crate.userData.update?.(Math.min(1,(t-this.modeTime)*2));
      }
    }
    if (this.podium.visible && t>=this.nextConfetti) {
      this.nextConfetti=t+.65;
      this.fx.burst({x:Math.cos(t*4)*2.8,y:4,z:0},'confetti',52);
    }
    this.fx.update(dt,camera,w,h);
    this.renderer.render(this.scene,camera);
  }

  getStats() {
    const {render,memory} = this.renderer.info;
    return {drawCalls:render.calls,geometries:memory.geometries,textures:memory.textures};
  }

  dispose(): void {
    this.setPodium(null);
    this.setPlayers([]);
    this.setTraps([]);
    this.setGhosts([]);
    this.overlay?.dispose();
    this.island?.dispose();
    this.fx.dispose();
    this.aim.dispose();
    release(this.clouds);
    release(this.facing);
    this.red.dispose();
    this.environment.dispose();
    this.sun.shadow.dispose();
    this.scene.clear();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
