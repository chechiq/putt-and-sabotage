/** Gate 1 debug panel. Everything carries .ui-interactive so clicks never reach the canvas. */
import { SUPER_BOMB_NAME, TRAP_IDS, TRAP_SPECS } from '../constants';
import type { CourseDefinition, CourseId, PhysicsTuning, TrapId } from '../types';

export type Tool = { trapId: TrapId; superBomb: boolean } | null;

export interface PanelHandlers {
  onCourse(id: CourseId): void;
  onTool(tool: Tool): void;
  onTuning(patch: Partial<PhysicsTuning>): void;
  onRestart(): void;
  onClear(): void;
  onDummy(): void;
  onHop(enabled: boolean): void;
}

const CSS = `
#app{position:relative;font:14px/1.35 system-ui,sans-serif;color:#f4f6fb}
#app canvas{display:block;touch-action:none}
.panel{position:absolute;top:10px;left:10px;width:270px;max-height:calc(100vh - 20px);box-sizing:border-box;overflow:auto;padding:12px;background:#1d2433ee;border-radius:12px;user-select:none}
.panel h1{font-size:15px;margin:0 0 8px}.panel h2{font-size:13px;margin:12px 0 6px;color:#ffd76a}
.panel button,.panel select{font:inherit;color:inherit;background:#33405c;border:0;border-radius:7px;padding:6px 8px;cursor:pointer}
.panel button:hover{background:#445479}.panel button.on{background:#ff7a3d}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:5px}.panel select{width:100%}
.panel label{display:block;margin:6px 0}.panel input[type=range]{width:100%}
.panel output{float:right;font-variant-numeric:tabular-nums}
.values{font:12px ui-monospace,monospace;background:#111726;padding:6px;border-radius:6px;user-select:text;white-space:pre-wrap}
.hud{position:absolute;right:10px;top:10px;padding:10px 12px;background:#1d2433cc;border-radius:12px;white-space:pre;font-variant-numeric:tabular-nums;pointer-events:none}
.msg{position:absolute;left:50%;top:14%;transform:translateX(-50%);font-size:40px;font-weight:800;text-shadow:0 3px 0 #0007;pointer-events:none}
`;

const SLIDERS: { key: keyof PhysicsTuning; label: string; min: number; max: number; step: number }[] = [
  { key: 'maxShotSpeed', label: 'Сила удара, м/с', min: 6, max: 22, step: 0.5 },
  { key: 'linearDamping', label: 'Затухание', min: 0, max: 2, step: 0.02 },
  { key: 'angularDamping', label: 'Затухание вращения', min: 0, max: 2, step: 0.05 },
  { key: 'rollingResistance', label: 'Сопротивление качению, м/с²', min: 0, max: 4, step: 0.05 },
];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.textContent = text;
  if (className) e.className = className;
  return e;
}

export class DebugPanel {
  private readonly hud = el('div', '', 'hud');
  private readonly msg = el('div', '', 'msg');
  private readonly toolButtons: { tool: Tool; button: HTMLButtonElement }[] = [];
  private msgUntil = 0;

  constructor(container: HTMLElement, courses: CourseDefinition[], tuning: PhysicsTuning, handlers: PanelHandlers) {
    container.append(el('style', CSS));
    const panel = el('div', '', 'panel ui-interactive');
    panel.append(el('h1', 'PUTT & SABOTAGE: песочница'));

    const select = el('select');
    for (const c of courses) select.append(new Option(c.name, c.id));
    select.onchange = () => { handlers.onCourse(select.value as CourseId); select.blur(); };
    panel.append(select);

    const actions = el('div', '', 'grid');
    actions.style.marginTop = '6px';
    actions.append(
      this.button('На старт', handlers.onRestart),
      this.button('Убрать ловушки', handlers.onClear),
      this.button('Мяч-болванчик', handlers.onDummy),
    );
    const hopLabel = el('label', '');
    const hop = el('input');
    hop.type = 'checkbox';
    hop.checked = true;
    hop.onchange = () => { handlers.onHop(hop.checked); hop.blur(); };
    hopLabel.append(hop, ' Прыжок (Hop)');
    actions.append(hopLabel);
    panel.append(actions, el('h2', 'Ощущение мяча'));

    const defaults = { ...tuning };
    const current = { ...tuning };
    const values = el('div', '', 'values');
    const showValues = (): void => { values.textContent = SLIDERS.map((s) => `${s.key} = ${current[s.key]}`).join('\n'); };
    const inputs = SLIDERS.map((s) => {
      const label = el('label', s.label);
      const out = el('output', String(current[s.key]));
      const input = el('input');
      Object.assign(input, { type: 'range', min: String(s.min), max: String(s.max), step: String(s.step) });
      input.value = String(current[s.key]);
      const apply = (v: number): void => {
        current[s.key] = v;
        out.textContent = String(v);
        handlers.onTuning({ [s.key]: v });
        showValues();
      };
      input.oninput = () => apply(Number(input.value));
      input.onchange = () => input.blur();
      label.append(out, input);
      panel.append(label);
      return { key: s.key, input, apply };
    });
    showValues();
    panel.append(values, this.button('Вернуть значения из спеки', () => {
      for (const i of inputs) { i.input.value = String(defaults[i.key]); i.apply(defaults[i.key]); }
    }), el('h2', 'Ловушки'));

    const tools = el('div', '', 'grid');
    const addTool = (tool: NonNullable<Tool>, name: string): void => {
      const button = this.button(name, () => {
        const active = button.classList.contains('on');
        this.setTool(active ? null : tool);
        handlers.onTool(active ? null : tool);
      });
      this.toolButtons.push({ tool, button });
      tools.append(button);
    };
    for (const id of TRAP_IDS) addTool({ trapId: id, superBomb: false }, TRAP_SPECS[id].name);
    addTool({ trapId: 'bomb', superBomb: true }, SUPER_BOMB_NAME);
    panel.append(tools, el('h2', 'Управление'), el('div', 'ЛКМ и тянуть: удар. ПКМ, Esc: отмена. ПКМ и тянуть: камера. Колесо: зум. F или пробел: прыжок на ходу. R: респаун (+1 удар), с ловушкой в руках поворот. Tab: вид сверху.'));
    container.append(panel, this.hud, this.msg);
  }

  private button(text: string, onClick: () => void): HTMLButtonElement {
    const b = el('button', text);
    b.onclick = () => { onClick(); b.blur(); };
    return b;
  }

  setTool(tool: Tool): void {
    for (const t of this.toolButtons) t.button.classList.toggle('on', tool !== null && t.tool?.trapId === tool.trapId && t.tool.superBomb === tool.superBomb);
  }

  setHud(text: string): void {
    if (this.hud.textContent !== text) this.hud.textContent = text;
    if (this.msgUntil && performance.now() > this.msgUntil) { this.msg.textContent = ''; this.msgUntil = 0; }
  }

  flash(text: string, seconds = 1.4): void {
    this.msg.textContent = text;
    this.msgUntil = performance.now() + seconds * 1000;
  }
}
