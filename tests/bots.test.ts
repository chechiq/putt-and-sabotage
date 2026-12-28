import { DEFAULT_OPTIONS } from '../src/constants';
import { expect, it } from 'vitest';
import { BotController } from '../src/ai/BotController';
import { GameEngine } from '../src/core/GameEngine';
import { PhysicsWorld } from '../src/physics/PhysicsWorld';
import { COURSE_IDS, PLAYER_COLORS } from '../src/constants';
import type { BotPersona, CourseId, PlayerProfile, RoundOutcome } from '../src/types';

const personas: BotPersona[] = ['sniper', 'troll', 'chaotic', 'sniper'];
const players: PlayerProfile[] = personas.map((bot, i) => ({
  id: 'b' + i,
  name: bot,
  color: PLAYER_COLORS[i],
  pattern: 'solid',
  hatId: 'none',
  bot,
}));
const bots = players.map((p) => new BotController(p.id, p.bot!));

async function simulate(courseId: CourseId, seed: number, targetScore: number, maxRounds: number) {
  const physics = await PhysicsWorld.create();
  const engine = new GameEngine(physics);
  const results: RoundOutcome[] = [];
  const actions = new Set<string>();
  try {
    engine.startMatch({ mode: 'solo', seed, targetScore, courseId, hopEnabled: true, ...DEFAULT_OPTIONS }, players);
    bots.forEach((b) => b.reset());
    engine.update(0);
    for (let i = 0; i < maxRounds * 2050 && engine.state.phase !== 'VICTORY' && engine.state.round <= maxRounds; i++) {
      const dt = 0.05;
      for (const bot of bots) {
        for (const action of bot.update(dt, {
          match: engine.state,
          course: physics.course!,
          physics,
          validatePlacement: (req) => engine.rules.validatePlacement(req),
        })) {
          if (engine.act(action).ok) actions.add(action.type);
        }
      }
      for (const e of engine.update(dt).game) if (e.type === 'round_scored') results.push(e.result.outcome);
    }
    return {
      results,
      actions,
      won: engine.state.phase === 'VICTORY',
      scores: engine.state.players.map((p) => p.score),
    };
  } finally {
    physics.dispose();
  }
}

it('drafts, previews placements and shoots with four real Rapier balls', async () => {
  const game = await simulate('meadow', 101, 500, 1);
  for (const type of ['pick', 'ghost', 'place', 'shoot']) expect(game.actions.has(type)).toBe(true);
  expect(game.results.length).toBe(1);
});

if (process.env.BALANCE)
  it('measures full matches on rotating courses', async () => {
    const rounds: RoundOutcome[] = [];
    let wins = 0;
    const count = Number(process.env.BALANCE);
    const start = Number(process.env.BALANCE_START ?? 0);
    for (let i = start; i < start+count; i++) {
      const course = COURSE_IDS[i % COURSE_IDS.length];
      const game = await simulate(course, 100 + i, 500, 25);
      rounds.push(...game.results);
      if (game.won) wins++;
      console.log(course, i, game.results.join(' '), game.scores);
    }
    console.log({
      wins,
      averageRounds: rounds.length / count,
      partial: rounds.filter((o) => o === 'partial').length / rounds.length,
      tooEasy: rounds.filter((o) => o === 'too_easy').length / rounds.length,
      impassable: rounds.filter((o) => o === 'impassable').length / rounds.length,
    });
  }, 3600000);
