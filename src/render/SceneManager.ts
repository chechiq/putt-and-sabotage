import * as T from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { BALL, BUILD_MARGIN, CUP, GRID_STEP, layerOf, tauntLines, TRAPS, TRAP_SPECS } from '../constants';
import { yawOf, forwardOf } from '../core/shared';
import { deckHeight, getSurfaceHeightAt, structureHeight, trapPosition } from '../core/BuildGrid';
import { lightCourse } from '../assets/Atmosphere';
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
  squashUntil: number;
  nextSpray: number;
  shadow: T.Mesh<T.CircleGeometry,T.MeshBasicMaterial>;
}
const facingZ = new T.Vector3(0,0,1);
const slopeNormal = new T.Vector3();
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

/** Keep diffuse clouds and sunlit turf out of the bloom buffer, without a
 * second geometry pass. Saturated HDR accents retain their blue/red glow. */
function postFX(renderer:T.WebGLRenderer, scene:T.Scene, camera:T.Camera) {
  const composer = new EffectComposer(renderer);
  const bloom = new UnrealBloomPass(renderer.getSize(new T.Vector2()),.28,.35,.88);
  const high = bloom.materialHighPassFilter;
  high.fragmentShader = high.fragmentShader.replace('float v = luminance( texel.xyz );', `
    float peak = max(max(texel.r,texel.g),texel.b);
    float chroma = peak-min(min(texel.r,texel.g),texel.b);
    float v = max(luminance(texel.xyz),peak*.69)*smoothstep(1.13,1.42,peak)*smoothstep(.2,.6,chroma);
  `);
  composer.addPass(new RenderPass(scene,camera));
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  return composer;
}

function orient(root:T.Object3D, pose:TrapState|GhostView) {
  if(pose.tilt) root.quaternion.copy(pose.tilt);
  else root.rotation.set(0,yawOf(pose.rot),0);
  const frame=root.getObjectByName('hover-frame');
  if(frame) frame.visible = !!pose.floating;
}

function ballFinish({body}:BallModel, quality:Quality) {
  if (!(body instanceof T.Mesh && body.material instanceof T.MeshPhysicalMaterial)) return;
  const finish = quality==='low'?0:.7;
  if (body.material.clearcoat===finish) return;
  body.material.clearcoat=finish;
  body.material.needsUpdate=true;
}

export class SceneManager implements ISceneManager {
  private readonly scene = new T.Scene();
  private readonly sun = new T.DirectionalLight(0xffedcb, 2.45);
  private readonly camera = new CameraController();
  private readonly ray = new T.Raycaster();
  private readonly aim = new AimVisualizer();
  private composer?: EffectComposer;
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
  private traps: readonly TrapState[] = [];
  private readonly ghosts = new Map<string,Ghost>();
  private buildFocus?: Vec3;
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
    renderer.info.autoReset = false;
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
      this.aim.root, this.fx.root, this.podium);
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
    lightCourse(course.id,this.scene,this.sun,this.sky);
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
      ballFinish(model,this.quality);
      const shadow = new T.Mesh(new T.CircleGeometry(.21,24),
        new T.MeshBasicMaterial({color:0x153539,transparent:true,opacity:.35,depthWrite:false}));
      model.root.visible = shadow.visible = false;
      const trail = new SpeedTrail();
      this.scene.add(model.root,shadow,trail.mesh);
      this.balls.set(p.id,{model,trail,shadow,turboUntil:0,squashUntil:0,nextSpray:0});
    }
  }

  setTraps(traps: readonly TrapState[]): void {
    this.traps = traps;
    this.camera.setTraps(traps);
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
      orient(model.root,state);
      this.scene.add(model.root);
      this.placed.set(state.uid,{state,model});
    }
    // A bomb can remove the bridge while sparing its end props. A passing
    // platform also shouldn't leave them without their support bracket.
    const fixed = traps.filter(t=>t.trapId!=='moving_platform');
    for (const {state,model} of this.placed.values()) {
      if (layerOf(state.trapId)!=='prop') continue;
      const {x,y,z}=state.position;
      const below = getSurfaceHeightAt(this.course,fixed,x,z,0,y+.01);
      const frame=model.root.getObjectByName('hover-frame');
      if(frame) frame.visible = below===null || y-below>.01;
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
        const base = new T.Mesh(new T.PlaneGeometry(.98,.98).rotateX(-Math.PI/2),
          new T.MeshBasicMaterial({transparent:true,opacity:.38,depthWrite:false,toneMapped:false}));
        g = {trapId:v.trapId,key:v.trapId+v.portalRole, model, tint, restore, base};
        this.scene.add(base,model.root);
        this.ghosts.set(v.playerId,g);
      }
      const pos = trapPosition(this.course,v.trapId,v.cell,v.rot,this.traps,v.elevation);
      if(v.y!==undefined) pos.y = v.y;
      const {w,d} = TRAP_SPECS[v.trapId].footprint;
      const color = v.valid===null?v.color:v.valid?'#3eff7e':'#ff2a42';
      g.tint(color);
      g.base.visible = v.valid !== null;
      g.base.material.color.set(color);
      g.base.position.copy(pos);
      g.base.position.y += .045;
      g.base.scale.set(w,1,d);
      g.model.root.position.copy(pos);
      g.model.root.position.y += .06;
      orient(g.model.root,v);
      g.base.quaternion.copy(g.model.root.quaternion);
      if (v.valid!==null) {
        focus = pos;
        if (['moving_platform','boost','ramp','portal','fan','cannon','piston','spring_pad'].includes(v.trapId)) {
          this.facing.visible=true;
          this.facing.position.copy(pos);
          this.facing.position.y+=.16;
          this.facing.quaternion.copy(g.model.root.quaternion);
        }
        if (v.portalRole==='orange') {
          for (const {state} of this.placed.values()) {
            if (state.ownerId===v.playerId && state.portalRole==='blue') entry = state.position;
          }
        }
      }
    }
    this.buildFocus=focus??undefined;
    this.overlay?.cursor(focus,
      focus ? getSurfaceHeightAt(this.course,this.traps,focus.x,focus.z) : null,
      focus ? deckHeight(this.course,focus.x,focus.z) : 0,entry);
  }

  highlightTraps(uids: readonly string[]): void {
    for (const [id,obj] of this.placed) {
      if (uids.includes(id)) obj.restore ??= tintObjects(obj.model.root,this.red);
      else if (obj.restore) { obj.restore(); obj.restore = undefined; }
    }
  }
  showBuildZones(visible: boolean): void { if (this.overlay) this.overlay.root.visible = visible; }
  setAim(aim: AimView | null): void { this.aim.set(aim); }
  strike(): void { this.aim.strike(); }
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
    const caster = this.cast(x,y), ray = caster.ray;
    let best = caster.intersectObjects(this.surfaces,true)[0]?.point;
    // Intersect the actual play planes, ignoring decorative trims and flags.
    // Build uses the platform's neutral pose, just like host validation.
    const floor = new T.Plane(), p = new T.Vector3(), normal = new T.Vector3();
    for (const t of this.traps) {
      if (!['wood_bridge','moving_platform','ramp'].includes(t.trapId)) continue;
      normal.set(0,1,0);
      p.copy(t.position);
      if (t.trapId==='ramp') {
        const f=forwardOf(t.rot), slope=TRAPS.ramp.height/TRAPS.ramp.length;
        normal.set(-f.x*slope,1,-f.z*slope).normalize();
        p.y+=TRAPS.ramp.height/2-TRAPS.ramp.sink;
      }
      floor.setFromNormalAndCoplanarPoint(normal,p);
      if (!ray.intersectPlane(floor,p) || structureHeight(t,p.x,p.z,0)===null) continue;
      if (!best || p.distanceToSquared(ray.origin)<best.distanceToSquared(ray.origin)) best=p.clone();
    }
    if (best) return best;
    floor.set(normal.set(0,1,0),0);
    if (!ray.intersectPlane(floor,p)) return null;
    floor.constant = -deckHeight(this.course,p.x,p.z);
    if (!ray.intersectPlane(floor,p)) return null;
    const {minX,minZ,maxX,maxZ}=this.course.bounds, margin=BUILD_MARGIN+GRID_STEP/2;
    return p.x>=minX-margin && p.x<=maxX+margin && p.z>=minZ-margin && p.z<=maxZ+margin ? p : null;
  }
  pickTrap(x: number,y: number): string|null {
    const ray = this.cast(x,y);
    let id: string|null = null, nearest = Infinity;
    for (const [uid,{model}] of this.placed) {
      const hit = ray.intersectObject(model.root,true).find(({object})=>object.visible);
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
      ballFinish(model,this.quality);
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
        if (e.strength>.43) this.squash(e.position,.75);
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
        if (trap?.state.trapId==='bumper') this.squash(trap.state.position,1.04);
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

  private squash(at:Vec3,radius:number) {
    for (const ball of this.balls.values())
      if (ball.model.root.position.distanceTo(at)<radius) ball.squashUntil=this.time+.14;
  }

  private releaseFX() {
    if (!this.composer) return;
    for (const pass of this.composer.passes) pass.dispose();
    this.composer.dispose();
    this.composer=undefined;
  }

  setQuality(quality: Quality): void {
    if (!this.renderer) return;
    if (this.quality!==quality) this.releaseFX();
    this.quality = quality;
    const size = {low:512, medium:1024, high:2048}[quality];
    if (this.sun.shadow.mapSize.x!==size) {
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
      this.sun.shadow.mapSize.set(size,size);
    }
    this.renderer.shadowMap.enabled = true;
    this.fx.quality = quality;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, {low:.8,medium:1.25,high:2}[quality]));
    for (const {model} of this.balls.values()) ballFinish(model,quality);
    for (const model of this.winners) ballFinish(model,quality);
    if (quality!=='low' && !this.composer) {
      const composer = this.composer = postFX(this.renderer,this.scene,this.camera.camera);
      if (quality==='high') {
        composer.renderTarget1.samples=composer.renderTarget2.samples=Math.min(this.renderer.capabilities.maxSamples,4);
      }
    }
  }

  private moveBalls(frame: RenderFrame): void {
    const active = frame.phase==='PLAY_PHASE' || frame.phase==='TIEBREAKER';
    const local = frame.balls.find(b=>b.playerId===frame.localPlayerId);
    this.aim.update(active ? local : undefined,this.time,frame.dt);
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
      const amount = Math.max(0,obj.squashUntil-this.time)/.14;
      const squash = .18*amount*Math.cos((1-amount)*Math.PI*1.6);
      const expand = 1/Math.sqrt(1-squash);
      model.root.scale.set(expand,1-squash,expand);
      if (ball.grounded) model.root.position.y -= BALL.radius*squash;
      model.body.quaternion.copy(ball.rotation);
      const blend = 1-Math.exp(-11*frame.dt);
      model.hat.rotation.z += (v.x*.019-model.hat.rotation.z)*blend;
      model.hat.rotation.x += (-v.z*.019-model.hat.rotation.x)*blend;
      const heightAt = (x:number,z:number) => getSurfaceHeightAt(this.course,this.traps,x,z,frame.roundTime,p.y);
      const sampled = this.sampler?.(p.x,p.z);
      const ground = sampled!==null && sampled!==undefined && sampled<=p.y ? sampled : heightAt(p.x,p.z);
      if (ground!==null) {
        const altitude = Math.max(0,p.y-ground-BALL.radius);
        const height = (x:number,z:number) => {
          const sample = heightAt(x,z);
          return sample!==null && Math.abs(sample-ground)<.1 ? sample : ground;
        };
        slopeNormal.set(height(p.x-.05,p.z)-height(p.x+.05,p.z),.1,
          height(p.x,p.z-.05)-height(p.x,p.z+.05)).normalize();
        shadow.quaternion.setFromUnitVectors(facingZ,slopeNormal);
        shadow.visible = true;
        shadow.position.set(p.x,ground+.018,p.z);
        shadow.material.opacity = .39 / (1 + altitude*1.6);
        shadow.scale.setScalar(1 / (1 + altitude*.42));
      }
      const d = Math.hypot(p.x-this.course.cup.x,p.z-this.course.cup.z);
      if (d<CUP.flagRiseDistance) raise = true;
      const speed = Math.hypot(v.x,v.z);
      if (ball.grounded && ball.surface==='grass' && speed>5 && this.time>=obj.nextSpray) {
        this.fx.burst({x:p.x,y:p.y-BALL.radius,z:p.z},'grass',3,{x:-v.x*.16,y:0,z:-v.z*.16});
        obj.nextSpray=this.time+.06;
      }
      trail.update(p,this.players.get(id)!.color,speed>4.5,obj.turboUntil>this.time,ball.teleportSeq);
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
      this.composer?.setSize(w,h);
    }
    const t = this.time;
    this.camera.update(frame,t,w/h);
    const camera = this.camera.camera;
    const focus = phase==='BUILD_PHASE' ? this.buildFocus : phase==='PLAY_PHASE'||phase==='TIEBREAKER'
      ? frame.balls.find(b=>b.playerId===this.camera.target)?.position : undefined;
    this.island?.root.userData.clearView(camera.position,focus);
    this.sky.position.copy(camera.position);
    this.island?.update(t);
    this.overlay?.update(t);
    this.moveBalls(frame);
    for (const g of this.ghosts.values()) g.model.update(trapMotion(g.trapId,frame.roundTime),frame.roundTime);
    for (const [uid,{model,state}] of this.placed) {
      const pose = motion(uid)??trapMotion(state.trapId,frame.roundTime);
      if(state.trapId==='moving_platform') {
        const f = forwardOf(state.rot);
        const dx = phase==='BUILD_PHASE' ? 0 : pose.offset;
        model.root.position.set(state.position.x+dx*f.x,state.position.y,state.position.z+dx*f.z);
      }
      model.update(pose,frame.roundTime);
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
    this.renderer.info.reset();
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene,camera);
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
    this.releaseFX();
    release(this.facing);
    this.red.dispose();
    this.environment.dispose();
    this.sun.shadow.dispose();
    this.scene.clear();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
