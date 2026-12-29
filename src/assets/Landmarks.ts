import * as T from 'three';
import type { CourseId, Vec3 } from '../types';
import { add, gold, ink, ivory, mesh, paint, path, relief, Sculpt, TAU, type Point } from './Sculpt';

/** Swept trunk and alternating arched, folded fronds. Baked once per leaf colour. */
export function palm(tint:number){
  const tree=new Sculpt();
  tree.piece(path([[0,0,0],[.28,1.35,0],[.05,2.52,0]],.126,12),0x954324);
  for(let i=0;i<7;i++){
    const t=i/7;
    tree.cyl(.134,.13,0xc97235,t*2.52,.17,9).translate(.275*Math.sin(t*3),0,0);
  }
  for(let i=0;i<10;i++){
    const leaf=new T.BufferGeometry();
    const verts:number[]=[];
    for(let j=0;j<=5;j++){
      const t=j/5, y=.57*Math.sin(t*2.89)-(i%2?.95:.33)*t;
      const w=.265*Math.sin(t*Math.PI);
      verts.push(-w,y,1.45*t,0,y+.53*w,1.45*t,w,y,1.45*t);
    }
    const indices:number[]=[];
    for(let j=0;j<5;j++) for(let k=0;k<2;k++){
      const a=j*3+k;
      // The undersides are also visible from the ball camera.
      indices.push(a,a+3,a+1,a+3,a+4,a+1);
    }
    leaf.setAttribute('position',new T.Float32BufferAttribute(verts,3));
    leaf.setIndex(indices);
    const geo=leaf.toNonIndexed();
    geo.computeVertexNormals();
    tree.piece(geo.rotateY(i*TAU/10),i%2?tint:0x79cb27,.05,2.53,0);
    const reverse=leaf.clone().setIndex(indices.reverse()).toNonIndexed();
    reverse.computeVertexNormals();
    tree.piece(reverse.rotateY(i*TAU/10),tint,.05,2.52,0);
  }
  for(let i=0;i<3;i++) tree.orb(.145,0x6a371d,0,2.39,.18,false).rotateY(i*TAU/3);
  return tree.bake();
}

function harbour(root:T.Group) {
  const cargo=new Sculpt();
  for(const [x,z] of [[-2.27,-3.3],[2.28,4.37],[-2.25,4.16]]) {
    cargo.cyl(.5,1.74,0x70412b,-.78,.41,10).translate(x,0,z);
    for(let k=0;k<12;k++) {
      cargo.box(.124,.69,.062,k%2?0xa64d24:0xd68138,0,.412,.246,.012).rotateY(TAU*k/12).translate(x,0,z);
    }
    cargo.cyl(.238,.67,0xd5843c,.407,.238,12).translate(x,0,z);
    for(const y of [.15,.417,.68]) cargo.cyl(.297,.064,ink,y,.297,12).translate(x,0,z);
    cargo.cyl(.053,.028,0x743c26,.74,.053,8).translate(x+.1,0,z+.05);
  }
  const anchor=new Sculpt();
  anchor.cyl(.061,1.05,ink,.57,.058,9);
  anchor.cyl(.046,.6,ink,0,.046,9).rotateZ(Math.PI/2).translate(0,.84,0);
  anchor.ring(.113,.038,ink,0).rotateX(Math.PI/2).translate(0,1.18,0);
  anchor.piece(path([[-.48,.46,0],[0,.075,0],[.48,.46,0]],.07),ink);
  for(const s of [-1,1]) anchor.cyl(0,.21,ink,0,.144,4).rotateZ(-s*.36).translate(.491*s,.48,0);
  anchor.ring(.062,.014,gold,.72);
  for(let i=0;i<3;i++) anchor.ring(.077,.024,0xf5c36a,.42+i*.046);
  mesh(root,anchor.bake().rotateZ(-.32).rotateY(-.94),paint(.48,.43),-2.22,0,4.81);
  cargo.attach(root,paint(.73));
}

function signpost(root:T.Group) {
  const post=new Sculpt();
  post.cyl(.096,2.8,0x7d4929,.18,.13,8);
  post.cyl(.14,.07,ink,1.56,.14,8);
  post.cyl(.057,.1,ivory,1.65,.145,8);
  for(const sign of [-1,1]){
    const y=1.09+sign*.182;
    const board=new T.Shape();
    board.moveTo(-.56,-.14);board.lineTo(.41,-.14);board.lineTo(.62,0);
    board.lineTo(.41,.14);board.lineTo(-.56,.14);board.closePath();
    const yaw=sign<0?Math.PI:0;
    post.piece(relief(board,.087,.015).rotateY(yaw),sign<0?0xc44126:0x008d82,0,y,.094);
    for(const s of [-1,1]){
      post.box(.57,.043,.012,ivory,0,y,.145*s);
      for(const dir of [-1,1]) post.box(.15,.046,.017,ivory).rotateZ(-sign*.62*dir).translate(sign*.298,y+.044*dir,.145*s);
    }
  }
  post.attach(root,paint(.7),-4.92,0,.82).rotation.y=-1.24;
}

function gate(root:T.Group, fires:Point[]) {
  const stone=new Sculpt(), crown=new Sculpt();
  const colors=[0xbd9e84,0xe6c6a9,0xcbb39e];
  for(const s of [-1,1]){
    const x=-7+s*2.29;
    for(let j=0;j<9;j++) stone.box(.61,.356,.86,colors[j%3],x,j*.36,0,.041);
    for(const y of [.65,2.92]) stone.box(.76,.26,.99,0xf7cd97,x,y,0,.05);
    for(const z of [-.61,.61]){
      stone.box(.14,.43,.36,ink,x,1.82,z*.84);
      stone.cyl(.101,.54,ink,2.02,.067,7).translate(x,0,z);
      stone.cyl(.164,.16,0x513744,2.26,.092,8).translate(x,0,z);
      stone.cyl(.17,.043,gold,2.32,.17,8).translate(x,0,z);
      fires.push([x,2.36,z]);
    }
  }
  // The tapered blocks share radial joints so daylight can outline the arch.
  for(let i=0;i<15;i++){
    const turn=(i+.5)*Math.PI/15;
    const wedge=new T.Shape();
    const h=i===7?.49:.338;
    wedge.moveTo(-.19,-h);wedge.lineTo(.19,-h);
    wedge.lineTo(.255,h);wedge.lineTo(-.255,h);wedge.closePath();
    crown.piece(relief(wedge,i===7?1.06:.83,.015).translate(0,2.29,0).rotateZ(turn-Math.PI/2),
      i===7?gold:colors[i%3]);
  }
  stone.attach(root,paint(.68));
  return crown.attach(root,paint(.71),-7,3.04,0);
}

function arena(root:T.Group,fires:Point[],obstacles:T.Object3D[]) {
  const marble=new Sculpt(), foundation=new Sculpt();
  marble.box(.95,.23,.95,0xffd690,0,.2,0,.046);
  marble.cyl(.43,.17,0xe8a656,.39,.451,12);
  marble.cyl(.31,2.87,0xffd39b,1.86,.34,12);
  for(let i=0;i<12;i++){
    marble.cyl(.054,2.74,0xfff0ce,1.87,.063,5).translate(0,0,.31).rotateY(TAU*i/12);
  }
  for(const y of [.5,3.2]){
    marble.cyl(.422,.115,0xffd995,y,.426,16);
    marble.cyl(.39,.083,gold,y+.095,.4,16);
  }
  marble.box(.98,.26,.98,0xffe6be,0,3.48,0,.046);
  const fluting=marble.bake(), material=paint(.64);
  for(let i=0;i<4;i++) {
    const turn=i*TAU/4;
    for(const u of [-4.25,-1.45,1.45,4.25]){
      const x=Math.cos(turn)*u+Math.sin(turn)*9.67, z=Math.cos(turn)*9.67-Math.sin(turn)*u;
      foundation.box(1.16,8.4,1.11,0xb35a39,x,-4.04,z,.064);
      obstacles.push(mesh(root,fluting,material,x,0,z));
    }
    const r=7.95;
    const x=Math.cos(turn)*r+Math.sin(turn)*r, z=Math.cos(turn)*r-Math.sin(turn)*r;
    foundation.cyl(.68,8.92,0xc57244,-3.71,.89,8).translate(x,0,z);
    foundation.cyl(.81,.22,0xffc068,.75,.72,8).translate(x,0,z);
    foundation.cyl(.76,.55,0x8e4524,1.05,.32,10).translate(x,0,z);
    foundation.cyl(.79,.113,gold,1.34,.79,10).translate(x,0,z);
    for(let j=0;j<8;j++){
      foundation.cyl(.066,.75,0xf2a025,.98,.066,6).translate(0,0,.57).rotateY(j*TAU/8).translate(x,0,z);
    }
    fires.push([x,1.4,z]);
  }
  foundation.attach(root,paint(.52,.14));
}

function flames(root:T.Group, fires:Point[], size:number) {
  const fire=new T.MeshStandardMaterial({color:0xffae24,emissive:0xff4a06,emissiveIntensity:2,flatShading:true});
  const tongues=new Sculpt();
  tongues.orb(.16,0xffdf74,0,.134,0,false).scale(1,1.63,1);
  tongues.cyl(.008,.354,0xffca22,.405,.148,7).rotateZ(-.19);
  const tips=add(root,new T.InstancedMesh(tongues.bake(),fire,fires.length));
  const embers=add(root,new T.InstancedMesh(new T.IcosahedronGeometry(.025),fire,fires.length*6));
  tips.frustumCulled=embers.frustumCulled=false;
  const m=new T.Matrix4(), scale=new T.Vector3();
  return (time:number)=>{
    fire.emissiveIntensity=2.1+.44*Math.sin(time*8);
    fires.forEach(([x,y,z],i)=>{
      m.makeRotationY(Math.sin(7*time+i)).scale(scale.set(size,size*(1+.21*Math.sin(time*15+i)),size)).setPosition(x,y,z);
      tips.setMatrixAt(i,m);
      for(let j=0;j<6;j++){
        const f=(time*.87+i*.57+j/6)%1, a=i+j*459+f*3;
        const s=(1-f)*size;
        m.makeScale(s,s*1.52,s).setPosition(x+Math.cos(a)*size*.21,y+(.28+f*.79)*size,z+Math.sin(a)*size*.19);
        embers.setMatrixAt(i*6+j,m);
      }
    });
    tips.instanceMatrix.needsUpdate=embers.instanceMatrix.needsUpdate=true;
  };
}

export function landmarks(root:T.Group,id:CourseId) {
  const fires:Point[]=[], obstacles:T.Object3D[]=[];
  if(id==='islands') harbour(root);
  if(id==='fork') signpost(root);
  if(id==='coliseum') arena(root,fires,obstacles);
  const arch=id==='bastion'?gate(root,fires):undefined;
  const trees=root.userData.clearView;
  root.userData.clearView=(camera:Vec3, focus?:Vec3)=>{
    trees?.(camera,focus);
    if(arch) {
      // Lift the lintel out of the build view and hide it if the ball camera
      // would pass through it. The stone piers and torches stay in place.
      arch.visible=camera.y<Math.hypot(camera.x,camera.z)*1.45;
      if(focus){
        const t=T.MathUtils.clamp(-camera.z/(focus.z-camera.z||.001),0,1);
        const x=T.MathUtils.lerp(camera.x,focus.x,t);
        const y=T.MathUtils.lerp(camera.y,focus.y,t);
        const z=T.MathUtils.lerp(camera.z,focus.z,t);
        arch.visible= Math.abs(z)>1.25 || Math.abs(x+7)>2.7 || y<2.6;
      }
    }
    for(const obj of obstacles) {
      obj.visible=true;
      if(!focus) continue;
      const dx=focus.x-camera.x, dz=focus.z-camera.z;
      const x=obj.position.x-camera.x, z=obj.position.z-camera.z;
      const t=T.MathUtils.clamp((dx*x+dz*z)/(dx*dx+dz*dz||.001),0,1);
      obj.visible=Math.hypot(x-dx*t,z-dz*t)>1.04||T.MathUtils.lerp(camera.y,focus.y,t)>4.4;
    }
  };
  return fires.length?flames(root,fires,id==='coliseum'?2.23:1):()=>{};
}
