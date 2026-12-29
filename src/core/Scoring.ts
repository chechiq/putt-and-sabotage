/** Pure scoring rules: round table (3.4), death attribution (3.3), ranking and awards (3.5). */
import { RULES, SCORES, TIMERS } from '../constants';
import type {
  AwardId, MatchStats, PlayerId, PlayerState, RoundOutcome, ScoreReason, ScoreSegment,
} from '../types';

export interface RoundEntry {
  id: PlayerId;
  finished: boolean;
  finishOrder: number | null;
  strokes: number;
  hasCoin: boolean;
  isComebackEligible: boolean;
  nearMisses: number;
  trapKills: number;
  ramKills: number;
}

export interface RoundScore {
  outcome: RoundOutcome;
  segments: Record<PlayerId, ScoreSegment[]>;
}

export function roundOutcome(entries: readonly RoundEntry[]): RoundOutcome {
  const finished = entries.filter((e) => e.finished).length;
  if (finished === 0) return 'impassable';
  return entries.length > 1 && finished === entries.length ? 'too_easy' : 'partial';
}

export function scoreRound(entries: readonly RoundEntry[], turbo=false): RoundScore {
  const outcome = roundOutcome(entries);
  const finishers = entries.filter((e) => e.finished);
  const fewest = Math.min(...finishers.map((e) => e.strokes));
  const earliest = Math.min(...finishers.map((e) => e.finishOrder ?? Infinity));
  const segments: Record<PlayerId, ScoreSegment[]> = {};

  for (const e of entries) {
    const list: ScoreSegment[] = [];
    const pay = (reason: ScoreReason, points: number): void => {
      if (points > 0) list.push({ reason, points });
    };
    const carried = e.finished && e.hasCoin;
    if (outcome === 'too_easy') {
      if (carried) pay('coin', SCORES.coin);
    } else if (outcome === 'partial') {
      if (e.finished) {
        pay('goal', SCORES.goal);
        if (entries.length > 1 && finishers.length === 1) pay('only', SCORES.only);
        if (e.strokes === 1) pay('holeInOne', SCORES.holeInOne);
        if (e.isComebackEligible) pay('comeback', SCORES.comeback);
        if (carried) pay('coin', SCORES.coin);
        if (e.finishOrder === earliest) pay('first', SCORES.first);
        if (e.strokes === fewest) pay('sniper', SCORES.sniper);
      }
      pay('trapKill', e.trapKills * SCORES.trapKill * (turbo ? 1.5 : 1));
      pay('ramKill', e.ramKills * SCORES.ramKill * (turbo ? 1.5 : 1));
      pay('nearMiss', Math.min(e.nearMisses, 2) * SCORES.nearMiss);
    }
    segments[e.id] = list;
  }
  return { outcome, segments };
}

export function isComebackEligible(score: number, leaderScore: number): boolean {
  return leaderScore - score >= RULES.comebackGap;
}

export interface KillCredit { playerId: PlayerId; kind: 'trapKill' | 'ramKill' }

/** The more recent of trap and bump within the window wins the credit; nothing for killing yourself. */
export function attributeDeath(
  victim: Pick<PlayerState, 'id' | 'lastTrapOwnerId' | 'lastTrapTime' | 'lastBumpedByPlayerId' | 'lastBumpedTime'>,
  time: number,
): KillCredit | null {
  const live = (at: number): boolean => time - at <= TIMERS.attribution;
  const trap = victim.lastTrapOwnerId !== null && live(victim.lastTrapTime) ? victim.lastTrapOwnerId : null;
  const bump = victim.lastBumpedByPlayerId !== null && live(victim.lastBumpedTime) ? victim.lastBumpedByPlayerId : null;
  let credit: KillCredit | null = null;
  if (trap !== null && (bump === null || victim.lastTrapTime >= victim.lastBumpedTime)) {
    credit = { playerId: trap, kind: 'trapKill' };
  } else if (bump !== null) {
    credit = { playerId: bump, kind: 'ramKill' };
  }
  return credit && credit.playerId !== victim.id ? credit : null;
}

/** Best first. `winnerId` (tiebreaker) goes ahead of everyone on the same score. */
export function rankPlayers(
  players: readonly Pick<PlayerState, 'id' | 'score'>[],
  winnerId: PlayerId | null = null,
): PlayerId[] {
  return [...players]
    .sort((a, b) => b.score - a.score || Number(b.id === winnerId) - Number(a.id === winnerId))
    .map((p) => p.id);
}

/** Ties go to the player ranked higher. An award nobody earned is left out. */
export function computeAwards(
  players: readonly Pick<PlayerState, 'id' | 'stats'>[],
  ranking: readonly PlayerId[],
): Partial<Record<AwardId, PlayerId>> {
  const ordered = [...players].sort((a, b) => ranking.indexOf(a.id) - ranking.indexOf(b.id));
  const best = (value: (s: MatchStats) => number): PlayerId | undefined => {
    let id: PlayerId | undefined;
    let top = 0;
    for (const p of ordered) {
      const v = value(p.stats);
      if (v > top) {
        top = v;
        id = p.id;
      }
    }
    return id;
  };
  const awards: Partial<Record<AwardId, PlayerId>> = {};
  const set = (award: AwardId, id: PlayerId | undefined): void => {
    if (id !== undefined) awards[award] = id;
  };
  // Sniper: goals per stroke, holes in one break near ties.
  set('sniper', best((s) => (s.goals ? (s.goals / Math.max(1, s.strokes)) * 1000 + s.holesInOne : 0)));
  set('saboteur', best((s) => s.trapKills));
  set('rammer', best((s) => s.ramKills));
  set('lucky', best((s) => s.nearMisses));
  return awards;
}
