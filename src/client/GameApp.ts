import { placementPose, trapPosition } from '../core/BuildGrid';
import { BotController } from '../ai/BotController';
import { AssetFactory } from '../assets/AssetFactory';
import { SoundEngine } from '../audio/SoundEngine';
import { COURSES } from '../core/CourseDefinitions';
import { GameEngine } from '../core/GameEngine';
import { PHYSICS, PLAYER_COLORS } from '../constants';
import { NetworkManager } from '../net/NetworkManager';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { SceneManager } from '../render/SceneManager';
import { labels } from '../ui/hud';
import { UIManager } from '../ui/UIManager';
import { Controls, portalRole } from './Controls';
import { fillBots, persist, readSettings } from './Settings';
import { Feedback } from './Feedback';
import { Prediction, snapshot } from './Frames';
import { trapMotion } from '../traps/motion';
import type {
  CourseId,
  GhostView,
  HostPacket,
  MatchConfig,
  NetHandlers,
  PlayerAction,
  PlayerProfile,
  RenderFrame,
  UIIntent,
} from '../types';

const seed = () => crypto.getRandomValues(new Uint32Array(1))[0];

export class GameApp {
  readonly assets = new AssetFactory();
  readonly scene = new SceneManager();
  readonly sound = new SoundEngine();
  readonly ui = new UIManager();
  readonly net = new NetworkManager();
  private readonly settings = readSettings();
  private readonly feedback = new Feedback(this.scene, this.sound, this.ui);
  private readonly prediction: Prediction;
  private readonly abort = new AbortController();
  private readonly ghosts = new Map<string, GhostView>();
  private readonly bots = new Map<string, BotController>();
  private readonly controls: Controls;
  private roster: PlayerProfile[] = [];
  private loaded?: CourseId;
  private connecting = false;
  private session = 0;
  private worker?: Worker;
  private seq = 0;
  private last = performance.now();
  private animation = 0;
  private nextSync = 0;
  private lastTraps = '';
  private localConfig?: typeof this.settings.config;

  constructor(
    container: HTMLElement,
    readonly engine: GameEngine,
  ) {
    const { ui, scene, settings, assets, sound } = this;
    this.prediction = new Prediction(engine);
    scene.init(container, assets);
    scene.setSurfaceSampler((x, z) => engine.physics.getSurfaceHeightAt(x, z));
    this.applySettings();
    ui.init(container, settings, {
      ball: (p) => assets.createBallIcon(p),
      trap: (id, superBomb) => assets.createTrapIcon(id, superBomb),
    });
    this.controls = new Controls(
      container.querySelector('canvas')!,
      engine,
      scene,
      () => this.id,
      (a) => this.act(a),
      this.ghosts,
      () => sound.play('rotate'),
    );
    this.net.onCursor = c => ui.partyCursor(c);
    ui.onCursor = c => this.net.sendCursor(c);
    ui.onIntent((intent) => this.intent(intent));
    const options = { signal: this.abort.signal, capture: true };
    const unlock = () => {
      void sound
        .unlock()
        .then(() => sound.setAmbience(true))
        .catch(() => ui.showError('Звук недоступен в этом браузере'));
    };
    window.addEventListener('pointerdown', unlock, { ...options, once: true });
    window.addEventListener('keydown', unlock, { ...options, once: true });
    window.addEventListener(
      'click',
      (e) => {
        if (e.target instanceof Element && e.target.closest('button.ui-interactive')) sound.play('ui_click');
      },
      options,
    );
    window.addEventListener(
      'pointerover',
      (e) => {
        if (!(e.target instanceof Element)) return;
        const b = e.target.closest('button.ui-interactive');
        if (b && !(e.relatedTarget instanceof Node && b.contains(e.relatedTarget))) sound.play('ui_hover');
      },
      options,
    );
    document.addEventListener('visibilitychange', () => this.background(), options);
    window.addEventListener(
      'pagehide',
      (e) => {
        if (!e.persisted) this.dispose();
      },
      options,
    );
    this.lobby();
    const code = new URLSearchParams(location.search).get('room');
    if (code) void this.connect(code);
    this.animation = requestAnimationFrame(this.draw);
  }
  static async start(container: HTMLElement) {
    return new GameApp(container, new GameEngine(await PhysicsWorld.create()));
  }
  private get id() {
    return this.net.localPlayerId ?? 'p1';
  }
  private get profile(): PlayerProfile {
    return { ...this.settings.profile, id: this.id, bot: null };
  }
  private config(mode: MatchConfig['mode']): MatchConfig {
    return { ...this.settings.config, mode, seed: seed() };
  }
  private applySettings() {
    const s = this.settings;
    this.scene.setQuality(s.quality);
    this.sound.setVolumes(s.volumeMaster, s.volumeMusic, s.volumeEffects);
  }
  private course(id: CourseId, force = false) {
    if (this.loaded === id && !force) return;
    this.scene.loadCourse(COURSES[id]);
    this.assets.releaseMatch();
    this.loaded = id;
    this.lastTraps = '';
  }
  private lobby() {
    const { net, settings } = this;
    this.course(settings.config.courseId);
    if (net.role === 'host') {
      settings.config.botCount = Math.min(settings.config.botCount, 4-this.roster.length);
      this.roster[0] = this.profile;
      net.setLobby(this.config('online'), this.roster, false);
    }
    this.ui.showLobby({
      players: this.roster,
      roomCode: this.connecting ? null : net.roomCode,
      isHost: net.role === 'host',
      connecting: this.connecting,
    });
  }
  private intent(intent: UIIntent) {
    switch (intent.type) {
      case 'settings_changed':
        Object.assign(this.settings, intent.settings);
        persist({ ...this.settings, config: this.localConfig ?? this.settings.config });
        this.applySettings();
        if (this.engine.state.phase === 'LOBBY') this.lobby();
        break;
      case 'start_solo':
        this.start(false);
        break;
      case 'create_room':
        void this.connect();
        break;
      case 'join_room':
        void this.connect(intent.code);
        break;
      case 'start_online':
        if (this.net.role === 'host') this.start(true);
        break;
      case 'pick_card':
        this.act({ type: 'pick', playerId: this.id, cardUid: intent.cardUid });
        break;
      case 'taunt':
        this.act({ type: 'taunt', playerId: this.id, tauntId: intent.tauntId });
        break;
      case 'spectate':
        this.controls.spectate(intent.step);
        break;
      case 'leave':
      case 'to_lobby':
        this.leave();
        break;
      case 'rematch':
        if (this.net.role === 'guest') return;
        this.engine.rematch(seed(),intent.keepTraps);
        this.prepare();
        break;
    }
  }
  private start(online: boolean) {
    const cfg = this.config(online ? 'online' : 'solo');
    const humans = online ? this.roster : [this.profile];
    const players = fillBots(humans, cfg.botCount);
    if (online && players.length < 2) return;
    if (online) this.net.setLobby(cfg, players, true);
    this.engine.startMatch(cfg, players);
    this.prepare();
  }
  private prepare() {
    const m = this.engine.state;
    this.bots.clear();
    this.ghosts.clear();
    this.nextSync = 0;
    this.course(m.config.courseId, true);
    this.scene.setPlayers(m.players);
    if (this.net.role !== 'guest')
      for (const p of m.players) if (p.bot) this.bots.set(p.id, new BotController(p.id, p.bot));
    this.background();
  }
  private leave() {
    this.session++;
    this.connecting = false;
    this.net.leave();
    this.worker?.terminate();
    this.worker = undefined;
    this.engine.toLobby();
    this.sound.setHurry(false);
    this.bots.clear();
    this.ghosts.clear();
    this.roster = [];
    this.scene.setPlayers([]);
    this.scene.setPodium(null);
    if (this.localConfig) {
      this.settings.config = this.localConfig;
      this.localConfig = undefined;
    }
    this.course(this.settings.config.courseId, true);
    this.lobby();
  }
  private async connect(code?: string) {
    if (this.connecting || this.net.role !== 'offline') return;
    const session = ++this.session;
    const { net, settings } = this;
    this.connecting = true;
    this.lobby();
    try {
      if (code) {
        this.localConfig = { ...settings.config };
        await net.joinRoom(code, this.profile, settings.net, this.handlers);
      } else {
        this.roster = [this.profile];
        net.setLobby(this.config('online'), this.roster, false);
        await net.createRoom(this.profile, settings.net, this.handlers);
      }
      if (session !== this.session) return;
      this.connecting = false;
      this.lobby();
    } catch {
      if (session === this.session) {
        this.leave();
        this.ui.showError('Не удалось создать соединение');
      }
    }
  }
  private handlers: NetHandlers = {
    onError: (_, message) => {
      this.leave();
      this.ui.showError(message);
    },
    onAction: (action) => this.act(action),
    onSnapshot: (s) => {
      if (this.active()) this.prediction.correct(s, this.id);
    },
    onGuestJoined: (p) => {
      this.roster = this.roster.filter((q) => q.id !== p.id);
      if (this.roster.some((q) => q.color === p.color))
        p.color = PLAYER_COLORS.find((c) => this.roster.every((q) => q.color !== c))!;
      if (this.roster.some((q) => q.name === p.name)) p.name = p.name.slice(0, 13) + ' ' + p.id.slice(1);
      this.roster.push(p);
      this.lobby();
    },
    onGuestLeft: (id) => {
      this.roster = this.roster.filter((p) => p.id !== id);
      this.ghosts.delete(id);
      if (this.engine.state.phase === 'LOBBY') {
        this.lobby();
        return;
      }
      this.engine.rules.replaceWithBot(id, 'troll');
      this.bots.set(id, new BotController(id, 'troll'));
      this.ui.showBanner('Игрок вышел. Вместо него играет бот');
      this.sync();
    },
    onHostPacket: (packet) => this.receive(packet),
  };
  private receive(p: HostPacket) {
    switch (p.type) {
      case 'lobby':
      case 'welcome': {
        const {mode: _mode, seed: _seed, ...options} = p.config;
        this.settings.config = options;
        this.roster = p.players;
        this.lobby();
        break;
      }
      case 'match': {
        const previous = this.engine.state;
        const fresh = previous.phase === 'LOBBY' || previous.config.seed !== p.state.config.seed;
        this.engine.receiveMatch(p.state);
        if (fresh) this.prepare();
        if (fresh || previous.phase !== p.state.phase) this.prediction.reset();
        this.visuals();
        break;
      }
      case 'events':
        this.feedback.events(p.physics, p.game, this.engine.state);
        break;
      case 'ghost':
        this.ghosts.set(p.ghost.playerId, p.ghost);
        break;
      case 'taunt':
        this.taunt(p.playerId, p.tauntId);
        break;
      case 'PLACE_REJECTED':
        this.ui.showError(labels[p.reason]);
        this.sound.play('ui_error');
        break;
      case 'bye':
        this.leave();
        break;
    }
  }
  private taunt(playerId: string, tauntId: 1 | 2 | 3 | 4) {
    this.sound.play(`taunt${tauntId}`);
    this.scene.playVfx({ type: 'taunt', playerId, tauntId });
  }
  private act(a: PlayerAction) {
    const { engine, net } = this;
    if (net.role === 'guest') {
      this.prediction.predict(a);
      net.sendAction(a);
      return;
    }
    if (a.type === 'ghost') {
      const m = engine.state,
        player = m.players.find((p) => p.id === a.playerId);
      if (m.phase !== 'BUILD_PHASE' || player?.card?.trapId !== a.trapId || player.buildDone) return;
      const course=engine.physics.course!;
      const y=trapPosition(course,a.trapId,a.cell,a.rot,m.traps,a.elevation).y;
      const {tilt,floating}=placementPose(course,m.traps,a.trapId,a.cell,a.rot,y);
      const ghost: GhostView = {
        elevation:a.elevation, y, tilt, floating,
        playerId: a.playerId,
        trapId: a.trapId,
        rot: a.rot,
        cell: a.cell,
        valid: null,
        color: player.color,
        portalRole: portalRole(m.traps, a.playerId, a.trapId),
      };
      this.ghosts.set(a.playerId, ghost);
      if (net.role === 'host') net.broadcast({ type: 'ghost', ghost });
      return;
    }
    const result = engine.act(a);
    if (!result.ok) {
      if (a.playerId === this.id) {
        this.sound.play('ui_error');
        if (result.error) this.ui.showError(labels[result.error]);
      } else if (net.role === 'host' && result.error) net.rejectPlacement(a.playerId, result.error);
    }
  }
  private sync() {
    this.nextSync = performance.now() + 240;
    this.net.broadcast({ type: 'match', state: this.engine.state });
  }
  private active() {
    return this.engine.state.phase === 'PLAY_PHASE' || this.engine.state.phase === 'TIEBREAKER';
  }
  private visuals() {
    const m = this.engine.state;
    const key = m.phase + ':' + m.traps.map((t) => t.uid).join(',');
    if (key === this.lastTraps) return;
    this.lastTraps = key;
    this.scene.setTraps(m.traps);
    if (m.phase === 'VICTORY') this.scene.setPodium(m.ranking.map((id) => m.players.find((p) => p.id === id)!));
  }
  private advance(dt: number) {
    const { engine, net } = this;
    if (engine.state.phase === 'LOBBY') return;
    if (net.role === 'guest') {
      if (engine.state.timeLeft !== null) engine.state.timeLeft = Math.max(0, engine.state.timeLeft - dt);
      if (this.active()) engine.physics.update(dt);
      else engine.physics.setRoundTime(engine.physics.roundTime + dt);
      return;
    }
    const output = engine.update(dt);
    const { game, physics, taunts } = output;
    this.visuals();
    if (net.role === 'host') {
      if (game.length || physics.length || performance.now() >= this.nextSync) this.sync();
      if (game.length || physics.length) net.broadcast({ type: 'events', game, physics });
      for (const action of taunts) net.broadcast({ type: 'taunt', ...action });
    }
    this.feedback.events(physics, game, engine.state);
    for (const action of taunts) this.taunt(action.playerId, action.tauntId);
    for (const bot of this.bots.values()) {
      const actions = bot.update(dt, {
        match: engine.state,
        course: engine.physics.course!,
        physics: engine.physics,
        validatePlacement: (req) => engine.rules.validatePlacement(req),
      });
      for (const a of actions) this.act(a);
    }
    // A final card or placement can enter the next phase synchronously.
    if (engine.state.phase !== this.lastTraps.split(':', 1)[0]) this.advance(0);
  }
  private tick(render: boolean) {
    const now = performance.now(),
      dt = Math.max(0, Math.min(PHYSICS.maxFrameDelta, (now - this.last) / 1000));
    this.last = now;
    const { engine, net, controls, scene } = this;
    this.advance(dt);
    const match = engine.state;
    const frame: RenderFrame = {
      phase: match.phase,
      dt,
      roundTime: engine.physics.roundTime,
      balls: engine.physics.getBalls(),
      pucks: engine.physics.getPucks(),
      localPlayerId: this.id,
    };
    if (net.role === 'host' && this.active()) net.sendSnapshot(snapshot(frame, ++this.seq));
    if (!render) return;
    if (net.role === 'guest' && this.active()) this.prediction.apply(frame, net.sampleRemote(now));
    controls.update(dt);
    if (match.phase !== 'LOBBY') {
      this.ui.update({
        match,
        localPlayerId: this.id,
        spectatingId: controls.spectatingId,
        aimPower01: controls.aimPower01,
        canShoot: engine.canShoot(this.id),
        elevation:controls.elevation,
        placeError: controls.placeError,
      });
    }
    scene.render(frame, (uid) => {
      const trap = match.traps.find((t) => t.uid === uid);
      return trap ? trapMotion(trap.trapId, match.phase==='BUILD_PHASE' && trap.trapId==='moving_platform'?0:frame.roundTime) : null;
    });
    controls.afterRender();
    this.feedback.tick(match, frame);
  }
  private background() {
    this.last = performance.now();
    this.worker?.terminate();
    this.worker = undefined;
    if (document.hidden && this.net.role === 'host' && this.engine.state.phase !== 'LOBBY') {
      this.worker = new Worker(new URL('./timer.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = () => {
        if (document.hidden) this.tick(false);
      };
    }
  }
  private draw = () => {
    if (!document.hidden) this.tick(true);
    this.animation = requestAnimationFrame(this.draw);
  };
  dispose() {
    cancelAnimationFrame(this.animation);
    this.abort.abort();
    this.worker?.terminate();
    this.net.leave();
    this.controls.dispose();
    this.engine.physics.dispose();
    this.ui.dispose();
    this.sound.dispose();
    this.scene.dispose();
    this.assets.dispose();
  }
}
