import { applyPanelArt, cssUrl, loadImage } from './art';
import { PARCHMENT, readableOn, type Rgb } from './color';
import { DirectoryView } from './directory';
import { Avatar, button, el, releaseFocus } from './dom';
import { LaptopView, type LaptopArt, type LaptopOwner } from './laptop';
import { LinksView, type LinksHandlers } from './links';
import type { HistoryLoader } from '../laptop/history';
import type { ActivityLoader } from '../laptop/load';
import type { Rect } from '../render/bubble';
import type { TaskListLoader } from '../live/ownerTasks';
import { copyText, UPDATE_LINE } from '../update/copy';
import { TaskBox } from './taskBox';

/** What a coworker is really doing. Only there with live status. */
export interface LiveNote {
  working: boolean;
  /** Short, for a badge. */
  label: string;
  task: string | null;
}

export interface DirectoryEntry {
  id: string;
  name: string;
  role: string;
  /** Resolved url. */
  portrait: string;
  color: string;
  mapId: string;
  mapName: string;
  met: boolean;
  live?: LiveNote;
}

export interface DirectoryRoom {
  id: string;
  name: string;
  current: boolean;
  /** Names of connected rooms. */
  exits: string[];
}

export interface DialogueView {
  kind: 'npc' | 'object';
  name: string;
  role?: string;
  job?: string;
  text: string;
  portrait?: string;
  color?: string;
  live?: LiveNote;
  /** Only ever set for the owner, on one of the office's own coworkers. */
  canGiveTask?: boolean;
}

export interface UICallbacks {
  onPlay(): void;
  onDialogueAdvance(): void;
  onToggleDirectory(): void;
  onCloseDirectory(): void;
  onResetProgress(): void;
  onCloseLaptop(): void;
  onToggleLinks?(): void;
  onHomeFloor?(): void;
  onGiveTask?(): void;
  onSendTask?(task: string): Promise<string | null>;
  onCloseTask?(): void;
  onDismissUpdate?(version: string): void;
}

/** Who the office belongs to, for the title screen. */
export interface OfficeInfo {
  name: string;
  coworkers: number;
}

const CHARS_PER_SECOND = 70;
const BANNER_MS = 2000;
const TOAST_MS = 2600;
const COPIED_MS = 2000;
/** Everything that can sit on top of the game while walking around, touch controls included. */
const HUD = '.chip, .floors-button, .floor-bar, .output, .banner, .prompt, .toast, .rotate-hint, .update-note, .stick, .whip, .talk, .laptop-button';

/** The copy line, with wrap points after slashes so the URL stays readable. */
function updateLine(): HTMLElement {
  const line = el('code', 'update-line');
  for (const part of UPDATE_LINE.split(/(?<=\/)/)) {
    line.append(part);
    if (part.endsWith('/')) line.append(el('wbr'));
  }
  return line;
}

function keyHint(key: string, label: string): HTMLElement {
  const hint = el('span', 'key-hint');
  hint.append(el('kbd', '', key), label);
  return hint;
}

/** For an office nobody works in yet. */
function setupNote(): HTMLElement {
  const note = el('div', 'setup-note');
  note.append(
    el('b', '', 'Run setup'),
    el('span', '', 'Nobody works here yet. Follow SETUP.md and add your coworkers to office.config.json.'),
  );
  return note;
}

/** Browser gestures that would zoom, select or pop a menu over the game. */
function blockPageGestures(): void {
  // Text fields and the update line keep their menu, so a code or the update line can be copied with a long press.
  const prevent = (e: Event): void => {
    if (!(e.target as Element | null)?.closest?.('input, textarea, .update-line')) e.preventDefault();
  };
  for (const type of ['gesturestart', 'gesturechange', 'dblclick', 'contextmenu', 'dragstart']) {
    document.addEventListener(type, prevent, { passive: false });
  }
}

export class GameUI {
  private readonly root: HTMLElement;
  private readonly cb: UICallbacks;

  private readonly title = el('div', 'title');
  private readonly brand = el('div', 'title-brand');
  private readonly wordmark = el('h1', 'wordmark');
  private readonly playButton: HTMLButtonElement;
  private readonly loadBar = el('div', 'load-bar');
  private readonly loadFill = el('div', 'load-fill');
  private readonly titleProgress = el('p', 'title-progress');
  private readonly errorBox = el('div', 'title-error');
  private readonly errorText = el('p');
  private readonly reloadButton: HTMLButtonElement;

  private readonly chip: HTMLButtonElement;
  private readonly chipText = el('span', 'chip-text', 'Met 0 / 0');
  private readonly output = el('div', 'output');
  private readonly banner = el('div', 'banner');
  private readonly prompt = el('div', 'prompt');
  private readonly toastBox = el('div', 'toast');
  private readonly fade = el('div', 'fade');

  private readonly dialogue = el('div', 'panel dialogue');
  private readonly avatar = new Avatar();
  private readonly dlgName = el('span', 'dlg-name');
  private readonly dlgRole = el('span', 'dlg-role');
  private readonly dlgLive = el('span', 'live-badge');
  private readonly dlgJob = el('p', 'dlg-job');
  private readonly dlgText = el('p', 'dlg-text');
  private readonly textShown = el('span');
  private readonly textRest = el('span', 'dlg-rest');
  private readonly spoken = el('div', 'sr-only');

  private readonly taskButton: HTMLButtonElement;
  private readonly updateNote = el('div', 'update-note');
  private readonly updateText = el('span', 'update-text');
  private readonly updateLine = updateLine();
  private readonly updateCopy: HTMLButtonElement;
  private updateVersion = '';
  private copyTimer = 0;

  private readonly directory: DirectoryView;
  private readonly taskBox: TaskBox;
  private readonly laptop: LaptopView;
  private links: LinksView | null = null;
  private readonly floorsButton: HTMLButtonElement;
  private readonly floorBar = el('div', 'floor-bar');
  private readonly floorName = el('span', 'floor-name');

  private paper: Rgb = PARCHMENT;
  private ready = false;
  private met = 0;
  private promptText = '';
  private fadeValue = 0;
  private bannerTimer = 0;
  private toastTimer = 0;
  private revealFrame = 0;
  private chars: string[] = [];
  private shownChars = 0;

  private readonly office: OfficeInfo;

  constructor(
    root: HTMLElement,
    cb: UICallbacks,
    loadActivity: ActivityLoader,
    loadHistory: HistoryLoader | null = null,
    office: OfficeInfo = { name: 'Office', coworkers: 1 },
    loadTasks: TaskListLoader | null = null,
  ) {
    this.office = office;
    this.root = root;
    this.cb = cb;

    this.playButton = button('btn btn-play', 'Loading', () => cb.onPlay());
    this.reloadButton = button('btn', 'Reload', () => window.location.reload());
    this.chip = button('chip', '', () => {
      this.chip.blur();
      cb.onToggleDirectory();
    });

    this.floorsButton = button('floors-button', 'Floors', () => {
      this.floorsButton.blur();
      cb.onToggleLinks?.();
    });
    this.floorsButton.setAttribute('aria-label', 'Floors and linked offices');
    const back = button('btn btn-small', 'Floor 1', () => {
      back.blur();
      cb.onHomeFloor?.();
    });
    this.floorBar.append(this.floorName, back);
    this.floorBar.hidden = true;
    this.taskButton = button('btn dlg-task', 'Give a task', () => cb.onGiveTask?.());
    this.taskButton.append(el('kbd', 'for-keys', 'T'));

    const dismiss = button('update-close', '\u00d7', () => {
      dismiss.blur();
      cb.onDismissUpdate?.(this.updateVersion);
      this.setUpdate(null);
    });
    dismiss.setAttribute('aria-label', 'Dismiss the update note');
    this.updateCopy = button('btn btn-small update-copy', 'Copy', () => {
      this.updateCopy.blur();
      void this.copyUpdateLine();
    });
    this.updateCopy.setAttribute('aria-label', 'Copy the update line');
    const body = el('div', 'update-body');
    body.append(this.updateText, this.updateLine, this.updateCopy);
    this.updateNote.append(body, dismiss);
    this.updateNote.setAttribute('role', 'status');
    this.updateNote.hidden = true;

    this.fade.hidden = true;
    this.buildHud();
    this.buildDialogue();
    this.directory = new DirectoryView(
      root,
      () => cb.onCloseDirectory(),
      () => cb.onResetProgress(),
    );
    this.laptop = new LaptopView(root, () => cb.onCloseLaptop(), loadActivity, loadHistory, loadTasks);
    this.taskBox = new TaskBox(
      root,
      async (task) => (await cb.onSendTask?.(task)) ?? null,
      () => cb.onCloseTask?.(),
    );
    this.buildTitle();
    this.setProgress(0, 0);
    blockPageGestures();
  }

  applyArt(ui: Record<string, string>): void {
    void loadImage(ui['logo']).then((img) => {
      if (!img) return;
      img.className = 'logo';
      img.alt = '';
      img.draggable = false;
      // The logo only says Office, so any other name stays readable below it.
      if (this.office.name === 'Office') this.wordmark.classList.add('sr-only');
      this.brand.querySelector('.logo')?.remove();
      this.brand.prepend(img);
    });
    void loadImage(ui['panel']).then((img) => {
      if (!img) return;
      this.paper = applyPanelArt(this.root, img);
      this.directory.paper = this.paper;
    });
    const optional: [string, string | undefined][] = [
      ['title', ui['title_background'] ?? ui['title']],
      ['stick-base', ui['joystick_base']],
      ['stick-knob', ui['joystick_knob']],
    ];
    for (const [name, url] of optional) {
      void loadImage(url).then((img) => {
        if (!img) return;
        this.root.style.setProperty(`--art-${name}`, cssUrl(img));
        this.root.classList.add(`has-${name}-art`);
      });
    }
  }

  setLoading(fraction: number): void {
    const f = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
    this.ready = false;
    this.playButton.disabled = true;
    this.playButton.textContent = 'Loading';
    this.loadBar.classList.remove('is-done');
    this.loadBar.setAttribute('aria-valuenow', String(Math.round(f * 100)));
    this.loadFill.style.width = `${f * 100}%`;
  }

  setReady(): void {
    this.ready = true;
    this.playButton.disabled = false;
    this.loadBar.classList.add('is-done');
    this.refreshPlayLabel();
    this.playButton.focus({ preventScroll: true });
  }

  showError(message: string): void {
    this.errorText.textContent = message;
    this.errorBox.hidden = false;
    this.playButton.hidden = true;
    this.loadBar.hidden = true;
    this.title.classList.remove('is-gone');
    this.title.inert = false;
    this.root.classList.remove('is-playing');
    this.reloadButton.focus({ preventScroll: true });
  }

  hideTitle(): void {
    releaseFocus(this.title);
    this.title.inert = true;
    this.title.classList.add('is-gone');
    this.root.classList.add('is-playing');
  }

  setProgress(met: number, total: number): void {
    this.met = met;
    const text = `Met ${met} / ${total}`;
    this.chipText.textContent = text;
    this.chip.setAttribute('aria-label', `Staff directory, met ${met} of ${total}`);
    this.chip.classList.toggle('is-complete', total > 0 && met >= total);
    this.titleProgress.textContent = met > 0 ? `${text} coworkers so far` : '';
    this.refreshPlayLabel();
  }

  /** Boxes of the visible HUD parts, in css pixels from the corner of the game. */
  hudBoxes(): Rect[] {
    const origin = this.root.getBoundingClientRect();
    const boxes: Rect[] = [];
    for (const node of this.root.querySelectorAll(HUD)) {
      const { left, top, width, height } = node.getBoundingClientRect();
      if (width === 0 || height === 0 || getComputedStyle(node).visibility === 'hidden') continue;
      boxes.push({ left: left - origin.left, top: top - origin.top, width, height });
    }
    return boxes;
  }

  showBanner(roomName: string): void {
    window.clearTimeout(this.bannerTimer);
    this.banner.textContent = roomName;
    this.banner.classList.remove('is-on');
    // Reading layout restarts the CSS animation when a banner is already up.
    void this.banner.offsetWidth;
    this.banner.classList.add('is-on');
    this.bannerTimer = window.setTimeout(() => this.banner.classList.remove('is-on'), BANNER_MS);
  }

  /** Each hint is a key and what it does, separated by two spaces, or plain text. */
  setPrompt(...hints: (string | null)[]): void {
    const shown = hints.filter((hint): hint is string => !!hint);
    const text = shown.join('\n');
    if (text === this.promptText) return;
    this.promptText = text;
    this.prompt.hidden = shown.length === 0;
    this.prompt.replaceChildren(
      ...shown.map((hint) => {
        const parts = /^(\S{1,6})\s{2,}(.+)$/.exec(hint);
        return parts?.[1] && parts[2] ? keyHint(parts[1], parts[2]) : el('span', '', hint);
      }),
    );
  }

  /** How many slackers went back to work. Stays out of the way until there is something to count. */
  setProductivity(count: number): void {
    this.output.hidden = count <= 0;
    this.output.textContent = `Productivity +${count}`;
    this.output.classList.remove('is-up');
    void this.output.offsetWidth;
    this.output.classList.add('is-up');
  }

  showDialogue(view: DialogueView): void {
    window.cancelAnimationFrame(this.revealFrame);
    const isNpc = view.kind === 'npc';
    this.dialogue.classList.toggle('is-object', !isNpc);
    this.avatar.node.hidden = !isNpc;
    if (isNpc) this.avatar.set(view.portrait ?? '', view.name);
    this.dlgName.textContent = view.name;
    this.dlgName.style.color = readableOn(view.color, this.paper);
    this.dlgRole.textContent = view.role ?? '';
    this.dlgRole.hidden = !view.role;
    this.dlgLive.textContent = view.live?.label ?? '';
    this.dlgLive.hidden = !view.live;
    this.dlgLive.classList.toggle('is-working', view.live?.working === true);
    this.dlgJob.textContent = view.job ?? '';
    this.dlgJob.hidden = !view.job;
    this.taskButton.hidden = view.canGiveTask !== true;
    this.spoken.textContent = `${view.name}: ${view.text}`;

    this.chars = Array.from(view.text);
    this.dialogue.hidden = false;
    this.root.classList.add('is-talking');
    this.dlgText.scrollTop = 0;

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.reveal(this.chars.length);
      return;
    }
    this.reveal(0);
    let start = 0;
    const tick = (now: number): void => {
      start ||= now;
      this.reveal(Math.floor(((now - start) / 1000) * CHARS_PER_SECOND));
      this.followReveal();
      if (this.isRevealing()) this.revealFrame = window.requestAnimationFrame(tick);
    };
    this.revealFrame = window.requestAnimationFrame(tick);
  }

  finishReveal(): boolean {
    if (this.dialogue.hidden || !this.isRevealing()) return false;
    window.cancelAnimationFrame(this.revealFrame);
    this.reveal(this.chars.length);
    return true;
  }

  hideDialogue(): void {
    window.cancelAnimationFrame(this.revealFrame);
    this.dialogue.hidden = true;
    this.spoken.textContent = '';
    this.root.classList.remove('is-talking');
  }

  openTaskBox(name: string): void {
    this.taskBox.open(name);
  }

  blockTaskBox(note: string): void {
    this.taskBox.block(note);
  }

  closeTaskBox(): void {
    this.taskBox.close();
  }

  /** A note for the owner that the kit has a newer release. Null takes it away. */
  setUpdate(version: string | null): void {
    this.updateVersion = version ?? '';
    this.updateNote.hidden = version === null;
    this.updateText.textContent = version ? `Office update available: ${version}` : '';
    if (version === null) this.resetCopyButton();
  }

  private async copyUpdateLine(): Promise<void> {
    if (!(await copyText(UPDATE_LINE))) return;
    this.updateCopy.textContent = 'Copied!';
    window.clearTimeout(this.copyTimer);
    this.copyTimer = window.setTimeout(() => this.resetCopyButton(), COPIED_MS);
  }

  private resetCopyButton(): void {
    window.clearTimeout(this.copyTimer);
    this.copyTimer = 0;
    this.updateCopy.textContent = 'Copy';
  }

  openDirectory(entries: DirectoryEntry[], rooms: DirectoryRoom[]): void {
    this.directory.open(entries, rooms);
  }

  closeDirectory(): void {
    this.directory.close();
  }

  setLaptopArt(art: LaptopArt): void {
    this.laptop.setArt(art);
  }

  openLaptop(owner: LaptopOwner): void {
    this.laptop.open(owner);
  }

  closeLaptop(): void {
    this.laptop.close();
  }

  setupLinks(handlers: LinksHandlers): void {
    this.links = new LinksView(this.root, handlers);
    this.root.append(this.floorsButton);
  }

  openLinks(): void {
    this.links?.open();
  }

  closeLinks(): void {
    this.links?.close();
  }

  /** Which floor this is, with the way home. Null on Floor 1. */
  setFloor(text: string | null): void {
    this.floorName.textContent = text ?? '';
    this.floorBar.hidden = text === null;
    this.root.classList.toggle('is-visiting', text !== null);
  }

  /** The tag is a small note below the message. An aside leaves the middle of a short screen clear. */
  toast(text: string, tag?: string, ms = TOAST_MS, aside = false): void {
    window.clearTimeout(this.toastTimer);
    this.toastBox.textContent = text;
    this.toastBox.classList.toggle('has-tag', tag !== undefined);
    this.toastBox.classList.toggle('is-aside', aside);
    if (tag !== undefined) this.toastBox.append(el('span', 'toast-tag', tag));
    this.toastBox.classList.add('is-on');
    this.toastTimer = window.setTimeout(() => this.toastBox.classList.remove('is-on'), ms);
  }

  setFade(opacity01: number): void {
    const value = Number.isFinite(opacity01) ? Math.max(0, Math.min(1, opacity01)) : 0;
    if (value === this.fadeValue) return;
    this.fadeValue = value;
    this.fade.hidden = value === 0;
    this.fade.style.opacity = String(value);
  }

  private isRevealing(): boolean {
    return this.shownChars < this.chars.length;
  }

  /** The unrevealed part stays in the layout, invisible, so words never jump between lines. */
  private reveal(count: number): void {
    this.shownChars = Math.min(count, this.chars.length);
    this.textShown.textContent = this.chars.slice(0, this.shownChars).join('');
    this.textRest.textContent = this.chars.slice(this.shownChars).join('');
    this.dialogue.classList.toggle('is-revealed', !this.isRevealing());
  }

  /** Long lines on tiny screens scroll along with the reveal. */
  private followReveal(): void {
    const box = this.dlgText;
    if (box.scrollHeight <= box.clientHeight) return;
    const caret = this.textShown.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom;
    if (caret > 0) box.scrollTop += caret;
  }

  private refreshPlayLabel(): void {
    if (this.ready) this.playButton.textContent = this.met > 0 ? 'Continue' : 'Play';
  }

  private buildTitle(): void {
    this.playButton.disabled = true;
    this.loadBar.setAttribute('role', 'progressbar');
    this.loadBar.setAttribute('aria-label', 'Loading');
    this.loadBar.append(this.loadFill);

    this.errorBox.hidden = true;
    this.errorBox.setAttribute('role', 'alert');
    this.errorBox.append(this.errorText, this.reloadButton);

    const keys = el('p', 'controls for-keys');
    keys.append(
      keyHint('WASD', 'or arrows to walk'),
      keyHint('E', 'to talk'),
      keyHint('F', 'or Space to crack the whip'),
      keyHint('L', 'to use a laptop'),
      keyHint('M', 'for the directory'),
    );
    const touch = el('p', 'controls for-touch', 'Drag on the left to walk. Tap Talk to chat, Whip to wake slackers.');

    const { name, coworkers } = this.office;
    this.wordmark.textContent = name;
    const tagline =
      coworkers === 0
        ? 'A cozy office, waiting for its team.'
        : `${coworkers} ${coworkers === 1 ? 'coworker' : 'coworkers'}, one cozy office. Go say hi.`;
    this.brand.append(this.wordmark, el('p', 'tagline', tagline));
    const card = el('div', 'title-card');
    card.append(this.brand, ...(this.office.coworkers === 0 ? [setupNote()] : []), this.playButton, this.loadBar, this.titleProgress, this.errorBox, keys, touch);
    this.title.append(card);
    // Keeps focus on Play, so Enter still works after a stray click.
    this.title.addEventListener('mousedown', (e) => {
      if (!(e.target as Element).closest('button')) e.preventDefault();
    });
    this.root.append(this.title);
  }

  private buildHud(): void {
    this.chip.append(el('span', 'chip-icon'), this.chipText, el('kbd', 'for-keys', 'M'));
    this.prompt.hidden = true;
    this.output.hidden = true;
    for (const node of [this.banner, this.toastBox]) node.setAttribute('role', 'status');
    if (this.office.coworkers === 0) this.root.append(setupNote());
    this.root.append(
      this.fade,
      this.chip,
      this.floorBar,
      this.output,
      this.updateNote,
      this.prompt,
      this.banner,
      this.toastBox,
      el('div', 'rotate-hint', 'Rotate for a bigger view'),
    );
  }

  private buildDialogue(): void {
    this.dialogue.hidden = true;
    const next = el('span', 'dlg-next');
    const byKey = keyHint('E', 'Next');
    byKey.classList.add('for-keys');
    next.append(byKey, el('span', 'for-touch', 'Tap'), el('span', 'dlg-arrow'));

    const head = el('div', 'dlg-head');
    const who = el('div', 'dlg-who');
    who.append(this.dlgName, this.dlgRole, this.dlgLive);
    head.append(who, next);
    this.dlgText.append(this.textShown, this.textRest);
    // The live region below reads the whole line once instead of letter by letter.
    this.dlgText.setAttribute('aria-hidden', 'true');
    const body = el('div', 'dlg-body');
    body.append(head, this.dlgJob, this.dlgText);
    const inner = el('div', 'panel-inner dlg-inner');
    inner.append(this.avatar.node, body, this.taskButton);
    // A tap on the choice must not turn the page as well.
    this.taskButton.addEventListener('click', (e) => e.stopPropagation());
    this.dialogue.append(inner);
    this.dialogue.addEventListener('click', () => this.cb.onDialogueAdvance());

    this.spoken.setAttribute('aria-live', 'polite');
    this.root.append(this.dialogue, this.spoken);
  }
}
