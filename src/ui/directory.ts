import { PARCHMENT, readableOn, type Rgb } from './color';
import { Avatar, button, el, handleDialogKeys, releaseFocus } from './dom';
import type { DirectoryEntry, DirectoryRoom } from './ui';

export class DirectoryView {
  paper: Rgb = PARCHMENT;
  private readonly overlay = el('div', 'directory');
  private readonly dialog = el('div', 'panel directory-window');
  private readonly count = el('p', 'directory-count');
  private readonly scroller = el('div', 'directory-scroll');
  private readonly rooms = el('div', 'directory-rooms');
  private readonly closeButton: HTMLButtonElement;
  private readonly resetButton: HTMLButtonElement;
  private readonly keepButton: HTMLButtonElement;
  private readonly confirmRow = el('div', 'reset-confirm');

  constructor(root: HTMLElement, onClose: () => void, onReset: () => void) {
    this.dialog.setAttribute('role', 'dialog');
    this.dialog.setAttribute('aria-modal', 'true');
    this.dialog.setAttribute('aria-label', 'Staff directory');
    this.dialog.tabIndex = -1;

    this.closeButton = button('btn btn-close', '\u00d7', onClose);
    this.closeButton.setAttribute('aria-label', 'Close directory');
    const titles = el('div', 'directory-titles');
    titles.append(el('h2', '', 'Staff directory'), this.count);
    const head = el('header', 'directory-head');
    head.append(titles, this.closeButton);

    this.resetButton = button('btn btn-small', 'Reset progress', () => this.askReset(true));
    this.keepButton = button('btn btn-small', 'Keep it', () => this.askReset(false));
    const confirm = button('btn btn-small btn-danger', 'Yes, reset', () => {
      this.askReset(false);
      onReset();
    });
    this.confirmRow.append(el('span', '', 'Forget everyone you met?'), confirm, this.keepButton);
    this.confirmRow.hidden = true;
    const foot = el('footer', 'directory-foot');
    foot.append(this.resetButton, this.confirmRow);

    this.scroller.tabIndex = 0;
    this.scroller.setAttribute('role', 'region');
    this.scroller.setAttribute('aria-label', 'Rooms and coworkers');
    this.scroller.append(this.rooms, foot);

    const inner = el('div', 'panel-inner directory-inner');
    inner.append(head, this.scroller);
    this.dialog.append(inner);
    this.overlay.append(this.dialog);
    this.overlay.hidden = true;
    root.append(this.overlay);

    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) onClose();
    });
    handleDialogKeys(this.dialog, this.scroller);
  }

  open(entries: readonly DirectoryEntry[], rooms: readonly DirectoryRoom[]): void {
    const wasOpen = !this.overlay.hidden;
    const live = entries.filter((e) => e.live);
    const working = live.filter((e) => e.live?.working).length;
    this.count.textContent =
      `Met ${entries.filter((e) => e.met).length} of ${entries.length} coworkers` +
      (live.length > 0 ? `, ${working} working, ${live.length - working} on a break` : '');

    const known = new Set(rooms.map((r) => r.id));
    const sections = rooms.map((room) =>
      this.renderRoom(
        room,
        entries.filter((e) => e.mapId === room.id),
        live.length > 0,
      ),
    );
    const strays = entries.filter((e) => !known.has(e.mapId));
    if (strays.length > 0) {
      sections.push(this.renderRoom({ id: '', name: 'Elsewhere', current: false, exits: [] }, strays, live.length > 0));
    }
    if (entries.length === 0) {
      sections.unshift(el('p', 'room-empty', 'Nobody works here yet. Run setup: see SETUP.md and office.config.json.'));
    }
    this.rooms.replaceChildren(...sections);

    // Opening again while open is a refresh, so scroll and focus stay put.
    if (wasOpen) return;
    this.askReset(false);
    this.overlay.hidden = false;
    this.scroller.scrollTop = 0;
    this.closeButton.focus({ preventScroll: true });
  }

  close(): void {
    if (this.overlay.hidden) return;
    releaseFocus(this.overlay);
    this.overlay.hidden = true;
  }

  private askReset(asking: boolean): void {
    const hadFocus = this.dialog.contains(document.activeElement);
    this.resetButton.hidden = asking;
    this.confirmRow.hidden = !asking;
    if (hadFocus) (asking ? this.keepButton : this.resetButton).focus();
  }

  private renderRoom(room: DirectoryRoom, staff: readonly DirectoryEntry[], live: boolean): HTMLElement {
    const section = el('section', 'room');
    const head = el('div', 'room-head');
    head.append(el('h3', '', room.name));
    if (room.current) {
      section.classList.add('is-current');
      section.setAttribute('aria-current', 'location');
      head.append(el('span', 'badge', 'You are here'));
    }
    section.append(head);
    if (room.exits.length > 0) {
      const exits = el('p', 'room-exits');
      exits.append(el('b', '', 'Doors to '), room.exits.join(', '));
      section.append(exits);
    }
    if (staff.length === 0) {
      section.append(el('p', 'room-empty', live ? 'Nobody is in here right now.' : 'Nobody has a desk in here.'));
      return section;
    }
    const list = el('ul', 'staff');
    list.append(...staff.map((entry) => this.renderEntry(entry)));
    section.append(list);
    return section;
  }

  private renderEntry(entry: DirectoryEntry): HTMLElement {
    const item = el('li', entry.met ? 'staff-card is-met' : 'staff-card');
    const avatar = new Avatar();
    avatar.set(entry.portrait, entry.name);
    const body = el('div', 'staff-body');
    const name = el('span', 'staff-name', entry.name);
    if (entry.met) name.style.color = readableOn(entry.color, this.paper);
    body.append(
      name,
      el('span', 'staff-role', entry.role),
      el('span', 'staff-status', entry.met ? '\u2713 Met' : 'Not met yet'),
    );
    const { live } = entry;
    if (live) {
      body.append(el('span', live.working ? 'live-badge is-working' : 'live-badge', live.label));
      if (live.task) body.append(el('span', 'staff-task', live.task));
    }
    item.append(avatar.node, body);
    return item;
  }
}
