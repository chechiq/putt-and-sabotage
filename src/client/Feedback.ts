import type { GameEvent, ISoundEngine, IUIManager, MatchState, PhysicsEvent, SoundId, Vec3 } from '../types';
import type { SceneManager } from '../render/SceneManager';
import { COURSES } from '../core/CourseDefinitions';
import { clamp } from '../core/shared';

export class Feedback {
  private previous = 0;
  private scoreTime = 0;
  private telegraph = false;
  private lastSurface: string | null = null;
  constructor(
    private scene: SceneManager,
    private sound: ISoundEngine,
    private ui: IUIManager,
  ) {}
  game(e: GameEvent, m: MatchState) {
    this.ui.handleGameEvent(e, m);
    const callout = (position: Vec3, text: string, color: string) =>
      this.scene.playVfx({ type: 'callout', position, text, color });
    const cup = COURSES[m.config.courseId].cup;
    switch (e.type) {
      case 'phase_changed':
        this.sound.setHurry(false);
        this.previous = 0;
        this.scoreTime = 0;
        this.telegraph = false;
        if (e.phase === 'PARTY_BOX') this.sound.play('place');
        if (e.phase === 'TIEBREAKER') this.sound.play('fanfare');
        break;
      case 'trap_placed':
        this.sound.play('place', { position: e.trap.position });
        break;
      case 'traps_destroyed':
        this.scene.playVfx({ type: 'explosion', superBomb: e.superBomb, position: e.center });
        this.sound.play('bomb', { position: e.center });
        break;
      case 'player_finished':
        callout(cup, e.holeInOne ? 'ХОУЛ-ИН-ВАН!' : 'ГОЛ!', m.players.find((p) => p.id === e.playerId)!.color);
        break;
      case 'round_scored':
        if (e.result.outcome !== 'partial') this.sound.play('trombone');
        break;
      case 'match_over':
        this.sound.play('victory');
        break;
      case 'card_taken':
        this.sound.play('ui_click');
        break;
    }
  }
  events(physics: PhysicsEvent[], game: GameEvent[], m: MatchState) {
    const scene = this.scene;
    const credits=new Set(game.flatMap(g=>g.type==='near_miss_credit'?[g.playerId]:[]));
    for (const e of physics) {
      if (e.type === 'coin_returned') {
        scene.hideCoin(e.trapUid, false);
        continue;
      }
      const position = e.type === 'portal_used' ? e.to : e.position;
      const play = (id: SoundId, intensity = 1) => this.sound.play(id, { position, intensity });
      const color = 'playerId' in e ? (m.players.find((p) => p.id === e.playerId)?.color ?? '#fff') : '#fff';
      switch (e.type) {
        case 'stroke':
          play('stroke', e.speed / 14);
          scene.playVfx({ type: 'impact', position, strength: e.speed / 26 });
          break;
        case 'hop':
          play('hop');
          scene.playVfx({ type: 'hop', position });
          break;
        case 'land':
        case 'wall_hit':
        case 'ball_bumped':
          play(e.type === 'land' ? 'land' : e.type === 'wall_hit' ? 'wall' : 'clack', clamp(e.speed / 9, 0.15, 1));
          scene.playVfx({ type: 'impact', position, strength: clamp(e.speed / 12, 0, 1) });
          break;
        case 'trap_touched':
          if(e.trapId==='wood_bridge'||e.trapId==='moving_platform'||e.trapId==='wood_wall') play('wall');
          else if (e.trapId !== 'gold_coin' && e.trapId !== 'cannon') play(e.trapId);
          scene.playVfx({ type: 'trap_pulse', trapUid: e.trapUid });
          break;
        case 'portal_used':
          play('portal');
          scene.playVfx({ type: 'portal', from: e.from, to: e.to });
          break;
        case 'coin_taken':
          play('coin');
          scene.hideCoin(e.trapUid, true);
          scene.playVfx({ type: 'coin', position });
          break;
        case 'cannon_fired':
          play('cannon');
          scene.playVfx({ type: 'trap_pulse', trapUid: e.trapUid });
          break;
        case 'ball_respawned':
          play('respawn');
          break;
        case 'ball_died': {
          play('death');
          scene.playVfx({ type: 'death', cause: e.cause, position, color });
          const credit = game.find((g) => g.type === 'kill_credit' && g.victimId === e.playerId);
          if (credit?.type === 'kill_credit')
            scene.playVfx({
              type: 'callout',
              position: { ...position, y: Math.max(0, position.y) },
              text: credit.kind === 'trapKill' ? (m.config.turbo ? '+30 ЛОВУШКА!' : '+20 ЛОВУШКА!') : (m.config.turbo ? '+22,5 ТАРАН!' : '+15 ТАРАН!'),
              color: '#ffad4b',
            });
          break;
        }
        case 'near_miss':
          if (credits.delete(e.playerId)) {
            play('near_miss');
            scene.playVfx({ type: 'callout', position, text: 'В МИЛЛИМЕТРЕ!', color: '#bbff63' });
          }
          break;
        case 'goal':
          play('cup');
          scene.playVfx({ type: 'goal', position, color });
          break;
      }
    }
    for (const e of game) this.game(e, m);
  }
  tick(m: MatchState, frame: import('../types').RenderFrame) {
    const { position, forward, right } = this.scene.getCameraPose();
    this.sound.setListener(position, right, forward);
    const ball = frame.balls.find((b) => b.playerId === frame.localPlayerId);
    const active = m.phase === 'PLAY_PHASE' || m.phase === 'TIEBREAKER';
    const surface = active && ball?.grounded ? ball.surface : null;
    this.sound.setRolling(
      surface,
      surface && ball ? Math.hypot(ball.velocity.x, ball.velocity.z) : 0,
      ball?.position ?? position,
    );
    if (surface === 'ice' && this.lastSurface !== surface) this.sound.play('ice', { position: ball?.position });
    this.lastSurface = surface;
    this.sound.setHurry(m.phase === 'PLAY_PHASE' && m.hurry, m.timeLeft ?? 0);
    const seconds = Math.ceil(m.timeLeft ?? 0);
    if (this.previous !== seconds && !m.resolvingShot && seconds > 0 && seconds <= (m.hurry ? 5 : 3) && m.phase !== 'SCORE_PHASE')
      this.sound.play('countdown');
    this.previous = seconds;
    if (active) {
      const charge = frame.roundTime % 2.8 > 2.3;
      if (charge && !this.telegraph) {
        for (const t of m.traps)
          if (t.trapId === 'cannon') this.sound.play('cannon_telegraph', { position: t.position });
      }
      this.telegraph = charge;
    }
    if (m.phase === 'SCORE_PHASE' && this.scoreTime < m.players.length * 0.8) {
      if (this.scoreTime === 0 || Math.floor(this.scoreTime / 0.8) !== Math.floor((this.scoreTime + frame.dt) / 0.8))
        this.sound.play('score_tick');
      this.scoreTime += frame.dt;
    }
  }
}
