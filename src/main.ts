import { BUILD_INPUT, COURSE_IDS, SHOT, TRAP_SPECS } from './constants';
import { COURSES } from './core/CourseDefinitions';
import { GameEngine, SANDBOX_PLAYER } from './core/GameEngine';
import { cellFromPoint, clamp, footprintCenter, nextRotation } from './core/shared';
import { DebugPanel, type Tool } from './debug/DebugPanel';
import { SandboxView } from './debug/SandboxView';
import { PhysicsWorld } from './physics/PhysicsWorld';
import type { PhysicsEvent, PlaceError, RotStep } from './types';

const ERRORS: Record<PlaceError, string> = {
  wrong_phase: 'Сейчас нельзя', no_item: 'Нечего ставить', void: 'Тут пустота', occupied: 'Занято', tee: 'Слишком близко к старту',
  cup: 'Слишком близко к лунке', no_build_zone: 'На склоне нельзя', uneven: 'Неровно', bad_rotation: 'Так не повернуть',
  not_your_turn: 'Не твой ход', bad_target: 'Сюда нельзя',
};

async function start(): Promise<void> {
  const app = document.getElementById('app')!;
  const physics = await PhysicsWorld.create();
  const engine = new GameEngine(physics, COURSES.meadow);
  const view = new SandboxView(app);
  view.loadCourse(engine.course);

  let tool: Tool = null;
  let rot: RotStep = 0;
  let pointer = { x: 0, y: 0 };
  let drag: { x: number; y: number } | null = null;
  let orbit: { startX: number; startY: number; time: number; moved: boolean } | null = null;
  let last = '';

  const panel = new DebugPanel(app, COURSE_IDS.map((id) => COURSES[id]), physics.getTuning(), {
    onCourse: (id) => { engine.loadCourse(COURSES[id]); view.loadCourse(engine.course); view.setTraps([]); },
    onTool: (t) => { tool = t; rot = 0; drag = null; },
    onTuning: (patch) => physics.setTuning(patch),
    onRestart: () => engine.restart(),
    onClear: () => { engine.clearTraps(); view.setTraps([]); },
    onDummy: () => { if (!engine.addDummy()) panel.flash('Рядом нет места'); },
    onHop: (enabled) => physics.setHopEnabled(enabled),
  });

  const aim = (): { dir: { x: number; z: number }; power01: number; speed: number } | null => {
    if (!drag) return null;
    const dx = pointer.x - drag.x;
    const dy = pointer.y - drag.y;
    const length = Math.hypot(dx, dy);
    if (length < SHOT.dragCancelPx) return null;
    const { forward, right } = view.axes();
    const power01 = clamp((length - SHOT.dragCancelPx) / (SHOT.dragFullPowerPx - SHOT.dragCancelPx), 0, 1);
    return {
      dir: { x: (forward.x * dy - right.x * dx) / length, z: (forward.z * dy - right.z * dx) / length },
      power01,
      speed: SHOT.minSpeed + (physics.getTuning().maxShotSpeed - SHOT.minSpeed) * power01,
    };
  };

  const useTool = (t: NonNullable<Tool>): void => {
    const p = view.pick(pointer.x, pointer.y);
    if (!p) return;
    if (t.trapId === 'bomb') panel.flash(`Снесено: ${engine.detonate(p, t.superBomb)}`);
    else {
      const error = engine.place(t.trapId, cellFromPoint(t.trapId, p, rot), rot);
      if (error) { panel.flash(ERRORS[error]); return; }
    }
    view.setTraps(engine.traps);
  };

  const canvas = view.renderer.domElement;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    pointer = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
    if (e.button === 0) {
      if (tool) useTool(tool);
      else drag = { ...pointer };
    } else if (e.button === 2) {
      if (drag) drag = null;
      else orbit = { startX: e.clientX, startY: e.clientY, time: performance.now(), moved: false };
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (orbit) {
      if (Math.hypot(e.clientX - orbit.startX, e.clientY - orbit.startY) > BUILD_INPUT.rotateClickPx) orbit.moved = true;
      view.orbit(e.clientX - pointer.x, e.clientY - pointer.y);
    }
    pointer = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener('pointerup', (e) => {
    pointer = { x: e.clientX, y: e.clientY };
    if (e.button === 0 && drag) {
      const a = aim();
      drag = null;
      if (a && !engine.shoot(a.dir, a.speed)) panel.flash('Мяч ещё катится');
    } else if (e.button === 2 && orbit) {
      if (tool && !orbit.moved && performance.now() - orbit.time < BUILD_INPUT.rotateClickMs) rot = nextRotation(tool.trapId, rot);
      orbit = null;
    }
  });
  canvas.addEventListener('pointercancel', () => { drag = null; orbit = null; });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); view.zoom(e.deltaY); }, { passive: false });
  addEventListener('keydown', (e) => {
    if (e.code === 'Tab' || e.code === 'Space') e.preventDefault();
    if (e.repeat) return;
    if (e.code === 'Space' || e.code === 'KeyF') physics.hop(SANDBOX_PLAYER);
    else if (e.code === 'Tab') view.overhead = !view.overhead;
    else if (e.code === 'KeyR') {
      if (tool) rot = nextRotation(tool.trapId, rot);
      else physics.requestRespawn(SANDBOX_PLAYER);
    } else if (e.code === 'Escape') {
      drag = null;
      tool = null;
      panel.setTool(null);
    }
  });

  const onEvent = (e: PhysicsEvent): void => {
    if (e.type !== 'wall_hit' && e.type !== 'land') last = e.type;
    if (!('playerId' in e) || e.playerId !== SANDBOX_PLAYER) return;
    if (e.type === 'goal') panel.flash(engine.strokes === 1 ? 'ХОУЛ-ИН-ВАН!' : `ГОЛ! Ударов: ${engine.strokes}`, 3);
    else if (e.type === 'near_miss') panel.flash('В МИЛЛИМЕТРЕ!');
    else if (e.type === 'coin_taken') panel.flash('Монета у тебя!');
    else if (e.type === 'ball_died' && e.cause !== 'manual') panel.flash({ void: 'Упал!', saw: 'Распилило!', blackhole: 'Засосало!' }[e.cause]);
  };

  if (import.meta.env.DEV) Object.assign(window, { game: { engine, physics, view } });

  let previous = performance.now();
  let fps = 60;
  const frame = (now: number): void => {
    requestAnimationFrame(frame);
    const dt = Math.min((now - previous) / 1000, 0.1);
    previous = now;
    if (dt > 0) fps += (1 / dt - fps) * 0.05;
    for (const e of engine.update(dt)) onEvent(e);

    const ball = physics.getBall(SANDBOX_PLAYER);
    const a = aim();
    view.setAim(a && ball && ball.mode === 'active' ? physics.raycastAimPreview(ball.position, a.dir, a.speed, SHOT.previewBounces) : null, a?.power01);
    const p = tool && tool.trapId !== 'bomb' ? view.pick(pointer.x, pointer.y) : null;
    if (tool && p) {
      const cell = cellFromPoint(tool.trapId, p, rot);
      const c = footprintCenter(tool.trapId, cell, rot);
      view.setGhost({ trapId: tool.trapId, cell, rot, y: engine.course.getSurfaceHeightAt(c.x, c.z) ?? p.y, valid: engine.checkPlacement(tool.trapId, cell, rot) === null });
    } else view.setGhost(null);
    view.render(dt, SANDBOX_PLAYER, physics.getBalls(), physics.getPucks(), (uid) => physics.getTrapMotion(uid));

    const speed = ball ? Math.hypot(ball.velocity.x, ball.velocity.y, ball.velocity.z) : 0;
    panel.setHud([
      `Ударов: ${engine.strokes}`,
      `Скорость: ${speed.toFixed(1)} м/с`,
      a ? `Сила: ${Math.round(a.power01 * 100)}% (${a.speed.toFixed(1)} м/с)` : `Удар: ${ball?.canShoot && !engine.finished ? 'можно' : 'ждём'}`,
      `Прыжок: ${ball?.hopAvailable ? 'есть' : 'нет'}`,
      tool ? `В руках: ${TRAP_SPECS[tool.trapId].name}, ${rot * 45}°` : `Ловушек: ${engine.traps.length}`,
      `Событие: ${last || '-'}`,
      `FPS: ${Math.round(fps)}`,
    ].join('\n'));
  };
  requestAnimationFrame(frame);
}

start().catch((error: unknown) => {
  console.error(error);
  document.body.textContent = 'Не удалось запустить игру. Обнови страницу или попробуй другой браузер.';
});
