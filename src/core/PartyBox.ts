/** The party box director (3.1). */
import { PARTY_BOX, TRAP_IDS, TRAP_SPECS } from '../constants';
import type { MatchState, PartyCard, Rng, TrapId } from '../types';
import { createRng } from './shared';
const structures: readonly TrapId[] = ['wood_bridge', 'wood_wall', 'moving_platform', 'ramp', 'spring_pad'];
export interface DirectorInput {
  round: number;
  impassableStreak: number;
  tooEasyStreak: number;
  /** A random bomb is pointless on a clean course. */
  hasTraps: boolean;
}

export function cardWeight(trapId: TrapId, input: DirectorInput): number {
  let weight = TRAP_SPECS[trapId].boxWeight;
  if (trapId === 'bomb' && !input.hasTraps) return 0;
  if (input.round <= PARTY_BOX.easyRounds && PARTY_BOX.easySet.includes(trapId)) weight *= PARTY_BOX.easyMultiplier;
  if (input.tooEasyStreak >= 2 && PARTY_BOX.hardSet.includes(trapId)) weight *= PARTY_BOX.hardMultiplier;
  return weight;
}

export function dealCards(rng: Rng, input: DirectorInput): PartyCard[] {
  const count = rng.int(PARTY_BOX.minCards, PARTY_BOX.maxCards);
  const picks: { trapId: TrapId; superBomb: boolean }[] = [];
  const add = (trapId: TrapId, superBomb = false): void => {
    picks.push({ trapId, superBomb });
  };

  const draw = (options: readonly TrapId[]) => {
    const pool = options
      .map((id) => {
        const full = picks.some((p) => p.trapId === id);
        return { id, weight: full ? 0 : cardWeight(id, input) };
      })
      .filter((e) => e.weight > 0);
    if (!pool.length) throw new Error('В колоде не осталось подходящих предметов');
    let roll = rng.next() * pool.reduce((sum, e) => sum + e.weight, 0);
    const chosen = pool.find((e) => (roll -= e.weight) < 0) ?? pool[pool.length - 1]!;
    add(chosen.id);
  };
  // Reserve slots before the weighted draw, then shuffle the entire hand.
  if (input.hasTraps || input.impassableStreak >= 1) add('bomb', input.impassableStreak >= 2);
  if (input.tooEasyStreak >= 2) add('gold_coin');
  if (input.impassableStreak >= 1) add('ramp');
  else draw(structures);
  if (rng.next() < 0.65) draw(structures);
  const extras = TRAP_IDS.filter((id) => !structures.includes(id));
  draw(extras.filter((id) => TRAP_SPECS[id].category === 'hazard'));
  while (picks.length < count) draw(extras);

  for (let i = picks.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [picks[i], picks[j]] = [picks[j]!, picks[i]!];
  }
  return picks.map((p, i) => ({ uid: `c${input.round}-${i}`, ...p, takenBy: null }));
}

/** Reproduce the host's intended pick on every screen. Taking a card only
 * removes it from the ranking, leaving the bot's other preferences intact. */
export function botPlan(m: MatchState, slot: number) {
  const p = m.players[slot];
  const rng = createRng(m.config.seed ^ Math.imul(m.round * 7 + slot + 1, 0x9e3779b1));
  const delay = 1.5 + slot * 0.95 + rng.range(0, 0.8);
  let best = -Infinity;
  let cardUid: string | undefined;
  for (const c of m.cards) {
    const risk = TRAP_SPECS[c.trapId].hazardWeight;
    let weight = rng.next() + (p.bot === 'troll' ? risk : p.bot === 'sniper' ? -risk : 0);
    if (c.takenBy) continue;
    if (m.config.difficulty === 'hard' && ['fan', 'piston', 'saw', 'spike_trap', 'blackhole'].includes(c.trapId))
      weight += 1.4;
    if (c.trapId === 'bomb') weight += m.traps.length ? (m.impassableStreak ? 3 : 0.3) : -5;
    if (c.trapId === 'gold_coin' && m.players.some((q) => q.score > p.score)) weight += 1.3;
    if (['fork', 'islands'].includes(m.config.courseId) && ['wood_bridge', 'moving_platform'].includes(c.trapId))
      weight += 0.55;
    if (weight > best) {
      best = weight;
      cardUid = c.uid;
    }
  }
  return { delay, cardUid };
}
