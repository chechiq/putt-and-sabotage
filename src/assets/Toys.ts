import * as T from 'three';
import { TRAPS } from '../constants';
import type { HatId } from '../types';
import type { ProceduralTextures } from './ProceduralTextures';
import { add, cherry, gold, ink, ivory, mesh, paint, path, relief, rounded, Sculpt, star, steel, TAU, teal } from './Sculpt';

const brass = 0xffca22;

export function hatTemplate(id: HatId) {
  const root = new T.Group();
  if (id === 'none') return root;
  const hat = new Sculpt();
  switch (id) {
    case 'crown':
      hat.cyl(.153,.074,brass,.162,.13);
      hat.ring(.133,.016,gold,.135);
      hat.ring(.152,.01,gold,.197);
      for(let i=0;i<8;i++) {
        const a=i*TAU/8;
        hat.cyl(.014,.11,brass,.245,.068,4).translate(0,0,.142).rotateY(a);
        hat.orb(.02,gold,0,.299,.142).rotateY(a);
        hat.orb(.023,i%2 ? 0x1199ff : cherry,0,.169,.145,false).rotateY(a);
      }
      break;
    case 'viking':
      hat.lathe([[.17,.094],[.162,.166],[.107,.22],[.023,.247],[0,.25]],steel);
      hat.ring(.162,.02,brass,.114);
      for(let i=0;i<10;i++) hat.orb(.012,ink,0,.114,.174).rotateY(i*TAU/10);
      for(const sign of [-1,1]) {
        const horn = new T.CatmullRomCurve3([
          new T.Vector3(sign*.119,.172,0), new T.Vector3(sign*.225,.169,0),
          new T.Vector3(sign*.289,.242,0), new T.Vector3(sign*.298,.308,0),
        ]);
        const g=new T.TubeGeometry(horn,16,.061,12);
        const pos=g.getAttribute('position');
        const point=new T.Vector3(), center=new T.Vector3();
        for(let i=0;i<pos.count;i++) {
          const t=Math.floor(i/13)/16;
          horn.getPointAt(t,center);
          point.fromBufferAttribute(pos,i).lerp(center,t**1.4);
          pos.setXYZ(i,point.x,point.y,point.z);
        }
        g.computeVertexNormals();
        hat.piece(g,ivory);
        hat.ring(.061,.012,gold,0).rotateZ(Math.PI/2).translate(sign*.17,.167,0);
      }
      break;
    case 'propeller': case 'cap':
      hat.lathe([[.159,.103],[.158,.148],[.118,.211],[.06,.233],[0,.236]],id==='cap'?cherry:0x00b8da);
      hat.ring(.158,.011,ivory,.107);
      hat.orb(.017,gold,0,.238);
      if (id==='cap') {
        hat.orb(.15,cherry).scale(1,.114,.82).translate(0,.104,.119);
        hat.piece(relief(star(.044),.012,.003),ivory,0,.166,.149);
      } else {
        hat.cyl(.013,.072,gold,.275);
        for(const x of [-.119,.119]) hat.orb(.11,cherry).scale(1,.115,.38).rotateX(.39).translate(x,.312,0);
        hat.orb(.029,gold,0,.312);
      }
      break;
    case 'duck':
      hat.lathe([[.158,.102],[.162,.161],[.13,.221],[.068,.26],[0,.27]],0xffdb14);
      hat.orb(.089,0xff7814).scale(1,.34,.86).translate(0,.131,.148);
      for(const x of [-.069,.069]) {
        hat.orb(.023,ink,x,.194,.126);
        hat.orb(.008,ivory,x+.007,.204,.144);
      }
      hat.orb(.036,brass,0,.268,-.029);
      break;
    case 'halo':
      hat.ring(.158,.021,brass,.255);
      hat.ring(.164,.008,ivory,.265);
      for(const x of [-.18,.142]) hat.piece(relief(star(.049,4,.34),.006,.002),ivory,x,.222,.064);
      break;
    case 'tophat':
      hat.lathe([[0,.135],[.201,.135],[.207,.142],[.202,.157],[.132,.157],[.147,.363],[.14,.37],[0,.37]],ink);
      hat.cyl(.14,.059,cherry,.188,.136);
      hat.box(.052,.042,.022,gold,0,.187,.134,.008);
      hat.ring(.142,.006,steel,.356);
      break;
  }
  hat.attach(root,paint(.31));
  return root;
}

export function puckTemplate() {
  const {puckHeight:h, puckRadius:r} = TRAPS.cannon;
  const p=new Sculpt();
  p.lathe([[0,-h/2],[r-.02,-h/2],[r,.021-h/2],[r,h/2-.021],[r-.02,h/2],[0,h/2]],cherry);
  p.ring(r-.009,.011,ink,0);
  p.piece(relief(star(.105),.012,.004).rotateX(-Math.PI/2),ivory,0,h/2);
  return new T.Mesh(p.bake(),paint(.48));
}

export function crateTemplate(maps: ProceduralTextures) {
  const root=new T.Group();
  const oak=new T.MeshStandardMaterial({map:maps.wood});
  const bits=new Sculpt();
  for(let i=0;i<4;i++) {
    mesh(root,rounded(2.35,.312,1.76,.04),oak,0,i*.321+.164);
  }
  for(const x of [-.938,.938]) {
    bits.box(.195,1.33,1.815,0x793f2c,x,.665,0,.045);
    for(const z of [-.926,.926]) {
      for(const y of [.136,1.17]) bits.orb(.055,gold,x,y,z,false);
    }
  }
  for(const z of [-.918,.918]) {
    bits.box(.773,.773,.09,teal).rotateZ(Math.PI/4).translate(0,.66,z);
    bits.piece(relief(star(.39),.104,.017),brass,0,.667,z+Math.sign(z)*.045);
  }
  bits.attach(root,paint());
  const lid=add(root,new T.Group(),0,1.326,-.88);
  mesh(lid,rounded(2.4,.32,1.81,.06),oak,0,.164,.88);
  for(const x of [-.938,.938]) bits.box(.2,.355,1.844,0x793f2c,x,.164,.88);
  bits.box(.38,.47,.093,gold,0,.031,1.786);
  bits.orb(.072,ink,0,.061,1.832);
  bits.attach(lid,paint());
  root.userData.update=(open:number)=>{lid.rotation.x=-open*1.93;};
  return root;
}

export function flagTemplate(color:string) {
  const root = new T.Group();
  // Keep the pennant legible from both X-facing and Z-facing tees.
  root.rotation.y=Math.PI*.29;
  const pole = new Sculpt();
  pole.cyl(.03,2.104,ivory,1.052);
  for(let i=0;i<5;i++) pole.cyl(.032,.21,cherry,.105+i*.42);
  pole.orb(.074,gold,0,2.126);
  pole.attach(root,paint());
  const g = new T.PlaneGeometry(1.1,.66,30,8).translate(.57,1.69,0);
  const position=g.getAttribute('position');
  const uv=g.getAttribute('uv');
  for(let i=0;i<uv.count;i++) {
    const u=uv.getX(i),v=uv.getY(i);
    position.setX(i,.02+u*(1.1-.18*(1-Math.abs(v*2-1))));
  }
  // Light and dark folds follow the same wave, including the free end of the cloth.
  const fabric = new T.ShaderMaterial({
    side:T.DoubleSide, uniforms:{t:{value:0}, dye:{value:new T.Color(color)}},
    vertexShader:`
      uniform float t;
      varying vec2 st;
      varying float light;
      void main(){
        st=uv;
        float wave=7.*uv.x-4.8*t+.44*uv.y;
        vec3 p=position;
        p.z+=uv.x*(.15*sin(wave)+.038*sin(wave*2.1));
        p.y+=uv.x*(.042*sin(4.*uv.x-3.*t)-.07);
        light=.84+.16*cos(wave);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      varying vec2 st;
      varying float light;
      uniform vec3 dye;
      void main(){
        vec2 grid=floor(st*vec2(6.,4.));
        float white=mod(grid.x+grid.y,2.);
        white*=step(.026,min(min(st.x,1.-st.x),min(st.y,1.-st.y)));
        gl_FragColor=vec4(mix(dye,vec3(1.,.98,.93),white)*light,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  mesh(root,g,fabric).castShadow=false;
  root.userData.update=(t:number)=>{ fabric.uniforms.t.value=t; };
  return root;
}

export function pennantTemplate() {
  const root = new T.Group();
  const mast = new Sculpt();
  mast.piece(path([[0,0,0],[0,.18,0],[0,.412,0]],.011,3),ivory);
  mast.orb(.021,ink,0,.419,0,false);
  mast.attach(root,paint());
  const fabric=new T.Shape();
  fabric.moveTo(0,.23);fabric.lineTo(.225,.332);fabric.lineTo(0,.413);fabric.closePath();
  mesh(root,relief(fabric,.024,.004),new T.MeshStandardMaterial()).name='owner';
  return root;
}

export function skyDome() {
  const sky = new T.Mesh(new T.SphereGeometry(85,32,16),new T.ShaderMaterial({
    side:T.BackSide,depthWrite:false,
    uniforms:{
      horizon:{value:new T.Color(0xc5efff)}, high:{value:new T.Color(0x298fdb)},
      sunlight:{value:new T.Vector3(-.69,.36,.78).normalize()},
    },
    vertexShader:`
      varying vec3 normalView;
      void main() {
        normalView=position;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        gl_Position.z = gl_Position.w;
      }`,
    fragmentShader:`
      varying vec3 normalView;
      uniform vec3 horizon, high, sunlight;
      void main() {
        vec3 n=normalize(normalView);
        vec3 sky=mix(horizon,high,smoothstep(-.05,.64,n.y));
        float sun=max(.0,dot(n,sunlight));
        sky+=vec3(.56,.36,.12)*pow(sun,16.);
        sky+=vec3(1.,.84,.58)*smoothstep(.998,.9985,sun);
        gl_FragColor=vec4(sky,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  sky.renderOrder=3;
  sky.frustumCulled=false;
  return sky;
}
