/** Build coordinates identify centres, never corners. All geometry is in metres. */
import {Quaternion, Vector3} from 'three';
import { BUILD_MARGIN, GRID_STEP, layerOf, TRAPS, RULES, TRAP_SPECS } from '../constants';
import type { Cell, CourseDefinition, PlaceError, Rng, RotStep, TrapId, TrapState, Vec2, Vec3 } from '../types';
import { dist2D, footprintCenter, forwardOf, yawOf } from './shared';
import { trapMotion } from '../traps/motion';

function footprint(id:TrapId,p:Vec2,rot:RotStep) {
  const {w,d}=TRAP_SPECS[id].footprint;
  const u=forwardOf(rot);
  return {p,u,v:{x:-u.z,z:u.x},a:w/2,b:d/2};
}
type Box=ReturnType<typeof footprint>;
const dot=(u:Vec2,v:Vec2)=>u.x*v.x+u.z*v.z;
const extent=(b:Box,n:Vec2)=>Math.abs(dot(b.u,n))*b.a+Math.abs(dot(b.v,n))*b.b;
function overlaps(a:Box,b:Box) {
  const d={x:a.p.x-b.p.x,z:a.p.z-b.p.z};
  return [a.u,a.v,b.u,b.v].every(n=>Math.abs(dot(d,n))<extent(a,n)+extent(b,n)-1e-7);
}
function distance(p:Vec2,b:Box){
  const d={x:p.x-b.p.x,z:p.z-b.p.z};
  return Math.hypot(Math.max(0,Math.abs(dot(d,b.u))-b.a),Math.max(0,Math.abs(dot(d,b.v))-b.b));
}

export function placementError(course:CourseDefinition,traps:readonly TrapState[],trapId:TrapId,cell:Cell,rot:RotStep):PlaceError|null {
  if(!Number.isInteger(rot)||rot<0||rot>7) return 'bad_rotation';
  if(!Number.isInteger(cell.cx)||!Number.isInteger(cell.cz)) return 'bad_target';
  const p=footprintCenter(trapId,cell,rot), b=footprint(trapId,p,rot);
  const {minX,maxX,minZ,maxZ}=course.bounds;
  if(p.x<minX-BUILD_MARGIN||p.x>maxX+BUILD_MARGIN||p.z<minZ-BUILD_MARGIN||p.z>maxZ+BUILD_MARGIN) return 'void';
  const gap=(q:Vec2)=>trapId==='bumper'?dist2D(q,p)-TRAPS.bumper.radius:distance(q,b);
  if(gap(course.tee)<RULES.noBuildTeeRadius) return 'tee';
  if(gap(course.cup)<RULES.noBuildCupRadius) return 'cup';
  for(const z of course.noBuildZones) {
    if(overlaps(b,{p:{x:(z.minX+z.maxX)/2,z:(z.minZ+z.maxZ)/2},u:{x:1,z:0},v:{x:0,z:1},
       a:(z.maxX-z.minX)/2,b:(z.maxZ-z.minZ)/2})) return 'no_build_zone';
  }
  if(traps.some(t=>layerOf(t.trapId)===layerOf(trapId)&&overlaps(b,footprint(t.trapId,t.position,t.rot))))return 'occupied';
  return null;
}

/** Find the closest lip of a deck. Ignore vertical cup walls and the recessed liner. */
export function deckHeight(course:CourseDefinition,x:number,z:number){
  const y=course.getSurfaceHeightAt(x,z);
  if(y!==null) return y;
  if(course.tee.y===0 && course.cup.y===0)return 0;
  let best=Infinity, height=0;
  for(const {vertices:v} of course.surfaceMeshes)for(let i=0;i<v.length;i+=3){
    const dist=(x-v[i])**2+(z-v[i+2])**2;
    if(dist<best && v[i+1]>=0){best=dist; height=v[i+1];}
  }
  return height;
}

export function structureHeight(t:TrapState,x:number,z:number,time:number):number|null{
  const id=t.trapId;
  if(id!=='wood_bridge'&&id!=='moving_platform'&&id!=='ramp')return null;
  const u=forwardOf(t.rot),dx=x-t.position.x,dz=z-t.position.z;
  const along=dx*u.x+dz*u.z-(id==='moving_platform'?trapMotion(id,time).offset:0);
  const {w,d}=TRAP_SPECS[id].footprint;
  if(Math.abs(along)>w/2+1e-7||Math.abs(dz*u.x-dx*u.z)>d/2+1e-7)return null;
  return t.position.y+(id==='ramp'?TRAPS.ramp.height*(along/w+0.5)-TRAPS.ramp.sink:0);
}

export function getSurfaceHeightAt(course:CourseDefinition,traps:readonly TrapState[],x:number,z:number,time=0,ceiling=Infinity){
  let h=course.getSurfaceHeightAt(x,z);
  if(h!==null&&h>ceiling)h=null;
  for(const t of traps){
    const top=structureHeight(t,x,z,time);
    if(top!==null && top<=ceiling && (h===null||top>h)) h=top;
  }
  return h;
}

export function trapPosition(course:CourseDefinition,id:TrapId,cell:Cell,rot:RotStep,traps:readonly TrapState[]=[],offset=0):Vec3{
  const {x,z}=footprintCenter(id,cell,rot);
  return {x,z,y:(getSurfaceHeightAt(course,traps,x,z)??deckHeight(course,x,z))+offset};
}

// Build and network previews share the very same transform as the host and Rapier.
export function placementPose(course:CourseDefinition,traps:readonly TrapState[],id:TrapId,cell:Cell,rot:RotStep,y?:number){
  const position=trapPosition(course,id,cell,rot,traps);
  if(y!==undefined)position.y=y;
  const {x,z}=position;
  const sample=(x:number,z:number)=>getSurfaceHeightAt(course,traps,x,z);
  const base=sample(x,z);
  const floating=base===null || position.y>base+.01 || id==='moving_platform';
  if(base===null||!['boost','ice','glue','spike_trap','spring_pad'].includes(id))return {position,floating};
  const h=(dx:number,dz:number)=>sample(x+dx,z+dz)??base;
  const normal=new Vector3(h(-.05,0)-h(.05,0),.1,h(0,-.05)-h(0,.05)).normalize();
  if(normal.y>.999999||normal.y<.7)return {position,floating};
  const up=new Vector3(0,1,0);
  const q=new Quaternion().setFromUnitVectors(up,normal).multiply(new Quaternion().setFromAxisAngle(up,yawOf(rot)));
  return {position,floating,tilt:{x:q.x,y:q.y,z:q.z,w:q.w}};
}

/** A random valid cell 4-6 m from the blue portal, facing the cup. null when there is none. */
export function autoPortalExit(
  course: CourseDefinition,
  traps: readonly TrapState[],
  blue: TrapState,
  rng: Rng,
): { cell: Cell; rot: RotStep } | null {
  const max = RULES.portalAutoMaxDistance;
  const found: { cell: Cell; rot: RotStep }[] = [];
  for (let cx = Math.floor((blue.position.x - max)/GRID_STEP); cx <= (blue.position.x + max)/GRID_STEP; cx++) {
    for (let cz = Math.floor((blue.position.z - max)/GRID_STEP); cz <= (blue.position.z + max)/GRID_STEP; cz++) {
      const cell = { cx, cz };
      const center = footprintCenter('portal', cell, 0);
      const d = dist2D(center, blue.position);
      if (getSurfaceHeightAt(course,traps,center.x,center.z)===null) continue;
      if (d < RULES.portalAutoMinDistance || d > max) continue;
      const yaw = Math.atan2(-(course.cup.z - center.z), course.cup.x - center.x);
      const step = TRAP_SPECS.portal.rotationStep;
      const rot = ((((Math.round(yaw / ((step * Math.PI) / 4)) * step) % 8) + 8) % 8) as RotStep;
      if (placementError(course, traps, 'portal', cell, rot) === null) found.push({ cell, rot });
    }
  }
  return found.length ? rng.pick(found) : null;
}

/** Every trap a bomb clicked on `trapUid` destroys. A portal pair always goes together. */
export function bombTargets(traps: readonly TrapState[], trapUid: string, radius: number): string[] {
  const target = traps.find((t) => t.uid === trapUid);
  if (!target) return [];
  const hit = traps.filter((t) => dist2D(t.position, target.position) <= radius);
  const pairs = new Set(hit.map((t) => t.pairUid).filter((p) => p !== undefined));
  return traps
    .filter((t) => hit.includes(t) || (t.pairUid !== undefined && pairs.has(t.pairUid)))
    .map((t) => t.uid);
}
