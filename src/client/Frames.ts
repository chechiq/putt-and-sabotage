import type { GameEngine } from '../core/GameEngine';
import type { RenderFrame, Snapshot, Vec3, PlayerAction } from '../types';

const tuple = (v: Vec3): [number, number, number] => [v.x, v.y, v.z];
const vec = ([x, y, z]: number[]): Vec3 => ({ x, y, z });
const blend = (v: Vec3, p: number[], k: number) => ({
  x: v.x + (p[0] - v.x) * k,
  y: v.y + (p[1] - v.y) * k,
  z: v.z + (p[2] - v.z) * k,
});

export function snapshot(frame: RenderFrame, seq: number): Snapshot {
  return {
    type: 'snapshot',
    seq,
    roundTime: frame.roundTime,
    balls: frame.balls.map((b) => ({
      id: b.playerId,
      teleportSeq: b.teleportSeq,
      p: tuple(b.position),
      v: tuple(b.velocity),
      m: b.mode,
      c: b.hasCoin,
    })),
    pucks: frame.pucks.map((b) => ({ id: b.id, p: tuple(b.position), v: tuple(b.velocity), o: b.ownerId })),
  };
}

export class Prediction {
  private holdUntil = 0;
  private latest: Snapshot | null = null;
  constructor(private engine: GameEngine) {}
  reset() {
    this.latest = null;
    this.holdUntil = 0;
  }
  predict(action: PlayerAction) {
    if (action.type !== 'shoot' && action.type !== 'hop') return;
    if (this.engine.act(action).ok) this.holdUntil = performance.now() + 150;
  }
  correct(s: Snapshot, id: string) {
    this.latest = s;
    const { physics } = this.engine;
    if (Math.abs(s.roundTime - physics.roundTime) > 0.1) physics.setRoundTime(s.roundTime);
    for (const b of s.balls) {
      const player = this.engine.state.players.find(p=>p.id===b.id);
      if (!player || player.finished || player.retired) continue;
      const current = physics.getBall(b.id);
      if (!current) continue;
      if (b.m !== 'active') {
        physics.removeBall(b.id);
        continue;
      }
      if (current.teleportSeq !== b.teleportSeq) {
        physics.setBallState(b.id, {position:vec(b.p), velocity:vec(b.v), teleportSeq:b.teleportSeq});
        continue;
      }
      if (b.id === id && performance.now() < this.holdUntil) continue;
      const pos = current.position;
      const d = Math.hypot(pos.x - b.p[0], pos.y - b.p[1], pos.z - b.p[2]);
      const dv = Math.hypot(current.velocity.x - b.v[0], current.velocity.y - b.v[1], current.velocity.z - b.v[2]);
      if (d < 0.02 && dv < 0.1 && current.mode === 'active') continue;
      const k = b.id === id && d < 1 && current.mode === 'active' ? 0.33 : 1;
      physics.setBallState(b.id, { position: blend(pos, b.p, k), velocity: blend(current.velocity, b.v, k) });
    }
    for (const b of s.balls)
      if (b.m === 'active' && this.engine.controlsBall(b.id) && !physics.getBall(b.id)) {
        physics.addBall(b.id, vec(b.p));
        physics.setBallState(b.id, { position: vec(b.p), velocity: vec(b.v), teleportSeq:b.teleportSeq });
      }
  }
  apply(frame: RenderFrame, s: Snapshot | null) {
    if (!s || !this.latest) return;
    for (const ball of frame.balls) {
      const remote = s.balls.find((b) => b.id === ball.playerId);
      if (!remote) continue;
      ball.hasCoin = remote.c;
      if (ball.playerId === frame.localPlayerId && performance.now() < this.holdUntil && ball.teleportSeq === remote.teleportSeq) continue;
      ball.position = vec(remote.p);
      ball.velocity = vec(remote.v);
      ball.mode = remote.m;
    }
    frame.roundTime = s.roundTime;
    frame.pucks = s.pucks.map((p) => ({ id: p.id, position: vec(p.p), velocity: vec(p.v), ownerId: p.o }));
  }
}
