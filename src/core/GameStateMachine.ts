import { ELEVATION, GRID_STEP } from '../constants';
/** Match rules: phases, party box, building, strokes, credits, results. No rendering, no physics. */
import { DEFAULT_OPTIONS, NEAR_MISS, RULES, TIMERS, TRAPS } from '../constants';
import type {
  BotPersona, CourseDefinition, GameEvent, IGameStateMachine, MatchConfig, MatchState, MatchStats, PartyCard,
  Phase, PhysicsEvent, PlaceError, PlaceRequest, PlaceResult, PlayerId, PlayerProfile, PlayerState, RotStep,
  TrapState,
} from '../types';
import { autoPortalExit, bombTargets, placementError, placementPose, trapPosition } from './BuildGrid';
import { COURSES } from './CourseDefinitions';
import { dealCards } from './PartyBox';
import { attributeDeath, computeAwards, isComebackEligible, rankPlayers, scoreRound } from './Scoring';
import { createRng } from './shared';

const EPS = 1e-9;

const emptyStats = (): MatchStats => ({
  goals: 0, strokes: 0, holesInOne: 0, trapKills: 0, ramKills: 0, nearMisses: 0, deaths: 0,
});

function newPlayer(p: PlayerProfile): PlayerState {
  return {
    tauntPreset:p.tauntPreset, customTaunt:p.customTaunt,
    id: p.id, name: p.name, color: p.color, pattern: p.pattern, hatId: p.hatId, bot: p.bot,
    connected: true, score: 0, strokes: 0, finished: false, finishOrder: null, finishTime: null, retired: false,
    hopAvailable: true, hasCoin: false, isComebackEligible: false, lastSafePosition: null,
    lastTrapOwnerId: null, lastTrapTime: 0, lastBumpedByPlayerId: null, lastBumpedTime: 0,
    nearMisses: 0, card: null, buildDone: false, stats: emptyStats(),
  };
}

function emptyState(config: MatchConfig): MatchState {
  return {
    phase: 'LOBBY', config, round: 0, timeLeft: null, hurry: false, turnId:null, resolvingShot:false, players: [], cards: [], traps: [],
    impassableStreak: 0, tooEasyStreak: 0, lastResult: null, tiebreakerIds: [], ranking: [], awards: {},
  };
}

export class GameStateMachine implements IGameStateMachine {
  private data: MatchState = emptyState({
    mode: 'solo', courseId: 'meadow', targetScore: RULES.defaultTargetScore, hopEnabled: true, ...DEFAULT_OPTIONS, seed: 0,
  });
  private course: CourseDefinition | null = null;
  private events: GameEvent[] = [];
  private kills: Record<PlayerId, { trap: number; ram: number }> = {};
  private cupDistances: Record<PlayerId, number> = {};

  get state(): MatchState {
    return this.data;
  }

  // ------------------------------------------------------------ match flow

  startMatch(config: MatchConfig, players: readonly PlayerProfile[], course: CourseDefinition, retained: TrapState[] = []): void {
    this.events = [];
    this.course = course;
    this.data = emptyState({ ...config });
    this.data.players = players.map(newPlayer);
    this.data.round = 1;
    this.data.traps = [...retained];
    if (config.doubleStart) this.seedCourse(course);
    this.startPartyBox();
  }

  private uniqueId(base:string) {
    let uid=base;
    let suffix=0;
    while(this.data.traps.some(t => t.uid===uid || t.pairUid===uid)) uid=base+'-'+(++suffix);
    return uid;
  }

  private seedCourse(course:CourseDefinition) {
    const rng=this.rng(3);
    const anchors=course.waypoints.filter(w=>w.tags.includes('choke'));
    for (const trapId of ['bumper','spring_pad'] as const) {
      const anchor=anchors.length ? rng.pick(anchors) : course.cup;
      const cells=[];
      for(let cx=course.bounds.minX/GRID_STEP;cx<course.bounds.maxX/GRID_STEP;cx++)
        for(let cz=course.bounds.minZ/GRID_STEP;cz<course.bounds.maxZ/GRID_STEP;cz++)
          if(course.getSurfaceHeightAt(cx*GRID_STEP,cz*GRID_STEP)!==null) cells.push({cx,cz,d:Math.hypot(cx*GRID_STEP-anchor.x,cz*GRID_STEP-anchor.z)+rng.next()*3});
      const cell=cells.sort((a,b)=>a.d-b.d).find(c=>!placementError(course,this.data.traps,trapId,c,0));
      if(cell) this.data.traps.push({...this.baseTrap('course',trapId,{cx:cell.cx,cz:cell.cz},0),uid:this.uniqueId('starter-'+trapId)});
    }
  }

  rematch(seed: number, keepTraps=false): void {
    if (!this.course) return;
    const profiles = this.data.players;
    const connected = profiles.map((p) => p.connected);
    this.startMatch({ ...this.data.config, seed }, profiles, this.course, keepTraps ? this.data.traps : []);
    this.data.players.forEach((p, i) => (p.connected = connected[i]!));
  }

  toLobby(): void {
    const s = this.data;
    this.data = emptyState(s.config);
    this.data.players = s.players.map(newPlayer);
    this.emit({ type: 'phase_changed', phase: 'LOBBY', round: 0 });
  }

  loadState(state: MatchState): void {
    // The course's functions are not serialized in a peer snapshot.
    this.course = COURSES[state.config.courseId];
    this.data = JSON.parse(JSON.stringify(state)) as MatchState;
  }

  replaceWithBot(playerId: PlayerId, persona: BotPersona): void {
    const p = this.player(playerId);
    if (!p) return;
    p.bot = persona;
    p.connected = false;
  }

  drainEvents(): GameEvent[] {
    return this.events.splice(0);
  }

  tick(dt: number): void {
    const s = this.data;
    if (s.phase === 'PARTY_BOX' || s.phase === 'BUILD_PHASE') {
      s.timeLeft = Math.max(0, (s.timeLeft ?? 0) - dt);
      if ((s.timeLeft ?? 0) <= EPS) this.selectionTimeout();
    } else if (s.phase === 'SCORE_PHASE') {
      s.timeLeft = Math.max(0, (s.timeLeft ?? 0) - dt);
      if (s.timeLeft <= EPS) this.afterScore();
    } else if (s.phase === 'PLAY_PHASE' || s.phase === 'TIEBREAKER') {
      if (s.timeLeft !== null) {
        s.timeLeft = Math.max(0, s.timeLeft - dt);
        if (s.timeLeft > EPS) return;
        if (s.turnId) {
          const owner=this.player(s.turnId)!;
          if (!s.resolvingShot) {
            owner.strokes++;
            owner.stats.strokes++;
            this.settle(owner);
          }
          this.nextTurn();
          this.afterPlayChange();
        } else if (s.phase === 'TIEBREAKER') this.decideByDistance();
        else {
          for (const p of s.players) if (!p.finished) p.retired = true;
          this.endRound();
        }
      }
    }
  }

  // ------------------------------------------------------------ party box and building

  pickCard(playerId: PlayerId, cardUid: string): boolean {
    const s = this.data;
    const p = this.player(playerId);
    if (s.phase !== 'PARTY_BOX' || !p || p.card) return false;
    const card = s.cards.find((c) => c.uid === cardUid);
    if (!card || card.takenBy !== null) return false;
    card.takenBy = playerId;
    p.card = { ...card };
    this.emit({ type: 'card_taken', playerId, card: { ...card } });
    if (s.players.every((q) => q.card)) this.startBuild();
    return true;
  }

  validatePlacement(req: PlaceRequest): PlaceResult {
    const actor = this.builder(req.playerId);
    if (typeof actor === 'string') return { ok: false, error: actor };
    const trapId = actor.card.trapId;
    if (req.trapId && req.trapId !== trapId) return { ok:false, error:'wrong_card' };
    if (trapId === 'portal' && req.portalRole && req.portalRole !== (this.pendingPortal(req.playerId) ? 'orange' : 'blue'))
      return { ok:false, error:'portal_step' };
    if (trapId === 'bomb' || !this.course) return { ok: false, error: 'bad_target' };
    const error = placementError(this.course, this.data.traps, trapId, req.cell, req.rot);
    if (error) return { ok: false, error };
    if(req.y!==undefined){
      const offset=req.y-trapPosition(this.course,trapId,req.cell,req.rot,this.data.traps).y;
      const snapped=Math.round(offset/GRID_STEP)*GRID_STEP;
      if(!Number.isFinite(req.y)||Math.abs(snapped-offset)>1e-6||snapped<ELEVATION.min||snapped>ELEVATION.max)
        return {ok:false,error:'uneven'};
    }
    return { ok: true, needsSecond: trapId === 'portal' && !this.pendingPortal(req.playerId) };
  }

  placeTrap(req: PlaceRequest): PlaceResult {
    const result = this.validatePlacement(req);
    if (!result.ok) return result;
    const s = this.data;
    const p = this.player(req.playerId)!;
    const trapId = p.card!.trapId;
    if (trapId === 'portal') {
      const blue = this.pendingPortal(p.id);
      this.addPortal(p.id, req.cell, req.rot, blue, req.y);
      if (!blue) return result;
    } else {
      this.addTrap({ ...this.baseTrap(p.id, trapId, req.cell, req.rot, req.y), uid: this.uniqueId(`t${s.round}-${p.id}`) });
    }
    this.finishBuild(p);
    return result;
  }

  detonate(playerId: PlayerId, trapUid: string): PlaceResult {
    const actor = this.builder(playerId);
    if (typeof actor === 'string') return { ok: false, error: actor };
    const s = this.data;
    const superBomb = actor.card.superBomb;
    const target = s.traps.find((t) => t.uid === trapUid);
    if (actor.card.trapId !== 'bomb' || !target) return { ok: false, error: 'bad_target' };
    const uids = bombTargets(s.traps, trapUid, superBomb ? TRAPS.bomb.superRadius : TRAPS.bomb.radius);
    s.traps = s.traps.filter((t) => !uids.includes(t.uid));
    this.emit({ type: 'traps_destroyed', playerId, uids, center: { ...target.position }, superBomb });
    this.finishBuild(actor.player);
    return { ok: true, needsSecond: false };
  }

  private builder(playerId: PlayerId): PlaceError | { player: PlayerState; card: PartyCard } {
    const s = this.data;
    if (s.phase !== 'BUILD_PHASE') return 'wrong_phase';
    const player = this.player(playerId);
    if (!player?.card || player.buildDone) return 'no_item';
    return { player, card: player.card };
  }

  private baseTrap(ownerId: PlayerId, trapId: TrapState['trapId'], cell: PlaceRequest['cell'], rot: RotStep, y?:number) {
    return { trapId, ownerId, cell: { ...cell }, rot, ...placementPose(this.course!,this.data.traps,trapId,cell,rot,y) };
  }

  private addTrap(trap: TrapState): void {
    this.data.traps.push(trap);
    this.emit({ type: 'trap_placed', trap: { ...trap } });
  }

  private pendingPortal(ownerId: PlayerId): TrapState | null {
    const traps = this.data.traps;
    return traps.find((t) => t.ownerId === ownerId && t.portalRole === 'blue'
      && !traps.some((o) => o.pairUid === t.pairUid && o.portalRole === 'orange')) ?? null;
  }

  private addPortal(ownerId: PlayerId, cell: PlaceRequest['cell'], rot: RotStep, blue: TrapState | null, y?:number): void {
    const pairUid = blue?.pairUid ?? this.uniqueId(`p${this.data.round}-${ownerId}`);
    this.addTrap({
      ...this.baseTrap(ownerId, 'portal', cell, rot,y),
      uid: `${pairUid}-${blue ? 'orange' : 'blue'}`,
      pairUid,
      portalRole: blue ? 'orange' : 'blue',
    });
  }

  private finishBuild(p: PlayerState): void {
    p.buildDone = true;
    this.checkBuildOver();
  }

  /** The time ran out for this builder. */
  private forfeit(p: PlayerState): void {
    if (p.buildDone || !p.card) return;
    p.buildDone = true;
    const blue = p.card.trapId === 'portal' ? this.pendingPortal(p.id) : null;
    if (blue && this.course) {
      const rng = this.rng(2, this.data.players.indexOf(p));
      const exit = autoPortalExit(this.course, this.data.traps, blue, rng);
      if (exit) {
        this.addPortal(p.id, exit.cell, exit.rot, blue);
        return;
      }
      this.data.traps = this.data.traps.filter((t) => t !== blue);
    }
    this.emit({ type: 'item_lost', playerId: p.id, trapId: p.card.trapId });
  }

  private selectionTimeout(): void {
    const s = this.data;
    if (s.phase === 'PARTY_BOX') {
      this.startBuild();
    } else {
      for (const p of s.players) this.forfeit(p);
      this.startPlay();
    }
  }

  private startPartyBox(): void {
    const s = this.data;
    const leader = Math.max(...s.players.map((p) => p.score));
    for (const p of s.players) {
      p.card = null;
      p.buildDone = false;
      p.isComebackEligible = isComebackEligible(p.score, leader);
      this.resetRoundFields(p);
    }
    s.cards = dealCards(this.rng(1), {
      round: s.round,
      impassableStreak: s.impassableStreak,
      tooEasyStreak: s.tooEasyStreak,
      hasTraps: s.traps.length > 0,
    });
    s.hurry = false;
    s.timeLeft = TIMERS.partyBox;
    this.enter('PARTY_BOX');
  }

  private startBuild(): void {
    const s = this.data;
    for (const p of s.players) p.buildDone = !p.card;
    s.timeLeft = TIMERS.build;
    this.enter('BUILD_PHASE');
    this.checkBuildOver();
  }

  private checkBuildOver(): void {
    const s = this.data;
    // Leave the final ready checks visible for a short host-authoritative beat.
    if (s.config.mode === 'online' && s.players.every(p=>p.buildDone) && s.players.some(p=>p.card)) {
      s.timeLeft = Math.min(s.timeLeft ?? 0, .85);
      return;
    }
    // Bombs with nothing on the course and nobody left who could add something.
    const waiting = s.players.filter((p) => !p.buildDone);
    if (s.traps.length === 0 && waiting.every((p) => p.card?.trapId === 'bomb')) {
      for (const p of waiting) this.forfeit(p);
      this.startPlay();
    } else if (waiting.length === 0) this.startPlay();
  }

  // ------------------------------------------------------------ play

  private resetRoundFields(p: PlayerState): void {
    p.strokes = 0;
    p.finished = false;
    p.finishOrder = null;
    p.finishTime = null;
    p.retired = false;
    p.hopAvailable = true;
    p.hasCoin = false;
    p.lastSafePosition = this.course ? { ...this.course.tee } : null;
    delete p.lastTrapId;
    p.lastTrapOwnerId = null;
    p.lastTrapTime = 0;
    p.lastBumpedByPlayerId = null;
    p.lastBumpedTime = 0;
    p.nearMisses = 0;
    delete p.lastNearMiss;
  }

  private startPlay(): void {
    const s = this.data;
    this.kills = {};
    for (const p of s.players) this.resetRoundFields(p);
    s.hurry = false;
    s.timeLeft = TIMERS.play;
    if (s.config.turns) this.nextTurn();
    this.enter('PLAY_PHASE');
  }

  private nextTurn() {
    const s=this.data;
    const start=s.players.findIndex(p=>p.id===s.turnId);
    s.resolvingShot=false;
    s.turnId=null;
    for(let i=1;i<=s.players.length;i++) {
      const p=s.players[(start+i)%s.players.length];
      if (p.finished || p.retired) continue;
      s.turnId=p.id;
      s.timeLeft=TIMERS.turn;
      return;
    }
  }

  mayShoot(playerId: PlayerId): boolean {
    const s = this.data;
    const p = this.player(playerId);
    if (s.phase !== 'PLAY_PHASE' && s.phase !== 'TIEBREAKER') return false;
    if (s.turnId && (s.turnId!==playerId || s.resolvingShot)) return false;
    if (!p || p.finished || p.retired || p.strokes >= RULES.strokeLimit) return false;
    if (s.phase === 'TIEBREAKER' && !s.tiebreakerIds.includes(playerId)) return false;
    return true;
  }

  handlePhysicsEvent(event: PhysicsEvent): void {
    const s = this.data;
    if ((s.phase !== 'PLAY_PHASE' && s.phase !== 'TIEBREAKER') || event.type === 'cannon_fired') return;
    const p = this.player(event.playerId);
    if (!p || p.finished || p.retired) return;

    switch (event.type) {
      case 'stroke':
        if (s.turnId===p.id) {
          s.resolvingShot=true;
          s.timeLeft=TIMERS.rollLimit;
        }
        p.strokes++;
        p.stats.strokes++;
        p.hopAvailable = true;
        if (event.lastSafePosition) p.lastSafePosition = { ...event.lastSafePosition };
        break;
      case 'hop':
        p.hopAvailable = false;
        break;
      case 'ball_bumped':
        p.lastBumpedByPlayerId = event.byPlayerId;
        p.lastBumpedTime = event.time;
        break;
      case 'trap_touched':
        p.lastTrapId=event.trapId;
        p.lastTrapOwnerId = event.ownerId;
        p.lastTrapTime = event.time;
        break;
      case 'coin_taken':
        p.hasCoin = true;
        break;
      case 'coin_returned':
        p.hasCoin = false;
        break;
      case 'near_miss':
        if (p.nearMisses >= NEAR_MISS.maxPerRound || event.time - (p.lastNearMiss ?? -Infinity) < NEAR_MISS.cooldown || s.phase !== 'PLAY_PHASE') break;
        p.lastNearMiss = event.time;
        p.nearMisses++;
        p.stats.nearMisses++;
        this.emit({ type: 'near_miss_credit', playerId: p.id });
        break;
      case 'ball_died':
        this.die(p, event.time, event.cause !== 'manual');
        this.settle(p);
        break;
      case 'ball_stopped':
        if (event.lastSafePosition) p.lastSafePosition = { ...event.lastSafePosition };
        this.settle(p);
        break;
      case 'ball_respawned':
        this.settle(p);
        break;
      case 'goal':
        this.goal(p, event.time, event.hasCoin);
        break;
    }
    if (s.turnId===p.id && (p.finished || p.retired || event.type==='ball_died' || (s.resolvingShot && event.type==='ball_stopped')))
      this.nextTurn();
    this.afterPlayChange();
  }

  private die(p: PlayerState, time: number, creditable: boolean): void {
    p.strokes = Math.min(RULES.strokeLimit, p.strokes + 1);
    p.stats.strokes++;
    p.stats.deaths++;
    p.hasCoin = false;
    const credit = creditable && this.data.phase === 'PLAY_PHASE' ? attributeDeath(p, time) : null;
    const killer = credit && this.player(credit.playerId);
    if (credit && killer) {
      const tally = (this.kills[killer.id] ??= { trap: 0, ram: 0 });
      if (credit.kind === 'trapKill') {
        tally.trap++;
        killer.stats.trapKills++;
      } else {
        tally.ram++;
        killer.stats.ramKills++;
      }
      this.emit({ type: 'kill_credit', trapId:credit.kind==='trapKill' ? p.lastTrapId : undefined, playerId: killer.id, victimId: p.id, kind: credit.kind });
    }
    delete p.lastTrapId;
    p.lastTrapOwnerId = null;
    p.lastBumpedByPlayerId = null;
  }

  /** Retires a player who has no strokes left; called only when the ball is at rest. */
  private settle(p: PlayerState): void {
    if (!p.finished && p.strokes >= RULES.strokeLimit) p.retired = true;
  }

  private goal(p: PlayerState, time: number, hasCoin: boolean): void {
    const s = this.data;
    if (p.retired) return;
    if (s.phase === 'TIEBREAKER') {
      if (!s.tiebreakerIds.includes(p.id)) return;
      p.finished = true;
      this.emit({ type: 'player_finished', playerId: p.id, strokes: p.strokes, holeInOne: p.strokes === 1 });
      this.victory(p.id);
      return;
    }
    p.finishOrder = s.players.filter((q) => q.finished).length;
    p.finished = true;
    p.finishTime = time;
    p.hasCoin = hasCoin;
    p.stats.goals++;
    if (p.strokes === 1) p.stats.holesInOne++;
    this.emit({ type: 'player_finished', playerId: p.id, strokes: p.strokes, holeInOne: p.strokes === 1 });
    if (s.hurry || s.turnId) return;
    s.hurry = true;
    if (s.timeLeft !== null) s.timeLeft = Math.min(s.timeLeft, TIMERS.hurry);
    this.emit({ type: 'hurry' });
  }

  /** Finish once every active ball has resolved. */
  private afterPlayChange(): void {
    const s = this.data;
    if (s.phase === 'PLAY_PHASE') {
      if (s.players.every((p) => p.finished || p.retired)) {
        this.endRound();
        return;
      }
    } else if (s.phase === 'TIEBREAKER') {
      if (s.tiebreakerIds.every((id) => this.player(id)!.retired)) {
        if (s.timeLeft !== null) s.timeLeft = 0;
        this.decideByDistance();
        return;
      }
    }
  }

  // ------------------------------------------------------------ scoring and the end

  private endRound(): void {
    const s = this.data;
    s.turnId=null;
    s.resolvingShot=false;
    const { outcome, segments } = scoreRound(s.players.map((p) => ({
      id: p.id, finished: p.finished, finishOrder: p.finishOrder, strokes: p.strokes, hasCoin: p.hasCoin,
      isComebackEligible: p.isComebackEligible, nearMisses: p.nearMisses,
      trapKills: this.kills[p.id]?.trap ?? 0, ramKills: this.kills[p.id]?.ram ?? 0,
    })), s.config.turbo);
    for (const p of s.players) p.score += segments[p.id]!.reduce((sum, seg) => sum + seg.points, 0);
    s.impassableStreak = outcome === 'impassable' ? s.impassableStreak + 1 : 0;
    s.tooEasyStreak = outcome === 'too_easy' ? s.tooEasyStreak + 1 : 0;
    s.lastResult = { round: s.round, outcome, segments };
    s.timeLeft = TIMERS.score;
    this.enter('SCORE_PHASE');
    this.emit({ type: 'round_scored', result: s.lastResult });
  }

  private afterScore(): void {
    const s = this.data;
    const top = Math.max(...s.players.map((p) => p.score));
    if (top < s.config.targetScore) {
      s.round++;
      this.startPartyBox();
      return;
    }
    const leaders = s.players.filter((p) => p.score === top);
    if (leaders.length === 1) this.victory(null);
    else this.startTiebreaker(leaders.map((p) => p.id));
  }

  private startTiebreaker(ids: PlayerId[]): void {
    const s = this.data;
    s.tiebreakerIds = ids;
    this.cupDistances = {};
    s.hurry = false;
    for (const p of s.players) {
      this.resetRoundFields(p);
      p.retired = !ids.includes(p.id);
    }
    s.timeLeft = TIMERS.tiebreaker;
    this.enter('TIEBREAKER');
  }

  setCupDistances(distances: Record<PlayerId, number>): void {
    this.cupDistances = { ...distances };
    const s = this.data;
    if (s.phase !== 'TIEBREAKER') return;
    const over = s.timeLeft !== null ? s.timeLeft <= EPS : s.tiebreakerIds.every((id) => this.player(id)!.retired);
    if (over) this.decideByDistance();
  }

  /** Waits for setCupDistances when no distance has arrived yet. */
  private decideByDistance(): void {
    let winner: PlayerId | null = null;
    let best = Infinity;
    for (const id of this.data.tiebreakerIds) {
      const d = this.cupDistances[id];
      if (d !== undefined && d < best) {
        best = d;
        winner = id;
      }
    }
    if (winner !== null) this.victory(winner);
  }

  private victory(winnerId: PlayerId | null): void {
    const s = this.data;
    s.ranking = rankPlayers(s.players, winnerId);
    s.awards = computeAwards(s.players, s.ranking);
    s.timeLeft = null;
    this.enter('VICTORY');
    this.emit({ type: 'match_over', ranking: [...s.ranking] });
  }

  // ------------------------------------------------------------ helpers

  private player(id: PlayerId): PlayerState | undefined {
    return this.data.players.find((p) => p.id === id);
  }

  /** A fresh stream per purpose and round, so the machine carries no hidden RNG state. */
  private rng(purpose: number, salt = 0) {
    return createRng((this.data.config.seed ^ Math.imul(this.data.round * 64 + purpose * 8 + salt, 0x9e3779b1)) >>> 0);
  }

  private enter(phase: Phase): void {
    this.data.phase = phase;
    this.emit({ type: 'phase_changed', phase, round: this.data.round });
  }

  private emit(event: GameEvent): void {
    this.events.push(event);
  }
}
