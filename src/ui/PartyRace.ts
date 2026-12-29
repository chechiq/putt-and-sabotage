import { TIMERS } from '../constants';
import { botPlan } from '../core/PartyBox';
import { clamp } from '../core/shared';
import type { PartyCursor } from '../net/Protocol';
import type { MatchState, UIView } from '../types';

const ease = (n: number) => {
  const t = clamp(n, 0, 1);
  return t * t * (3 - 2 * t);
};

/** One instance per deal. The deck stays mounted while everyone races. */
export class PartyRace {
  private readonly pointers: HTMLElement[];
  private readonly cards: HTMLButtonElement[];
  private readonly badges: HTMLElement[];
  private readonly panel: HTMLElement;
  private readonly local?: HTMLElement;
  private readonly round: number;

  constructor(screen: HTMLElement, view: UIView, send: (c: PartyCursor) => void) {
    this.panel = screen.querySelector('.race-overlay')!;
    this.pointers = [...this.panel.querySelectorAll<HTMLElement>('.race-pointer')];
    this.cards = [...screen.querySelectorAll<HTMLButtonElement>('.card')];
    this.badges = [...screen.querySelectorAll<HTMLElement>('.racer')];
    this.round = view.match.round;
    this.local = this.pointers.find((el) => el.dataset.player === view.localPlayerId);
    const pointer = this.local,
      playerId = view.localPlayerId;
    if (!pointer || !playerId) return;
    const move = (e: PointerEvent) => {
      if (pointer.hidden) return;
      const rect = this.panel.getBoundingClientRect();
      const nx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      const ny = clamp((e.clientY - rect.top) / rect.height, 0, 1);
      this.position(pointer, nx, ny);
      send({ type: 'cursor', playerId, nx, ny, round: this.round });
    };
    const crate = this.panel.parentElement!;
    crate.addEventListener('pointerenter', move);
    crate.addEventListener('pointermove', move);
    crate.addEventListener('pointerdown', move);
  }

  remote(cursor: PartyCursor) {
    if (cursor.round !== this.round) return;
    const pointer = this.pointers.find((el) => el.dataset.player === cursor.playerId);
    if (pointer && pointer !== this.local) this.position(pointer, cursor.nx, cursor.ny);
  }

  private position(pointer: HTMLElement, nx: number, ny: number) {
    pointer.style.left = nx * 100 + '%';
    pointer.style.top = ny * 100 + '%';
    pointer.classList.toggle('above',ny>.42);
    pointer.classList.toggle('flip', nx > 0.82);
  }

  update(m: MatchState) {
    const elapsed = TIMERS.partyBox - (m.timeLeft ?? TIMERS.partyBox);
    const rect = this.panel.getBoundingClientRect();
    const cards = this.cards.map((el) => el.getBoundingClientRect());
    m.players.forEach((p, i) => {
      const pointer = this.pointers[i];
      if (pointer.hidden !== !!p.card) pointer.hidden = !!p.card;
      if (p.card || !p.bot) return;
      const plan = botPlan(m, i);
      const card = cards[m.cards.findIndex((c) => c.uid === plan.cardUid)];
      if (!card) return;
      // Drift to a neighbouring slot, hesitate, then commit to the current choice.
      const t = elapsed / plan.delay;
      const inwards = ease(t / 0.42);
      const commit = ease((t - 0.53) / 0.4);
      const x = (card.left + card.width * (0.3 + 0.11 * i) - rect.left) / rect.width;
      const y = (card.top + card.height * (0.32 + 0.07 * (i % 2)) - rect.top) / rect.height;
      const side = i % 2 ? 1 : -1;
      const start = (i + 0.5) / m.players.length;
      const pause = clamp(x + side * 0.17, 0.08, 0.92) + 0.015 * Math.sin(elapsed * 6);
      const drift = start + (pause - start) * inwards;
      this.position(pointer, drift + (x - drift) * commit, y * inwards + side * 0.11 * inwards * (1 - commit));
    });
  }

  snatch(root: HTMLElement, uid: string, playerId: string) {
    const card = this.cards.find((el) => el.dataset.action === 'pick:' + uid);
    const badge = this.badges[this.pointers.findIndex((el) => el.dataset.player === playerId)];
    if (!card || !badge || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const a = card.getBoundingClientRect(),
      b = badge.getBoundingClientRect();
    // Outside the phase subtree so the final pick can finish during build lockout.
    const token = document.createElement('div');
    token.className = 'snatch';
    token.setAttribute('aria-hidden', 'true');
    token.append(card.querySelector('img')!.cloneNode());
    token.style.cssText = `left:${a.left}px;top:${a.top}px;width:${a.width}px;height:${a.height}px`;
    root.append(token);
    const dx = b.left + b.width / 2 - a.left - a.width / 2;
    const dy = b.top + b.height / 2 - a.top - a.height / 2;
    const flight = token.animate(
      [
        { transform: 'none' },
        { transform: 'translateY(-13%) rotate(-7deg) scale(1.05)', offset: 0.24 },
        { transform: `translate(${dx}px,${dy}px) rotate(9deg) scale(.14)` },
      ],
      { duration: 330, easing: 'cubic-bezier(.27,.01,.49,1)' },
    );
    flight.onfinish = () => token.remove();
    const burst = document.createElement('div');
    burst.className = 'snatch-burst';
    burst.style.cssText = `left:${b.left + b.width / 2}px;top:${b.top + b.height / 2}px`;
    root.append(burst);
    for (let i = 0; i < 9; i++) {
      const spark = document.createElement('i');
      burst.append(spark);
      const trail = spark.animate(
        [
          { opacity: 1, transform: `rotate(${i * 40}deg) translateY(.5em)` },
          { opacity: 0, transform: `rotate(${i * 40}deg) translateY(${3 + (i % 3)}em) scale(.15)` },
        ],
        { duration: 275, delay: 275, easing: 'ease-out' },
      );
      if (i === 0) trail.onfinish = () => burst.remove();
    }
  }
}
