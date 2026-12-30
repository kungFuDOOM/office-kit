import type { UnlockResult } from '../live/client';
import { el, releaseFocus } from './dom';

const MESSAGES: Readonly<Record<Exclude<UnlockResult, 'ok'>, string>> = {
  wrong: 'That is not the passcode. Try again.',
  offline: 'The front desk did not answer. Check your connection and try again.',
};

/** The front door: asks for the owner passcode and stays shut until it is right. */
export class AuthGate {
  private readonly overlay = el('div', 'gate');
  private readonly form = el('form', 'panel gate-window');
  private readonly input = el('input', 'gate-input');
  private readonly submit = el('button', 'btn gate-submit', 'Unlock the office');
  private readonly error = el('p', 'gate-error');
  private readonly tryUnlock: (passcode: string) => Promise<UnlockResult>;
  private opened: { promise: Promise<void>; resolve: () => void } | null = null;
  private busy = false;

  constructor(root: HTMLElement, tryUnlock: (passcode: string) => Promise<UnlockResult>) {
    this.tryUnlock = tryUnlock;
    this.form.setAttribute('role', 'dialog');
    this.form.setAttribute('aria-modal', 'true');
    this.form.setAttribute('aria-labelledby', 'gate-title');
    this.form.setAttribute('novalidate', '');

    const title = el('h2', '', 'Owner entrance');
    title.id = 'gate-title';
    const label = el('label', 'gate-label', 'Passcode');
    label.htmlFor = 'gate-passcode';
    this.input.id = 'gate-passcode';
    this.input.type = 'password';
    this.input.name = 'passcode';
    this.input.autocomplete = 'current-password';
    this.input.setAttribute('autocapitalize', 'none');
    this.input.setAttribute('autocorrect', 'off');
    this.input.setAttribute('aria-describedby', 'gate-error');
    this.input.spellcheck = false;
    this.submit.type = 'submit';
    this.error.id = 'gate-error';
    this.error.setAttribute('role', 'alert');

    const lock = el('div', 'gate-lock');
    lock.setAttribute('aria-hidden', 'true');
    const inner = el('div', 'panel-inner gate-inner');
    inner.append(
      lock,
      title,
      el('p', 'gate-note', 'The team is busy inside. Please show your passcode at the door.'),
      label,
      this.input,
      this.error,
      this.submit,
    );
    this.form.append(inner);
    this.overlay.append(this.form);
    this.overlay.hidden = true;
    root.append(this.overlay);

    this.form.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.send();
    });
    this.input.addEventListener('input', () => this.showError(''));
    // Only two things to focus, so Tab goes back and forth between them.
    this.form.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      e.preventDefault();
      (document.activeElement === this.input ? this.submit : this.input).focus();
    });
  }

  get isOpen(): boolean {
    return this.opened !== null;
  }

  /** Resolves once the passcode was right. Asking again while open waits for the same answer. */
  open(): Promise<void> {
    if (this.opened) return this.opened.promise;
    let resolve = (): void => {};
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    this.opened = { promise, resolve };
    this.input.value = '';
    this.showError('');
    this.overlay.hidden = false;
    this.fit();
    window.visualViewport?.addEventListener('resize', this.fit);
    window.visualViewport?.addEventListener('scroll', this.fit);
    // On a phone this would bring up the keyboard before anyone asked for it.
    if (!window.matchMedia('(pointer: coarse)').matches) this.input.focus({ preventScroll: true });
    return promise;
  }

  private close(): void {
    const { opened } = this;
    this.opened = null;
    window.visualViewport?.removeEventListener('resize', this.fit);
    window.visualViewport?.removeEventListener('scroll', this.fit);
    releaseFocus(this.overlay);
    this.input.value = '';
    this.overlay.hidden = true;
    opened?.resolve();
  }

  /** Safari puts the keyboard on top of the page, so the gate moves into the part that is still visible. */
  private readonly fit = (): void => {
    const view = window.visualViewport;
    if (!view) return;
    this.overlay.style.top = `${Math.round(view.offsetTop)}px`;
    this.overlay.style.height = `${Math.round(view.height)}px`;
  };

  private showError(text: string): void {
    this.error.textContent = text;
    this.input.setAttribute('aria-invalid', String(text !== ''));
  }

  private async send(): Promise<void> {
    if (this.busy) return;
    const passcode = this.input.value;
    if (passcode === '') {
      this.showError('Please enter the passcode.');
      this.input.focus();
      return;
    }
    this.busy = true;
    this.submit.disabled = true;
    this.submit.textContent = 'Checking...';
    const result = await this.tryUnlock(passcode);
    this.busy = false;
    this.submit.disabled = false;
    this.submit.textContent = 'Unlock the office';
    if (result === 'ok') {
      this.close();
      return;
    }
    this.showError(MESSAGES[result]);
    this.input.focus();
    this.input.select();
  }
}
