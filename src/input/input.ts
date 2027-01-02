import type { Vec2 } from '../types';

type Axis = 'left' | 'right' | 'up' | 'down';
type Action = 'interact' | 'whip' | 'advance' | 'directory' | 'laptop' | 'task' | 'cancel';

const MOVE_KEYS: Readonly<Record<string, Axis>> = {
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
};

/** Space cracks the whip while walking around, and only turns the page while someone is talking. */
const ACTION_KEYS: Readonly<Record<string, readonly Action[]>> = {
  KeyE: ['interact'],
  Enter: ['interact'],
  NumpadEnter: ['interact'],
  KeyF: ['whip'],
  Space: ['whip', 'advance'],
  KeyM: ['directory'],
  Tab: ['directory'],
  KeyL: ['laptop'],
  KeyT: ['task'],
  Escape: ['cancel'],
};

/** Keys a focused control needs for itself. */
const NATIVE_KEYS: ReadonlySet<string> = new Set(['Enter', 'NumpadEnter', 'Space', 'Tab']);

const TEXT_FIELDS = 'input, textarea, select, [contenteditable="true"]';
const UI_OWNED = `button, a[href], ${TEXT_FIELDS}, [role="dialog"]`;

function within(target: EventTarget | null, selector: string): boolean {
  const node = target as Partial<Element> | null;
  return typeof node?.closest === 'function' && node.closest(selector) !== null;
}

function clampAxis(v: number): number {
  // Adding 0 turns -0 into 0.
  return Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) + 0 : 0;
}

export class Input {
  private readonly target: Window;
  private readonly held = new Set<string>();
  private readonly queued = new Set<Action>();
  private stickX = 0;
  private stickY = 0;
  private attached = false;

  constructor(target: Window = window) {
    this.target = target;
  }

  attach(): void {
    if (this.attached) return;
    this.attached = true;
    this.target.addEventListener('keydown', this.onKeyDown);
    this.target.addEventListener('keyup', this.onKeyUp);
    this.target.addEventListener('blur', this.onBlur);
    this.target.document?.addEventListener('visibilitychange', this.onVisibility);
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;
    this.target.removeEventListener('keydown', this.onKeyDown);
    this.target.removeEventListener('keyup', this.onKeyUp);
    this.target.removeEventListener('blur', this.onBlur);
    this.target.document?.removeEventListener('visibilitychange', this.onVisibility);
    this.clear();
  }

  move(): Vec2 {
    let x = this.stickX;
    let y = this.stickY;
    if (this.isHeld('left')) x -= 1;
    if (this.isHeld('right')) x += 1;
    if (this.isHeld('up')) y -= 1;
    if (this.isHeld('down')) y += 1;
    return { x: clampAxis(x), y: clampAxis(y) };
  }

  setStick(x: number, y: number): void {
    this.stickX = clampAxis(x);
    this.stickY = clampAxis(y);
  }

  takeInteract(): boolean {
    return this.queued.delete('interact');
  }

  takeWhip(): boolean {
    return this.queued.delete('whip');
  }

  /** Continues an open dialogue, never starts one. */
  takeAdvance(): boolean {
    return this.queued.delete('advance');
  }

  takeDirectory(): boolean {
    return this.queued.delete('directory');
  }

  takeLaptop(): boolean {
    return this.queued.delete('laptop');
  }

  /** Picks "Give a task" in an open dialogue. */
  takeTask(): boolean {
    return this.queued.delete('task');
  }

  takeCancel(): boolean {
    return this.queued.delete('cancel');
  }

  pressInteract(): void {
    this.queued.add('interact');
  }

  pressWhip(): void {
    this.queued.add('whip');
  }

  pressDirectory(): void {
    this.queued.add('directory');
  }

  pressLaptop(): void {
    this.queued.add('laptop');
  }

  pressCancel(): void {
    this.queued.add('cancel');
  }

  clear(): void {
    this.held.clear();
    this.queued.clear();
    this.stickX = 0;
    this.stickY = 0;
  }

  private isHeld(axis: Axis): boolean {
    for (const code of this.held) if (MOVE_KEYS[code] === axis) return true;
    return false;
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      // macOS never sends keyup for keys released while Command is down.
      if (event.metaKey) this.held.clear();
      return;
    }
    if (event.isComposing || within(event.target, TEXT_FIELDS)) return;

    const uiOwned = within(event.target, UI_OWNED);
    if (MOVE_KEYS[event.code]) {
      this.held.add(event.code);
      if (!uiOwned) event.preventDefault();
      return;
    }

    const actions = ACTION_KEYS[event.code];
    if (!actions) return;
    if (uiOwned && NATIVE_KEYS.has(event.code)) return;
    if (!uiOwned) event.preventDefault();
    if (!event.repeat) for (const action of actions) this.queued.add(action);
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.held.delete(event.code);
  };

  private readonly onBlur = (): void => this.clear();

  private readonly onVisibility = (): void => {
    if (this.target.document.visibilityState === 'hidden') this.clear();
  };
}
