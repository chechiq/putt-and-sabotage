/** Contracts between modules. Frozen for subagents: report `CONTRACT: ...` instead of editing. */
import type { Object3D } from 'three';

// ---------------------------------------------------------------- basics

export interface Vec2 { x: number; z: number }
export interface Vec3 { x: number; y: number; z: number }
export interface Quat { x: number; y: number; z: number; w: number }
/** Integer half-metre coordinates of the footprint centre. */
export interface Cell { cx: number; cz: number }
/** Rotation around +Y in 45 degree steps. */
export type RotStep = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface Rng {
  next(): number;
  range(min: number, max: number): number;
  /** Inclusive on both ends. */
  int(min: number, max: number): number;
  pick<T>(items: readonly T[]): T;
}

export type PlayerId = string;
export type Phase = 'LOBBY' | 'PARTY_BOX' | 'BUILD_PHASE' | 'PLAY_PHASE' | 'SCORE_PHASE' | 'TIEBREAKER' | 'VICTORY';
export type GameMode = 'solo' | 'online';
export type CourseId = 'meadow' | 'islands' | 'bastion' | 'fork' | 'coliseum';
export type HatId = 'none' | 'cap' | 'tophat' | 'crown' | 'propeller' | 'viking' | 'duck' | 'halo';
export type BallPattern = 'solid' | 'stripe' | 'dots' | 'star';
export type BotPersona = 'sniper' | 'troll' | 'chaotic';
export type TauntId = 1 | 2 | 3 | 4;
export type Quality = 'low' | 'medium' | 'high';
export type SurfaceType = 'grass' | 'wood' | 'ice' | 'glue';

// ---------------------------------------------------------------- traps

export type TrapId =
  | 'wood_bridge' | 'wood_wall' | 'moving_platform'
  | 'ramp' | 'boost' | 'ice' | 'glue' | 'bumper' | 'fan' | 'windmill'
  | 'saw' | 'cannon' | 'portal' | 'blackhole' | 'gold_coin' | 'bomb'
  | 'spring_pad' | 'piston' | 'spike_trap';
export type TrapCategory = 'helper' | 'surface' | 'hazard' | 'special';

export type ColliderShape =
  | { kind: 'box'; hx: number; hy: number; hz: number }
  /** Axis along Y unless the module says otherwise (the saw blade stands on edge, axis along local Z). */
  | { kind: 'cylinder'; radius: number; hh: number }
  | { kind: 'ball'; radius: number }
  /** Low edge at local -X, high edge at local +X. */
  | { kind: 'wedge'; length: number; height: number; width: number };

export interface ColliderSpec {
  role: 'solid' | 'sensor' | 'kinematic';
  shape: ColliderShape;
  /** From the footprint centre at surface height. */
  offset: Vec3;
  restitution: number;
  friction: number;
}

export interface TrapSpec {
  id: TrapId;
  name: string;
  hint: string;
  category: TrapCategory;
  footprint: { w: number; d: number };
  /** In 45 degree units: 1 = 45 degrees, 2 = 90 degrees. */
  rotationStep: 1 | 2;
  pivotY: number;
  colliders: ColliderSpec[];
  /** 0 harmless .. 1 lethal; used by the director and bots. */
  hazardWeight: number;
  effectRadius: number;
  /** Base weight in the party box. */
  boxWeight: number;
  lethal: boolean;
}

/** A placed object. Serialisable. */
export interface TrapState {
  uid: string;
  trapId: TrapId;
  ownerId: PlayerId;
  tilt?: Quat;
  floating?: boolean;
  cell: Cell;
  rot: RotStep;
  /** Footprint centre at surface height. */
  position: Vec3;
  /** Portals: an id shared by both halves of the pair, not the uid of the other half. */
  pairUid?: string;
  portalRole?: 'blue' | 'orange';
}

/** Pure function of the trap and roundTime. Consumed by rendering and audio. */
export interface TrapMotion {
  /** Windmill or saw spin angle, fan blade angle. */
  angle: number;
  /** Saw or piston offset along local X, spike height along Y. */
  offset: number;
  /** 0..1 during the telegraph, 0 otherwise. */
  telegraph: number;
}

// ---------------------------------------------------------------- courses

export interface Rect { minX: number; maxX: number; minZ: number; maxZ: number }

export interface SurfaceMesh {
  vertices: Float32Array;
  indices: Uint32Array;
  surface: SurfaceType;
  /** Nominal level height. */
  y: number;
}

export interface WallSegment {
  from: Vec2;
  to: Vec2;
  /** Height of the wall base. */
  y: number;
  height: number;
  thickness: number;
}

export type WaypointTag = 'tee' | 'cup' | 'choke' | 'edge' | 'gap' | 'slope';
export interface Waypoint { id: string; x: number; z: number; tags: WaypointTag[]; next: string[] }

export interface CourseDefinition {
  id: CourseId;
  /** Russian display name. */
  name: string;
  description: string;
  bounds: Rect;
  /** Surface points; y is the surface height. */
  tee: Vec3;
  teeYaw: number;
  cup: Vec3;
  /** One trimesh per level, slopes and the cup well included. Shared by physics and rendering. */
  surfaceMeshes: SurfaceMesh[];
  walls: WallSegment[];
  /** Exact open lips for layouts whose boundaries do not follow the metre grid. */
  exposedEdges?: { a: Vec2; b: Vec2 }[];
  noBuildZones: Rect[];
  waypoints: Waypoint[];
  /** null means void. The cup opening returns the surrounding surface height. */
  getSurfaceHeightAt(x: number, z: number): number | null;
  getBaseSurfaceAt(x: number, z: number): SurfaceType | null;
}

// ---------------------------------------------------------------- physics

export type DeathCause = 'void' | 'saw' | 'blackhole' | 'spike_trap';
export type BallMode = 'active' | 'dead' | 'finished';

export interface BallState {
  playerId: PlayerId;
  /** Changes only across discontinuities in this round (portal, respawn). */
  teleportSeq: number;
  position: Vec3;
  velocity: Vec3;
  rotation: Quat;
  mode: BallMode;
  grounded: boolean;
  asleep: boolean;
  canShoot: boolean;
  hopAvailable: boolean;
  hasCoin: boolean;
  surface: SurfaceType | null;
  /** Most recent stable position on a safe deck. */
  lastSafePosition: Vec3;
}

export interface PuckState { id: number; position: Vec3; velocity: Vec3; ownerId: PlayerId }

export interface AimPreview {
  bounces?: Vec3[];
  points: Vec3[];
  estimatedStop: Vec3;
  hitsHazard: boolean;
  endsInVoid: boolean;
}

/** Live-tunable values for the Gate 1 debug sliders. */
export interface PhysicsTuning {
  maxShotSpeed: number;
  linearDamping: number;
  angularDamping: number;
  rollingResistance: number;
}

/** `time` is roundTime. Attribution (3.5 s window) belongs to the rules, physics only reports contacts. */
export type PhysicsEvent =
  | { type: 'stroke'; time: number; playerId: PlayerId; speed: number; position: Vec3; lastSafePosition?: Vec3 }
  | { type: 'hop'; time: number; playerId: PlayerId; position: Vec3 }
  | { type: 'wall_hit'; time: number; playerId: PlayerId; speed: number; position: Vec3 }
  | { type: 'land'; time: number; playerId: PlayerId; speed: number; position: Vec3 }
  /** `byPlayerId` is the ball that was faster along the contact normal; `playerId` is the one it hit. */
  | { type: 'ball_bumped'; time: number; playerId: PlayerId; byPlayerId: PlayerId; speed: number; position: Vec3 }
  /** Bumper, fan, windmill, saw, puck, black hole, boost. A lethal touch is emitted right before `ball_died`. */
  | { type: 'trap_touched'; time: number; playerId: PlayerId; trapUid: string; trapId: TrapId; ownerId: PlayerId; position: Vec3 }
  | { type: 'portal_used'; time: number; playerId: PlayerId; fromUid: string; toUid: string; from: Vec3; to: Vec3 }
  | { type: 'cannon_fired'; time: number; trapUid: string; position: Vec3 }
  | { type: 'coin_taken'; time: number; playerId: PlayerId; trapUid: string; position: Vec3 }
  | { type: 'coin_returned'; time: number; playerId: PlayerId; trapUid: string }
  | { type: 'near_miss'; time: number; playerId: PlayerId; cause: 'saw' | 'puck' | 'blackhole' | 'spike_trap'; position: Vec3 }
  /** `manual` = the player pressed R. */
  | { type: 'ball_died'; time: number; playerId: PlayerId; cause: DeathCause | 'manual'; position: Vec3 }
  | { type: 'ball_respawned'; time: number; playerId: PlayerId; position: Vec3 }
  | { type: 'ball_stopped'; time: number; playerId: PlayerId; position: Vec3; lastSafePosition?: Vec3 }
  | { type: 'goal'; time: number; playerId: PlayerId; hasCoin: boolean; position: Vec3 };

export interface BallCorrection { position: Vec3; velocity: Vec3; teleportSeq?: number }

export interface IPhysicsWorld {
  readonly roundTime: number;
  loadCourse(course: CourseDefinition): void;
  readonly course: CourseDefinition | null;
  /** Replaces the whole set of placed objects. */
  setTraps(traps: readonly TrapState[]): void;
  /** roundTime = 0, pucks and coins reset, balls removed. */
  resetRound(): void;
  /** `position` is the ball centre, not the surface point. Spawns at the tee when it is not given. Balls ignore each other per the ghost rule. */
  addBall(playerId: PlayerId, position?: Vec3): void;
  removeBall(playerId: PlayerId): void;
  /** Accumulator step; frameDelta is clamped to maxFrameDelta. Returns the events of all steps taken. */
  update(frameDelta: number): PhysicsEvent[];
  /** Exactly one 1/60 step, for tests, bots and the hidden-tab host. */
  stepFixed(): PhysicsEvent[];
  canShoot(playerId: PlayerId): boolean;
  /** `speed` in m/s, clamped to the shot range. Direction need not be normalised. False when not allowed. */
  shoot(playerId: PlayerId, dir: Vec2, speed: number): boolean;
  hop(playerId: PlayerId): boolean;
  setHopEnabled(enabled: boolean): void;
  setBallCollisions(enabled: boolean): void;
  setTurbo(enabled: boolean): void;
  /** Manual respawn: emits ball_died with cause manual, then respawns after the usual delay. */
  requestRespawn(playerId: PlayerId): boolean;
  /** Interpolated by the accumulator remainder. */
  getBall(playerId: PlayerId): BallState | null;
  getBalls(): BallState[];
  getPucks(): PuckState[];
  getTrapMotion(uid: string): TrapMotion | null;
  /** Course plus placed ice and glue. */
  getSurfaceTypeAt(x: number, z: number): SurfaceType | null;
  getSurfaceHeightAt(x: number, z: number): number | null;
  /** `power` is the shot speed in m/s. `origin` is the ball centre. Must not change the simulation. */
  raycastAimPreview(origin: Vec3, dir: Vec2, power: number, maxBounces: number): AimPreview;
  /** Network: hard state write (guests, bot takeover). */
  setBallState(playerId: PlayerId, state: BallCorrection): void;
  setRoundTime(time: number): void;
  getTuning(): PhysicsTuning;
  setTuning(patch: Partial<PhysicsTuning>): void;
  /** Frees the Rapier world. Safe to call twice. */
  dispose(): void;
}

// ---------------------------------------------------------------- match rules

export interface PlayerProfile {
  tauntPreset?: 'classic' | 'modest';
  customTaunt?: string;
  id: PlayerId;
  name: string;
  color: string;
  pattern: BallPattern;
  hatId: HatId;
  bot: BotPersona | null;
}

export interface PlayerState extends PlayerProfile {
  lastNearMiss?: number;
  connected: boolean;
  score: number;
  strokes: number;
  finished: boolean;
  /** Order of finishing within the round, 0 = first. */
  finishOrder: number | null;
  finishTime: number | null;
  /** Out of strokes and stopped, or out of time. */
  retired: boolean;
  hopAvailable: boolean;
  hasCoin: boolean;
  isComebackEligible: boolean;
  lastSafePosition: Vec3 | null;
  lastTrapId?: TrapId;
  lastTrapOwnerId: PlayerId | null;
  lastTrapTime: number;
  lastBumpedByPlayerId: PlayerId | null;
  lastBumpedTime: number;
  nearMisses: number;
  /** Party box pick of this round. */
  card: PartyCard | null;
  /** Placed, detonated or lost. */
  buildDone: boolean;
  stats: MatchStats;
}

/** Whole-match counters behind the podium awards. */
export interface MatchStats {
  goals: number;
  strokes: number;
  holesInOne: number;
  trapKills: number;
  ramKills: number;
  nearMisses: number;
  deaths: number;
}

export interface PartyCard { uid: string; trapId: TrapId; superBomb: boolean; takenBy: PlayerId | null }

export type ScoreReason =
  | 'only' | 'goal' | 'holeInOne' | 'comeback' | 'coin' | 'first' | 'sniper' | 'trapKill' | 'ramKill' | 'nearMiss';
export interface ScoreSegment { reason: ScoreReason; points: number }
export type RoundOutcome = 'too_easy' | 'impassable' | 'partial';
export interface RoundResult {
  round: number;
  outcome: RoundOutcome;
  /** Only what was actually paid. */
  segments: Record<PlayerId, ScoreSegment[]>;
}

export interface MatchConfig {
  mode: GameMode;
  courseId: CourseId;
  targetScore: number;
  hopEnabled: boolean;
  botCount: number;
  difficulty: 'chill' | 'normal' | 'hard';
  turns: boolean;
  doubleStart: boolean;
  collisions: boolean;
  turbo: boolean;
  seed: number;
}

export type AwardId = 'sniper' | 'saboteur' | 'rammer' | 'lucky';

/** The whole replicated state of a match. Plain JSON. */
export interface MatchState {
  phase: Phase;
  config: MatchConfig;
  round: number;
  /** Seconds left in the phase. null outside timed phases. */
  timeLeft: number | null;
  hurry: boolean;
  turnId: PlayerId | null;
  resolvingShot: boolean;
  players: PlayerState[];
  cards: PartyCard[];
  traps: TrapState[];
  impassableStreak: number;
  tooEasyStreak: number;
  lastResult: RoundResult | null;
  tiebreakerIds: PlayerId[];
  /** Best first; filled in VICTORY. */
  ranking: PlayerId[];
  awards: Partial<Record<AwardId, PlayerId>>;
}

export interface PlaceRequest { playerId: PlayerId; cell: Cell; rot: RotStep; trapId?: TrapId; y?: number; portalRole?: 'blue'|'orange' }
export type PlaceError =
  | 'wrong_card' | 'portal_step' | 'wrong_phase' | 'no_item' | 'void' | 'occupied' | 'tee' | 'cup' | 'no_build_zone' | 'uneven' | 'bad_rotation' | 'bad_target';
export type PlaceResult = { ok: true; needsSecond: boolean } | { ok: false; error: PlaceError };

export type GameEvent =
  | { type: 'phase_changed'; phase: Phase; round: number }
  | { type: 'card_taken'; playerId: PlayerId; card: PartyCard }
  | { type: 'trap_placed'; trap: TrapState }
  | { type: 'traps_destroyed'; playerId: PlayerId; uids: string[]; center: Vec3; superBomb: boolean }
  | { type: 'item_lost'; playerId: PlayerId; trapId: TrapId }
  | { type: 'hurry' }
  | { type: 'player_finished'; playerId: PlayerId; strokes: number; holeInOne: boolean }
  | { type: 'kill_credit'; trapId?:TrapId; playerId: PlayerId; victimId: PlayerId; kind: 'trapKill' | 'ramKill' }
  | { type: 'near_miss_credit'; playerId: PlayerId }
  | { type: 'round_scored'; result: RoundResult }
  | { type: 'match_over'; ranking: PlayerId[] };

/** Pure rules, no rendering and no physics. The engine feeds it physics events and time. */
export interface IGameStateMachine {
  readonly state: MatchState;
  startMatch(config: MatchConfig, players: readonly PlayerProfile[], course: CourseDefinition): void;
  /** Clean course, same players. */
  rematch(seed: number, keepTraps?: boolean): void;
  toLobby(): void;
  /** dt is simulation time. */
  tick(dt: number): void;
  pickCard(playerId: PlayerId, cardUid: string): boolean;
  /** Portal: the first call returns needsSecond, the second one completes the pair. */
  validatePlacement(req: PlaceRequest): PlaceResult;
  placeTrap(req: PlaceRequest): PlaceResult;
  /** Bomb: destroys every player trap whose centre is within the radius of the clicked trap. */
  detonate(playerId: PlayerId, trapUid: string): PlaceResult;
  /** May this player take a stroke now (phase and stroke limit)? Ball readiness is checked by physics. */
  mayShoot(playerId: PlayerId): boolean;
  handlePhysicsEvent(event: PhysicsEvent): void;
  /** Tiebreaker timeout needs ball positions: distance to the cup per player. */
  setCupDistances(distances: Record<PlayerId, number>): void;
  replaceWithBot(playerId: PlayerId, persona: BotPersona): void;
  /** Guests overwrite their copy with the host's. */
  loadState(state: MatchState): void;
  drainEvents(): GameEvent[];
}

// ---------------------------------------------------------------- rendering

/** Everything the scene needs for one frame. */
export interface RenderFrame {
  phase: Phase;
  dt: number;
  roundTime: number;
  balls: BallState[];
  pucks: PuckState[];
  localPlayerId: PlayerId | null;
}

export interface GhostView {
  tilt?: Quat;
  y?: number;
  elevation?: number;
  floating?: boolean;
  playerId: PlayerId;
  trapId: TrapId;
  cell: Cell;
  rot: RotStep;
  color: string;
  /** null for other players' ghosts: only a colour, no verdict. */
  valid: boolean | null;
  /** Portals only: which half is being placed. */
  portalRole?: 'blue' | 'orange';
}

export interface AimView { origin: Vec3; dir: Vec2; power01: number; preview: AimPreview }

export interface TrapModel {
  root: Object3D;
  update(motion: TrapMotion, time: number): void;
  /** Bumper squash, cannon recoil, boost flash. */
  pulse(): void;
  dispose(): void;
}
export interface BallModel {
  root: Object3D;
  /** Rotates with the ball. */
  body: Object3D;
  /** Stays upright; tilts by inertia. */
  hat: Object3D;
  dispose(): void;
}
export interface CourseModel {
  root: Object3D;
  /** Idle motion of the scenery. */
  update(time: number): void;
  /** Frees what belongs to this course only. */
  dispose(): void;
}

/**
 * Shared geometry and materials belong to the factory and are freed by its dispose(). Nobody else mutates or
 * disposes them: a tinted or transparent copy (ghosts, highlights) needs cloned materials.
 */
export interface IAssetFactory {
  /** Local +X is forward, the origin is the footprint centre at surface height. The scene sets position and yaw. */
  createTrap(trapId: TrapId, ownerColor: string, portalRole?: 'blue' | 'orange'): TrapModel;
  createBall(profile: Pick<PlayerProfile, 'color' | 'pattern' | 'hatId'>): BallModel;
  createPuck(): Object3D;
  /** Surfaces, cup well, walls, underbelly, scenery. No flag, no sky. */
  createCourse(course: CourseDefinition): CourseModel;
  createFlag(color: string): Object3D;
  createSky(): Object3D;
  /** Small PNG data URL for cards. */
  createTrapIcon(trapId: TrapId, superBomb: boolean): string;
  /** Small PNG data URL of the ball in its hat, for the lobby, HUD and podium. */
  createBallIcon(profile: Pick<PlayerProfile, 'color' | 'pattern' | 'hatId'>): string;
  dispose(): void;
}

export type CameraMode = 'score' | 'play' | 'build' | 'spectator' | 'overhead' | 'tiebreaker' | 'victory' | 'lobby' | 'party';

export type VfxEvent =
  | { type: 'goal'; position: Vec3; color: string }
  | { type: 'death'; position: Vec3; color: string; cause: DeathCause | 'manual' }
  | { type: 'hop'; position: Vec3 }
  | { type: 'impact'; position: Vec3; strength: number }
  | { type: 'portal'; from: Vec3; to: Vec3 }
  | { type: 'explosion'; position: Vec3; superBomb: boolean }
  | { type: 'coin'; position: Vec3 }
  | { type: 'trap_pulse'; trapUid: string }
  | { type: 'confetti'; position: Vec3 }
  | { type: 'callout'; position: Vec3; text: string; color: string }
  | { type: 'taunt'; playerId: PlayerId; tauntId: TauntId };

export interface ISceneManager {
  init(container: HTMLElement, assets: IAssetFactory): void;
  loadCourse(course: CourseDefinition): void;
  setPlayers(players: readonly PlayerProfile[]): void;
  setTraps(traps: readonly TrapState[]): void;
  setGhosts(ghosts: readonly GhostView[]): void;
  /** Traps a bomb click would destroy. */
  highlightTraps(uids: readonly string[]): void;
  /** Noisy zones pulse red while the player builds. */
  showBuildZones(visible: boolean): void;
  setAim(aim: AimView | null): void;
  /** Best first, up to three stand on the podium. null removes it. */
  setPodium(ranking: readonly PlayerProfile[] | null): void;
  setCameraMode(mode: CameraMode, targetId?: PlayerId | null): void;
  /** Horizontal unit direction the camera looks at. */
  getCameraForward(): Vec2;
  getCameraPose(): { position: Vec3; forward: Vec3; right: Vec3 };
  orbit(dxPx: number, dyPx: number): void;
  zoom(delta: number): void;
  pan(right: number, forward: number): void;
  /** Point on the course surface under the cursor, client coordinates. */
  pickSurface(clientX: number, clientY: number): Vec3 | null;
  pickTrap(clientX: number, clientY: number): string | null;
  playVfx(event: VfxEvent): void;
  setQuality(quality: Quality): void;
  /** Reads getTrapMotion from the callback so motion stays a function of roundTime. */
  render(frame: RenderFrame, getTrapMotion: (uid: string) => TrapMotion | null): void;
  getStats(): { drawCalls: number; geometries: number; textures: number };
  dispose(): void;
}

// ---------------------------------------------------------------- audio

export type SoundId =
  | 'stroke' | 'hop' | 'wall' | 'clack' | 'land' | 'cup' | 'fanfare' | 'death' | 'respawn'
  | 'ramp' | 'boost' | 'ice' | 'glue' | 'bumper' | 'fan' | 'windmill' | 'saw' | 'cannon' | 'cannon_telegraph'
  | 'portal' | 'blackhole' | 'coin' | 'bomb' | 'place' | 'rotate' | 'near_miss'
  | 'spring_pad' | 'piston' | 'spike_trap'
  | 'taunt1' | 'taunt2' | 'taunt3' | 'taunt4'
  | 'ui_click' | 'ui_hover' | 'ui_error' | 'countdown' | 'score_tick' | 'trombone' | 'victory';

export interface ISoundEngine {
  /** Call from a user gesture. */
  unlock(): Promise<void>;
  play(id: SoundId, options?: { position?: Vec3; intensity?: number }): void;
  /** Continuous rolling sound of the local ball. */
  setRolling(surface: SurfaceType | null, speed: number, position: Vec3): void;
  setListener(position: Vec3, right: Vec3, forward: Vec3): void;
  setHurry(active: boolean, secondsLeft?: number): void;
  setAmbience(active: boolean): void;
  setVolumes(master: number, music: number, effects: number): void;
  dispose(): void;
}

// ---------------------------------------------------------------- bots

export type PlayerAction =
  | { type: 'pick'; playerId: PlayerId; cardUid: string }
  | { type: 'ghost'; elevation?: number; playerId: PlayerId; trapId: TrapId; cell: Cell; rot: RotStep }
  | ({ type: 'place' } & PlaceRequest)
  | { type: 'detonate'; playerId: PlayerId; trapUid: string }
  | { type: 'shoot'; playerId: PlayerId; dir: Vec2; speed: number }
  | { type: 'hop'; playerId: PlayerId }
  | { type: 'respawn'; playerId: PlayerId }
  | { type: 'taunt'; playerId: PlayerId; tauntId: TauntId };

export interface BotContext {
  match: MatchState;
  course: CourseDefinition;
  physics: IPhysicsWorld;
  validatePlacement(req: PlaceRequest): PlaceResult;
}

export interface IBotController {
  readonly playerId: PlayerId;
  readonly persona: BotPersona;
  /** Actions to run this frame. Heavy aiming is spread over calls. */
  update(dt: number, ctx: BotContext): PlayerAction[];
  reset(): void;
}

// ---------------------------------------------------------------- network

export interface BallSnapshot { teleportSeq:number; id: PlayerId; p: [number, number, number]; v: [number, number, number]; m: BallMode; c: boolean }
export interface PuckSnapshot { id: number; p: [number, number, number]; v: [number, number, number]; o: PlayerId }
export interface Snapshot { type: 'snapshot'; seq: number; roundTime: number; balls: BallSnapshot[]; pucks: PuckSnapshot[] }

export type GuestPacket =
  | { type: 'hello'; profile: PlayerProfile }
  | { type: 'profile'; profile: PlayerProfile }
  | { type: 'action'; action: PlayerAction };
export type HostPacket =
  | { type: 'PLACE_REJECTED'; reason: PlaceError }
  | { type: 'welcome'; playerId: PlayerId; config: MatchConfig; players: PlayerProfile[] }
  | { type: 'rejected'; reason: 'full' | 'in_match' }
  | { type: 'lobby'; config: MatchConfig; players: PlayerProfile[] }
  | { type: 'match'; state: MatchState }
  | { type: 'events'; game: GameEvent[]; physics: PhysicsEvent[] }
  | { type: 'ghost'; ghost: GhostView }
  | { type: 'taunt'; playerId: PlayerId; tauntId: TauntId }
  | { type: 'bye' };
export type NetPacket = GuestPacket | HostPacket | Snapshot;

export type NetError = 'timeout' | 'not_found' | 'full' | 'in_match' | 'signalling' | 'unsupported' | 'host_left';
export interface NetSettings {
  turnUrl: string; turnUser: string; turnPassword: string;
  peerHost: string; peerPort: number; peerPath: string; peerSecure: boolean;
}

export interface NetHandlers {
  onAction(action: PlayerAction): void;
  onHostPacket(packet: HostPacket): void;
  onSnapshot(snapshot: Snapshot): void;
  onGuestJoined(profile: PlayerProfile): void;
  onGuestLeft(playerId: PlayerId): void;
  onError(error: NetError, message: string): void;
}

export interface INetworkManager {
  readonly role: 'offline' | 'host' | 'guest';
  readonly roomCode: string | null;
  readonly localPlayerId: PlayerId | null;
  createRoom(profile: PlayerProfile, settings: NetSettings, handlers: NetHandlers): Promise<string>;
  joinRoom(code: string, profile: PlayerProfile, settings: NetSettings, handlers: NetHandlers): Promise<void>;
  /** Host: reliable broadcast. */
  broadcast(packet: HostPacket): void;
  /** Host: unreliable broadcast, rate-limited inside. */
  sendSnapshot(snapshot: Snapshot): void;
  /** Guest to host. */
  sendAction(action: PlayerAction): void;
  /** Guest: other balls and pucks interpolated at now - 70 ms. */
  sampleRemote(now: number): Snapshot | null;
  leave(): void;
}

// ---------------------------------------------------------------- UI

export interface Settings {
  profile: Omit<PlayerProfile, 'id' | 'bot'>;
  config: Omit<MatchConfig, 'mode' | 'seed'>;
  quality: Quality;
  volumeMaster: number;
  volumeMusic: number;
  volumeEffects: number;
  net: NetSettings;
}

export type UIIntent =
  | { type: 'start_solo' }
  | { type: 'create_room' }
  | { type: 'join_room'; code: string }
  | { type: 'start_online' }
  | { type: 'leave' }
  | { type: 'settings_changed'; settings: Settings }
  | { type: 'pick_card'; cardUid: string }
  | { type: 'taunt'; tauntId: TauntId }
  | { type: 'spectate'; step: 1 | -1 }
  | { type: 'rematch'; keepTraps?: boolean }
  | { type: 'to_lobby' };

export interface UIView {
  elevation?: number;
  match: MatchState;
  localPlayerId: PlayerId | null;
  spectatingId: PlayerId | null;
  aimPower01: number | null;
  canShoot: boolean;
  placeError: PlaceError | null;
}
export interface LobbyView { roomCode: string | null; isHost: boolean; players: PlayerProfile[]; connecting: boolean }

/** PNG data URLs, cached by the asset factory. */
export interface UIIcons {
  trap(trapId: TrapId, superBomb: boolean): string;
  ball(profile: Pick<PlayerProfile, 'color' | 'pattern' | 'hatId'>): string;
}

export interface IUIManager {
  /** The engine stores the settings; the UI only reports changes through `settings_changed`. */
  init(container: HTMLElement, settings: Settings, icons: UIIcons): void;
  onIntent(handler: (intent: UIIntent) => void): void;
  /** Shown until the first update() with a phase other than LOBBY. */
  showLobby(view: LobbyView): void;
  update(view: UIView): void;
  handleGameEvent(event: GameEvent, match: MatchState): void;
  showBanner(text: string, color?: string, seconds?: number): void;
  showError(message: string): void;
  dispose(): void;
}
