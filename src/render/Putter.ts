import * as T from 'three';
import { gold, ink, ivory, paint, path, Sculpt, teal } from '../assets/Sculpt';
import type { AimView } from '../types';

/** +X is the stroke direction. The club rotates about the grip in the swing plane. */
export class Putter {
  readonly root = new T.Group();
  private readonly head = new T.Group();
  private draw = 0;
  private target = 0;
  private aiming = false;
  private elapsed = Infinity;

  constructor() {
    const steel = new Sculpt(), inlay = new Sculpt();
    steel.box(.18, .133, .73, 0xc3d3de, 0, -.024, 0, .036);
    for (const z of [-.26, .26]) {
      steel.box(.22, .09, .18, 0xa2b4c6, -.054, -.039, z);
      inlay.orb(.024, gold, -.109, .005, z).scale(1, .6, 1);
      inlay.box(.126, .012, .032, teal, -.007, .043, z, .005);
    }
    inlay.box(.016, .082, .55, ink, .089, -.021, 0, .006);
    for (let i = -10; i <= 10; i++)
      steel.box(.005, .066, .006, 0x879aab, .097, -.021, i*.024, .002);
    inlay.box(.012, .067, .41, ink, -.09, -.019, 0, .005);
    inlay.box(.15, .012, .192, ink, 0, .043, 0, .005);
    inlay.box(.189, .012, .023, ivory, -.006, .051, 0, .004);
    steel.piece(path([[0,.01,.183],[0,.128,.21],[0,.19,.3],[0,.28,.35]], .034), 0xd8e4ed);
    const shaft = (y:number,h:number,r:number,c:number) =>
      (c === ink || c === teal ? inlay : steel).cyl(r,h,c,y).rotateX(.48).translate(0,.27,.345);
    shaft(.52, 1.06, .021, 0xd7e3ed);
    shaft(.068, .125, .032, gold);
    shaft(1.235, .53, .048, ink);
    for (let i=0; i<10; i++) shaft(1.02+i*.049, .01, .049, teal);
    for (const y of [.975, 1.485]) shaft(y, .032, .05, gold);
    steel.attach(this.head,paint(.21,.72));
    inlay.attach(this.head,paint(.4));
    this.root.add(this.head);
    this.root.visible=false;
  }

  aim(view: AimView | null): void {
    this.aiming = !!view;
    if (!view) return;
    if (!this.root.visible) this.draw = 0;
    this.elapsed = Infinity;
    this.target = view.power01;
    this.root.position.copy(view.origin);
    this.root.rotation.y = Math.atan2(-view.dir.z, view.dir.x);
  }

  strike(): void {
    if (!this.root.visible) return;
    this.elapsed = 0;
    this.aiming = false;
  }

  update(dt: number): void {
    const duration = .21;
    this.root.visible = this.aiming || this.elapsed < duration;
    if (!this.root.visible) return;
    let taper = 1;
    if (this.aiming) this.draw += (this.target-this.draw)*(1-Math.exp(-dt*20));
    let angle = .042 + this.draw*.52;
    if (!this.aiming) {
      this.elapsed += dt;
      const progress = Math.min(1,this.elapsed / duration);
      angle *= 1 - 1.6*Math.sin(progress*Math.PI*.5);
      taper = 1-T.MathUtils.smoothstep(progress,.62,1);
    }
    this.head.scale.setScalar(taper);
    this.head.position.set(-.282-1.6*Math.sin(angle), 1.6*(1-Math.cos(angle)),0);
    this.head.rotation.z = -angle;
  }
}
