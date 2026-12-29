import type { CourseId, GameEvent, IUIManager, LobbyView, MatchState, Quality, Settings, TauntId, UIIcons, UIIntent, UIView } from '../types';
import { NET, TRAP_SPECS } from '../constants';
import { lobby, modal, type Dialog } from './lobby';
import { hud, liveKey, paintPicks } from './hud';
import { PartyRace } from './PartyRace';
import type { PartyCursor } from '../net/Protocol';
import './styles.css';

export class UIManager implements IUIManager {
  onCursor?: (cursor: PartyCursor) => void;
  private race?: PartyRace;
  partyCursor(cursor: PartyCursor) { this.race?.remote(cursor); }
  private root = document.createElement('div');
  private screen = document.createElement('div');
  private overlay = document.createElement('div');
  private feed = document.createElement('div');
  private banner = document.createElement('div');
  private cancel = new AbortController();
  private handler?: (intent: UIIntent) => void;
  private settings!: Settings;
  private icons!: UIIcons;
  private room?: LobbyView;
  private dialog?: Dialog;
  private lastKey = '';
  private volume = .8;
  private timer?: number;

  init(container: HTMLElement, settings: Settings, icons: UIIcons) {
    this.settings = settings;
    this.icons = icons;
    this.root.id = 'putt-ui';
    this.banner.className = 'toast';
    this.banner.role = 'status';
    this.feed.className='feed';
    this.feed.setAttribute('aria-live','polite');
    this.root.append(this.screen, this.feed, this.overlay, this.banner);
    container.append(this.root);
    // Never let HUD gestures become shots, placements, camera moves or context menus.
    for (const event of ['pointerdown', 'pointerup', 'pointermove', 'wheel', 'mousedown', 'mouseup', 'dblclick', 'contextmenu']) {
      this.root.addEventListener(event, e => {
        if (event === 'contextmenu' && !(e.target instanceof HTMLInputElement)) e.preventDefault();
        e.stopPropagation();
      });
    }
    this.root.addEventListener('click', e => {
      e.stopPropagation();
      if (!(e.target instanceof Element)) return;
      const button = e.target.closest<HTMLButtonElement>('button[data-action]');
      if (button?.classList.contains('card')) e.preventDefault();
      if (button && !button.disabled) this.action(button.dataset.action!);
      else if (e.target.classList.contains('veil')) this.open();
    });
    this.overlay.addEventListener('input', e => {
      const field = e.target;
      if (!(field instanceof HTMLInputElement)) return;
      if (field.name === 'code') field.value = field.value.toUpperCase();
      if (field.name==='customTaunt') this.settings.profile.customTaunt=field.value.slice(0,18);
      if (field.name === 'name') this.settings.profile.name = field.value;
      if (field.type === 'range' || field.type === 'checkbox' && this.dialog === 'rules') {
        if (field.type === 'range') {
          const key = field.name as 'volumeMusic' | 'volumeEffects' | 'volumeMaster';
          this.settings[key] = field.valueAsNumber;
        } else this.settings.config[field.name as 'hopEnabled'|'doubleStart'|'collisions'|'turbo'] = field.checked;
        this.changed(false);
      }
    });
    this.overlay.addEventListener('change', e => {
      if (e.target instanceof HTMLInputElement && e.target.name === 'volumeMaster') this.open('settings');
    });
    this.overlay.addEventListener('submit', e => {
      e.preventDefault();
      if (e.target instanceof HTMLFormElement) this.submit(new FormData(e.target));
    });
    window.addEventListener('keydown', e => {
      if (this.dialog && e.key === 'Escape') {
        e.preventDefault();
        this.open();
      } else if (e.code === 'KeyM' && !e.repeat && !e.ctrlKey && !e.metaKey && !(e.target instanceof HTMLInputElement)) {
        this.action('mute');
      }
    }, { signal: this.cancel.signal });
  }

  onIntent(handler: (intent: UIIntent) => void) { this.handler = handler; }

  showLobby(view: LobbyView) {
    this.race = undefined;
    if (this.root.dataset.phase !== 'LOBBY') {
      this.open();
      this.banner.hidden = true;
    }
    this.room = view;
    this.root.dataset.phase = 'LOBBY';
    this.lastKey = '';
    this.screen.innerHTML = lobby(view, this.settings, this.icons);
  }

  private open(dialog?: Dialog) {
    if (this.dialog === 'profile' && !dialog) {
      this.settings.profile.customTaunt=this.settings.profile.customTaunt?.trim();
      this.settings.profile.name = this.settings.profile.name.trim() || 'Игрок';
      this.changed(false);
    }
    this.dialog = dialog;
    this.screen.inert = !!dialog;
    this.overlay.innerHTML = dialog ? modal(dialog, this.settings, this.icons, !!this.room?.roomCode || !!this.room?.connecting) : '';
    if (dialog === 'join') this.overlay.querySelector<HTMLInputElement>('[name=code]')?.focus();
  }

  private changed(refresh = true) {
    this.handler?.({ type: 'settings_changed', settings: structuredClone(this.settings) });
    if (this.room && this.root.dataset.phase === 'LOBBY') this.showLobby(this.room);
    if (refresh && this.dialog) this.open(this.dialog);
  }

  private action(action: string) {
    const [key, value] = action.split(':');
    switch (key) {
      case 'start_solo': case 'create_room': case 'start_online': case 'leave': case 'rematch': case 'to_lobby':
        this.handler?.({ type: key }); return;
      case 'join': case 'profile': case 'settings': case 'net': case 'rules': case 'help': case 'exit':
        this.open(key); return;
      case 'close': this.open(); return;
      case 'copy': void this.copyLink(); return;
      case 'pick': this.handler?.({ type: 'pick_card', cardUid: action.slice(5) }); return;
      case 'taunt': this.handler?.({ type: 'taunt', tauntId: Number(value) as TauntId }); return;
      case 'prev': case 'next': this.handler?.({ type: 'spectate', step: key === 'next' ? 1 : -1 }); return;
      case 'mute':
        if (this.settings.volumeMaster) {
          this.volume = this.settings.volumeMaster;
          this.settings.volumeMaster = 0;
        } else this.settings.volumeMaster = this.volume;
        if (!this.dialog && this.root.dataset.phase !== 'LOBBY') this.showBanner(this.settings.volumeMaster ? 'Звук включён' : 'Звук выключен', undefined, 1);
        break;
      case 'course': this.settings.config.courseId = value as CourseId; break;
      case 'chaos': this.handler?.({type:'rematch',keepTraps:true}); return;
      case 'turns': this.settings.config.turns = value==='yes'; break;
      case 'botCount': this.settings.config.botCount = Math.min(Number(value),4-Math.max(1,this.room?.players.length ?? 1)); break;
      case 'difficulty': this.settings.config.difficulty = value as Settings['config']['difficulty']; break;
      case 'targetScore': this.settings.config.targetScore = Number(value); break;
      case 'quality': this.settings.quality = value as Quality; break;
      case 'tauntPreset': case 'pattern': case 'hatId': case 'color':
        this.settings.profile = { ...this.settings.profile, [key]: value }; break;
      default: return;
    }
    this.changed();
  }

  private submit(data: FormData) {
    const field = (name: string) => String(data.get(name) ?? '').trim();
    switch (this.dialog) {
      case 'join': {
        const code = field('code').toUpperCase();
        if (code.length !== NET.codeLength || [...code].some(c => !NET.codeAlphabet.includes(c))) {
          this.showError('Проверь код комнаты');
          return;
        }
        this.open();
        this.handler?.({ type: 'join_room', code }); return;
      }
      case 'net':
        this.settings.net = {
          turnUrl: field('turnUrl'), turnUser: field('turnUser'), turnPassword: String(data.get('turnPassword') ?? ''),
          peerHost: field('peerHost'), peerPort: Number(field('peerPort')) || 443,
          peerPath: field('peerPath') || '/', peerSecure: data.has('peerSecure'),
        };
        this.changed(false); break;
      case 'exit':
        this.open();
        this.handler?.({ type: 'leave' }); return;
    }
    this.open();
  }

  private async copyLink() {
    const link = new URL(location.href);
    link.searchParams.set('room', this.room?.roomCode ?? '');
    try {
      await navigator.clipboard.writeText(link.href);
      this.showBanner('Ссылка скопирована');
    } catch { window.prompt('Скопируй ссылку на комнату', link.href); }
  }

  update(view: UIView) {
    const { match: s, aimPower01, canShoot } = view;
    if (s.phase === 'LOBBY') return;
    if (this.root.dataset.phase !== s.phase) {
      if (this.dialog && this.dialog !== 'exit') this.open();
      this.root.dataset.phase = s.phase;
    }
    const key = liveKey(view);
    if (key !== this.lastKey) {
      this.lastKey = key;
      const expanded = this.screen.querySelector<HTMLDetailsElement>('.taunts')?.open;
      this.screen.innerHTML = hud(view, this.icons, s.config.mode === 'online' && !this.room?.isHost);
      this.race = s.phase === 'PARTY_BOX' ? new PartyRace(this.screen, view, c => this.onCursor?.(c)) : undefined;
      if (expanded) this.screen.querySelector('.taunts')?.setAttribute('open','');
    }
    if (this.race) {
      paintPicks(this.screen, view);
      this.race.update(s);
    }
    const timer = this.screen.querySelector('.timer b');
    const left = Math.ceil(s.timeLeft ?? 0);
    const display = s.resolvingShot ? '•••' : String(left);
    if (timer && timer.textContent !== display) {
      timer.textContent = display;
      timer.parentElement!.classList.toggle('urgent', left <= 5 || s.hurry);
    }
    const power = this.screen.querySelector('.power');
    if (power) {
      const message = s.turnId && s.turnId!==view.localPlayerId ? 'Жди своего хода' : aimPower01 === null ? canShoot ? 'Можно бить' : 'Мяч в движении' : 'Сила · ' + Math.round(aimPower01 * 100) + '%';
      if (message !== power.textContent) power.textContent = message;
    }
  }

  private feedEntry(match:MatchState, actor:string, label:string, victim?:string) {
    const row=document.createElement('div');
    const name=(id:string)=>{
      const p=match.players.find(q=>q.id===id);
      const b=document.createElement('b');
      b.textContent=p?.name ?? '';
      b.style.color=p?.color ?? '#fff';
      return b;
    };
    row.append(name(actor),label);
    if(victim) row.append(name(victim));
    if(this.feed.childElementCount>=3) this.feed.firstChild?.remove();
    this.feed.append(row);
    window.setTimeout(()=>row.remove(),4200);
  }

  handleGameEvent(event: GameEvent, match: MatchState) {
    if (event.type === 'card_taken') this.race?.snatch(this.root, event.card.uid, event.playerId);
    if(event.type==='kill_credit') {
      const label=event.kind==='ramKill' ? 'Таран' : event.trapId ? TRAP_SPECS[event.trapId].name : 'Ловушка';
      this.feedEntry(match,event.playerId,' ['+label+'] ✕ ',event.victimId);
    }
    if(event.type==='player_finished' && match.players.find(p=>p.id===event.playerId)?.hasCoin)
      this.feedEntry(match,event.playerId,' ● Монета +45');
    if (event.type === 'hurry' && match.phase === 'PLAY_PHASE') this.showBanner('ПОТОРОПИСЬ!', '#ffcb43', 2);
    if (event.type === 'phase_changed') {
      this.banner.hidden = true;
      if(event.phase==='PLAY_PHASE') this.feed.replaceChildren();
      if (event.phase === 'TIEBREAKER') this.showBanner('СУПЕРФИНАЛ!', '#ffe780', 3);
    }
  }

  showError(message: string) { this.showBanner(message, '#ffb9ab', 4); }

  showBanner(text: string, color = '#fff', seconds = 2) {
    clearTimeout(this.timer);
    this.banner.hidden = false;
    this.banner.style.color = color;
    this.banner.textContent = text;
    this.timer = window.setTimeout(() => { this.banner.hidden = true; }, seconds * 1000);
  }

  dispose() {
    clearTimeout(this.timer);
    this.cancel.abort();
    this.root.remove();
    this.handler = undefined;
  }
}

