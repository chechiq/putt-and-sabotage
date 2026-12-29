import type { AwardId, MatchState, PlaceError, PlayerState, ScoreReason, UIIcons, UIView } from '../types';
import { layerOf, RULES, SUPER_BOMB_NAME, tauntLines, TRAP_SPECS } from '../constants';
import { ball, button, esc } from './lobby';
import { icon } from './art';

export const labels: Record<PlaceError, string> = {
  wrong_card: 'Предмет уже сменился', portal_step: 'Проверь, какой портал нужно поставить',
  bad_rotation: 'Поверни предмет', bad_target: 'Выбери ловушку', occupied: 'Уже занято', void: 'За краем поля',
  cup: 'Слишком близко к лунке', tee: 'Слишком близко к старту', no_build_zone: 'Здесь строить нельзя',
  uneven: 'Проверь высоту предмета', no_item: 'Нет предмета', wrong_phase: 'Время вышло',
};
const points: Record<ScoreReason, [string,string]> = {
  only: ['ЕДИНСТВЕННЫЙ!', '#a345f3'],
  goal: ['Гол', '#4bc36d'], holeInOne: ['Хоул-ин-ван', '#ffe229'], comeback: ['Камбэк', '#fa64d8'],
  coin: ['Монета', '#ff9b27'], first: ['Первый', '#ffbf40'], sniper: ['Снайпер', '#46c9ff'],
  trapKill: ['Ловушка', '#f65c53'], ramKill: ['Таран', '#f57931'], nearMiss: ['В миллиметре', '#a8db34'],
};
const awards: Record<AwardId,string> = {
  sniper: 'Снайпер матча', saboteur: 'Главный саботажник', rammer: 'Мастер тарана', lucky: 'Счастливчик',
};
const ranked = (s: MatchState) => [...s.players].sort((a,b) => b.score - a.score);
const who = (s: MatchState, id?: string | null) => s.players.find(p => p.id === id);
const name = (s: MatchState, id?: string | null) => esc(who(s,id)?.name ?? '');
const nameTag = (p: PlayerState) => `<i style="background:${esc(p.color)}"></i><b>${esc(p.name)}</b>`;
const key = (k: string, label: string) => `<span><kbd>${k}</kbd> ${label}</span>`;
const itemIcon = (icons: UIIcons, card: NonNullable<PlayerState['card']>) =>
  `<img draggable="false" alt="" src="${icons.trap(card.trapId, card.superBomb)}">`;

export function liveKey(v: UIView) {
  const { match: s, localPlayerId, spectatingId, canShoot, placeError } = v;
  if (s.phase === 'PARTY_BOX' || s.phase === 'SCORE_PHASE' || s.phase === 'VICTORY') return s.phase + s.round;
  return [s.phase, s.round, s.turnId, s.resolvingShot, localPlayerId, spectatingId, canShoot, placeError, v.elevation, s.traps.length,
    ...s.players.map(p => [p.buildDone, p.strokes, p.hopAvailable, p.hasCoin, p.finished, p.retired].join(','))].join('|');
}

export function paintPicks(el: HTMLElement, v: UIView) {
  const s = v.match, p = who(s, v.localPlayerId);
  const title = el.querySelector('.crate-title')!;
  const message = p?.card ? 'Ждём остальных…' : 'Хватай предмет!';
  if (title.textContent !== message) title.textContent = message;
  const buttons = el.querySelectorAll<HTMLButtonElement>('.card');
  const dock = el.querySelectorAll<HTMLElement>('.racer');
  s.cards.forEach((card, i) => {
    const b = buttons[i]!;
    if (card.takenBy && !b.classList.contains('taken')) {
      b.classList.add('taken');
      b.querySelector('em')!.textContent = who(s, card.takenBy)?.name ?? '';
      const badge = dock[s.players.findIndex(player => player.id === card.takenBy)];
      if (badge) {
        badge.classList.add('claimed');
        badge.querySelector('img')!.src = b.querySelector('img')!.src;
      }
    }
    const disabled = !!card.takenBy || !!p?.card;
    if (b.disabled !== disabled) b.disabled = disabled;
  });
}

function party(s: MatchState, icons: UIIcons, local: string | null) {
  const badges = { helper: 'Помощь', hazard: 'Ловушка', surface: 'Покрытие', special: 'Особое' };
  const cards = s.cards.map(c => {
    const spec = TRAP_SPECS[c.trapId];
    return button('pick:' + c.uid, `
        <span class="badge ${spec.category}">${badges[spec.category]}</span>${itemIcon(icons, c)}
        <strong>${c.superBomb ? SUPER_BOMB_NAME : spec.name}</strong>
        <small>${c.superBomb ? 'Взрыв в радиусе 4,5 м' : spec.hint}</small>
        <em></em>`, 'card');
  }).join('');
  const label = (id: string) => (local === id ? 'Я · ' : '') + name(s, id);
  const pointers = s.players.map((p, i) => `
    <div class="race-pointer ${p.id === local ? 'mine' : ''}" data-player="${esc(p.id)}"
      style="--player:${esc(p.color)};left:${100 * (i + .5) / s.players.length}%;top:0">
      <svg viewBox="0 0 34 39"><path d="M3 3L30 21L19 23L24 32L18 36L12 25L4 33Z"/></svg>
      <b>${label(p.id)}</b>
    </div>`).join('');
  const racers = s.players.map(p => `<div class="racer" style="--player:${esc(p.color)}">
      ${ball(icons,p)}<b>${label(p.id)}</b>${icon('check')}</div>`).join('');
  return `<div class="shade"></div><h1 class="crate-title"></h1>
    <div class="ui-interactive crate"><div class="row deck">${cards}</div>
      <div class="row racers">${racers}</div>
      <div class="race-overlay" aria-hidden="true">${pointers}</div>
    </div>`;
}

function build(v: UIView, icons: UIIcons, p: PlayerState | undefined) {
  const s = v.match;
  const card = p?.card, placing = p && !p.buildDone && card;
  const second = s.traps.some(t => t.portalRole === 'blue' && t.ownerId === p?.id &&
    !s.traps.some(o => o.pairUid === t.pairUid && o.portalRole === 'orange'));
  const action = card?.trapId === 'portal' ? (second ? 'Выбери выход' : 'Выбери вход') : card?.trapId === 'bomb' ? 'Выбери цель' : 'Поставь предмет';
  const height = v.elevation ?? 0;
  const tools = placing && card.trapId !== 'bomb' ? `
    <div class="build-tools">
      <span class="layer ${layerOf(card.trapId)}">${layerOf(card.trapId) === 'surface' ? 'Покрытие' : 'Ловушка'}</span>
      <span class="elevation">Высота: ${height > 0 ? '+' : ''}${height.toFixed(1).replace('.', ',')} м <kbd>Q / E</kbd></span>
    </div>` : '';
  return `<div class="ui-interactive selection panel">
    ${placing ? itemIcon(icons,card) : icon('check')}
    <div>${placing ? `<strong>${card.superBomb ? SUPER_BOMB_NAME : TRAP_SPECS[card.trapId].name}</strong>
      <small class="${v.placeError ? 'invalid' : ''}">${v.placeError ? labels[v.placeError] : action}</small>` : s.players.every(q=>q.buildDone)?'<strong>Все готовы!</strong>':'<strong>Ждём остальных</strong>'}</div>${tools}</div>
    <div class="ui-interactive leaders panel"><h3>Строительство</h3>${s.players.map(q =>
      `<div>${nameTag(q)}${q.buildDone ? icon('check') : '…'}</div>`).join('')}</div>
    <div class="ui-interactive hints panel">
      ${placing ? (card.trapId === 'bomb' ? key('ЛКМ', 'взорвать') : key('ЛКМ', 'поставить') + key('R / ПКМ', 'повернуть')) : ''}
      ${key('WASD', 'камера')}${key('Колесо', 'масштаб')}</div>`;
}

function play(v: UIView, p: PlayerState | undefined) {
  const s = v.match;
  const watching = !!v.spectatingId || !p || p.finished || p.retired;
  const hop = s.config.hopEnabled && p && !watching ?
    `<span class="hop ${p.hopAvailable ? 'charged' : ''}">${key('F / Пробел', p.hopAvailable ? 'прыжок' : 'потрачен')}</span>` : '';
  return `
    <div class="ui-interactive panel leaders"><h3>До ${s.config.targetScore} очков</h3>
      ${ranked(s).map(q => `<div>${nameTag(q)}${q.finished ? icon('goal') : q.hasCoin ? '★' : ''}<strong>${q.score}</strong></div>`).join('')}</div>
    ${watching ? `<div class="ui-interactive panel watch">${button('prev','‹ Q')}<span>Наблюдение<b>${name(s,v.spectatingId)}</b></span>${button('next','E ›')}</div>`
    : `<div class="ui-interactive panel strokes">
        <strong>Удары ${p.strokes}/${RULES.strokeLimit}</strong>${hop}
        <small class="power"></small></div>`}
    <details class="ui-interactive taunts"><summary>Реплики · 1–4</summary>
      ${Object.entries(tauntLines(p)).map(([n, line]) => button('taunt:' + n, key(n,esc(line)))).join('')}</details>
    <div class="ui-interactive panel hints">
    ${watching ? '' : key('ЛКМ', 'оттяни и отпусти') + key('R','возврат (+1)')}
    ${key('A / D · ← / →','камера')}${key('Tab','вид сверху')}</div>`;
}

function score(s: MatchState, icons: UIIcons) {
  const result = s.lastResult!;
  const title = { too_easy:'СЛИШКОМ ЛЕГКО!', impassable:'НЕПРОХОДИМО!', partial:'ИТОГИ РАУНДА' }[result.outcome];
  const target = s.config.targetScore;
  return `<div class="shade"></div><section class="ui-interactive sheet scoreboard">
    <h1>${title}</h1>
    ${ranked(s).map((p, index) => {
      const segments = result.segments[p.id] ?? [];
      const earned = segments.reduce((t, seg) => t + seg.points, 0);
      const width = (n: number) => 100 * n / Math.max(target, p.score);
      const tags = segments.map(({ reason, points: n }) => `<span class="${reason}" style="--segment:${points[reason][1]}">${points[reason][0]} ${reason === 'only' ? '(+' + n + ')' : '+' + String(n).replace('.', ',')}</span>`);
      return `<article>
        <div class="row">${ball(icons,p)}<b>${esc(p.name)}</b>${index === 0 ? icon('crown') : ''}
          ${p.score >= target - 155 && p.score < target ? '<small class="matchpoint">МАТЧ-ПОИНТ</small>' : ''}
          <strong>+${earned}</strong><b>${p.score} / ${target}</b></div>
        <div class="track"><i style="width:${width(p.score-earned)}%;background:${esc(p.color)}"></i>
          ${segments.map(({reason, points:n}, j) => `<i style="width:${width(n)}%;background:${points[reason][1]};animation-delay:${index * .8 + j * .11}s"></i>`).join('')}</div>
        <div class="reasons">${tags.join('')}</div>
      </article>`;
    }).join('')}</section>`;
}

function victory(s: MatchState, icons: UIIcons, guest: boolean) {
  return `<div class="champ"><h1>Победа!</h1>
    <div class="ui-interactive row winners">${s.ranking.slice(0,3).map((id,i) =>
      `<div class="panel">${i+1} ${ball(icons,who(s,id)!)}<b>${name(s,id)}</b></div>`).join('')}</div></div>
    <div class="ending">
      <div class="ui-interactive row awards">${(Object.keys(awards) as AwardId[]).map(k => s.awards[k] ?
        `<div class="panel"><small>${awards[k]}</small><b>${name(s,s.awards[k])}</b></div>` : '').join('')}</div>
      <div class="ui-interactive row finale">${guest ? '<strong>Ждём реванша от ведущего</strong>' : button('rematch','Реванш (чистая трасса)','large yellow') + button('chaos','Продолжить хаос!','large cyan')}
        ${button('to_lobby','В лобби','large')}</div>
    </div>`;
}

export function hud(v: UIView, icons: UIIcons, guest: boolean) {
  const s = v.match, p = who(s, v.localPlayerId);
  if (s.phase === 'VICTORY') return victory(s, icons, guest);
  const phase = s.phase === 'PARTY_BOX' ? party(s, icons, v.localPlayerId) : s.phase === 'BUILD_PHASE' ? build(v, icons,p) :
    s.phase === 'SCORE_PHASE' ? score(s,icons) : play(v,p);
  const objects=s.traps.map(({trapId,position:{x,y,z}}) =>
    `<li data-x="${x}" data-y="${y}" data-z="${z}">${TRAP_SPECS[trapId].name}, X ${x}, Z ${z}, высота ${y.toFixed(2)} м</li>`
  ).join('');
  return phase + `<ul class="course-items" aria-label="Постройки на поле">${objects}</ul><div class="ui-interactive row session">
      ${button('exit',icon('close'),'square','Выйти из матча')}
      <div class="panel">Раунд ${s.round}</div>
    </div>
    <div class="ui-interactive row timing">
      ${s.turnId ? '<div class="panel">'+(v.localPlayerId===s.turnId?'Твой ход':'Ход · '+name(s,s.turnId))+'</div>' : ''}
      <div class="timer panel">${icon('clock')}<b></b></div>
    </div>`;
}

