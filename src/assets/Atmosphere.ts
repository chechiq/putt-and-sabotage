import * as T from 'three';
import type { CourseDefinition, CourseId, Rng } from '../types';
import { add, paint, Sculpt, TAU, type Point } from './Sculpt';

const SEA = -7.2;
const palette = {
  meadow:   {horizon:0xbcecff, sky:0x369cde, deep:0x137cb9, shore:0x38dcc6, sun:0xfff0cc, from:[-11,23,10], power:2.55},
  islands:  {horizon:0xffefcf, sky:0x15a9df, deep:0x046ba1, shore:0x05e8cb, sun:0xffdfa1, from:[-6,19,-13], power:2.85},
  bastion:  {horizon:0xffe6cf, sky:0x6286cb, deep:0x36538e, shore:0x47b7bd, sun:0xffcc89, from:[15,14,9], power:2.9},
  fork:     {horizon:0xc9ebff, sky:0x3985d5, deep:0x6ba6c8, shore:0xf9fcff, sun:0xfff7db, from:[-13,17,14], power:2.6},
  coliseum: {horizon:0xffad6b, sky:0x974f83, deep:0xad5946, shore:0xffce88, sun:0xffae52, from:[19,8,-11], power:4.15},
};

export function lightCourse(id:CourseId, scene:T.Scene, sun:T.DirectionalLight, sky:T.Object3D) {
  const d=palette[id];
  sun.color.setHex(d.sun);
  sun.position.fromArray(d.from);
  sun.intensity=d.power;
  const fog=scene.fog=new T.FogExp2(d.horizon,.014);
  // Keep the near field clear when the camera backs out to a lobby panorama.
  scene.onBeforeRender=(_renderer,_scene,camera)=>{
    fog.density=.014*Math.min(1,10/Math.max(1,camera.position.length()));
  };
  if (sky instanceof T.Mesh && sky.material instanceof T.ShaderMaterial) {
    const { horizon, high, sunlight }=sky.material.uniforms;
    horizon.value.setHex(d.horizon);
    high.value.setHex(d.sky);
    sunlight.value.copy(sun.position).normalize();
  }
}

/** World space shoreline distance. Two chamfer passes at 12.5 cm resolution.
 * Skip wooden spans so waves can run freely under the bridge. */
function shoreline(course:CourseDefinition) {
  const size=256;
  const data=new Uint8Array(size*size);
  for(let z=0;z<size;z++) for(let x=0;x<size;x++) {
    data[z*size+x]=course.getBaseSurfaceAt((x+.5)/8-16,(z+.5)/8-16)==='grass'?0:255;
  }
  for(const s of [1,-1]) {
    for(let i=0;i<data.length;i++){
      const n=s>0?i:data.length-i-1;
      const col=n%size;
      const other=n-s*size;
      const a=col+s>=0&&col+s<size;
      const b=col-s>=0&&col-s<size;
      data[n]=Math.min(data[n],(data[other]??255)+5,b?data[n-s]+5:255,
        a?(data[other+s]??255)+7:255,b?(data[other-s]??255)+7:255);
    }
  }
  const tex=new T.DataTexture(data,size,size,T.RedFormat);
  tex.magFilter=tex.minFilter=T.LinearFilter;
  tex.needsUpdate=true;
  return tex;
}

function valley(root:T.Group, course:CourseDefinition) {
  const id=course.id;
  const {deep,shore,horizon,from}=palette[id];
  const distance=shoreline(course);
  const surface=new T.ShaderMaterial({
    defines:{MIST:id==='fork'||id==='coliseum'?1:0},
    uniforms:{
      t:{value:0}, coast:{value:distance},
      deep:{value:new T.Color(deep)}, shore:{value:new T.Color(shore)},
      haze:{value:new T.Color(horizon)},sunDir:{value:new T.Vector3().fromArray(from).normalize()},
    },
    vertexShader:`
      varying vec3 vWorld;
      void main(){
        vWorld=(modelMatrix*vec4(position,1.)).xyz;
        gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
      }`,
    fragmentShader:`
      varying vec3 vWorld;
      uniform sampler2D coast;
      uniform float t;
      uniform vec3 deep, shore, haze, sunDir;
      // Distance between the two closest drifting cells. Fine lines fade
      // towards the horizon so distant highlights do not crawl.
      float caustic(vec2 p){
        vec2 cell=floor(p), uv=fract(p);
        vec2 nearestPair=vec2(8.);
        for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
          vec2 n=vec2(float(i),float(j));
          vec2 key=cell+n;
          vec2 phase=fract(sin(vec2(dot(key,vec2(15.7,87.3)),dot(key,vec2(92.1,43.2))))*4831.46);
          vec2 delta=n+.5+.31*sin(phase*6.283+t*.52)-uv;
          float d=dot(delta,delta);
          nearestPair=vec2(min(nearestPair.x,d),min(nearestPair.y,max(nearestPair.x,d)));
        }
        return 1.-smoothstep(.0,.11,nearestPair.y-nearestPair.x);
      }
      void main(){
        vec2 p=vWorld.xz;
        vec2 beyond=max(abs(p)-15.94,vec2(0.));
        float d=texture2D(coast,p/32.+.5).r*6.375+length(beyond);
        vec3 eye=normalize(cameraPosition-vWorld);
        float falloff=smoothstep(35.,132.,length(p));
        float wide=sin(.61*p.y+sin(.73*p.x+.27*t)+.47*t)+cos(.5*p.x-.36*p.y-.37*t);
        #if MIST
          float cloud=.38+.13*wide+.06*sin(p.x*.62+p.y+.5*t+wide)+.075*cos(.53*p.y-wide);
          vec3 sea=mix(deep,shore,cloud+.21);
        #else
          vec2 ripple=p*vec2(1.8,4.1)+vec2(.72,-1.47)*t;
          ripple+=vec2(.94*sin(p.y+wide),.91*cos(.46*p.x-1.11*p.y));
          float curl=sin(ripple.x+1.4*wide)+sin(ripple.y+1.4*sin(.61*ripple.x));
          float foam=d+.12*curl+.16*wide+.17*sin(t*2.7+wide);
          float froth=1.-smoothstep(.42,.62,foam)+.75*(1.-smoothstep(.01,.13,abs(foam-1.08)));
          vec3 sea=mix(deep,shore,clamp(.85*exp(-.158*d)+.044*wide+.025*curl,0.,1.));
          sea+=vec3(.09,.15,.13)*smoothstep(1.42,1.94,curl);
          vec3 normal=normalize(vec3(.12*curl,1.,.07*wide+.04*curl));
          float glint=pow(max(0.,dot(normal,normalize(eye+sunDir))),85.);
          sea+=vec3(.21,.17,.08)*glint+.18*smoothstep(1.92,2.,curl);
          sea+=vec3(.042,.095,.095)*caustic(.47*p+.08*curl)*(1.-smoothstep(4.,24.,length(p)));
          sea=mix(sea,vec3(.75,1.,.98),.88*froth);
        #endif
        gl_FragColor=vec4(mix(sea,haze,falloff),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sea=add(root,new T.Mesh(new T.PlaneGeometry(380,380).rotateX(-Math.PI/2),surface),0,SEA,0);
  // Delay the two full-screen shaders until after opaque surfaces populate depth.
  sea.renderOrder=2;
  surface.addEventListener('dispose',()=>distance.dispose());
  return surface.uniforms.t;
}

function puffs(root:T.Group, rng:Rng, mist:boolean, dusk:boolean) {
  const count=mist?18:22;
  const clouds=add(root,new T.InstancedMesh(new T.IcosahedronGeometry(1,1),
    new T.MeshLambertMaterial({color:dusk?0xffb688:0xfffbf1,emissive:dusk?0xa65252:0x788fac}),count*6));
  const puff=new T.Object3D();
  for(let i=0;i<count;i++) {
    const a=TAU*(i+rng.next())/count;
    const r=mist?rng.range(14,32):rng.range(65,92);
    const y=mist?rng.range(-8,-6.8):rng.range(7,20);
    const size=mist?rng.range(.7,1.6):rng.range(1.1,2.4);
    for(let j=0;j<6;j++){
      const side=(j-2.5)*size*1.9;
      puff.position.set(Math.sin(a)*r+Math.cos(a)*side,y,Math.cos(a)*r-Math.sin(a)*side);
      puff.scale.set(2.7*size,size*rng.range(1.8,3.8)*(1-Math.abs(j-2.5)*.24),rng.range(1.9,3.1)*size);
      puff.rotation.y=a;
      puff.updateMatrix();
      clouds.setMatrixAt(6*i+j,puff.matrix);
    }
  }
  return clouds;
}

function horizon(root:T.Group, rng:Rng, id:CourseId) {
  const rock=new Sculpt();
  const alpine=id==='fork', desert=id==='coliseum';
  for(let i=0;i<32;i++) {
    const a=TAU*i/32;
    const dist=rng.range(44,79), x=Math.sin(a)*dist, z=Math.cos(a)*dist;
    const height=rng.range(6,alpine?29:desert?19:12);
    const r=rng.range(6,14);
    if(desert){
      for(let j=0;j<4;j++) {
        const radius=r*(.93-j*.11);
        rock.cyl(radius,height*.25,[0x9d494b,0xc55c41,0xd78f62,0xbe6453][j],SEA+height*(j+.5)/4,radius+(j===0?4:.36),7).translate(x,0,z);
      }
    }else{
      const color=alpine?rng.pick([0x516886,0x7292ae,0x7f8ba4]):rng.pick([0x537989,0x338c7d,0x51967e]);
      const peak=alpine?0:r*.24;
      rock.cyl(peak,height+1,color,SEA+height*.5-.5,r,7).translate(x,0,z);
      if(alpine) rock.cyl(.17,height*.34,0xf2fbff,SEA+height*.83,r*.355,7).translate(x,0,z);
    }
  }
  if(!desert&&!alpine) for(let j=0;j<14;j++) {
    const a=j*2.4, d=rng.range(20,37), x=d*Math.sin(a),z=d*Math.cos(a);
    const r=rng.range(1.6,4.6), y=SEA+rng.range(1,5);
    rock.cyl(r*.89,y-SEA+1,0x976350,(y+SEA-1)/2,r*1.31,9).translate(x,0,z);
    rock.cyl(r*.78,.54,id==='islands'?0xffdca1:0x6ab244,y,r,9).translate(x,0,z);
    rock.cyl(r*.62,.31,0x4ca545,y+.29,r*.72,9).translate(x,0,z);
    for(let k=0;k<4;k++){
      const size=rng.range(.62,1.4);
      const px=x+r*.4*Math.cos(k*2), pz=z+r*.4*Math.sin(k*2);
      rock.cyl(.05,size*2,id==='bastion'?0xc9662c:0x1b8c5a,y+.25+size,size*.58,7).translate(px,0,pz);
    }
  }
  const far=rock.attach(root,new T.MeshLambertMaterial({vertexColors:true,flatShading:true}));
  far.castShadow=far.receiveShadow=false;
}

function gulls(root:T.Group) {
  const bird=new Sculpt();
  bird.orb(.13,0xfffcf6,0,0,0,false).scale(2.3,.77,.94);
  for(const side of [-1,1]){
    bird.orb(.29,0xfffcf6,0,0,0,false).scale(.5,.12,1).rotateX(-.36*side).translate(0,.1,.25*side);
    bird.orb(.27,0x414456,0,0,0,false).scale(.25,.12,1).rotateX(.29*side).rotateY(-.33*side).translate(-.07,.11,.67*side);
  }
  const flock=add(root,new T.InstancedMesh(bird.bake(),paint(.9),8));
  flock.frustumCulled=false;
  const matrix=new T.Matrix4();
  return (time:number)=>{
    for(let i=0;i<8;i++){
      const a=time*.145+Math.floor(i/3)*2.1+i*.08;
      const r=22+2*Math.sin(i*12.23);
      const p:Point=[Math.sin(a)*r,3+1.8*Math.sin(time*.49+i),Math.cos(a)*r];
      matrix.makeRotationY(a).setPosition(...p);
      flock.setMatrixAt(i,matrix);
    }
    flock.instanceMatrix.needsUpdate=true;
  };
}

export function atmosphere(root:T.Group,course:CourseDefinition,rng:Rng) {
  const t=valley(root,course);
  const fly=gulls(root);
  const dusk=course.id==='coliseum';
  const clouds=puffs(root,rng,false,dusk);
  const mist=course.id==='fork'||dusk?puffs(root,rng,true,dusk):undefined;
  horizon(root,rng,course.id);
  return (time:number)=>{
    t.value=time;
    clouds.rotation.y=time*.009;
    if(mist) mist.rotation.y=-time*.016;
    fly(time);
  };
}
