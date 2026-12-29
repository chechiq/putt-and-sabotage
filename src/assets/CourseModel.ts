import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { COURSE, CUP } from '../constants';
import type { CourseDefinition, CourseModel, Rng, Vec3 } from '../types';
import { createRng } from '../core/shared';
import { atmosphere } from './Atmosphere';
import { landmarks, palm } from './Landmarks';
import type { ProceduralTextures } from './ProceduralTextures';
import { add, cherry, gold, ink, ivory, mesh, paint, release, rounded, Sculpt, TAU, type Point } from './Sculpt';

/** Retain the course author's smooth slope samples. Replace just the cup cell with a circular cut. */
function puttingGreen(course: CourseDefinition, root: T.Group, maps: ProceduralTextures) {
  const {cup, tee} = course;
  const grass = new T.MeshStandardMaterial({map: maps.fairway(course.id), roughnessMap: maps.roughness, roughness: .88});
  const oak = new T.MeshStandardMaterial({map: maps.wood, roughness: .58});
  for (const {vertices, indices, surface} of course.surfaceMeshes) {
    const coords: number[] = [];
    const wood = surface === 'wood';
    const vertex = (i: number) => new T.Vector3().fromArray(vertices, indices[i] * 3);
    const inCupCell = (v: T.Vector3) => Math.abs(v.x - cup.x) <= .501 && Math.abs(v.z - cup.z) <= .501;
    let cut = false;
    for (let i=0; i<indices.length; i+=3) {
      const tri = [vertex(i), vertex(i+1), vertex(i+2)];
      if (tri.every(inCupCell)) cut = true;
      else for(const v of tri) coords.push(v.x,v.y,v.z);
    }
    if (cut) {
      const patch = new T.Shape();
      patch.moveTo(-.5,-.5);
      patch.lineTo(-.5,.5);
      patch.lineTo(.5,.5);
      patch.lineTo(.5,-.5);
      patch.closePath();
      const cutout = new T.Path();
      cutout.absarc(0,0,CUP.radius,0,TAU,false);
      patch.holes.push(cutout);
      const g = new T.ShapeGeometry(patch,32).toNonIndexed().rotateX(-Math.PI/2).translate(cup.x,cup.y,cup.z);
      coords.push(...g.getAttribute('position').array);
    }
    const uv: number[] = [];
    for (let i=0;i<coords.length;i+=3) {
      const x=coords[i], z=coords[i+2];
      if (wood) uv.push(z/3,x*2);
      else if(course.id==='coliseum'||course.id==='islands') uv.push((x+z)/6,(x-z)/6);
      else uv.push(x/4,z/4);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(coords,3));
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
    g.computeVertexNormals();
    const field = mesh(root,g,wood ? oak : grass);
    field.castShadow = false;
    field.userData.surface = true;
  }
  const porcelain = new T.MeshStandardMaterial({color:ivory, side:T.DoubleSide});
  mesh(root,new T.CylinderGeometry(CUP.radius,CUP.radius,CUP.depth,64,1,true),porcelain,
    cup.x,cup.y-CUP.depth/2,cup.z);
  mesh(root,new T.CircleGeometry(CUP.radius,48).rotateX(-Math.PI/2),
    new T.MeshStandardMaterial({color:ink}),cup.x,cup.y-CUP.depth,cup.z);
  const chalk = new Sculpt();
  chalk.ring(CUP.radius+.013,.021,ivory,.003).translate(cup.x,cup.y,cup.z);
  chalk.ring(CUP.radius+.048,.009,ink,.002).translate(cup.x,cup.y,cup.z);
  const mat=new Sculpt();
  mat.box(.88,.054,1.08,ink,0,-.02,0,.026);
  for(let col=0;col<6;col++) for(let row=0;row<8;row++){
    mat.box(.12,.008,.12,(col+row)%2?0x4b5966:0x30374c,(col-2.5)*.12,.008,(row-3.5)*.12,.002);
  }
  mat.ring(.286,.013,ivory,.014);
  mat.cyl(.056,.013,ivory,.015);
  for(const sign of [-1,1]) {
    const z=sign*.5;
    mat.cyl(.056,.099,cherry,.055,.086,12).translate(0,0,z);
    mat.cyl(.064,.036,ivory,.067,.077,12).translate(0,0,z);
    mat.cyl(.055,.014,ivory,.106,.056,12).translate(0,0,z);
  }
  const details=mesh(root,mergeGeometries([chalk.bake(),mat.bake().rotateY(course.teeYaw).translate(tee.x,tee.y,tee.z)]),paint());
  details.castShadow=false;
}

/** Bake the prop around the exact local axis of the permanent rebound collider. */
function deflector(theme: CourseDefinition['id'], length: number, h: number, w: number) {
  const p = new Sculpt();
  if (theme === 'meadow') {
    p.box(length,.17,w,0x944830,0,.085);
    p.box(length,.07,w,0xe68c47,0,.17);
    p.box(length-.02,h-.19,w,0x106443,0,(h+.19)/2,0,.09);
    const count=Math.ceil(length/.24);
    for(let i=0;i<count;i++) {
      const x=(length-.24)*(i/(count-1)-.5);
      p.box(.25,.33,w,i%3===0?0x32aa45:0x59bc38,x,h-.165,0,.085);
      p.orb(.119,0x83de45,x,h-.066,.024*Math.sin(i*3),false).scale(1,1,1.3);
      if(i%3===1) p.piece(flower(gold).scale(.7,.7,.7),ivory,x,h+.037,.04);
    }
  } else if (theme === 'bastion') {
    const stones=[0xbba991,0xeacfaa,0xc79c73,0xdebd93];
    p.box(length-.05,h-.035,w-.055,0x644554,0,h/2);
    for(let row=0;row<3;row++) {
      const count = row===1?4:5;
      for(let j=0;j<count;j++) {
        p.box(length/count-.012,h/3-.01,w-.032,stones[(row+j)%4],length*((j+.5)/count-.5),h*(row+.5)/3,0,.023);
      }
    }
    for(const dir of [-1,1]) {
      const x=dir*(length-w)/2;
      p.box(w,.1,w,0xffdb9c,x,.05);
      p.box(w,.11,w,0xffdb9c,x,h-.055);
      p.box(.076,.2,.39,0x513744,x,.315);
      for(const dz of [-1,1]) p.box(.12,.104,.116,0xd79959,x,h+.04,.135*dz);
    }
    p.box(.225,.235,w,0x8c2941,0,h-.19);
    p.box(.12,.12,w+.006,gold).rotateZ(Math.PI/4).translate(0,h-.19,0);
  } else {
    // Cross-beams are separate from the posts so a short gate can be a single bollard.
    if(length>w+.2) {
      for (let i=0;i<2;i++) p.box(length-w,.23,w*.8,i?0xc4783e:0x9e4b2d,0,.149+i*.25,0,.039);
    }
    for(const x of length>w+.2?[-(length-w)/2,(length-w)/2]:[0]) {
      p.box(w,h,w,0x8f462c,x,h/2,0,.048);
      p.box(w-.057,.022,w-.057,0xffbc66,x,h,0,.011);
      for(const yy of [.103,h-.119]) {
        p.box(w+.016,.09,w+.016,0x3e4655,x,yy,0,.024);
        for(const z of [-1,1]) p.orb(.036,gold,x,yy,z*w/2,false);
      }
    }
  }
  return p.bake();
}

/** Dressed wooden rails follow the colliders, including the stepped sides of the downhill path. */
function fences(course: CourseDefinition, root: T.Group, maps: ProceduralTextures) {
  const rails: T.BufferGeometry[] = [];
  const trim = new Sculpt();
  const gates:T.BufferGeometry[]=[];
  for(const {from,to,height:h,thickness:w,y} of course.walls) {
    const length = Math.hypot(to.x-from.x,to.z-from.z);
    const n = Math.ceil(length/2.35);
    const x = (to.x+from.x)/2, z = (to.z+from.z)/2;
    const turn = Math.atan2(from.z-to.z,to.x-from.x);
    if(w>COURSE.wallThickness) {
      gates.push(deflector(course.id,length,h,w).rotateY(turn).translate(x,y,z));
      continue;
    }
    const at=(g:T.BufferGeometry)=>g.rotateY(turn).translate(x,y,z);
    const arena=course.id==='coliseum';
    const castle=course.id==='bastion';
    const cove=course.id==='islands';
    const alpine=course.id==='fork';
    if(arena||castle) {
      const stones=arena?[0xf4c088,0xd97550,0xe99554]:[0xa49a9c,0xb5aba2,0xdfc3a9];
      at(trim.box(length-.02,h-.04,w-.04,0x68434a,0,h/2));
      for(let row=0;row<2;row++) {
        const count=Math.ceil(length/.87)+row;
        const width=length/count;
        for(let j=0;j<count;j++){
          const u=(j+.5-count/2)*width;
          at(trim.box(width-.012,h/2-.012,w,stones[(j+row*2)%3],u,h*(.25+.5*row)));
          if(!row) {
            at(trim.box(width-.012,.067,w+.04,arena?0xffbe56:0xe9d5bf,u,h-.013));
            if(castle) at(trim.box(width*.48,.18,w+.03,stones[j%3],u,h+.10));
            else if(j%3===0) {
              at(trim.box(.32,.43,w+.015,0xb32c48,u,.28));
              at(trim.box(.12,.12,w+.022,gold).rotateZ(Math.PI/4).translate(u,.28,0));
            }
          }
        }
      }
    } else if(alpine) {
      for(let row=0;row<2;row++) {
        const log=new T.CylinderGeometry(.147,.147,length,10).rotateZ(Math.PI/2);
        const uv=log.getAttribute('uv');
        for(let i=0;i<uv.count;i++) uv.setXY(i,uv.getY(i)*n,uv.getX(i));
        rails.push(at(log.translate(0,row*.262+.134,0)));
      }
    } else {
      const rail = rounded(length,h+.06,w,.045);
      const uv=rail.getAttribute('uv');
      for(let i=0;i<uv.count;i++) uv.setX(i,uv.getX(i)*n);
      rails.push(at(rail.translate(0,h/2-.03,0)));
      at(trim.box(length,.068,w+.017,cove?0xffda97:0xffc05c,0,h-.032,0,.022));
      at(trim.box(length,.051,w+.006,cove?0x99624a:0x7d3924,0,.05,0,.008));
    }
    for(let j=0;j<=n;j++) {
      if((arena||castle)&&j!==0&&j!==n) continue;
      const u=(j/n-.5)*(length-.25);
      const iron=arena?0x804037:0x293449;
      if(cove){
        at(trim.cyl(.17,h+.21,0x99644a,h/2,.165,10).translate(u,0,0));
        at(trim.cyl(.154,.028,0xffda98,h+.102,.154,10).translate(u,0,0));
        for(let i=0;i<3;i++) {
          at(trim.piece(new T.TorusGeometry(.166,.031,5,12).rotateX(-Math.PI/2),i%2?0xd39a5a:0xffdf8d,u,h-.026-.056*i));
        }
      }else{
        at(trim.box(.217,h+.15,w+.064,alpine?0x80422b:0x974526,u,h/2-.02,0,.03));
        at(trim.box(.269,.106,w+.106,iron,u,h+.023,0,.023));
        at(trim.box(.172,.027,w-.019,alpine?0xfffbf4:0xf9ac4d,u,h+.081,0,.01));
      }
      at(trim.box(.266,.105,w+.108,iron,u,.137,0,.017));
      for(const sign of [-1,1]) at(trim.orb(.034,gold,u,.147,sign*(w+.108)/2,false));
    }
  }
  if(gates.length) mesh(root,mergeGeometries(gates),paint(.62,0));
  for(const deck of course.surfaceMeshes) {
    if(deck.surface!=='wood') continue;
    const {min,max}=new T.Box3().setFromArray(deck.vertices);
    for(let x=min.x;x<max.x;x+=.5) {
      trim.box(.022,.007,max.z-min.z,0x844431,x,.001,(min.z+max.z)/2);
      for(const z of [min.z+.09,max.z-.09]) {
        trim.cyl(.026,.009,ink,.004,.026,8).translate(x+.06,0,z);
      }
    }
  }
  const wood=course.id==='islands'?0xf0fbf9:course.id==='fork'?0xbda495:0xffedcd;
  if(rails.length) mesh(root,mergeGeometries(rails),new T.MeshStandardMaterial({map:maps.wood,color:wood,roughness:.55}));
  if(course.id==='coliseum') {
    trim.ring(1.47,.026,gold,course.cup.y);
    trim.ring(1.56,.014,ivory,course.cup.y);
    for(let i=0;i<4;i++) {
      const turn=i*TAU/4;
      for (const sign of [-1,1]) {
        // A laurel wreath on the podium and dotted markers up the mitred slopes.
        for(let k=0;k<5;k++) {
          trim.orb(.115,0xffda53).scale(1.26,.092,.46).rotateY(sign*.72)
            .translate(0,course.cup.y+.005,1.26+sign*.055).rotateY(turn+.25+k*.193);
        }
      }
      for(let j=0;j<12;j++) {
        const r=2.06+j*.259;
        trim.cyl(.06,.018,gold,course.getSurfaceHeightAt(r,r)!+.007,.06,8).translate(r,0,r).rotateY(turn);
      }
      for(const z of [5.26,5.64]) {
        for(const sign of [-1,1]) {
          trim.box(.73,.008,.102,ivory).rotateY(-sign*.46).translate(.304*sign,.005,z).rotateY(turn);
        }
      }
    }
  }
  trim.attach(root,paint(.48));
}

/** Contour edges are extracted from the authoring mesh so new bends need no hand-painted cliffs. */
function cliffs(course: CourseDefinition, root: T.Group, rng:Rng) {
  const geo = new T.BufferGeometry();
  const positions: number[] = [], colors: number[] = [];
  const [cap,lip,earth,light,face,deep]={
    meadow:[0x74c642,0x378238,0x6a362d,0xc58254,0x9f664f,0x765060],
    islands:[0xb6d442,0x779239,0xab623b,0xf5c38a,0xc9845e,0x994e45],
    bastion:[0x50ac53,0x22774d,0x5a413f,0xc99072,0x915a5b,0x5e4957],
    fork:[0x7fbb5e,0x477242,0x5d4840,0xabb7c4,0x6f8092,0x4a5677],
    coliseum:[0xedbb67,0xbb532a,0xffc767,0xee974f,0xae4f36,0x89443b],
  }[course.id];
  for (const {vertices,indices,surface} of course.surfaceMeshes) {
    const edges = new Map<string,[number,number]>();
    for(let i=0;i<indices.length;i+=3) {
      for(let j=0;j<3;j++) {
        const a=indices[i+j], b=indices[i+(j+1)%3];
        const key=a<b ? a+':'+b : b+':'+a;
        if(!edges.delete(key)) edges.set(key,[a,b]);
      }
    }
    const directions=new Map<number,T.Vector2>();
    for(const [key,[a,b]] of edges) {
      const x=vertices[a*3], z=vertices[a*3+2];
      const dx=vertices[b*3]-x, dz=vertices[b*3+2]-z;
      const outward=new T.Vector2(-dz,dx).normalize();
      if(Math.hypot(x-course.cup.x,z-course.cup.z)<CUP.radius+.08 ||
        (surface!=='wood'&&course.getBaseSurfaceAt(x+.5*dx+.02*outward.x,z+.5*dz+.02*outward.y)==='grass')) {
        edges.delete(key);
        continue;
      }
      for (const i of [a,b]) directions.set(i,(directions.get(i)??new T.Vector2()).add(outward));
    }
    const rock = new Map<number,Point[]>();
    const strata = (index:number):Point[] => {
      if(rock.has(index)) return rock.get(index)!;
      const [x,y,z] = vertices.subarray(index*3,index*3+3);
      const n=directions.get(index)!.normalize();
      const rim=(out:number,h:number):Point=>[x+out*n.x,h,z+out*n.y];
      const ledge=rng.range(.13,.46),mid=rng.range(2.1,2.69);
      const levels:Point[] = surface==='wood' ? [[x,y,z],[x,y-.19,z]] : [
        [x,y,z],rim(.08,y-.026),rim(.12,y-.081),rim(.118,y-.15),rim(.056,y-rng.range(.20,.29)),
        rim(.02,y-.52),rim(ledge,y-.81),rim(ledge*.68,y-mid),rim(ledge+.24,y-mid-.22),
        rim(.18,y-rng.range(3.41,4.2)),rim(rng.range(.07,.38),-5.7),rim(.18,-8.25),
      ];
      rock.set(index,levels);
      return levels;
    };
    for(const [a,b] of edges.values()) {
      const left = strata(a), right=strata(b);
      const palette = surface==='wood' ? [0x904634] : [cap,cap,lip,lip,earth,light,face,light,face,deep,face];
      palette.forEach((base,i)=>{
        const shade=new T.Color(base).multiplyScalar(rng.range(.88,1.12));
        positions.push(...left[i],...left[i+1],...right[i],...right[i],...left[i+1],...right[i+1]);
        for(let k=0;k<6;k++) colors.push(shade.r,shade.g,shade.b);
      });
    }
  }
  geo.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  geo.computeVertexNormals();
  const mat = paint(.9,0);
  mat.side = T.DoubleSide;
  mesh(root,geo,mat);
}

function pine(tint:number,snow:boolean) {
  const p = new Sculpt();
  p.cyl(.11,.87,0x855039,.38,.16,8);
  const color = new T.Color(tint);
  for(let i=0;i<3;i++) {
    const r=.82-.123*i, h=.98+.065*i, y=.57+.48*i;
    p.cyl(.049,h,color.clone().multiplyScalar(.7+i*.22).getHex(),y+h/2,r,9);
    p.cyl(r,.096,color.clone().multiplyScalar(.56+i*.145).getHex(),y-.048,r-.119,9);
    if(snow) p.cyl(.044,h*.56,0xefefef,y+h*.76,r*.57,9);
  }
  return p.bake();
}

function flower(color:number) {
  const p = new Sculpt();
  for(let i=0;i<5;i++) p.orb(.051,ivory,0,0,.059,false).rotateY(i*TAU/5);
  p.orb(.043,color,0,.036,0,false);
  return p.bake();
}

function distribute(root:T.Group, geo:T.BufferGeometry, mat:T.Material, locations:T.Matrix4[]) {
  if(!locations.length) return;
  const copies = add(root,new T.InstancedMesh(geo,mat,locations.length));
  copies.castShadow=copies.receiveShadow=true;
  locations.forEach((m,i)=>copies.setMatrixAt(i,m));
  return copies;
}

function forest(course:CourseDefinition,root:T.Group,rng:Rng) {
  const alpine=course.id==='fork', cove=course.id==='islands', autumn=course.id==='bastion';
  const pineTrees:T.Matrix4[][] = [[],[],[]];
  const rocks:T.Matrix4[] = [], tufts:T.Matrix4[] = [], petals:T.Matrix4[] = [];
  const at=(x:number,y:number,z:number,size:number,scaleY=1) =>
    new T.Matrix4().makeRotationY(rng.range(0,TAU)).scale(new T.Vector3(size,size*scaleY,size)).setPosition(x,y,z);
  const clumps = new Sculpt();
  const stone = new Sculpt();
  stone.orb(1,alpine?0x667987:0x938696,0,0,0,false);
  if(alpine) stone.orb(.91,0xf2f9fe,0,.68,0,false).scale(1,.69,1);
  const {minX,maxX,minZ,maxZ}=course.bounds;
  const perimeter: Vec3[]=[];
  // Only wall-backed edges get scenery. Keep routes over exposed lips unobstructed.
  for(const {from,to,y,thickness} of course.walls) {
    if(thickness>COURSE.wallThickness) continue;
    const n = Math.floor(Math.hypot(to.x-from.x,to.z-from.z));
    for(let i=0;i<n;i++) {
      const x=from.x+(to.x-from.x)*(i+.5)/n;
      const z=from.z+(to.z-from.z)*(i+.5)/n;
      const dx=from.x===to.x ? (course.getSurfaceHeightAt(x-.5,z)===null ? -1 : 1) : 0;
      const dz=from.z===to.z ? (course.getSurfaceHeightAt(x,z-.5)===null ? -1 : 1) : 0;
      const px=x+dx*.49, pz=z+dz*.49;
      if(course.getSurfaceHeightAt(px,pz)!==null) continue;
      if(alpine&&Math.abs(px+4.64)<1&&Math.abs(pz-.75)<1.4) continue;
      if(autumn&&Math.abs(pz)<1.4) continue;
      if(rng.next()>.66 && i>0) continue;
      const size=rng.range(.48,.91);
      clumps.piece(new T.DodecahedronGeometry(size).scale(1,1.22,1),alpine?0x66758b:rng.pick([0xbd764a,0x9e5e43,0x895345]),x,y-size*.99,z);
      clumps.piece(new T.DodecahedronGeometry(size).scale(1,.34,1),cove?0xf8c481:alpine?0xd4e7e5:rng.pick([0x74b832,0x76bf46,0x4ca93c]),x,y-.23,z);
      for(let j=0;j<3;j++) {
        const bx=px+rng.range(-.21,.21), bz=pz+rng.range(-.21,.21);
        const scale=rng.range(.14,.28);
        tufts.push(at(bx,y-.075,bz,scale));
        if(!alpine&&rng.next()<.59) petals.push(at(bx,y+scale*.65,bz,rng.range(.6,.95)));
      }
      if(rng.next()<.52||alpine) rocks.push(at(px,y-.15,pz,rng.range(.24,alpine?.63:.42),rng.range(.65,1.2)));
      if(x<minX||x>maxX||z<minZ||z>maxZ||rng.next()<.37) perimeter.push({x:px,y:y-.18,z:pz});
    }
  }
  const planted:Vec3[]=[];
  for(const p of perimeter) {
    if(planted.some(o=>Math.hypot(p.x-o.x,p.z-o.z)<(cove?2.36:1.36)) || rng.next()>.62) continue;
    planted.push(p);
    const scale = rng.range(.61,1.24);
    rng.pick(pineTrees).push(at(p.x,p.y,p.z,scale,rng.range(.92,1.2)*(alpine?1.48:autumn?1.28:1)));
  }
  const mat=paint(.8,0);
  clumps.attach(root,mat);
  const foliage = autumn?[0xe25023,0xf8a12c,0xbf3926]:alpine?[0x005058,0x11615a,0x1d7f63]:[0x12916c,0x3aa948,0x03877b];
  const pines = pineTrees.map((group,i)=>distribute(root,cove?palm(foliage[i]):pine(foliage[i],alpine),mat,group));
  const matrix = new T.Matrix4(), scale = new T.Vector3(), tree = new T.Vector3();
  // Shrink only foreground trees that cross the line of sight to the golfer.
  root.userData.clearView = (camera:Vec3, focus?:Vec3) => {
    const dx = focus ? camera.x-focus.x : 0, dz = focus ? camera.z-focus.z : 0;
    const length = Math.max(.001,Math.hypot(dx,dz));
    pines.forEach((instances,j)=>{
      if (!instances) return;
      pineTrees[j].forEach((base,i)=>{
        tree.setFromMatrixPosition(base);
        const x=tree.x-(focus?.x??0), z=tree.z-(focus?.z??0);
        const along = (x*dx+z*dz)/length, side = Math.abs(x*dz-z*dx)/length;
        const lineY = focus ? focus.y+(camera.y-focus.y)*along/length : 100;
        const sightline = along>0 && along<length+1.3 && lineY<tree.y+4.2 ?
          T.MathUtils.smoothstep(side,1.35,2.4) : 1;
        const fade = focus ? Math.min(sightline,T.MathUtils.smoothstep(Math.hypot(x,z),.9,1.5)) : 1;
        matrix.copy(base).scale(scale.setScalar(Math.max(.008,fade)));
        instances.setMatrixAt(i,matrix);
      });
      instances.instanceMatrix.needsUpdate=true;
    });
  };
  distribute(root,stone.bake(),mat,rocks);
  distribute(root,new T.DodecahedronGeometry(1),new T.MeshStandardMaterial({color:0x74ca27}),tufts);
  distribute(root,flower(gold),mat,petals);
}

export function buildCourse(course:CourseDefinition,maps:ProceduralTextures):CourseModel {
  const root = new T.Group();
  const rng = createRng(6914);
  puttingGreen(course,root,maps);
  fences(course,root,maps);
  cliffs(course,root,rng);
  if(course.id!=='coliseum') forest(course,root,rng);
  const animate=landmarks(root,course.id);
  const weather=atmosphere(root,course,rng);
  const points:Point[]=[];
  const motes = new T.InstancedMesh(new T.IcosahedronGeometry(.025),
    new T.MeshBasicMaterial({color:0xfff593}),course.walls.length);
  for(const {from,y} of course.walls) points.push([from.x,y+.69,from.z]);
  const pose = new T.Matrix4();
  motes.frustumCulled=false;
  root.add(motes);
  return {
    root,
    update(time) {
      animate(time);
      weather(time);
      points.forEach(([x,y,z],i)=>{
        const a=time+i*12.472;
        pose.makeScale(.72+Math.sin(a*2)*.48,.93,.84).setPosition(x+.3*Math.cos(a),y+.21*Math.sin(a),z+.21*Math.sin(.8*a));
        motes.setMatrixAt(i,pose);
      });
      motes.instanceMatrix.needsUpdate=true;
    },
    dispose() { release(root); },
  };
}
