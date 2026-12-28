import type { Settings, PlayerProfile, BotPersona } from '../types';
import { DEFAULT_OPTIONS, HAT_IDS, COURSE_IDS, PLAYER_COLORS, RULES } from '../constants';

export const STORAGE_KEY = 'putt.settings.v1';
export function readSettings(): Settings {
  const defaults: Settings = {
    profile: { name: 'Игрок', color: PLAYER_COLORS[0], pattern: 'stripe', hatId: 'cap' },
    config: { targetScore: 500, courseId: 'meadow', ...DEFAULT_OPTIONS, hopEnabled: true },
    net: { turnUrl: '', turnUser: '', turnPassword: '', peerHost: '', peerPath: '/', peerSecure: true, peerPort: 443 },
    volumeMaster: 0.72,
    volumeMusic: 0.4,
    volumeEffects: 0.8,
    quality: 'medium',
  };
  try {
    const s: Settings = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (
      s &&
      HAT_IDS.includes(s.profile.hatId) &&
      /^#[0-9a-f]{6}$/i.test(s.profile.color) &&
      ['dots', 'stripe', 'star', 'solid'].includes(s.profile.pattern) &&
      typeof s.profile.name === 'string' &&
      COURSE_IDS.includes(s.config.courseId) &&
      RULES.targetScores.some((v) => v === s.config.targetScore) &&
      ['low', 'medium', 'high'].includes(s.quality) &&
      [s.volumeMaster, s.volumeEffects, s.volumeMusic].every((v) => v >= 0 && v <= 1) &&
      Object.keys(defaults.net).every(
        (k) => typeof s.net[k as keyof Settings['net']] === typeof defaults.net[k as keyof Settings['net']],
      )
    ) {
      s.profile.name = s.profile.name.trim().slice(0, 16) || 'Игрок';
      s.profile.customTaunt = typeof s.profile.customTaunt==='string' ? s.profile.customTaunt.trim().slice(0,18) : '';
      const legacy = s.config as Settings['config'] & {fillWithBots?:boolean};
      s.config = {...defaults.config,...legacy};
      if (!Number.isInteger(legacy.botCount) || legacy.botCount < 0 || legacy.botCount > 3)
        s.config.botCount = legacy.fillWithBots === false ? 0 : 3;
      if (!['chill','normal','hard'].includes(s.config.difficulty)) s.config.difficulty = 'normal';
      delete (s.config as typeof legacy).fillWithBots;
      return s;
    }
  } catch {
    /* Unavailable storage or an older schema. */
  }
  return defaults;
}

export function persist(s: Settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...s, net: { ...s.net, turnPassword: '' } }));
  } catch {
    /* Private browsing can disable persistent storage. */
  }
}

export function fillBots(players: PlayerProfile[], count=3) {
  const personas: BotPersona[] = ['sniper', 'troll', 'chaotic'];
  const hats = ['viking', 'duck', 'propeller'] as const;
  const patterns = ['star', 'dots', 'solid'] as const;
  const names = ['Снайпер', 'Тролль', 'Хаотик'];
  const roster = [...players];
  for (let i = 0; i < count && roster.length < RULES.maxPlayers; i++) {
    const color = PLAYER_COLORS.find((c) => !roster.some((p) => p.color === c))!;
    roster.push({ id: 'bot' + i, bot: personas[i], name: names[i], hatId: hats[i], color, pattern: patterns[i] });
  }
  return roster;
}
