import { botPlan } from '../core/PartyBox';
import { layerOf, BOTS, RULES, SHOT, TRAPS, TRAP_SPECS } from '../constants';
import { cellFromPoint, clamp, createRng, dist2D } from '../core/shared';
import { bombTargets, getSurfaceHeightAt } from '../core/BuildGrid';
import type {
  BallState,
  BotContext,
  BotPersona,
  IBotController,
  PlayerAction,
  PlayerState,
  Rng,
  RotStep,
  TrapId,
  Vec2,
  Vec3,
} from '../types';

type Shot = { angle: number; speed: number; cost: number };
type Search = { origin: Vec3; target: Vec2; powers: number[]; index: number; best: Shot };
const angleTo = (a: Vec2, b: Vec2) => Math.atan2(b.z - a.z, b.x - a.x);
const direction = (angle: number) => ({ x: Math.cos(angle), z: Math.sin(angle) });

// Approximate the inverse of the flat roll distance. The preview refines this
// on slopes, bank shots and surfaces with different drag.
function puttPower(distance: number) {
  return clamp(0.65 + 1.65 * Math.sqrt(distance) + 0.53 * distance, SHOT.minSpeed, SHOT.maxSpeed);
}

export class BotController implements IBotController {
  private rng: Rng = createRng(0);
  private phase = '';
  private wait = 0;
  private thinking: Search | null = null;
  private ghost: Extract<PlayerAction, { type: 'ghost' }> | null = null;
  private drift = 0;
  private jump = false;

  constructor(
    readonly playerId: string,
    readonly persona: BotPersona,
  ) {}
  reset() {
    this.phase = '';
    this.thinking = null;
    this.ghost = null;
    this.wait = 0;
    this.drift = 0;
    this.jump = false;
  }

  update(dt: number, ctx: BotContext): PlayerAction[] {
    const { match: m, physics } = ctx;
    const difficulty=m.config.difficulty;
    const reaction = {chill:1.55,normal:1,hard:.72}[difficulty];
    const slot = m.players.findIndex((p) => p.id === this.playerId);
    const p = m.players[slot];
    if (!p) return [];
    const phase = m.phase + m.round;
    if (phase !== this.phase) {
      this.reset();
      this.phase = phase;
      this.rng = createRng(m.config.seed ^ Math.imul(m.round * 7 + slot + 1, 0x9e3779b1));
      this.wait =
        m.phase === 'PARTY_BOX'
          ? botPlan(m,slot).delay
          : m.phase === 'BUILD_PHASE'
            ? 3 + slot * 0.78 + this.rng.range(0, 1.3)
            : reaction * (0.9 + slot * 0.7 + this.rng.range(0, 0.4));
    }
    this.wait -= dt;
    const playerId = p.id;
    if (m.phase === 'PARTY_BOX' && !p.card && this.wait <= 0) {
      const cardUid = botPlan(m,slot).cardUid;
      return cardUid ? [{type:'pick',playerId,cardUid}]:[];
    }
    if (m.phase === 'BUILD_PHASE' && p.card && !p.buildDone) return this.build(dt, ctx, p, p.card.trapId);
    if ((m.phase !== 'PLAY_PHASE' && m.phase !== 'TIEBREAKER') || p.retired || p.finished) return [];
    if(m.turnId && m.turnId!==playerId) {
      this.thinking=null;
      return [];
    }
    const ball = physics.getBall(playerId);
    if (!ball || ball.mode !== 'active') return [];
    if (!ball.canShoot) {
      this.thinking = null;
      if (m.config.hopEnabled && ball.hopAvailable && ball.grounded && this.shouldJump(ctx, ball)) {
        this.jump = false;
        return [{ type: 'hop', playerId }];
      }
      return [];
    }
    if (m.resolvingShot || p.strokes >= RULES.strokeLimit || this.wait > 0) return [];
    const shot = this.search(ctx, ball.position, dt);
    if (!shot) return [];
    this.thinking = null;
    this.wait = reaction * this.rng.range(2.4,3.8);
    const spread = {chill:10,normal:5.5,hard:2.5}[difficulty] * Math.PI/180;
    const tricky = Math.cos(shot.angle-angleTo(ball.position,ctx.course.cup)) < .93 ||
      (['islands','fork'].includes(ctx.course.id) && ball.position.x<3);
    const slip = difficulty==='chill' && this.rng.next()<.12;
    const miss = difficulty==='normal' && tricky && this.rng.next()<.30;
    const angle = shot.angle + (miss ? this.rng.pick([-1,1])*spread : this.rng.range(-spread,spread));
    const power = slip ? .38 : miss ? .76 : 1+this.rng.range(-spread,spread);
    const speed = clamp(shot.speed*power,SHOT.minSpeed,SHOT.maxSpeed);
    this.jump = this.persona === 'chaotic' && this.rng.next() < 0.48 && speed > 9;
    const actions: PlayerAction[] = [{ type: 'shoot', playerId, dir: direction(angle), speed }];
    if (this.rng.next() < 0.06)
      actions.push({ type: 'taunt', playerId, tauntId: this.rng.pick([1, 2, 3, 4] as const) });
    return actions;
  }

  private build(dt: number, ctx: BotContext, p: PlayerState, trapId: TrapId): PlayerAction[] {
    const { course, match } = ctx,
      playerId = p.id;
    this.drift -= dt;
    if (this.drift > 0) return [];
    this.drift = 0.25;
    if (trapId === 'bomb') {
      if (!match.traps.length || this.wait > 0) return [];
      const radius = p.card?.superBomb ? TRAPS.bomb.superRadius : TRAPS.bomb.radius;
      const targets = match.traps.map((t) => ({
        t,
        score: bombTargets(match.traps, t.uid, radius).length + TRAP_SPECS[t.trapId].hazardWeight,
      }));
      return [{ type: 'detonate', playerId, trapUid: targets.sort((a, b) => b.score - a.score)[0].t.uid }];
    }
    if (this.ghost && ctx.validatePlacement(this.ghost).ok && this.wait < 0.7) {
      if (this.wait > 0) return [];
      const { cell, rot } = this.ghost;
      this.ghost = null;
      this.wait = 1.6;
      return [{ type: 'place', playerId, cell, rot }];
    }
    const exit =
      trapId === 'portal' &&
      match.traps.some(
        (t) =>
          t.ownerId === playerId &&
          t.portalRole === 'blue' &&
          !match.traps.some((o) => o.pairUid === t.pairUid && o.portalRole === 'orange'),
      );
    const route = course.waypoints;
    const deck = trapId==='wood_bridge' || trapId==='moving_platform';
    const structures=match.traps.filter(t=>t.trapId==='wood_bridge'||t.trapId==='ramp');
    const attach=layerOf(trapId)==='prop' && !exit && structures.length && this.rng.next()<({chill:.24,normal:.55,hard:.82}[match.config.difficulty]);
    // Extend exposed lips towards another deck. A second bridge can finish a wide crossing.
    const options:{x:number;z:number;rot:RotStep}[]=[];
    if(deck){
      if(course.id==='islands'){
        for(const z of this.rng.pick([[-2,3],[3,-2]]))for(const x of trapId==='moving_platform'?[0]:[-.5, .5, 2.5,-2.5])
          options.push({x,z,rot:0});
      }else if(course.id==='fork'){
        for(const x of [-4,4,0,-2,2])options.push({x,z:0,rot:2});
      }else if(course.id==='meadow')options.push({x:3,z:4,rot:2},{x:0,z:2.5,rot:0});
      else if(course.id==='bastion')options.push({x:9,z:2,rot:2},{x:-10,z:10,rot:0});
      else options.push({x:-6,z:6,rot:1},{x:6,z:-6,rot:1});
    }
    if(attach)for(const t of structures)options.push({...t.position,rot:t.rot});
    for(const point of options){
      const {rot}=point;
      const cell=cellFromPoint(trapId,point,rot);
      const ghost={type:'ghost' as const,playerId,trapId,rot,cell};
      if(ctx.validatePlacement(ghost).ok){this.ghost=ghost;return [ghost];}
    }
    const anchors = route.filter((w) => w.tags.includes('choke'));
    const combo = match.config.difficulty === 'hard' && ['fan','piston'].includes(trapId)
      ? match.traps.find(t => ['saw','blackhole','spike_trap'].includes(t.trapId)) : undefined;
    const anchor = combo?.position ?? (exit
      ? route[route.length - 2]
      : this.persona === 'troll'
        ? this.rng.pick(anchors)
        : this.rng.pick(route.slice(1, -1)));
    for (let i = 0; i < 32; i++) {
      const radius = i < 10 ? 1.6 : 5;
      const point = { x: anchor.x + this.rng.range(-radius, radius), z: anchor.z + this.rng.range(-radius, radius) };
      if (getSurfaceHeightAt(course,match.traps,point.x,point.z) === null) continue;
      const target = course.id === 'bastion' && point.z < 3 ? route[3] : course.cup;
      let yaw = -angleTo(point, target);
      if (trapId==='wood_wall') yaw+=this.rng.pick([-1,1])*Math.PI/4;
      else if (combo) yaw = -angleTo(point,combo.position);
      else if (trapId === 'fan' || trapId === 'piston') yaw = point.z > 0 ? -Math.PI / 2 : Math.PI / 2;
      if (course.id === 'islands' && (trapId === 'ramp' || trapId === 'cannon')) yaw = 0;
      const step = TRAP_SPECS[trapId].rotationStep;
      const rot = ((Math.round((yaw * 4) / Math.PI / step) * step + 8) % 8) as RotStep;
      const cell = cellFromPoint(trapId, point, rot);
      const ghost = { type: 'ghost' as const, playerId, trapId, rot, cell };
      if (!ctx.validatePlacement(ghost).ok) continue;
      this.ghost = ghost;
      return [ghost];
    }
    return [];
  }

  private shouldJump({ match }: BotContext, b: BallState) {
    const v = b.velocity,
      s = Math.hypot(v.x, v.z);
    if (s < 2) return false;
    if (this.jump) return true;
    return match.traps.some((t) => {
      if (!['glue', 'saw', 'windmill','spike_trap','piston'].includes(t.trapId)) return false;
      const x = t.position.x - b.position.x,
        z = t.position.z - b.position.z;
      const time = (x * v.x + z * v.z) / (s * s);
      return time > 0.1 && time < ({chill:.14,normal:.205,hard:.265}[match.config.difficulty]) && Math.abs(x * v.z - z * v.x) / s < 0.94;
    });
  }

  private search({ course, physics }: BotContext, origin: Vec3, dt: number) {
    const { cup, waypoints } = course;
    if (!this.thinking || dist2D(this.thinking.origin, origin) > 0.5) {
      const next =
        course.id === 'bastion' && origin.z < 3
          ? waypoints[3]
          : course.id === 'islands' && origin.x < -2
            ? waypoints[4]
            : cup;
      const target = course.id === 'fork' && origin.x < 5
        ? (origin.z < 0 ? waypoints[3] : origin.x < -5 && this.persona==='chaotic' ? waypoints[1] : waypoints[6])
        : next;
      const power = puttPower(dist2D(origin, target) + 0.75);
      this.thinking = {
        origin,
        target,
        powers: [power, Math.max(1, power * 0.8), Math.min(14, power * 1.14), 14],
        index: 0,
        best: { cost: Infinity, angle: 0, speed: power },
      };
    }
    const plan = this.thinking;
    const total = BOTS.aimDirections * BOTS.aimPowers;
    // Bound work per tick even if all four golfers are stationary.
    for (let n = 0; n < clamp(Math.round(dt * 60), 1, 3) && plan.index < total; n++) {
      const i = plan.index++;
      const j = Math.floor(i / BOTS.aimPowers);
      const k = Math.ceil(j / 2);
      const offset = (j % 2 ? 1 : -1) * (k <= 5 ? k * 0.052 : ((k - 5) * Math.PI) / 7);
      const angle = angleTo(plan.origin, plan.target) + offset;
      const speed = plan.powers[i % BOTS.aimPowers];
      const preview = physics.raycastAimPreview(plan.origin, direction(angle), speed, SHOT.previewBounces);
      const q = preview.estimatedStop;
      let cost = dist2D(q, cup);
      if (plan.target !== cup) {
        cost = dist2D(q, plan.target) + cost * 0.35;
        if (course.id === 'bastion' && q.z > 3.5) cost = dist2D(q, cup) - 8;
      }
      if (q.y < cup.y && dist2D(q, cup) < 0.1) cost = -20 + speed * 0.02;
      if (this.persona === 'chaotic' && dist2D(origin, cup) > 4) {
        // This player favours showy banks even when a straight lane is open.
        if (Math.abs(offset) > 0.55) cost -= 2.7;
      }
      if (preview.endsInVoid) cost += 50;
      if (preview.hitsHazard) cost += this.persona === 'sniper' ? 8 : 2.5;
      if (dist2D(q, origin) < 0.4) cost += 3;
      if (this.persona === 'troll' && cost > 2) {
        for (const b of physics.getBalls())
          if (b.playerId !== this.playerId && b.mode === 'active' && dist2D(q, b.position) < 1) cost -= 1.4;
      }
      if (cost < plan.best.cost) plan.best = { cost, angle, speed };
    }
    return plan.index === total ? plan.best : null;
  }
}
