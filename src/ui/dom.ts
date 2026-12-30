export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button(className: string, text: string, onClick: () => void): HTMLButtonElement {
  const node = el('button', className, text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

/** Drops focus if it is inside the node, so Space and Enter go back to the game. */
export function releaseFocus(node: HTMLElement): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && node.contains(active)) active.blur();
}

const FOCUSABLE = 'button:not([disabled]), a[href], [tabindex="0"]';

/** Keeps Tab inside a dialog, and lets the arrows scroll its list while a button outside the list has focus. */
export function handleDialogKeys(dialog: HTMLElement, scroller: HTMLElement): void {
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.getClientRects().length > 0);
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === dialog)) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first?.focus();
      }
      return;
    }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !scroller.contains(e.target as Node)) {
      e.preventDefault();
      scroller.scrollBy({ top: e.key === 'ArrowDown' ? 60 : -60 });
    }
  });
}

/** Portrait frame that shows an initial until, or instead of, the picture. */
export class Avatar {
  readonly node = el('div', 'avatar');
  private readonly initial = el('span', 'avatar-initial');
  private readonly img = el('img');
  private url = '';

  constructor() {
    this.node.setAttribute('aria-hidden', 'true');
    this.img.alt = '';
    this.img.draggable = false;
    this.img.hidden = true;
    this.img.addEventListener('load', () => this.showImage(true));
    this.img.addEventListener('error', () => this.showImage(false));
    this.node.append(this.initial, this.img);
  }

  set(url: string, name: string): void {
    this.initial.textContent = Array.from(name.trim())[0]?.toUpperCase() ?? '?';
    if (url === this.url) return;
    this.url = url;
    this.showImage(false);
    if (url) this.img.src = url;
    else this.img.removeAttribute('src');
  }

  private showImage(ok: boolean): void {
    this.img.hidden = !ok;
    this.initial.hidden = ok;
  }
}
