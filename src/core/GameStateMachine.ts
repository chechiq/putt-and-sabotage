/** Match rules: phases, party box, building, strokes, credits, results. No rendering, no physics. */
import { RULES, SHOT, TIMERS, TRAPS } from '../constants';
import type {
  BotPersona, CourseDefinition, GameEvent, IGameStateMachine, MatchConfig, MatchState, MatchStats, PartyCard,
  Phase, PhysicsEvent, PlaceError, PlaceRequest, PlaceResult, PlayerId, PlayerProfile, PlayerState, RotStep,
  TrapState,
} from '../types';
import { autoPortalExit, bombTargets, placementError, trapPosition } from './BuildGrid';
import { dealCards } from './PartyBox';
import { attributeDeath, computeAwards, isComebackEligible, rankPlayers, scoreRound } from './Scoring';
import { createRng } from './shared';

const EPS = 1e-9;
/** Hot-seat only: a ball held in motion (fan, black hole) must not stall the turns forever. */
const ROLL_LIMIT = SHOT.forceTime * 2;

const emptyStats = (): MatchStats => ({
  goals: 0, strokes: 0, holesInOne: 0, trapKills: 0, ramKills: 0, nearMisses: 0, deaths: 0,
});

function newPlayer(p: PlayerProfile): PlayerState {
  return {
    id: p.id, name: p.name, color: p.color, pattern: p.pattern, hatId: p.hatId, bot: p.bot,
    connected: true, score: 0, strokes: 0, finished: false, finishOrder: null, finishTime: null, retired: false,
    hopAvailable: true, hasCoin: false, isComebackEligible: false, lastSafePosition: null,
    lastTrapOwnerId: null, lastTrapTime: 0, lastBumpedByPlayerId: null, lastBumpedTime: 0,
    nearMisses: 0, card: null, buildDone: false, stats: emptyStats(),
  };
}

function emptyState(config: MatchConfig): MatchState {
  return {
    phase: 'LOBBY', config, round: 0, timeLeft: null, hurry: false, players: [], cards: [], traps: [], turn: null,
    impassableStreak: 0, tooEasyStreak: 0, lastResult: null, tiebreakerIds: [], ranking: [], awards: {},
  };
}

export class GameStateMachine implements IGameStateMachine {
  private data: MatchState = emptyState({
    mode: 'solo', courseId: 'meadow', targetScore: RULES.defaultTargetScore, hopEnabled: true, fillWithBots: true, seed: 0,
  });
  private course: CourseDefinition | null = null;
  private events: GameEvent[] = [];
  private kills: Record<PlayerId, { trap: number; ram: number }> = {};
  /** Balls in motion, with the seconds they have been rolling. */
  private rolling: Record<PlayerId, number> = {};
  private turnShot = false;
  private cupDistances: Record<PlayerId, number> = {};

  get state(): MatchState {
    return this.data;
  }

  // ------------------------------------------------------------ match flow

  startMatch(config: MatchConfig, players: readonly PlayerProfile[], course: CourseDefinition): void {
    this.course = course;
    this.data = emptyState({ ...config });
    this.data.players = players.map(newPlayer);
    this.data.round = 1;
    this.startPartyBox();
  }

  rematch(seed: number): void {
    if (!this.course) return;
    const profiles = this.data.players;
    const connected = profiles.map((p) => p.connected);
    this.startMatch({ ...this.data.config, seed }, profiles, this.course);
    this.data.players.forEach((p, i) => (p.connected = connected[i]!));
  }

  toLobby(): void {
    const s = this.data;
    this.data = emptyState(s.config);
    this.data.players = s.players.map(newPlayer);
    this.emit({ type: 'phase_changed', phase: 'LOBBY', round: 0 });
  }

  loadState(state: MatchState): void {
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
      if (s.turn) {
        s.turn.timeLeft = Math.max(0, s.turn.timeLeft - dt);
        s.timeLeft = s.turn.timeLeft;
      } else {
        s.timeLeft = Math.max(0, (s.timeLeft ?? 0) - dt);
      }
      if ((s.timeLeft ?? 0) <= EPS) this.selectionTimeout();
    } else if (s.phase === 'SCORE_PHASE') {
      s.timeLeft = Math.max(0, (s.timeLeft ?? 0) - dt);
      if (s.timeLeft <= EPS) this.afterScore();
    } else if (s.phase === 'PLAY_PHASE' || s.phase === 'TIEBREAKER') {
      if (s.turn) this.tickTurn(dt);
      else if (s.timeLeft !== null) {
        s.timeLeft = Math.max(0, s.timeLeft - dt);
        if (s.timeLeft > EPS) return;
        if (s.phase === 'TIEBREAKER') this.decideByDistance();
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
    if (s.turn && s.turn.playerId !== playerId) return false;
    const card = s.cards.find((c) => c.uid === cardUid);
    if (!card || card.takenBy !== null) return false;
    card.takenBy = playerId;
    p.card = { ...card };
    this.emit({ type: 'card_taken', playerId, card: { ...card } });
    if (s.players.every((q) => q.card)) this.startBuild();
    else if (s.turn) this.nextSelector();
    return true;
  }

  validatePlacement(req: PlaceRequest): PlaceResult {
    const actor = this.builder(req.playerId);
    if (typeof actor === 'string') return { ok: false, error: actor };
    const trapId = actor.card.trapId;
    if (trapId === 'bomb' || !this.course) return { ok: false, error: 'bad_target' };
    const error = placementError(this.course, this.data.traps, trapId, req.cell, req.rot);
    if (error) return { ok: false, error };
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
      this.addPortal(p.id, req.cell, req.rot, blue);
      if (!blue) return result;
    } else {
      this.addTrap({ ...this.baseTrap(p.id, trapId, req.cell, req.rot), uid: `t${s.round}-${p.id}` });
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
    if (s.turn && s.turn.playerId !== playerId) return 'not_your_turn';
    const player = this.player(playerId);
    if (!player?.card || player.buildDone) return 'no_item';
    return { player, card: player.card };
  }

  private baseTrap(ownerId: PlayerId, trapId: TrapState['trapId'], cell: PlaceRequest['cell'], rot: RotStep) {
    return { trapId, ownerId, cell: { ...cell }, rot, position: trapPosition(this.course!, trapId, cell, rot) };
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

  private addPortal(ownerId: PlayerId, cell: PlaceRequest['cell'], rot: RotStep, blue: TrapState | null): void {
    const pairUid = blue?.pairUid ?? `p${this.data.round}-${ownerId}`;
    this.addTrap({
      ...this.baseTrap(ownerId, 'portal', cell, rot),
      uid: `${pairUid}-${blue ? 'orange' : 'blue'}`,
      pairUid,
      portalRole: blue ? 'orange' : 'blue',
    });
  }

  private finishBuild(p: PlayerState): void {
    p.buildDone = true;
    if (this.data.turn) this.nextSelector();
    else this.checkBuildOver();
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
    if (s.turn) {
      const p = this.player(s.turn.playerId)!;
      if (s.phase === 'BUILD_PHASE') this.forfeit(p);
      this.nextSelector();
    } else if (s.phase === 'PARTY_BOX') {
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
    s.turn = null;
    this.enter('PARTY_BOX');
    if (s.config.mode === 'hotseat') {
      // Whoever is last on points goes first.
      const order = [...s.players].sort((a, b) => a.score - b.score).map((p) => p.id);
      s.turn = { playerId: order[0]!, order, timeLeft: TIMERS.partyBox, turnNumber: 1, strokesAfterGoal: null };
      this.emit({ type: 'turn_changed', playerId: order[0]! });
    }
  }

  private startBuild(): void {
    const s = this.data;
    for (const p of s.players) p.buildDone = !p.card;
    s.timeLeft = TIMERS.build;
    this.enter('BUILD_PHASE');
    if (s.turn) {
      s.turn.playerId = s.turn.order[s.turn.order.length - 1]!;
      this.nextSelector();
    } else this.checkBuildOver();
  }

  /** Hot-seat picking and placing: hands the machine to the next player who still has something to do. */
  private nextSelector(): void {
    const s = this.data;
    const turn = s.turn!;
    const picking = s.phase === 'PARTY_BOX';
    const from = turn.order.indexOf(turn.playerId);
    for (let i = 1; i <= turn.order.length; i++) {
      const p = this.player(turn.order[(from + i) % turn.order.length]!)!;
      // Picking is one pass down the order: a skipped player does not get a second go.
      if (picking && from + i >= turn.order.length) break;
      if (picking ? p.card : p.buildDone) continue;
      if (!picking && p.card?.trapId === 'bomb' && s.traps.length === 0) {
        this.forfeit(p);
        continue;
      }
      turn.playerId = p.id;
      turn.timeLeft = picking ? TIMERS.partyBox : TIMERS.build;
      turn.turnNumber++;
      s.timeLeft = turn.timeLeft;
      this.emit({ type: 'turn_changed', playerId: p.id });
      return;
    }
    if (picking) this.startBuild();
    else this.startPlay();
  }

  private checkBuildOver(): void {
    const s = this.data;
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
    p.lastTrapOwnerId = null;
    p.lastTrapTime = 0;
    p.lastBumpedByPlayerId = null;
    p.lastBumpedTime = 0;
    p.nearMisses = 0;
  }

  private startPlay(): void {
    const s = this.data;
    this.kills = {};
    this.rolling = {};
    this.turnShot = false;
    for (const p of s.players) this.resetRoundFields(p);
    s.hurry = false;
    const order = s.turn?.order ?? null;
    s.timeLeft = order ? null : TIMERS.play;
    s.turn = null;
    this.enter('PLAY_PHASE');
    if (order) this.startTurns(order);
  }

  private startTurns(order: PlayerId[]): void {
    this.data.turn = {
      playerId: order[0]!, order, timeLeft: TIMERS.hotSeatAim, turnNumber: 1, strokesAfterGoal: null,
    };
    this.emit({ type: 'turn_changed', playerId: order[0]! });
  }

  mayShoot(playerId: PlayerId): boolean {
    const s = this.data;
    const p = this.player(playerId);
    if (s.phase !== 'PLAY_PHASE' && s.phase !== 'TIEBREAKER') return false;
    if (!p || p.finished || p.retired || p.strokes >= RULES.strokeLimit) return false;
    if (s.phase === 'TIEBREAKER' && !s.tiebreakerIds.includes(playerId)) return false;
    if (!s.turn) return true;
    return s.turn.playerId === playerId && !this.turnShot && Object.keys(this.rolling).length === 0
      && (s.turn.strokesAfterGoal?.[playerId] ?? 1) > 0;
  }

  handlePhysicsEvent(event: PhysicsEvent): void {
    const s = this.data;
    if ((s.phase !== 'PLAY_PHASE' && s.phase !== 'TIEBREAKER') || event.type === 'cannon_fired') return;
    const p = this.player(event.playerId);
    if (!p || p.finished) return;

    switch (event.type) {
      case 'stroke':
        p.strokes++;
        p.stats.strokes++;
        p.hopAvailable = true;
        p.lastSafePosition = { ...event.position };
        this.rolling[p.id] = 0;
        if (s.turn?.playerId === p.id) this.turnShot = true;
        if (s.turn?.strokesAfterGoal && p.id in s.turn.strokesAfterGoal) s.turn.strokesAfterGoal[p.id]!--;
        break;
      case 'hop':
        p.hopAvailable = false;
        break;
      case 'ball_bumped':
        p.lastBumpedByPlayerId = event.byPlayerId;
        p.lastBumpedTime = event.time;
        this.rolling[p.id] ??= 0;
        break;
      case 'trap_touched':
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
        if (p.nearMisses >= 2 || s.phase !== 'PLAY_PHASE') break;
        p.nearMisses++;
        p.stats.nearMisses++;
        this.emit({ type: 'near_miss_credit', playerId: p.id });
        break;
      case 'ball_died':
        this.die(p, event.time, event.cause !== 'manual');
        break;
      case 'ball_stopped':
      case 'ball_respawned':
        delete this.rolling[p.id];
        this.settle(p);
        break;
      case 'goal':
        this.goal(p, event.time, event.hasCoin);
        break;
    }
    this.afterPlayChange();
  }

  private die(p: PlayerState, time: number, creditable: boolean): void {
    p.strokes++;
    p.stats.strokes++;
    p.stats.deaths++;
    p.hasCoin = false;
    this.rolling[p.id] = 0;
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
      this.emit({ type: 'kill_credit', playerId: killer.id, victimId: p.id, kind: credit.kind });
    }
    p.lastTrapOwnerId = null;
    p.lastBumpedByPlayerId = null;
  }

  /** Retires a player who has no strokes left; called only when the ball is at rest. */
  private settle(p: PlayerState): void {
    const left = this.data.turn?.strokesAfterGoal?.[p.id];
    if (!p.finished && (p.strokes >= RULES.strokeLimit || (left !== undefined && left <= 0))) p.retired = true;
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
    delete this.rolling[p.id];
    this.emit({ type: 'player_finished', playerId: p.id, strokes: p.strokes, holeInOne: p.strokes === 1 });
    if (s.hurry) return;
    s.hurry = true;
    if (s.turn) {
      const left: Record<PlayerId, number> = {};
      for (const q of s.players) if (!q.finished && !q.retired) left[q.id] = RULES.hotSeatStrokesAfterGoal;
      s.turn.strokesAfterGoal = left;
    } else if (s.timeLeft !== null) s.timeLeft = Math.min(s.timeLeft, TIMERS.hurry);
    this.emit({ type: 'hurry' });
  }

  /** Ends the round or passes the turn when the last change calls for it. */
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
    } else return;
    if (!s.turn || Object.keys(this.rolling).length > 0) return;
    const current = this.player(s.turn.playerId)!;
    if (this.turnShot || current.finished || current.retired) this.nextTurn();
  }

  private tickTurn(dt: number): void {
    const s = this.data;
    const moving = Object.keys(this.rolling);
    if (moving.length > 0) {
      for (const id of moving) {
        this.rolling[id]! += dt;
        if (this.rolling[id]! < ROLL_LIMIT) continue;
        delete this.rolling[id];
        this.settle(this.player(id)!);
      }
      this.afterPlayChange();
      return;
    }
    s.turn!.timeLeft = Math.max(0, s.turn!.timeLeft - dt);
    if (s.turn!.timeLeft <= EPS) this.nextTurn();
  }

  private nextTurn(): void {
    const turn = this.data.turn!;
    const from = turn.order.indexOf(turn.playerId);
    for (let i = 1; i <= turn.order.length; i++) {
      const p = this.player(turn.order[(from + i) % turn.order.length]!)!;
      if (p.finished || p.retired) continue;
      turn.playerId = p.id;
      turn.timeLeft = TIMERS.hotSeatAim;
      turn.turnNumber++;
      this.turnShot = false;
      this.emit({ type: 'turn_changed', playerId: p.id });
      return;
    }
  }

  // ------------------------------------------------------------ scoring and the end

  private endRound(): void {
    const s = this.data;
    const { outcome, segments } = scoreRound(s.players.map((p) => ({
      id: p.id, finished: p.finished, finishOrder: p.finishOrder, strokes: p.strokes, hasCoin: p.hasCoin,
      isComebackEligible: p.isComebackEligible, nearMisses: p.nearMisses,
      trapKills: this.kills[p.id]?.trap ?? 0, ramKills: this.kills[p.id]?.ram ?? 0,
    })));
    for (const p of s.players) p.score += segments[p.id]!.reduce((sum, seg) => sum + seg.points, 0);
    s.impassableStreak = outcome === 'impassable' ? s.impassableStreak + 1 : 0;
    s.tooEasyStreak = outcome === 'too_easy' ? s.tooEasyStreak + 1 : 0;
    s.lastResult = { round: s.round, outcome, segments };
    s.turn = null;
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
    this.rolling = {};
    this.turnShot = false;
    s.hurry = false;
    for (const p of s.players) {
      this.resetRoundFields(p);
      p.retired = !ids.includes(p.id);
    }
    const hotSeat = s.config.mode === 'hotseat';
    s.timeLeft = hotSeat ? null : TIMERS.tiebreaker;
    this.enter('TIEBREAKER');
    if (hotSeat) this.startTurns([...ids]);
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
    s.turn = null;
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
