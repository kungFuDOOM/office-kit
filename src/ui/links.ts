/** The floor picker and everything about linked offices. All text from other offices only ever goes in as text. */
import type { FloorRef, InviteRow, LinkRow, LinksClient, Overview } from '../links/client';
import { ACCESS_NAMES, SHARE_LEVELS, SHARE_NAMES, type AccessLevel, type ShareLevel } from '../links/types';
import { timeAgo } from '../laptop/botFeed';
import { guestFloorName } from '../links/floors';
import { button, el, handleDialogKeys, releaseFocus } from './dom';

export interface LinksHandlers {
  client: LinksClient;
  /** The floor the player is on, null for Floor 1. */
  current(): FloorRef | null;
  go(ref: FloorRef | null, number: number | null, label?: string): void | Promise<void>;
  close(): void;
  /** Whether there is another floor to go to. */
  lit(on: boolean): void;
}

type Tab = 'floors' | 'connect' | 'invites';
const TABS: readonly [Tab, string][] = [
  ['floors', 'Floors'],
  ['connect', 'Connect'],
  ['invites', 'Invites and links'],
];

const ACCESS_HELP: Readonly<Record<AccessLevel, string>> = {
  read_only: 'They can view your floor live.',
  full: 'They can view your floor, and their bots appear live on a guest floor in your office.',
};
const SHARE_HELP: Readonly<Record<ShareLevel, string>> = {
  status: 'Name, role and whether someone is working. No task text.',
  titles: 'Status, plus current and recent task titles.',
  full_laptops: 'Whole laptops: task history, updates and screenshots.',
};

interface Choice<T extends string> {
  node: HTMLFieldSetElement;
  value(): T;
}

/** A row of cards of which exactly one is picked. */
function choice<T extends string>(legend: string, name: string, options: readonly T[], label: Record<T, string>, help: Record<T, string>): Choice<T> {
  const node = el('fieldset', 'links-choice');
  node.append(el('legend', '', legend));
  const inputs = options.map((option, i) => {
    const input = el('input');
    input.type = 'radio';
    input.name = name;
    input.value = option;
    input.checked = i === 0;
    const card = el('label', 'links-card');
    const words = el('span');
    words.append(el('b', '', label[option]), el('small', '', help[option]));
    card.append(input, words);
    node.append(card);
    return input;
  });
  return { node, value: () => (inputs.find((input) => input.checked)?.value ?? options[0]) as T };
}

function field<K extends 'input' | 'textarea'>(tag: K, label: string): { row: HTMLLabelElement; input: HTMLElementTagNameMap[K] } {
  const row = el('label', 'links-field');
  const input = el(tag);
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.setAttribute('autocapitalize', 'none');
  row.append(el('span', '', label), input);
  return { row, input };
}

export class LinksView {
  private readonly overlay = el('div', 'links directory');
  private readonly dialog = el('div', 'panel directory-window');
  private readonly scroller = el('div', 'directory-scroll');
  private readonly status = el('p', 'links-status');
  private readonly tabs = new Map<Tab, { tab: HTMLButtonElement; panel: HTMLElement }>();
  private readonly floors = el('div', 'links-list');
  private readonly invites = el('div', 'links-list');
  private readonly links = el('div', 'links-list');
  private readonly closeButton: HTMLButtonElement;
  /** Connect and Create, which have nothing to do without a database. */
  private readonly submits: HTMLButtonElement[] = [];
  private visit = 0;

  constructor(root: HTMLElement, private readonly handlers: LinksHandlers) {
    this.dialog.setAttribute('role', 'dialog');
    this.dialog.setAttribute('aria-modal', 'true');
    this.dialog.setAttribute('aria-label', 'Floors and linked offices');
    this.dialog.tabIndex = -1;

    this.closeButton = button('btn btn-close', '\u00d7', () => handlers.close());
    this.closeButton.setAttribute('aria-label', 'Close floors');
    const head = el('header', 'directory-head');
    head.append(el('h2', '', 'Linked Offices'), this.closeButton);

    const bar = el('div', 'links-tabs');
    bar.setAttribute('role', 'tablist');
    this.scroller.tabIndex = 0;
    this.scroller.setAttribute('role', 'region');
    this.scroller.setAttribute('aria-label', 'Linked offices');
    this.status.setAttribute('role', 'status');
    this.scroller.append(this.status);
    for (const [id, label] of TABS) {
      const tab = button('links-tab', label, () => this.show(id));
      tab.setAttribute('role', 'tab');
      const panel = el('section', 'links-panel');
      this.tabs.set(id, { tab, panel });
      bar.append(tab);
      this.scroller.append(panel);
    }
    this.tabs.get('floors')!.panel.append(this.floors);
    this.buildConnect(this.tabs.get('connect')!.panel);
    this.buildInvites(this.tabs.get('invites')!.panel);

    const inner = el('div', 'panel-inner directory-inner');
    inner.append(head, bar, this.scroller);
    this.dialog.append(inner);
    this.overlay.append(this.dialog);
    this.overlay.hidden = true;
    root.append(this.overlay);
    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) handlers.close();
    });
    this.dialog.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      handlers.close();
    });
    handleDialogKeys(this.dialog, this.scroller);
    this.show('floors');
  }

  open(): void {
    this.overlay.hidden = false;
    this.say('');
    this.show('floors');
    this.floors.replaceChildren(el('p', 'room-empty', 'Calling the elevator...'));
    this.closeButton.focus({ preventScroll: true });
    void this.refresh();
  }

  /** Shows what is stored at once, then has the server update linked offices and shows that. */
  private async refresh(): Promise<void> {
    await this.load();
    if (this.overlay.hidden) return;
    await this.load(true);
  }

  close(): void {
    this.visit += 1;
    if (this.overlay.hidden) return;
    releaseFocus(this.overlay);
    this.overlay.hidden = true;
    // A code is shown once and does not linger.
    this.forget();
  }

  private forget: () => void = () => {};

  private show(id: Tab): void {
    for (const [other, { tab, panel }] of this.tabs) {
      panel.hidden = other !== id;
      tab.setAttribute('aria-selected', String(other === id));
      tab.classList.toggle('is-on', other === id);
    }
    this.scroller.scrollTop = 0;
  }

  private say(text: string, bad = false): void {
    this.status.textContent = text;
    this.status.hidden = text === '';
    this.status.classList.toggle('is-bad', bad);
  }

  private async load(sync = false): Promise<void> {
    const visit = ++this.visit;
    const result = await this.handlers.client.overview(sync);
    if (visit !== this.visit) return;
    if (!result.ok) {
      this.say(result.message, true);
      // 503 means there is no database, or no API at all, so there is nothing to link with.
      this.render({ mode: result.status === 503 ? 'demo' : 'live', invites: [], links: [] });
      return;
    }
    if (result.value.mode === 'demo') this.say('This office runs in demo mode. Linking offices needs a live database.');
    this.render(result.value);
  }

  private render({ mode, invites, links }: Overview): void {
    const guests = invites.filter((invite) => invite.guestFloor);
    const joined = links.filter((link) => !link.revoked);
    this.handlers.lit(guests.length > 0 || links.length > 0);
    const here = this.handlers.current();
    const floor = (title: string, note: string, ref: FloorRef | null, number: number | null, label?: string): HTMLElement => {
      const current = ref ? here?.kind === ref.kind && here.id === ref.id : here === null;
      const go = button('btn btn-small', current ? 'Here' : 'Go', () => void this.handlers.go(ref, number, label));
      go.disabled = current;
      if (current) go.setAttribute('aria-label', 'You are here');
      const row = this.row(title, note, go);
      row.classList.add('links-floor');
      return row;
    };
    this.floors.replaceChildren(
      floor('Floor 1: Your Office', 'Where your own team works.', null, null),
      ...guests.map((invite, i) =>
        floor(
          guestFloorName(i + 2, invite.label, invite.guestFloor!.officeName),
          `Guest team from ${invite.guestFloor!.officeName}. Shares: ${SHARE_NAMES[invite.guestFloor!.shareLevel] ?? 'Status only'}`,
          { kind: 'guest', id: invite.id },
          i + 2,
          invite.label,
        ),
      ),
      ...joined.map((link) =>
        floor(`Visiting: ${link.officeName}`, `${ACCESS_NAMES[link.accessLevel]} (${SHARE_NAMES[link.shareLevel]})`, { kind: 'visit', id: link.id }, null),
      ),
      ...(guests.length + joined.length === 0
        ? [el('p', 'room-empty', 'No other floors yet. Paste a code under Connect, or create an invite.')]
        : []),
    );
    this.invites.replaceChildren(
      ...(invites.length === 0 ? [el('p', 'room-empty', 'No active invites.')] : invites.map((invite) => this.inviteRow(invite))),
    );
    this.links.replaceChildren(
      ...(links.length === 0 ? [el('p', 'room-empty', 'You have not joined another office.')] : links.map((link) => this.linkRow(link))),
    );
    for (const control of this.submits) control.disabled = mode === 'demo';
  }

  private row(title: string, note: string, action: HTMLElement, tags?: HTMLElement): HTMLElement {
    const row = el('div', 'links-row');
    const words = el('div', 'links-words');
    words.append(el('b', '', title), el('small', '', note), ...(tags ? [tags] : []));
    row.append(words, action);
    return row;
  }

  /** A button that asks once more before it does anything. */
  private sure(label: string, run: () => Promise<{ ok: boolean; message?: string }>): HTMLButtonElement {
    let asked = false;
    const node = button('btn btn-small btn-danger', label, () => {
      if (!asked) {
        asked = true;
        node.textContent = `Yes, ${label.toLowerCase()}`;
        return;
      }
      node.disabled = true;
      void run().then((result) => {
        if (!result.ok) this.say(result.message ?? 'That did not work.', true);
        else this.say('Done.');
        void this.load();
      });
    });
    return node;
  }

  private inviteRow(invite: InviteRow): HTMLElement {
    const seen = invite.lastSeenAt ? `Last seen ${timeAgo(invite.lastSeenAt)}` : 'Not used yet';
    const floor = invite.guestFloor ? `guest floor: ${invite.guestFloor.officeName}` : 'no guest floor';
    return this.row(
      invite.label || 'Invite',
      invite.accessLevel === 'full' ? `${seen}, ${floor}` : seen,
      this.sure('Revoke', () => this.handlers.client.revoke(invite.id)),
      badges(invite.accessLevel, invite.shareLevel),
    );
  }

  private linkRow(link: LinkRow): HTMLElement {
    const note = link.revoked
      ? 'They revoked the invite. Unlink to remove it.'
      : link.accessLevel === 'full'
        ? `${link.url}, you share: ${SHARE_NAMES[link.myShareLevel]}`
        : link.url;
    const unlink = this.sure('Unlink', () => this.handlers.client.unlink(link.id));
    return this.row(link.officeName, note, unlink, badges(link.accessLevel, link.shareLevel));
  }

  private buildConnect(panel: HTMLElement): void {
    const code = field('textarea', "Your friend's invite code");
    code.input.rows = 3;
    code.input.maxLength = 1200;
    const share = choice('If the invite is Full, what do you share back?', 'links-back', SHARE_LEVELS, SHARE_NAMES, SHARE_HELP);
    const bypass = field('input', 'Vercel protection bypass secret (only if their office has Deployment Protection on)');
    bypass.input.type = 'password';
    bypass.input.maxLength = 128;
    const advanced = el('details', 'links-advanced');
    advanced.append(el('summary', '', 'Advanced'), bypass.row);
    const connect = button('btn links-submit', 'Connect', () => {
      connect.disabled = true;
      this.say('Connecting...');
      void this.handlers.client
        .join({ code: code.input.value, shareLevel: share.value(), bypass: bypass.input.value })
        .then((result) => {
          connect.disabled = false;
          if (!result.ok) {
            this.say(result.message, true);
            return;
          }
          code.input.value = '';
          bypass.input.value = '';
          this.say(`Linked with ${result.value}. Take the elevator to visit.`);
          this.show('floors');
          void this.load();
        });
    });
    this.submits.push(connect);
    panel.append(code.row, share.node, advanced, connect);
  }

  private buildInvites(panel: HTMLElement): void {
    const label = field('input', "Label (optional), for example Friend's Office");
    label.input.maxLength = 60;
    const access = choice<AccessLevel>('Access', 'links-access', ['read_only', 'full'], ACCESS_NAMES, ACCESS_HELP);
    const share = choice('What they see of your team', 'links-share', SHARE_LEVELS, SHARE_NAMES, SHARE_HELP);
    const code = field('textarea', 'Invite code. Copy it now, it is shown only once.');
    code.input.rows = 3;
    code.input.readOnly = true;
    const copy = button('btn btn-small', 'Copy code', () => {
      code.input.select();
      void navigator.clipboard?.writeText(code.input.value).then(
        () => this.say('Copied. Send it to your friend privately: whoever has it can use it.'),
        () => this.say('Copying did not work. Select the code and copy it by hand.', true),
      );
    });
    const made = el('div', 'links-code');
    made.append(code.row, copy);
    made.hidden = true;
    this.forget = () => {
      code.input.value = '';
      made.hidden = true;
    };
    const create = button('btn links-submit', 'Create invite', () => {
      create.disabled = true;
      void this.handlers.client
        .create({ label: label.input.value.trim(), accessLevel: access.value(), shareLevel: share.value() })
        .then((result) => {
          create.disabled = false;
          if (!result.ok) {
            this.say(result.message, true);
            return;
          }
          code.input.value = result.value;
          made.hidden = false;
          label.input.value = '';
          this.say('Invite created. One code is meant for one friend.');
          void this.load();
        });
    });
    this.submits.push(create);
    panel.append(
      el('h3', '', 'New invite'),
      label.row,
      access.node,
      share.node,
      create,
      made,
      el('h3', '', 'Active invites'),
      this.invites,
      el('h3', '', 'Offices you joined'),
      this.links,
    );
  }
}

function badges(access: AccessLevel, share: ShareLevel): HTMLElement {
  const box = el('span', 'links-badges');
  box.append(el('span', 'badge', ACCESS_NAMES[access]), el('span', 'badge', SHARE_NAMES[share]));
  return box;
}
