import * as T from 'three';
import { TRAPS, TRAP_SPECS } from '../constants';
import type { TrapId, TrapMotion } from '../types';
import type { ProceduralTextures } from './ProceduralTextures';
import { cherry, gold, ink, ivory, mesh, paint, path, relief, rounded, Sculpt, star, steel, TAU, teal, type Point } from './Sculpt';

function energy(kind: 'boost' | 'portal' | 'void', color: number) {
  return new T.ShaderMaterial({
    uniforms: { t: { value: 0 }, glow: { value: new T.Color(color) } },
    vertexShader: `
      varying vec2 v;
      void main() {
        v = uv * 2. - 1.;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec2 v;
      uniform float t;
      uniform vec3 glow;
      void main() {
        float r = length(v);
        float a = atan(v.y,v.x);
        ${kind === 'boost' ? `
        float d = fract(v.x * 2. + abs(v.y) * .54 - t * 1.7);
        float arrow = smoothstep(.1,.14,d) * (1.-smoothstep(.51,.55,d));
        vec3 col = mix(glow*.14,glow*1.35+vec3(.27),arrow);
        float opacity = 1.;` : kind === 'portal' ? `
        float spiral = pow(.5+.5*cos(a*5.+r*23.-t*6.),3.);
        vec3 col = mix(glow*.035,glow,r)*(.56+spiral)+vec3(pow(r,9.)*.8);
        float opacity = .95;` : `
        float filaments = sin(r*74.-t*3.+cos(2.*a-t*3.));
        vec3 col = glow*(.88+.4*filaments)+vec3(.42,.12,.02)*pow(.5+.5*cos(3.*a+18.*r-t*5.),2.);
        float opacity = smoothstep(.23,.43,r)*(1.-smoothstep(.65,1.,r));`}
        gl_FragColor=vec4(col*1.52,opacity);
        #include <colorspace_fragment>
      }`,
    side: T.DoubleSide, transparent: kind !== 'boost', depthWrite: kind === 'boost',
  });
}

function ramp(root: T.Group, maps: ProceduralTextures) {
  const {height: h, angle, sink, length, width} = TRAPS.ramp;
  const s = new T.Shape();
  s.moveTo(-.95, 0); s.lineTo(.99, 0); s.lineTo(.99, h - .046); s.closePath();
  const wedge = relief(s, width - .02, .009);
  const uv = wedge.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 2, uv.getY(i) * 2);
  mesh(root, wedge, new T.MeshStandardMaterial({map: maps.wood}), 0, -sink);
  const carpet = mesh(root, rounded(length / Math.cos(angle), .03, width, .015),
    new T.MeshStandardMaterial({map: maps.turf}), 0, h / 2 - sink - .015);
  carpet.rotation.z = angle;
  const trim = new Sculpt();
  for (const sign of [-1, 1]) {
    trim.box(2.15, .026, .055, ivory, 0, 0, sign * .47).rotateZ(angle).translate(0, h / 2 - sink, 0);
    for (const x of [.06, .48, .9]) trim.orb(.034, ink, x, .09, sign * .485);
  }
  trim.attach(root, paint());
}

function puddle(root:T.Group) {
  // A rippled superellipse still reads as covering the full two by two sensor.
  const shape=new T.Shape();
  for(let i=0;i<80;i++) {
    const a=TAU*i/80;
    const r=(.91+.045*Math.sin(7*a)+.027*Math.sin(11*a+.3))/Math.pow(Math.cos(a)**6+Math.sin(a)**6,1/6);
    const x=r*Math.cos(a), z=r*Math.sin(a);
    if(i===0) shape.moveTo(x,z); else shape.lineTo(x,z);
  }
  shape.closePath();
  const syrup = new T.MeshStandardMaterial({color:0xff8700,roughness:.095,metalness:.18});
  mesh(root,relief(shape,.103,.05).scale(1,1,.5).rotateX(-Math.PI/2),syrup,0,.01);
  const mat=paint(.11,.12);
  for(let n=0;n<3;n++) {
    const bubbles=new Sculpt();
    for(let i=0;i<4;i++) {
      const a=i*TAU/4+n*.45, radius=.33+.2*n, r=.055+((i+n)%3)*.033;
      const x=Math.cos(a)*radius, z=Math.sin(a)*radius;
      bubbles.orb(r,0xffbb15,x,0,z);
      bubbles.orb(r*.23,ivory,x+.4*r,.76*r,z+.36*r);
    }
    bubbles.attach(root,mat,0,.031).name='bubble'+n;
  }
}

function pad(root: T.Group, id: 'boost' | 'ice') {
  const {w,d} = TRAP_SPECS[id].footprint;
  if (id === 'boost') {
    const base = new Sculpt();
    base.box(w,.06,d,ink,0,.014);
    for (const sign of [-1,1]) {
      base.box(1.95,.045,.08,teal,0,.045,sign*.45);
      for (const x of [-.85,-.65,.65,.85]) base.box(.135,.05,.08,ivory,x,.05,sign*.45);
    }
    base.attach(root,paint());
    mesh(root, new T.PlaneGeometry(1.87,.78).rotateX(-Math.PI/2), energy('boost',0x00e5c4), 0,.048).name='fx';
    return;
  }
  const h = TRAPS[id].height;
  const slab = new T.MeshStandardMaterial({color: 0x54d8ff, roughness: .12, transparent: true, opacity: .89});
  const outline = rounded(w, .34, d, .17).scale(1,h/.34,1);
  mesh(root, outline, slab, 0, h/2).castShadow = false;
  const trim = new Sculpt();
  for (const x of [-.6,-.47,.38,.45,.61]) {
    trim.box(.052,.004,.8 + x*.4,0xcbfaff,x, h+.003,0).rotateY(-.58);
  }
  for (const x of [-.73,.65]) {
    for (let i = 0; i < 3; i++) trim.box(.28,.005,.028,ivory,0,h+.004).rotateY(i*Math.PI/3).translate(x,0,x*.92);
  }
  trim.attach(root,paint(.14)).name = 'glints';
}

function bumper(root: T.Group) {
  const {radius:r, height:h} = TRAPS.bumper;
  const body = new Sculpt();
  body.cyl(.32,.08,ink,.04,.39);
  body.cyl(.16,.31,steel,.2);
  const coil:Point[] = Array.from({length: 65}, (_,i) => [.22*Math.sin(i*Math.PI/8),.07+i*.004,.22*Math.cos(i*Math.PI/8)]);
  body.piece(path(coil,.035,96),gold);
  body.lathe([[.13,.3],[.35,.3],[r,.35],[r,.43],[r-.025,.47],[.24,h-.01],[0,h]],cherry);
  body.ring(.38,.022,ivory,.435);
  body.ring(.245,.018,ivory,h-.019);
  body.piece(relief(star(.17),.018,.006).rotateX(-Math.PI/2),ivory,0,h-.006);
  body.attach(root,paint(.23)).name='spring';
}

function springPad(root:T.Group) {
  const body=new Sculpt();
  body.cyl(.46,.036,ink,.018,.48);
  body.ring(.44,.019,gold,.024);
  body.attach(root,paint());
  const wire:Point[]=Array.from({length:61},(_,i)=>[
    .335*Math.sin(i*TAU/20),i*.008,.335*Math.cos(i*TAU/20),
  ]);
  const coil=mesh(root,path(wire,.038,84),new T.MeshStandardMaterial({color:0xffc91b,metalness:.18}),0,.035);
  coil.scale.y=.18;
  coil.name='coil';
  const top=new Sculpt();
  top.cyl(.421,.038,teal,0);
  top.ring(.42,.033,0x68ffb6,.004);
  for (const x of [-.132,.067]) {
    for (const s of [-1,1]) top.box(.273,.014,.078,ivory).rotateY(s*.99).translate(x,.024,s*.097);
  }
  top.attach(root,paint(.24),0,.121).name='trampoline';
}

function piston(root:T.Group,maps:ProceduralTextures) {
  const {gloveCenter:{x,y},hx,hy,hz}=TRAPS.piston;
  mesh(root,rounded(.56,.62,.8,.059),new T.MeshStandardMaterial({map:maps.hazard}),-.2,.31);
  const body=new Sculpt();
  for(const z of [-.332,.332]) {
    body.box(.57,.633,.118,ink,-.2,.317,z);
    for (const u of [-.38,-.04]) body.orb(.034,steel,u,.638,z,false);
  }
  body.cyl(.243,.095,steel,0).rotateZ(-Math.PI/2).translate(.059,y,0);
  body.attach(root,paint(.31,.28));
  const rod=new T.CylinderGeometry(.098,.098,1,16).rotateZ(Math.PI/2).translate(.5,0,0);
  const shaft=mesh(root,rod,new T.MeshStandardMaterial({color:0xb6cdee,metalness:.55}),0,y);
  shaft.name='shaft';
  shaft.scale.x=x;
  const glove=new Sculpt();
  glove.box(hx*1.67,hy*2,hz*1.85,cherry,.031,0,-.021,.151);
  glove.box(.136,.35,.47,0x991534,-.151,0,0,.053);
  glove.box(.056,.373,.49,ivory,-.153);
  glove.orb(.136,0xe01237,-.012,-.093,.261);
  glove.piece(relief(star(.107),.018,.006).rotateY(Math.PI/2),ivory,hx-.004,0,-.024);
  glove.attach(root,paint(.3),x,y).name='glove';
  mesh(root,rounded(.21,.045,.36),new T.MeshStandardMaterial({color:gold,emissive:0xff4c00}),-.2,.637).name='warning';
}

function spikes(root:T.Group,maps:ProceduralTextures) {
  const {height}=TRAPS.spike_trap;
  mesh(root,rounded(.992,.031,.992,.015),new T.MeshStandardMaterial({map:maps.hazard}),0,.015);
  const grate=new Sculpt(), teeth=new Sculpt(), lights=new Sculpt();
  grate.box(.859,.035,.859,steel,0,.018);
  for(let i=0;i<4;i++) {
    lights.box(.07,.012,.59,0xff9500,.451,.035).rotateY(i*TAU/4);
    for(let j=0;j<4;j++) {
      const x=(i-1.5)*.206,z=(j-1.5)*.206;
      grate.cyl(.092,.012,ink,.033,.092,10).translate(x,0,z);
      teeth.cyl(.004,height,0xe3f6fe,height/2,.095,7).translate(x,0,z);
      teeth.cyl(.067,.038,cherry,.054,.086,7).translate(x,0,z);
    }
  }
  grate.attach(root,paint(.48,.35));
  teeth.attach(root,paint(.21,.43)).name='spikes';
  const lamp=paint();
  lamp.emissive.setHex(0xff4900);
  lights.attach(root,lamp).name='warning';
}

function fan(root:T.Group, maps:ProceduralTextures) {
  const frame = new Sculpt();
  mesh(root,rounded(.5,.16,.9),new T.MeshStandardMaterial({map:maps.hazard}),-.1,.08);
  frame.cyl(.375,.24,ink,0).rotateZ(-Math.PI/2).translate(-.21,.55,0);
  frame.lathe([[.366,-.29],[.409,-.23],[.415,-.036],[.45,.059],[.45,.1],[.39,.103],[.35,-.091]],teal)
    .rotateZ(-Math.PI/2).translate(0,.55,0);
  frame.ring(.409,.045,0xffdb14,0).rotateZ(Math.PI/2).translate(.108,.55,0);
  frame.ring(.367,.031,steel,0).rotateZ(Math.PI/2).translate(-.313,.55,0);
  for(let i=0;i<8;i++) {
    frame.box(.091,.059,.093,gold,-.189,0,.4).rotateX(i*TAU/8).translate(0,.55,0);
    frame.box(.026,.019,.36,steel,-.336,0,.178).rotateX(i*TAU/8).translate(0,.55,0);
  }
  frame.attach(root,paint());
  const rotor = new Sculpt();
  for(let i=0;i<5;i++) {
    rotor.orb(.16,ivory).scale(.21,.6,1).rotateZ(.5).translate(0,.045,.212).rotateX(i*TAU/5);
  }
  rotor.orb(.09,gold);
  rotor.attach(root,paint(),.041,.55).name='rotor';
  const streaks = new Sculpt();
  const {windLength:length,windWidth:width}=TRAPS.fan;
  for(let i=0;i<6;i++) {
    const a=TAU*i/6;
    const ripple:Point[]=Array.from({length:19},(_,j)=>{
      const u=j/18, radius=.297+(width/2-.31)*Math.min(u*3,1);
      return [u*length,.56+.17*u+Math.sin(a)*radius+.038*Math.sin(i+j),Math.cos(a)*radius];
    });
    streaks.piece(path(ripple,.014,32),0xffffff);
  }
  for(let j=0;j<6;j++) {
    for(const dir of [-1,1]) {
      streaks.box(.55,.009,.094,0x60ffff).rotateY(dir*.93).translate((j+.5)*length/6,.017,dir*.198);
    }
  }
  const mat=new T.ShaderMaterial({
    vertexColors:true,transparent:true,depthWrite:false,uniforms:{t:{value:0}},
    vertexShader:`
      varying vec3 v;
      varying vec3 tint;
      void main(){
        v=position;
        tint=color;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(v,1.);
      }`,
    fragmentShader:`
      uniform float t;
      varying vec3 v;
      varying vec3 tint;
      void main(){
        float u=fract(v.x*.49-t*1.65+v.z*.24);
        float wake=smoothstep(.03,.61,u)*(1.-smoothstep(.61,.74,u));
        float arrow=1.-step(.03,v.y);
        gl_FragColor=vec4(tint*(1.+wake),.15+.62*wake+.18*arrow);
        #include <colorspace_fragment>
      }`,
  });
  const stream=streaks.attach(root,mat,.15);
  stream.name='air';
  stream.castShadow=false;
}

function windmill(root:T.Group, maps:ProceduralTextures) {
  const {bladeHeight:h,bladeRadius:r,bladeThickness:w} = TRAPS.windmill;
  mesh(root,new T.CylinderGeometry(.104,.17,.67,12),new T.MeshStandardMaterial({map:maps.wood}),0,.335);
  const blades = new Sculpt();
  for(let i=0;i<4;i++) {
    const a=i*TAU/4;
    blades.box(r,h,w,ivory,r/2,.27).rotateY(a);
    blades.box(.092,h+.001,w+.001,cherry,r-.05,.27).rotateY(a);
    for (let j=0;j<3;j++) blades.box(.125,.075,w+.002,teal,.277,.12+j*.146).rotateY(a);
  }
  blades.cyl(.16,.062,gold,.535);
  blades.cyl(.016,.265,cherry,.756,.21,12);
  blades.orb(.045,gold,0,.894);
  blades.attach(root,paint()).name='mill';
}

function saw(root:T.Group, maps:ProceduralTextures) {
  const {bladeRadius:r,bladeThickness:h,bladeCenterY:y}=TRAPS.saw;
  const rails = new Sculpt();
  for (const sign of [-1,1]) {
    rails.box(2,.085,.127,steel,0,.044,sign*.16);
    rails.box(1.91,.039,.037,ink,0,.08,sign*.16);
    for (const x of [-.82,.82]) rails.box(.16,.105,.15,cherry,x,.056,sign*.16);
  }
  mesh(root,rounded(2,.04,.75),new T.MeshStandardMaterial({map:maps.hazard}),0,.02);
  rails.attach(root,paint());
  const blade = new Sculpt();
  blade.piece(relief(star(r-.006,18,.78),h,.006),0xd6e0e9);
  blade.cyl(.235,h+.005,ink,0).rotateX(Math.PI/2);
  blade.cyl(.18,h+.01,cherry,0).rotateX(Math.PI/2);
  blade.cyl(.066,h+.037,ivory,0,.066,6).rotateX(Math.PI/2);
  blade.attach(root,paint(.27,.42),0,y).name='blade';
}

function cannon(root:T.Group, maps: ProceduralTextures) {
  const {muzzleHeight:y, muzzleOffset:x}=TRAPS.cannon;
  const turret = new Sculpt();
  mesh(root,rounded(.8,.115,.7),new T.MeshStandardMaterial({map:maps.hazard}),0,.057);
  turret.box(.73,.39,.62,0x405a89,0,.28,0,.095);
  turret.box(.45,.16,.48,ink,-.085,.475,0,.062);
  for(const z of [-1,1]) {
    turret.cyl(.192,.071,ink,0).rotateX(Math.PI/2).translate(-.129,.204,z*.306);
    turret.cyl(.107,.078,gold,0,.107,8).rotateX(Math.PI/2).translate(-.129,.204,z*.31);
  }
  turret.attach(root,paint());
  const muzzle = new Sculpt();
  muzzle.box(.46,.29,.55,cherry,x-.23,y,0,.06);
  muzzle.box(.08,.31,.59,ink,x-.04,y,0,.04);
  muzzle.box(.03,.15,.41,0x100d17,x-.011,y);
  muzzle.attach(root,paint()).name='muzzle';
  mesh(root,new T.SphereGeometry(.116,16,12),new T.MeshStandardMaterial({color:cherry,emissive:cherry}),-.09,.57).name='alarm';
}

function portal(root:T.Group, orange:boolean) {
  const color = orange ? 0xff6200 : 0x008cff;
  const arch = new Sculpt();
  arch.box(.43,.11,.99,ink,0,.055);
  arch.ring(.414,.081,ink,0).rotateZ(Math.PI/2).translate(0,.444,0);
  arch.ring(.429,.062,color,0).rotateZ(Math.PI/2).translate(0,.444,0);
  for(const x of [-.05,.05]) arch.ring(.411,.033,color,0).rotateZ(Math.PI/2).translate(x,.444,0);
  for(let i=0;i<8;i++) arch.box(.19,.091,.115,ivory,0,0,.433).rotateX(i*TAU/8).translate(0,.444,0);
  arch.attach(root,paint());
  mesh(root,new T.CircleGeometry(.391,48).rotateY(Math.PI/2),energy('portal',color),0,.444).name='fx';
}

function singularity(root:T.Group) {
  mesh(root,new T.SphereGeometry(.267,32,20),new T.MeshBasicMaterial({color:0x070016}),0,.28);
  const disk=mesh(root,new T.CircleGeometry(.775,64),energy('void',0xc139ff),0,.28);
  disk.rotation.set(-1.28,.19,.25);
  disk.name='fx';
  disk.castShadow=false;
  const streaks=new Sculpt();
  for(let i=0;i<6;i++) {
    streaks.piece(new T.TorusGeometry(.35+i*.056,.015,6,24,1.78).rotateZ(i*2.7),[0xfffaf3,0xff963a,0xff3dcd][i%3]);
  }
  const orbits=streaks.attach(root,new T.MeshBasicMaterial({vertexColors:true}),0,.28);
  orbits.rotation.copy(disk.rotation);
  orbits.name='orbits';
  orbits.castShadow=false;
  const ring=new Sculpt();
  for(let i=0;i<48;i++) {
    ring.piece(new T.RingGeometry(TRAPS.blackhole.pullRadius-.031,TRAPS.blackhole.pullRadius,4,1,i*TAU/48,.079)
      .rotateX(-Math.PI/2),0xffa0ff);
  }
  const radius=ring.attach(root,new T.MeshBasicMaterial({vertexColors:true,transparent:true,opacity:.61,depthWrite:false}),0,.019);
  radius.name='gravity';
  radius.castShadow=false;
}

function coin(root:T.Group) {
  const token=new Sculpt();
  token.cyl(.31,.079,gold,0).rotateX(Math.PI/2);
  for(const side of [-1,1]) {
    token.ring(.28,.027,0xffdb44,0).rotateX(Math.PI/2).translate(0,0,side*.039);
    token.piece(relief(star(.204),.032,.012),0xffed75,0,0,side*.047);
  }
  const coin=token.attach(root,paint(.2,.32),0,TRAPS.goldCoin.hoverHeight);
  coin.name='coin';
  mesh(coin,relief(star(.075,4,.27),.01,.003),new T.MeshStandardMaterial({
    color:ivory,emissive:0xffe691,emissiveIntensity:2.5
  }),.19,.21,.065);
}

function bomb(root:T.Group, big:boolean) {
  const shell=new Sculpt();
  shell.orb(.37,big ? cherry : ink,0,.375);
  shell.ring(.36,.016,big ? gold : steel,.32);
  shell.cyl(.116,.115,steel,.756,.135);
  shell.piece(path([[0,.79,0],[.016,.934,0],[.136,1.04,0],[.255,1,0]],.031),ivory);
  shell.attach(root,paint(.24));
  mesh(root,relief(star(.157,8,.35),.051,.004),new T.MeshBasicMaterial({color:0xffdd11}),.272,.99).name='spark';
  const shock=mesh(root,new T.TorusGeometry(.38,.018,8,40).rotateX(Math.PI/2),
    new T.MeshBasicMaterial({color:cherry,transparent:true}),0,.03);
  shock.name='shock';
}

function timber(root:T.Group,wall:boolean,maps:ProceduralTextures){
  const trim=new Sculpt();
  const oak=new T.MeshStandardMaterial({map:maps.wood,color:wall?0xffab68:0xffdea8,roughness:.71});
  if(wall){
    for(let i=0;i<3;i++)mesh(root,rounded(1.95,.238,.417,.036),oak,0,.122+i*.244);
    trim.box(1.95,.056,.44,ink,0,.752);
    for(let i=-4;i<=4;i++)trim.box(.106,.011,.414,i%2?ivory:gold,i*.187,.778,0,.004).rotateY(.34);
    for(const x of [-.89,.89]){
      trim.box(.21,.78,.45,ink,x,.39);
      for(const z of [-.222,.222])for(const y of [.14,.59])trim.orb(.043,steel,x,y,z);
    }
  }else{
    for(let i=0;i<10;i++){
      const x=-1.35+.3*i;
      mesh(root,rounded(.296,.15,1.493,.018),oak,x,-.067);
      for(const z of [-.6,.6])trim.cyl(.024,.012,ink,.01).translate(x,0,z);
    }
    for(const side of [-1,1]){
      trim.box(2.98,.11,.09,0x874325,0,.025,side*.704);
      trim.box(2.96,.14,.18,0x673318,0,-.17,side*.48);
      for(const x of [-1.34,1.34])trim.box(.126,.28,.14,ink,x,-.065,side*.688);
    }
  }
  trim.attach(root,paint(.44,.16));
}

function platform(root:T.Group){
  const body=new Sculpt(), lights=new Sculpt();
  body.box(2,.22,2,ink,0,-.124,0,.06);
  body.box(1.96,.075,1.96,steel,0,-.037);
  body.box(1.93,.035,1.44,0x125575,0,-.01);
  for(const side of [-1,1]){
    body.box(1.97,.086,.093,ink,0,.008,side*.898);
    for(let i=-4;i<=4;i++)body.box(.094,.022,.12,gold,i*.2,.003,side*.79,.01).rotateY(.45);
    for(const x of [-.85,.85])body.cyl(.094,.15,steel,-.165).rotateX(Math.PI/2).translate(x,-.16,side*.81);
    for(const z of [-1,1])for(const x of [.28,.68]){
      lights.box(.142,.017,.56,teal,side*x,.016,z*.2,.008).rotateY(-z*side*.66);
    }
  }
  body.attach(root,paint(.39,.25));
  lights.attach(root,new T.MeshStandardMaterial({color:ivory,emissive:0x11ffd8,emissiveIntensity:1.55}));
}

function hoverFrame(root:T.Group,id:TrapId){
  const {w,d}=TRAP_SPECS[id].footprint;
  const frame=new Sculpt();
  const y=id==='wood_bridge'||id==='moving_platform'?-.23:0;
  frame.box(w*.95,.105,d*.94,ink,0,y-.06);
  for(const s of [-1,1]){
    frame.box(w*.94,.115,.105,0x94502c,0,y-.152,s*d*.33);
    frame.box(.095,.12,d*.87,steel,s*w*.31,y-.19);
    for(const z of [-1,1])frame.orb(.043,gold,s*w*.31,y-.165,z*d*.434);
  }
  const support=frame.attach(root,paint(.5,.2));
  support.name='hover-frame';
  support.visible=false;
}

export function trapTemplate(id: TrapId, maps: ProceduralTextures, variant:boolean) {
  const root = new T.Group();
  if(id!=='bomb')hoverFrame(root,id);
  switch(id) {
    case 'wood_bridge': case 'wood_wall': timber(root,id==='wood_wall',maps); break;
    case 'moving_platform': platform(root); break;
    case 'ramp': ramp(root,maps); break;
    case 'boost': case 'ice': pad(root,id); break;
    case 'glue': puddle(root); break;
    case 'bumper': bumper(root); break;
    case 'spring_pad': springPad(root); break;
    case 'piston': piston(root,maps); break;
    case 'spike_trap': spikes(root,maps); break;
    case 'fan': fan(root,maps); break;
    case 'windmill': windmill(root,maps); break;
    case 'saw': saw(root,maps); break;
    case 'cannon': cannon(root,maps); break;
    case 'portal': portal(root,variant); break;
    case 'blackhole': singularity(root); break;
    case 'gold_coin': coin(root); break;
    case 'bomb': bomb(root,variant); break;
  }
  return root;
}

/** All motion uses absolute time. Only pulsed parts get private materials. */
export function animateTrap(root:T.Object3D) {
  const parts = new Map<string,T.Mesh<T.BufferGeometry,T.Material>>();
  root.traverse(o=>{ if(o instanceof T.Mesh && o.name) parts.set(o.name,o); });
  const privateMats:T.Material[]=[];
  for(const name of ['spring','alarm','fx','shock','air','warning']) {
    const m=parts.get(name);
    if(m) { m.material=m.material.clone(); privateMats.push(m.material); }
  }
  let now=0, pulseAt=-5;
  return {
    root,
    pulse() { pulseAt=now; },
    update(motion:TrapMotion,t:number) {
      now=t;
      const pulse=Math.max(0,1-Math.abs(t-pulseAt)*4);
      const lift=.395*pulse*Math.sin((1-pulse)*Math.PI*1.08)*1.58;
      for(const [name,part] of parts) {
        switch(name) {
          case 'trampoline': part.position.y=.121+lift; break;
          case 'coil': part.scale.y=.18+lift/.48; break;
          case 'glove':
            part.position.x=TRAPS.piston.gloveCenter.x+motion.offset;
            part.position.z=.026*motion.telegraph*Math.sin(t*84);
            break;
          case 'shaft': part.scale.x=TRAPS.piston.gloveCenter.x+motion.offset; break;
          case 'spikes': part.visible=motion.offset>0; break;
          case 'warning':
            if(part.material instanceof T.MeshStandardMaterial) {
              part.material.emissiveIntensity=motion.telegraph>0?1.5+1.4*Math.cos(motion.telegraph*TAU*3):0;
            }
            break;
          case 'rotor': part.rotation.x=motion.angle; break;
          case 'orbits': part.rotation.z=.25+t*2.9; break;
          case 'mill': part.rotation.y=motion.angle; break;
          case 'blade': part.rotation.z=motion.angle; part.position.x=motion.offset; break;
          case 'muzzle': part.position.x=-pulse*.14; break;
          case 'alarm': if (part.material instanceof T.MeshStandardMaterial) part.material.emissiveIntensity=motion.telegraph*5; break;
          case 'air': case 'fx': if (part.material instanceof T.ShaderMaterial && part.material.uniforms.t) part.material.uniforms.t.value=t+pulse*.11; break;
          case 'coin': part.position.y=TRAPS.goldCoin.hoverHeight+.044*Math.sin(t*3); part.rotation.y=t*2.7; break;
          case 'spark': part.rotation.z=t*6; part.scale.setScalar(.9+.25*Math.sin(t*28)); break;
          case 'shock': part.scale.setScalar(1+t%1); part.material.opacity=1-t%1; break;
          case 'spring':
            part.scale.set(1+.25*pulse,1-.34*pulse,1+.25*pulse);
            if (part.material instanceof T.MeshStandardMaterial) part.material.emissive.setRGB(pulse,.23*pulse,.06*pulse);
            break;
          case 'bubble0': case 'bubble1': case 'bubble2': {
            const phase=(t*.77+Number(name.at(-1))/3)%1;
            part.scale.y=.01+1.23*T.MathUtils.smoothstep(phase,0,.86)*(1-T.MathUtils.smoothstep(phase,.86,1));
            break;
          }
        }
      }
    },
    dispose() { root.removeFromParent(); for(const m of privateMats) m.dispose(); },
  };
}
