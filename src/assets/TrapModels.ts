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
        gl_FragColor=vec4(col,opacity);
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

function pad(root: T.Group, id: 'boost' | 'glue' | 'ice') {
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
  const ice = id === 'ice';
  const h = TRAPS[id].height;
  const slab = new T.MeshStandardMaterial({color: ice ? 0x54d8ff : 0xff9213, roughness: .12, transparent: true, opacity: .89});
  const outline = rounded(w, .34, d, .17).scale(1,h/.34,1);
  mesh(root, outline, slab, 0, h/2).castShadow = false;
  const trim = new Sculpt();
  if (ice) {
    for (const x of [-.6,-.47,.38,.45,.61]) {
      trim.box(.052,.004,.8 + x*.4,0xcbfaff,x, h+.003,0).rotateY(-.58);
    }
    for (const x of [-.73,.65]) {
      for (let i = 0; i < 3; i++) trim.box(.28,.005,.028,ivory,0,h+.004).rotateY(i*Math.PI/3).translate(x,0,x*.92);
    }
  } else {
    for (let i = 0; i < 14; i++) {
      const x = Math.sin(i*3.5)*.8, z = Math.cos(i*5)*.8;
      trim.ring(.055+i*.002, .009, 0xffdd62, h).translate(x,0,z);
      trim.orb(.055+i*.002,gold,x,h,z);
    }
  }
  trim.attach(root,paint(.14)).name = ice ? 'glints' : 'bubbles';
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

function fan(root:T.Group, maps:ProceduralTextures) {
  const frame = new Sculpt();
  mesh(root,rounded(.5,.16,.9),new T.MeshStandardMaterial({map:maps.hazard}),-.1,.08);
  frame.cyl(.445,.39,ink,0).rotateZ(-Math.PI/2).translate(-.12,.55,0);
  frame.ring(.397,.052,teal,0).rotateZ(Math.PI/2).translate(.073,.55,0);
  frame.ring(.415,.03,steel,0).rotateZ(Math.PI/2).translate(-.285,.55,0);
  frame.attach(root,paint());
  const rotor = new Sculpt();
  for(let i=0;i<5;i++) {
    rotor.orb(.15,ivory).scale(.19,.62,1).translate(0,.045,.211).rotateX(i*TAU/5);
  }
  rotor.orb(.09,gold);
  rotor.attach(root,paint(),.107,.55).name='rotor';
  const streaks = new Sculpt();
  for(let i=0;i<4;i++) {
    const ripple:Point[]=Array.from({length:10},(_,j)=>[j*.18,Math.sin(j*.5+i)*.08,.38]);
    streaks.piece(path(ripple,.015).rotateX(i*TAU/4),ivory);
  }
  const mat = paint();
  mat.transparent=true; mat.opacity=.48; mat.depthWrite=false;
  streaks.attach(root,mat,.2,.6).name='air';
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
  mesh(root,new T.SphereGeometry(.245,32,20),new T.MeshBasicMaterial({color:0x0c041d}),0,.28);
  const disk=mesh(root,new T.CircleGeometry(.775,64),energy('void',0xc139ff),0,.28);
  disk.rotation.set(-1.28,.19,.25);
  disk.name='fx';
  disk.castShadow=false;
}

function coin(root:T.Group) {
  const token=new Sculpt();
  token.cyl(.31,.079,gold,0).rotateX(Math.PI/2);
  for(const side of [-1,1]) {
    token.ring(.28,.027,0xffdb44,0).rotateX(Math.PI/2).translate(0,0,side*.039);
    token.piece(relief(star(.204),.032,.012),0xffed75,0,0,side*.047);
  }
  token.attach(root,paint(.2,.32),0,TRAPS.goldCoin.hoverHeight).name='coin';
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

export function trapTemplate(id: TrapId, maps: ProceduralTextures, variant:boolean) {
  const root = new T.Group();
  switch(id) {
    case 'ramp': ramp(root,maps); break;
    case 'boost': case 'ice': case 'glue': pad(root,id); break;
    case 'bumper': bumper(root); break;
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
  for(const name of ['spring','alarm','fx','shock']) {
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
      for(const [name,part] of parts) {
        switch(name) {
          case 'rotor': part.rotation.x=motion.angle; break;
          case 'air': part.position.x=.24+(t*3)%2.86; part.rotation.x=t; break;
          case 'mill': part.rotation.y=motion.angle; break;
          case 'blade': part.rotation.z=motion.angle; part.position.x=motion.offset; break;
          case 'muzzle': part.position.x=-pulse*.14; break;
          case 'alarm': if (part.material instanceof T.MeshStandardMaterial) part.material.emissiveIntensity=motion.telegraph*5; break;
          case 'fx': if (part.material instanceof T.ShaderMaterial && part.material.uniforms.t) part.material.uniforms.t.value=t+pulse*.11; break;
          case 'coin': part.position.y=TRAPS.goldCoin.hoverHeight+.044*Math.sin(t*3); part.rotation.y=t*2.7; break;
          case 'spark': part.rotation.z=t*6; part.scale.setScalar(.9+.25*Math.sin(t*28)); break;
          case 'shock': part.scale.setScalar(1+t%1); part.material.opacity=1-t%1; break;
          case 'spring':
            part.scale.set(1+.25*pulse,1-.34*pulse,1+.25*pulse);
            if (part.material instanceof T.MeshStandardMaterial) part.material.emissive.setRGB(pulse,.23*pulse,.06*pulse);
            break;
          case 'bubbles': {
            const phase=t*1.4%1;
            part.position.y=phase*.138;
            part.scale.y=.25+Math.sin(phase*Math.PI);
            break;
          }
        }
      }
    },
    dispose() { root.removeFromParent(); for(const m of privateMats) m.dispose(); },
  };
}
