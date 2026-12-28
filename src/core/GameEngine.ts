/**
 * Runs a match: connects the rules with the physics. No Three.js, no DOM, so whole matches run in tests.
 * Every player action, local or not, goes through `act`.
 */
import { PHYSICS, TIMERS } from '../constants';
import type {
  GameEvent, IPhysicsWorld, MatchConfig, MatchState, PhysicsEvent, PlaceError, PlayerAction, PlayerId, PlayerProfile,
  TauntId, TrapState, Vec3,
} from '../types';
import { COURSES } from './CourseDefinitions';
import { GameStateMachine } from './GameStateMachine';
import { clamp } from './shared';

export interface EngineOutput {
  game: GameEvent[];
  physics: PhysicsEvent[];
  taunts: { playerId: PlayerId; tauntId: TauntId }[];
}

export type ActionResult = { ok: true } | { ok: false; error: PlaceError | null };

const OK: ActionResult = { ok: true };
const REFUSED: ActionResult = { ok: false, error: null };
/** A ball with no known position loses the tiebreaker to any other ball, but still counts. */
const FAR = 1e6;

export class GameEngine {
  readonly rules = new GameStateMachine();
  private taunts: EngineOutput['taunts'] = [];
  /** Seconds until the next taunt per player. */
  private readonly celebrated = new Set<PlayerId>();
  private readonly tauntWait = new Map<PlayerId, number>();

  constructor(readonly physics: IPhysicsWorld) {}

  get state(): MatchState { return this.rules.state; }

  private loadWorld(config: MatchConfig) {
    this.physics.loadCourse(COURSES[config.courseId]);
    this.physics.setHopEnabled(config.hopEnabled);
    this.physics.setBallCollisions(config.collisions);
    this.physics.setTurbo(config.turbo);
  }

  startMatch(config: MatchConfig, players: readonly PlayerProfile[]): void {
    const course = COURSES[config.courseId];
    this.loadWorld(config);
    this.tauntWait.clear();
    this.rules.startMatch(config, players, course);
  }

  rematch(seed: number, keepTraps=false): void {
    // Reloading frees the old Rapier world.
    this.loadWorld(this.state.config);
    this.tauntWait.clear();
    this.rules.rematch(seed,keepTraps);
  }

  toLobby(): void {
    this.rules.toLobby();
    this.rules.drainEvents();
    this.taunts.length = 0;
    this.physics.dispose();
  }

  /** Guest prediction uses identical geometry, but never advances the rules. */
  receiveMatch(state: MatchState): void {
    const previous = this.state;
    const fresh = previous.config.seed !== state.config.seed || previous.phase === 'LOBBY';
    const newPhase = fresh || previous.phase !== state.phase || previous.round !== state.round;
    this.rules.loadState(state);
    if (fresh) {
      this.loadWorld(state.config);
    }
    if (newPhase) this.enterPhase(state.phase);
    this.removeInactive();
    if (state.phase === 'BUILD_PHASE' && (newPhase ||
      previous.traps.length !== state.traps.length ||
      previous.traps.some((t,i) => t.uid !== state.traps[i]?.uid))) this.syncTraps();
  }

  act(action: PlayerAction): ActionResult {
    const { rules, physics } = this;
    const id = action.playerId;
    if ((action.type==='hop' || action.type==='respawn') && this.state.turnId && this.state.turnId!==id) return REFUSED;
    switch (action.type) {
      case 'pick': return rules.pickCard(id, action.cardUid) ? OK : REFUSED;
      case 'place': {
        const result = rules.placeTrap(action);
        return result.ok ? OK : result;
      }
      case 'detonate': {
        const result = rules.detonate(id, action.trapUid);
        return result.ok ? OK : result;
      }
      case 'shoot': return rules.mayShoot(id) && physics.shoot(id, action.dir, action.speed) ? OK : REFUSED;
      case 'hop': return this.controlsBall(id) && physics.hop(id) ? OK : REFUSED;
      case 'respawn': return this.controlsBall(id) && physics.requestRespawn(id) ? OK : REFUSED;
      case 'taunt': {
        const p = this.state.players.find(q => q.id === id);
        if (!p || (this.state.phase !== 'PLAY_PHASE' && this.state.phase !== 'TIEBREAKER') ||
          (this.tauntWait.get(id) ?? 0) > 0) return REFUSED;
        if (p.finished) {
          if (this.celebrated.has(id) || p.finishTime === null || physics.roundTime - p.finishTime > 3) return REFUSED;
          this.celebrated.add(id);
        }
        this.tauntWait.set(id, TIMERS.tauntCooldown);
        this.taunts.push({ playerId: id, tauntId: action.tauntId });
        return OK;
      }
      // Ghosts are only drawn; the client and the network handle them.
      case 'ghost': return OK;
    }
  }

  /** Only active contenders may control a ball. */
  controlsBall(id: PlayerId): boolean {
    const s = this.state;
    if (s.phase !== 'PLAY_PHASE' && s.phase !== 'TIEBREAKER') return false;
    if (s.phase === 'TIEBREAKER' && !s.tiebreakerIds.includes(id)) return false;
    const p = s.players.find((q) => q.id === id);
    return p !== undefined && !p.finished && !p.retired;
  }

  /** May the player release a shot right now? */
  canShoot(id: PlayerId): boolean {
    return this.rules.mayShoot(id) && this.physics.canShoot(id);
  }

  update(frameDelta: number): EngineOutput {
    const game: GameEvent[] = [];
    const physics: PhysicsEvent[] = [];
    if (this.state.phase !== 'LOBBY') {
      // Starting a match or placing a trap may already have changed the phase.
      this.drain(game);
      const dt = clamp(frameDelta, 0, PHYSICS.maxFrameDelta);
      const running = this.state.phase === 'PLAY_PHASE' || this.state.phase === 'TIEBREAKER';
      if (!running) this.physics.setRoundTime(this.physics.roundTime + dt);
      for (const event of running ? this.physics.update(dt) : []) {
        physics.push(event);
        this.rules.handlePhysicsEvent(event);
      }
      if (this.state.phase === 'TIEBREAKER') this.rules.setCupDistances(this.cupDistances());
      this.rules.tick(dt);
      if (running) this.removeInactive();
      for (const [id, wait] of this.tauntWait) this.tauntWait.set(id, Math.max(0, wait - dt));
    }
    this.drain(game);
    return { game, physics, taunts: this.taunts.splice(0) };
  }

  private removeInactive() {
    for (const p of this.state.players) {
      if ((p.retired || p.finished) && this.physics.getBall(p.id)) this.physics.removeBall(p.id);
    }
  }

  private drain(into: GameEvent[]): void {
    for (const event of this.rules.drainEvents()) {
      into.push(event);
      if (event.type === 'phase_changed') this.enterPhase(event.phase);
      else if (event.type === 'trap_placed' || event.type === 'traps_destroyed' || event.type === 'item_lost') this.syncTraps();
    }
  }

  private enterPhase(phase: MatchState['phase']): void {
    if (phase === 'PARTY_BOX') {
      this.celebrated.clear();
      this.physics.resetRound();
      this.syncTraps();
    } else if (phase === 'PLAY_PHASE' || phase === 'TIEBREAKER') {
      this.physics.resetRound();
      this.syncTraps();
      for (const p of this.state.players) {
        if (phase === 'PLAY_PHASE' || this.state.tiebreakerIds.includes(p.id)) this.physics.addBall(p.id);
      }
    }
  }

  /** A portal without its second half does nothing yet. */
  private syncTraps(): void {
    const { traps } = this.state;
    const complete = (t: TrapState): boolean =>
      t.trapId !== 'portal' || traps.some((o) => o !== t && o.pairUid === t.pairUid);
    this.physics.setTraps(traps.filter(complete));
  }

  private cupDistances(): Record<PlayerId, number> {
    const { cup } = COURSES[this.state.config.courseId];
    const distance = (p: Vec3): number => Math.hypot(p.x - cup.x, p.y - cup.y, p.z - cup.z);
    const result: Record<PlayerId, number> = {};
    for (const id of this.state.tiebreakerIds) {
      const ball = this.physics.getBall(id);
      result[id] = ball ? distance(ball.mode === 'dead' ? ball.lastSafePosition : ball.position) : FAR;
    }
    return result;
  }
}
