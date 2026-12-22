/** The party box director (3.1). */
import { PARTY_BOX, TRAP_IDS, TRAP_SPECS } from '../constants';
import type { PartyCard, Rng, TrapId } from '../types';

export interface DirectorInput {
  round: number;
  impassableStreak: number;
  tooEasyStreak: number;
  /** A random bomb is pointless on a clean course. */
  hasTraps: boolean;
}

const MAX_COPIES = 2;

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

  if (input.impassableStreak >= 1) {
    add('bomb', input.impassableStreak >= 2);
    add('ramp');
  }
  if (input.tooEasyStreak >= 2) add('gold_coin');

  while (picks.length < count) {
    const pool = TRAP_IDS.map((id) => {
      const copies = picks.filter((p) => p.trapId === id).length;
      const full = copies >= (id === 'bomb' || id === 'gold_coin' ? 1 : MAX_COPIES);
      return { id, weight: full ? 0 : cardWeight(id, input) };
    }).filter((e) => e.weight > 0);
    let roll = rng.next() * pool.reduce((sum, e) => sum + e.weight, 0);
    const chosen = pool.find((e) => (roll -= e.weight) < 0) ?? pool[pool.length - 1]!;
    add(chosen.id);
  }

  for (let i = picks.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [picks[i], picks[j]] = [picks[j]!, picks[i]!];
  }
  return picks.map((p, i) => ({ uid: `c${input.round}-${i}`, ...p, takenBy: null }));
}
