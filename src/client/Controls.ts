import type { SceneManager } from '../render/SceneManager';
import type { GameEngine } from '../core/GameEngine';
import type { GhostView, PlayerAction, PlaceError, RotStep, TauntId, Vec3 } from '../types';
import { BUILD_INPUT, ELEVATION, GRID_STEP, SHOT, TRAPS } from '../constants';
import { cellFromPoint, clamp, nextRotation } from '../core/shared';
import { bombTargets, placementPose, trapPosition } from '../core/BuildGrid';

type Pointer = { x: number; y: number };
const xy = (e: PointerEvent): Pointer => ({ x: e.clientX, y: e.clientY });
const distance = (a: Pointer, b: Pointer) => Math.hypot(a.x - b.x, a.y - b.y);
const playing = (phase: string) => phase === 'PLAY_PHASE' || phase === 'TIEBREAKER';

export function pullBack(start: Vec3, end: Vec3) {
  const dx = start.x - end.x,
    dz = start.z - end.z;
  const length = Math.hypot(dx, dz);
  if (length < 1e-6) return null;
  const power01 = clamp(length / 3.6, 0, 1);
  return {
    dir: { x: dx / length, z: dz / length },
    power01,
    speed: SHOT.minSpeed + power01 * (SHOT.maxSpeed - SHOT.minSpeed),
  };
}

export class Controls {
  private readonly abort = new AbortController();
  private readonly held = new Set<string>();
  private cursor: Pointer = { x: innerWidth / 2, y: innerHeight / 2 };
  private drag: Pointer | null = null;
  private orbitStart: (Pointer & { time: number; moved: boolean }) | null = null;
  elevation = 0;
  private rot: RotStep = 0;
  private overhead = false;
  private nextGhost = 0;
  private hover: GhostView | null = null;
  private buildInputUnlockTime = Infinity;
  private buildPointer: number | null = null;
  private lastPhase = '';
  spectatingId: string | null = null;
  aimPower01: number | null = null;
  placeError: PlaceError | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    private engine: GameEngine,
    private scene: SceneManager,
    private local: () => string,
    private action: (a: PlayerAction) => void,
    private ghosts: Map<string, GhostView>,
    private rotateSound: () => void,
  ) {
    const options = { signal: this.abort.signal };
    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), options);
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        const phase = engine.state.phase;
        if (!playing(phase) && phase !== 'BUILD_PHASE') return;
        this.cursor = xy(e);
        if (e.button === 2) {
          this.cancelShot();
          this.orbitStart = { ...this.cursor, time: performance.now(), moved: false };
        } else if (e.button === 0 && !this.orbitStart) {
          if (phase === 'BUILD_PHASE') {
            if (this.lastPhase !== phase || e.timeStamp < this.buildInputUnlockTime || !e.isPrimary) return;
            this.buildPointer = e.pointerId;
            canvas.setPointerCapture(e.pointerId);
            return;
          }
          if (engine.canShoot(this.local())) this.drag = this.cursor;
        }
        canvas.setPointerCapture(e.pointerId);
      },
      options,
    );
    canvas.addEventListener(
      'pointermove',
      (e) => {
        const point = xy(e);
        if (this.drag && e.buttons & 2) this.cancelShot();
        if (this.orbitStart) {
          if (distance(point, this.orbitStart) > BUILD_INPUT.rotateClickPx) this.orbitStart.moved = true;
          if (this.orbitStart.moved) scene.orbit(point.x - this.cursor.x, point.y - this.cursor.y);
        }
        this.cursor = point;
      },
      options,
    );
    canvas.addEventListener(
      'pointerup',
      (e) => {
        this.cursor = xy(e);
        if (this.buildPointer === e.pointerId && e.button === 0) {
          this.buildPointer = null;
          if (engine.state.phase === 'BUILD_PHASE' && document.elementFromPoint(e.clientX, e.clientY) === canvas)
            this.build(true);
          return;
        }
        if (this.drag && e.button === 0) {
          const shot = this.shot();
          const overUI = document.elementFromPoint(e.clientX, e.clientY)?.closest('.ui-interactive');
          if (shot && !overUI && engine.canShoot(this.local())) {
            scene.strike();
            action({ type: 'shoot', playerId: this.local(), dir: shot.dir, speed: shot.speed });
          }
          this.cancelShot();
        }
        const o = this.orbitStart;
        if (o && e.button === 2 && !o.moved && performance.now() - o.time < BUILD_INPUT.rotateClickMs) this.rotate();
        this.orbitStart = null;
      },
      options,
    );
    canvas.addEventListener('pointercancel', () => this.cancel(), options);
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (engine.state.phase==='BUILD_PHASE' && e.shiftKey) this.lift(-Math.sign(e.deltaY));
        else scene.zoom(e.deltaY);
      },
      { ...options, passive: false },
    );
    window.addEventListener('blur', () => this.cancel(), options);
    window.addEventListener(
      'keydown',
      (e) => {
        const phase = this.engine.state.phase;
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || (!playing(phase) && phase !== 'BUILD_PHASE'))
          return;
        if (
          (e.target as HTMLElement)?.matches?.('input,textarea,select') ||
          document.querySelector('[aria-modal=true]')
        )
          return;
        if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
        if (e.repeat) return;
        this.held.add(e.code);
        const playerId = this.local();
        if (e.code === 'Escape') this.cancelShot();
        if (phase === 'BUILD_PHASE') {
          if (e.code === 'KeyR') this.rotate();
          if (e.code==='KeyQ'||e.code==='KeyE') this.lift(e.code==='KeyE'?1:-1);
          return;
        }
        if (e.code === 'Tab') this.overhead = !this.overhead;
        if (e.code === 'KeyR') {
          this.cancelShot();
          action({ type: 'respawn', playerId });
        }
        if (e.code === 'Space' || e.code === 'KeyF') action({ type: 'hop', playerId });
        if (/^Digit[1-4]$/.test(e.code)) action({ type: 'taunt', playerId, tauntId: Number(e.code.at(-1)) as TauntId });
        if (this.spectatingId && (e.code === 'KeyQ' || e.code === 'KeyE')) this.spectate(e.code === 'KeyQ' ? -1 : 1);
      },
      options,
    );
    window.addEventListener('keyup', (e) => this.held.delete(e.code), options);
  }
  private cancelShot() {
    this.drag = null;
    this.aimPower01 = null;
    this.scene.setAim(null);
  }
  private cancel() {
    this.cancelShot();
    this.orbitStart = null;
    this.held.clear();
    this.buildPointer = null;
  }
  private shot() {
    const origin = this.engine.physics.getBall(this.local())?.position;
    if (!origin || !this.drag || distance(this.drag, this.cursor) < SHOT.dragCancelPx) return null;
    // Reproject both endpoints through the same camera as orbit damping settles.
    const a = this.scene.pickPlane(this.drag.x, this.drag.y, origin.y);
    const b = this.scene.pickPlane(this.cursor.x, this.cursor.y, origin.y);
    const shot = a && b && pullBack(a, b);
    return shot ? { ...shot, origin } : null;
  }
  private lift(step:number){
    this.elevation=clamp(this.elevation+step*GRID_STEP,ELEVATION.min,ELEVATION.max);
    this.nextGhost=0;
  }
  private rotate() {
    const p = this.engine.state.players.find((p) => p.id === this.local());
    if (this.engine.state.phase === 'BUILD_PHASE' && p?.card && !p.buildDone && p.card.trapId !== 'bomb') {
      this.rot = nextRotation(p.card.trapId, this.rot);
      this.rotateSound();
    }
  }
  private build(click: boolean) {
    this.hover = null;
    this.placeError = null;
    const {
      scene,
      rot,
      cursor: { x, y },
      engine,
    } = this;
    const playerId = this.local(),
      m = engine.state;
    const player = m.players.find((p) => p.id === playerId);
    if (!player?.card || player.buildDone) {
      scene.highlightTraps([]);
      return;
    }
    const { trapId, superBomb } = player.card;
    if (trapId === 'bomb') {
      const trapUid = scene.pickTrap(x, y);
      scene.highlightTraps(
        trapUid ? bombTargets(m.traps, trapUid, superBomb ? TRAPS.bomb.superRadius : TRAPS.bomb.radius) : [],
      );
      if (!trapUid) this.placeError = 'bad_target';
      else if (click) this.action({ type: 'detonate', trapUid, playerId });
      return;
    }
    const pos = scene.pickSurface(x, y);
    if (!pos) {
      this.placeError = 'void';
      return;
    }
    const cell = cellFromPoint(trapId, pos, rot);
    const course=engine.physics.course!;
    const height=trapPosition(course,trapId,cell,rot,m.traps,this.elevation).y;
    const {tilt,floating}=placementPose(course,m.traps,trapId,cell,rot,height);
    const result = engine.rules.validatePlacement({playerId,cell,rot,y:height});
    this.placeError = result.ok ? null : result.error;
    this.hover = {
      playerId,
      trapId,
      cell,
      rot,
      y:height, tilt, floating, elevation:this.elevation,
      color: player.color,
      valid: result.ok,
      portalRole: portalRole(m.traps, playerId, trapId),
    };
    if (click && result.ok) this.action({
      type: 'place', playerId, cell, rot, trapId, portalRole: this.hover.portalRole,
      y: height,
    });
    else if (performance.now() > this.nextGhost) {
      this.nextGhost = performance.now() + 100;
      this.action({ type: 'ghost', playerId, trapId, cell, rot, elevation:this.elevation });
    }
  }
  spectate(step: number) {
    const ids = this.engine.state.players.filter((p) => !p.finished && !p.retired).map((p) => p.id);
    if (ids.includes(this.local())) return;
    const i = ids.indexOf(this.spectatingId ?? '');
    this.spectatingId = ids[(i < 0 ? 0 : i + step + ids.length) % ids.length] ?? null;
  }
  /** Start the grace period after the first build render. Shader compilation
   * on two canvases may itself take longer than the entire lockout. */
  afterRender(){
    if(this.lastPhase==='BUILD_PHASE' && this.buildInputUnlockTime===Infinity)
      this.buildInputUnlockTime=performance.now()+400;
  }
  update(dt: number) {
    const m = this.engine.state,
      phase = m.phase,
      scene = this.scene;
    if (phase !== this.lastPhase) {
      this.lastPhase = phase;
      this.buildInputUnlockTime = Infinity;
      this.cancel();
      this.spectatingId = null;
      this.rot = 0;
      this.elevation = 0;
      this.overhead = false;
      this.hover = null;
      this.placeError = null;
      scene.showBuildZones(phase === 'BUILD_PHASE');
      scene.highlightTraps([]);
      scene.setGhosts([]);
      if (phase !== 'BUILD_PHASE') this.ghosts.clear();
    }
    const key = (k: string) => Number(this.held.has('Key' + k));
    if (phase === 'BUILD_PHASE') {
      scene.setCameraMode('build');
      scene.pan((key('D') - key('A')) * dt * 9, (key('W') - key('S')) * dt * 9);
      this.build(false);
      const list = [...this.ghosts.values()].filter(
        (g) => g.playerId !== this.local() && m.players.some((p) => p.id === g.playerId && !p.buildDone),
      );
      if (this.hover) list.push(this.hover);
      scene.setGhosts(list);
    } else if (playing(phase)) {
      if (!this.engine.controlsBall(this.local())) this.spectate(0);
      const id = this.spectatingId ?? this.local();
      scene.setCameraMode(
        this.overhead ? 'overhead' : this.spectatingId ? 'spectator' : phase === 'TIEBREAKER' ? 'tiebreaker' : 'play',
        id,
      );
      const orbit = key('D') - key('A') + Number(this.held.has('ArrowRight')) - Number(this.held.has('ArrowLeft'));
      if (orbit) scene.orbit(orbit * dt * 285, 0);
      if (this.drag && !this.engine.canShoot(this.local())) this.cancelShot();
      const shot = this.shot();
      this.aimPower01 = shot?.power01 ?? null;
      scene.setAim(
        shot
          ? {
              ...shot,
              preview: this.engine.physics.raycastAimPreview(shot.origin, shot.dir, shot.speed, SHOT.previewBounces),
            }
          : null,
      );
    } else
      scene.setCameraMode(
        phase === 'VICTORY' ? 'victory' : phase === 'PARTY_BOX' ? 'party' : phase === 'SCORE_PHASE' ? 'score' : 'lobby',
      );
  }
  dispose() {
    this.abort.abort();
  }
}

export function portalRole(traps: GameEngine['state']['traps'], playerId: string, id: string) {
  if (id !== 'portal') return undefined;
  return traps.some(
    (t) =>
      t.ownerId === playerId &&
      t.portalRole === 'blue' &&
      !traps.some((o) => o.pairUid === t.pairUid && o.portalRole === 'orange'),
  )
    ? ('orange' as const)
    : ('blue' as const);
}
