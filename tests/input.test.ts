import { beforeEach, describe, expect, it } from 'vitest';
import { Input } from '../src/input/input';
import { stickVector } from '../src/input/touch';

class FakeDocument extends EventTarget {
  visibilityState = 'visible';
}

class FakeWindow extends EventTarget {
  readonly document = new FakeDocument();
}

/** Stands in for an element: matches any selector list that names it. */
const element = (name: string) => ({
  closest: (selector: string) => (selector.split(',').some((s) => s.trim() === name) ? {} : null),
});

let win: FakeWindow;
let input: Input;

function key(type: 'keydown' | 'keyup', code: string, extra: Record<string, unknown> = {}): Event {
  const event = new Event(type, { cancelable: true });
  for (const [name, value] of Object.entries({ code, ...extra })) {
    Object.defineProperty(event, name, { value });
  }
  win.dispatchEvent(event);
  return event;
}
const down = (code: string, extra?: Record<string, unknown>) => key('keydown', code, extra);
const up = (code: string) => key('keyup', code);

beforeEach(() => {
  win = new FakeWindow();
  input = new Input(win as unknown as Window);
  input.attach();
});

describe('keyboard movement', () => {
  it.each([
    ['KeyA', -1, 0],
    ['ArrowLeft', -1, 0],
    ['KeyD', 1, 0],
    ['ArrowRight', 1, 0],
    ['KeyW', 0, -1],
    ['ArrowUp', 0, -1],
    ['KeyS', 0, 1],
    ['ArrowDown', 0, 1],
  ])('%s moves while held', (code, x, y) => {
    down(code);
    expect(input.move()).toEqual({ x, y });
    up(code);
    expect(input.move()).toEqual({ x: 0, y: 0 });
  });

  it('cancels opposite keys and resumes when one is released', () => {
    down('KeyA');
    down('ArrowRight');
    expect(input.move()).toEqual({ x: 0, y: 0 });
    up('KeyA');
    expect(input.move()).toEqual({ x: 1, y: 0 });
  });

  it('leaves diagonals raw and counts two keys for one direction once', () => {
    down('KeyD');
    down('ArrowRight');
    down('KeyS');
    expect(input.move()).toEqual({ x: 1, y: 1 });
    up('KeyD');
    expect(input.move()).toEqual({ x: 1, y: 1 });
  });

  it('ignores shortcuts and does not get stuck after Command', () => {
    down('KeyS', { ctrlKey: true });
    expect(input.move()).toEqual({ x: 0, y: 0 });
    down('KeyW');
    down('MetaLeft', { metaKey: true });
    expect(input.move()).toEqual({ x: 0, y: 0 });
  });
});

describe('actions', () => {
  it.each(['KeyE', 'Enter'])('%s interacts once per press', (code) => {
    expect(down(code).defaultPrevented).toBe(true);
    expect(input.takeInteract()).toBe(true);
    expect(input.takeInteract()).toBe(false);
    down(code, { repeat: true });
    expect(input.takeInteract()).toBe(false);
    up(code);
    down(code);
    expect(input.takeInteract()).toBe(true);
  });

  it.each(['KeyF', 'Space'])('%s cracks the whip once per press and never talks', (code) => {
    expect(down(code).defaultPrevented).toBe(true);
    expect(input.takeInteract()).toBe(false);
    expect(input.takeWhip()).toBe(true);
    expect(input.takeWhip()).toBe(false);
    down(code, { repeat: true });
    expect(input.takeWhip()).toBe(false);
    up(code);
    down(code);
    expect(input.takeWhip()).toBe(true);
  });

  it('continues a dialogue with Space but not with F, and never whips with E or Enter', () => {
    down('Space');
    expect(input.takeAdvance()).toBe(true);
    expect(input.takeAdvance()).toBe(false);
    down('KeyF');
    down('KeyE');
    expect(input.takeAdvance()).toBe(false);
    input.clear();
    down('KeyE');
    down('Enter');
    expect(input.takeWhip()).toBe(false);
  });

  it('keeps the actions separate', () => {
    down('KeyM');
    down('Escape');
    expect(input.takeInteract()).toBe(false);
    expect(input.takeDirectory()).toBe(true);
    expect(input.takeCancel()).toBe(true);
    down('Tab');
    expect(input.takeDirectory()).toBe(true);
  });

  it('lets a focused button keep Enter, Space and Tab', () => {
    for (const code of ['Enter', 'Space', 'Tab']) {
      expect(down(code, { target: element('button') }).defaultPrevented).toBe(false);
    }
    expect(input.takeInteract()).toBe(false);
    expect(input.takeWhip()).toBe(false);
    expect(input.takeAdvance()).toBe(false);
    expect(input.takeDirectory()).toBe(false);
    down('Escape', { target: element('button') });
    expect(input.takeCancel()).toBe(true);
  });

  it('does not block arrow scrolling inside a dialog', () => {
    expect(down('ArrowDown', { target: element('[role="dialog"]') }).defaultPrevented).toBe(false);
    expect(down('ArrowDown').defaultPrevented).toBe(true);
  });

  it('ignores typing in a text field', () => {
    down('KeyE', { target: element('input') });
    down('KeyW', { target: element('input') });
    expect(input.takeInteract()).toBe(false);
    expect(input.move()).toEqual({ x: 0, y: 0 });
  });

  it('accepts presses from touch and UI buttons', () => {
    input.pressInteract();
    input.pressDirectory();
    input.pressCancel();
    expect([input.takeInteract(), input.takeDirectory(), input.takeCancel()]).toEqual([true, true, true]);
    expect([input.takeInteract(), input.takeDirectory(), input.takeCancel()]).toEqual([false, false, false]);
    input.pressWhip();
    expect([input.takeWhip(), input.takeWhip(), input.takeAdvance()]).toEqual([true, false, false]);
  });
});

describe('clearing', () => {
  const holdEverything = (): void => {
    down('KeyD');
    down('KeyE');
    down('Space');
    input.setStick(0, 1);
  };
  const expectClear = (): void => {
    expect(input.move()).toEqual({ x: 0, y: 0 });
    expect(input.takeInteract()).toBe(false);
    expect(input.takeWhip()).toBe(false);
    expect(input.takeAdvance()).toBe(false);
  };

  it('forgets everything on blur', () => {
    holdEverything();
    win.dispatchEvent(new Event('blur'));
    expectClear();
  });

  it('forgets everything only when the page is hidden', () => {
    holdEverything();
    win.document.dispatchEvent(new Event('visibilitychange'));
    expect(input.move()).toEqual({ x: 1, y: 1 });
    win.document.visibilityState = 'hidden';
    win.document.dispatchEvent(new Event('visibilitychange'));
    expectClear();
  });

  it('stops listening after detach', () => {
    holdEverything();
    input.detach();
    expectClear();
    down('KeyD');
    down('KeyE');
    expectClear();
  });
});

describe('stick', () => {
  it('is zero inside the deadzone and for bad values', () => {
    expect(stickVector(0, 0, 50)).toEqual({ x: 0, y: 0 });
    expect(stickVector(-5, 5, 50, 0.2)).toEqual({ x: 0, y: 0 });
    expect(stickVector(10, 0, 0)).toEqual({ x: 0, y: 0 });
    expect(stickVector(Number.NaN, 1, 50)).toEqual({ x: 0, y: 0 });
  });

  it('ramps from the deadzone edge and clamps to length 1', () => {
    expect(stickVector(30, 0, 50, 0.2).x).toBeCloseTo(0.5);
    expect(stickVector(0, -50, 50).y).toBeCloseTo(-1);
    const far = stickVector(300, -400, 50);
    expect(far.x).toBeCloseTo(0.6);
    expect(far.y).toBeCloseTo(-0.8);
  });

  it('adds to the keyboard and stays in range', () => {
    input.setStick(0.5, -0.25);
    expect(input.move()).toEqual({ x: 0.5, y: -0.25 });
    down('KeyD');
    expect(input.move()).toEqual({ x: 1, y: -0.25 });
    up('KeyD');
    down('KeyA');
    expect(input.move()).toEqual({ x: -0.5, y: -0.25 });
    input.setStick(Number.NaN, 9);
    expect(input.move()).toEqual({ x: -1, y: 1 });
  });
});
