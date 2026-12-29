import { COURSE_IDS, HAT_IDS, PLAYER_COLORS, RULES } from '../constants';
import { COURSES } from '../core/CourseDefinitions';
import type { BallPattern, HatId, LobbyView, Settings, UIIcons } from '../types';
import { icon, logo, thumbnail } from './art';

export const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
export const button = (action: string, label: string, cls = '', title = '', disabled = false) =>
  `<button class="ui-interactive ${cls}" data-action="${esc(action)}" type="button" ${title ? `title="${esc(title)}" aria-label="${esc(title)}"` : ''} ${disabled ? 'disabled' : ''}>${label}</button>`;
export type Profile = Settings['profile'];
export type Dialog = 'profile' | 'rules' | 'settings' | 'net' | 'join' | 'exit' | 'help';

const tags = { meadow: 'Изгиб', islands: 'Узкий мост', bastion: 'Два уровня', fork:'Два пути', coliseum:'Арена' };
const hats: Record<HatId, string> = {
  none: 'Без шапки', cap: 'Кепка', crown: 'Корона', propeller: 'Пропеллер',
  duck: 'Утёнок', halo: 'Нимб', viking: 'Викинг', tophat: 'Цилиндр',
};
const patterns: BallPattern[] = ['solid', 'stripe', 'dots', 'star'];
export const ball = (icons: UIIcons, p: Pick<Profile, 'color' | 'pattern' | 'hatId'>) => `<img class="ball" alt="" draggable="false" src="${icons.ball(p)}">`;

export function lobby(view: LobbyView, settings: Settings, icons: UIIcons) {
  const { config, profile, volumeMaster } = settings;
  const { roomCode, isHost, players, connecting } = view;
  const locked = !!roomCode && !isHost;
  const courses = COURSE_IDS.map(id => button('course:' + id, `
    ${thumbnail(id)}<strong>${COURSES[id].name}</strong><small>${tags[id]}</small>
    ${config.courseId === id ? `<i>${icon('check')}</i>` : ''}`, 'course ' + (id === config.courseId ? 'selected' : ''), COURSES[id].description, locked)).join('');
  const menu = connecting ? `<p class="connecting">Подключаемся…</p>${button('leave', 'Отмена', 'large')}`
    : roomCode ? `
      ${button('copy', `Комната <b>${esc(roomCode)}</b>${icon('copy')}`, 'invite', 'Скопировать ссылку')}
      <div class="members">${players.map(p => `<span>${ball(icons, p)}<b>${esc(p.name)}</b></span>`).join('')}</div>
      ${isHost ? button('start_online', icon('play') + (players.length < 2 && !config.botCount ? 'Ждём игроков' : 'Начать матч'), 'large yellow', '', players.length < 2 && !config.botCount)
        : '<strong>Ждём старта матча</strong>'}
      ${button('leave', 'Покинуть комнату', 'quiet')}`
    : `
      ${button('start_solo', `${icon('play')} Играть соло <span>${config.botCount ? '· ботов ' + config.botCount : '· тренировка'}</span>`, 'large yellow')}
      <div class="row network">${button('create_room', icon('plus') + ' Создать комнату', 'cyan')}
      ${button('join', icon('join') + ' Войти по коду', 'blue')}</div>`;
  return `<div class="home">
    ${logo}
    <div class="tray">
      <div class="ui-interactive tools row">
        ${button('profile', `${ball(icons, profile)}<b>${esc(profile.name)}</b>${icon('edit')}`, 'profile', 'Мой мяч', !!roomCode || connecting)}
        ${button('mute', icon(volumeMaster ? 'sound' : 'muted'), 'square', volumeMaster ? 'Выключить звук (M)' : 'Включить звук (M)')}
        ${button('settings', icon('settings'), 'square', 'Настройки')}
      </div>
      <section class="ui-interactive sheet">
        <header class="row"><h2>${icon('goal')}Поле</h2>
          ${button('rules', `${icon('tune')} Правила · до ${config.targetScore} очков`, 'rules', 'Правила матча', locked)}
        </header>
        <div class="courses">${courses}</div>
        <div class="bot-row">
          <strong>Боты</strong>
          <div class="options row">${[0,1,2,3].map(n=>button('botCount:'+n,String(n),config.botCount===n?'selected':'','',locked || n>4-Math.max(1,players.length))).join('')}</div>
          <div class="options row">${['chill','normal','hard'].map((d,i)=>button('difficulty:'+d,['Чилл','Обычные','Потные'][i],d===config.difficulty?'selected':'','',locked)).join('')}</div>
        </div>
        <div class="actions">${menu}</div>
      </section>
    </div>
    ${button('help', `${icon('help')}Как играть`, 'how')}
  </div>`;
}

const field = (name: string, value: string, label: string, type = 'text', attrs = '') =>
  `<label class="row">${label}<input class="ui-interactive" type="${type}" name="${name}" value="${esc(value)}" ${attrs}></label>`;
const toggle = (name: string, value: boolean, label: string) =>
  field(name, '1', label, 'checkbox', value ? 'checked' : '');
const slider = (name: string, value: number, label: string) =>
  field(name, String(value), label, 'range', 'min="0" max="1" step=".01"');
const options = (key: string, list: readonly string[], active: string, labels: string[], cls = '') =>
  `<div class="row options ${cls}">${list.map((opt, i) => button(key + ':' + opt, labels[i]!, opt === active ? 'selected' : '')).join('')}</div>`;

export function modal(dialog: Dialog, settings: Settings, icons: UIIcons, netDisabled: boolean) {
  const { config, profile: p, quality, volumeMaster, volumeEffects, volumeMusic, net } = settings;
  const title: Record<Dialog, string> = {
    rules: 'Правила матча', profile: 'Мой мяч', settings: 'Настройки', net: 'Настройки сети',
    join: 'Войти по коду', help: 'Как играть', exit: 'Покинуть матч?',
  };
  let body: string;
  let submit = 'Готово';
  switch (dialog) {
    case 'profile': {
      body = `
        <div class="row myball">${ball(icons, p)}${field('name', p.name, 'Имя', 'text', 'maxlength="16" required')}</div>
        <h3>Цвет</h3>
        ${options('color', PLAYER_COLORS, p.color, PLAYER_COLORS.map(c => `<i style="background:${c}">${p.color === c ? icon('check') : ''}</i>`), 'palette')}
        <h3>Узор</h3>
        ${options('pattern', patterns, p.pattern, ['Однотонный', 'Полоса', 'Горошек', 'Звезда'])}
        <h3>Шапка</h3>
        <div class="hats">${HAT_IDS.map(hatId => button('hatId:' + hatId, ball(icons, { ...p, hatId }) + hats[hatId], p.hatId === hatId ? 'selected' : '')).join('')}</div>
        <h3>Реплики · 1–4</h3>
        ${options('tauntPreset',['classic','modest'],p.tauntPreset ?? 'classic',['Классика тролля','Скромный'])}
        ${field('customTaunt',p.customTaunt ?? '','Своя фраза · 4','text','maxlength="18" placeholder="До 18 символов"')}`;
      break;
    }
    case 'rules':
      body = `<h3>Очков до победы</h3>
        ${options('targetScore', RULES.targetScores.map(String), String(config.targetScore), RULES.targetScores.map(String))}
        <h3>Удары</h3>
        ${options('turns',['no','yes'],config.turns?'yes':'no',['Одновременно','По очереди'])}
        ${config.turns?'<p>На удар 15 секунд. Пропуск стоит один удар.</p>':''}
        ${toggle('doubleStart',config.doubleStart,'Двойной старт · 2 ловушки')}
        ${toggle('collisions',config.collisions,'Коллизии мячей')}
        ${toggle('hopEnabled', config.hopEnabled, 'Микро-прыжок · F / Пробел')}
        ${toggle('turbo',config.turbo,'Турбо-хаос')}
        <p>Турбо усиливает вентиляторы, бамперы и поршни на 35% и даёт ×1,5 очков за ловушки и тараны.</p>
        <p>Количество и сложность ботов выбираются под карточками полей.</p>`;
      break;
    case 'settings':
      body = `<h3>Графика</h3>
        ${options('quality', ['low', 'medium', 'high'], quality, ['Низкая', 'Средняя', 'Высокая'])}
        ${slider('volumeMaster', volumeMaster, 'Громкость')}
        ${slider('volumeEffects', volumeEffects, 'Эффекты')}
        ${slider('volumeMusic', volumeMusic, 'Окружение')}
        ${button('mute', icon(volumeMaster ? 'sound' : 'muted') + (volumeMaster ? ' Выключить звук (M)' : ' Включить звук (M)'), 'wide')}
        ${!netDisabled ? button('net', 'Настройки сети', 'wide') : ''}`;
      break;
    case 'net':
      body = `<p>Если игроки не могут соединиться напрямую, укажи свой TURN-сервер. Оставь адреса пустыми для стандартного подключения.</p>
        ${field('turnUrl', net.turnUrl, 'Адрес TURN', 'text', 'placeholder="turn:host:3478"')}
        ${field('turnUser', net.turnUser, 'Логин')}
        ${field('turnPassword', net.turnPassword, 'Пароль', 'password', 'autocomplete="off"')}
        ${field('peerHost', net.peerHost, 'Сервер PeerJS')}
        ${field('peerPort', String(net.peerPort), 'Порт', 'number', 'min="1" max="65535"')}
        ${field('peerPath', net.peerPath, 'Путь')}
        ${toggle('peerSecure', net.peerSecure, 'Защищённое соединение')}`;
      break;
    case 'join':
      body = field('code', '', 'Код комнаты', 'text', 'minlength="4" maxlength="4" placeholder="ABCD" required autocomplete="off"');
      submit = 'Войти';
      break;
    case 'exit':
      body = '<p>Текущая игра завершится для тебя. Если ты создал комнату, она закроется для всех.</p>';
      submit = 'Выйти';
      break;
    case 'help':
      body = `<h3>1. Хватай предмет</h3><p>Забери одну карточку раньше соперников. Выбор общий!</p>
        <h3>2. Строй</h3><p>Поставь предмет левой кнопкой даже над пропастью. Поверни его клавишей R или правой кнопкой. Q и E меняют высоту с шагом 0,5 м. На мост или трамплин можно поставить ловушку. Для порталов выбери два места, для бомбы — цель.</p>
        <h3>3. Бей по мячу</h3><p>Зажми левую кнопку, оттяни мышь назад и отпусти. ПКМ отменяет удар или вращает камеру. Пробел — прыжок, Tab — вид сверху, R — возврат за один удар.</p>
        <h3>4. Набирай очки</h3><p>Попади в лунку за восемь ударов. Если в матче с соперниками справишься только ты, получишь ещё 35 очков. Если справятся все или никто, очков за раунд не будет. Монета в лунке всегда даёт +45.</p>`;
      break;
  }
  return `<div class="ui-interactive veil"><form class="ui-interactive sheet modal" role="dialog" aria-modal="true" aria-label="${title[dialog]}">
    <header class="row"><h2>${title[dialog]}</h2>${button('close', icon('close'), 'square', 'Закрыть')}</header>
    ${body}<button class="ui-interactive large yellow" type="submit">${submit}</button></form></div>`;
}

