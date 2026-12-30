import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnlockResult } from '../src/live/client';
import { AuthGate } from '../src/ui/authGate';
import { FakeNode, installFakeDom } from './fakeDom';

describe('the owner entrance', () => {
  beforeEach(() => installFakeDom());
  afterEach(() => vi.unstubAllGlobals());

  function setup(...results: UnlockResult[]) {
    const root = new FakeNode('div');
    const tryUnlock = vi.fn(async (_passcode: string) => results.shift() ?? 'ok');
    const gate = new AuthGate(root as unknown as HTMLElement, tryUnlock);
    const overlay = root.byClass('gate')[0]!;
    const form = root.byClass('gate-window')[0]!;
    const input = root.byClass('gate-input')[0]! as FakeNode & { value: string; select(): void };
    input.select = () => {};
    const error = root.byClass('gate-error')[0]!;
    const send = async (passcode: string): Promise<void> => {
      input.value = passcode;
      form.fire('submit', { preventDefault: () => {} });
      await new Promise((done) => setTimeout(done));
    };
    return { gate, tryUnlock, overlay, input, error, send };
  }

  it('stays out of the way until it is needed', () => {
    const { gate, overlay } = setup();
    expect(overlay.hidden).toBe(true);
    expect(gate.isOpen).toBe(false);
  });

  it('explains a wrong passcode and opens for the right one', async () => {
    const t = setup('wrong', 'offline', 'ok');
    const opened = vi.fn();
    void t.gate.open().then(opened);
    expect(t.overlay.hidden).toBe(false);
    await t.send('');
    expect(t.tryUnlock).not.toHaveBeenCalled();
    expect(t.error.textContent).toMatch(/enter the passcode/i);
    await t.send('nope');
    expect(t.error.textContent).toMatch(/not the passcode/i);
    expect(t.input.attributes.get('aria-invalid')).toBe('true');
    await t.send('right, but offline');
    expect(t.error.textContent).toMatch(/connection/i);
    expect(opened).not.toHaveBeenCalled();
    await t.send('right');
    expect(opened).toHaveBeenCalledOnce();
    expect(t.gate.isOpen).toBe(false);
    expect(t.overlay.hidden).toBe(true);
    expect(t.input.value).toBe('');
  });

  it('opens once, however often it is asked', async () => {
    const t = setup('ok');
    const first = t.gate.open();
    expect(t.gate.open()).toBe(first);
    await t.send('right');
    await first;
  });
});
