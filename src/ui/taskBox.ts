import { MAX_TASK } from '../live/ownerTasks';
import { button, el, handleDialogKeys, releaseFocus } from './dom';

/** Where the owner writes a task for one coworker. */
export class TaskBox {
  private readonly overlay = el('div', 'task-box');
  private readonly form = el('form', 'panel task-window');
  private readonly title = el('h2');
  private readonly input = el('textarea', 'task-input');
  private readonly error = el('p', 'task-error');
  private readonly submit = el('button', 'btn task-send', 'Send');
  /** Gives the reason when the task could not be sent, and null otherwise. */
  private readonly onSend: (task: string) => Promise<string | null>;
  /** Goes up with every open and close, so a late answer cannot change the box of another coworker. */
  private visit = 0;
  private busy = false;
  /** Set when nothing can be sent at all. */
  private blocked = false;

  constructor(root: HTMLElement, onSend: (task: string) => Promise<string | null>, onClose: () => void) {
    this.onSend = onSend;
    this.form.setAttribute('role', 'dialog');
    this.form.setAttribute('aria-modal', 'true');
    this.form.setAttribute('novalidate', '');
    this.input.rows = 5;
    this.input.maxLength = MAX_TASK;
    this.input.setAttribute('aria-label', 'Task');
    this.error.setAttribute('role', 'alert');
    this.submit.type = 'submit';

    const actions = el('div', 'task-actions');
    actions.append(button('btn', 'Cancel', onClose), this.submit);
    const inner = el('div', 'panel-inner task-inner');
    inner.append(this.title, this.input, this.error, actions);
    this.form.append(inner);
    this.overlay.append(this.form);
    this.overlay.hidden = true;
    root.append(this.overlay);

    this.form.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.send();
    });
    this.input.addEventListener('input', () => {
      if (!this.blocked) this.error.textContent = '';
    });
    // The game ignores keys typed into a text field, so the box handles its own. Plain Enter stays a new line.
    this.form.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        void this.send();
      }
    });
    handleDialogKeys(this.form, this.form);
  }

  open(name: string): void {
    this.visit += 1;
    this.blocked = false;
    this.title.textContent = `Give ${name} a task`;
    this.form.setAttribute('aria-label', `Give ${name} a task`);
    this.input.placeholder = `What should ${name} work on?`;
    this.input.value = '';
    this.input.disabled = false;
    this.error.textContent = '';
    this.setBusy(false);
    this.overlay.hidden = false;
    this.fit();
    window.visualViewport?.addEventListener('resize', this.fit);
    window.visualViewport?.addEventListener('scroll', this.fit);
    // Still inside the tap that asked for the box, so phones bring up the keyboard.
    this.input.focus({ preventScroll: true });
  }

  /** Says why nothing can be sent from here, and turns sending off. */
  block(note: string): void {
    this.blocked = true;
    this.input.disabled = true;
    this.submit.disabled = true;
    this.error.textContent = note;
  }

  close(): void {
    this.visit += 1;
    if (this.overlay.hidden) return;
    window.visualViewport?.removeEventListener('resize', this.fit);
    window.visualViewport?.removeEventListener('scroll', this.fit);
    releaseFocus(this.overlay);
    this.overlay.hidden = true;
  }

  /** The keyboard of a phone covers the page, so the box moves into the part that is still visible. */
  private readonly fit = (): void => {
    const view = window.visualViewport;
    if (!view) return;
    this.overlay.style.top = `${Math.round(view.offsetTop)}px`;
    this.overlay.style.height = `${Math.round(view.height)}px`;
  };

  private setBusy(busy: boolean): void {
    this.busy = busy;
    this.submit.disabled = busy || this.blocked;
    this.submit.textContent = busy ? 'Sending...' : 'Send';
  }

  private async send(): Promise<void> {
    if (this.busy || this.blocked) return;
    const task = this.input.value.trim();
    if (!task) {
      this.error.textContent = 'Type a task first.';
      this.input.focus();
      return;
    }
    const visit = this.visit;
    this.setBusy(true);
    const problem = await this.onSend(task);
    if (visit !== this.visit) return;
    this.setBusy(false);
    this.error.textContent = problem ?? '';
  }
}
