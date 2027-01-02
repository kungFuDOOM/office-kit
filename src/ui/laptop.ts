import { repoLaptop } from '../content/laptops';
import { hash } from '../content/staff';
import { feedFor, timeAgo } from '../laptop/botFeed';
import type { Activity, ActivityItem } from '../laptop/feed';
import type { BotHistory, HistoryLoader, HistoryTask } from '../laptop/history';
import type { ActivityLoader } from '../laptop/load';
import type { GivenTask, TaskListLoader } from '../live/ownerTasks';
import type { FloorTask, ShareLevel } from '../links/types';
import { cssUrl, loadImage } from './art';
import { Avatar, button, el, handleDialogKeys, releaseFocus } from './dom';
import { Showcase } from './showcase';
import type { LiveNote } from './ui';

export interface LaptopOwner {
  id: string;
  name: string;
  role: string;
  /** Resolved url. */
  portrait: string;
  live?: LiveNote;
  /** Set for a coworker of another office. Only what that office shares is shown. */
  shared?: SharedLaptop;
  /** Owner only: also list the tasks given to this coworker. */
  showTasks?: boolean;
}

export interface SharedLaptop {
  officeName: string;
  level: ShareLevel;
  /** Null when the history could not be fetched. */
  load(): Promise<FloorTask[] | null>;
  shotUrl(id: number): string;
}

/** Resolved urls. Anything missing is replaced with plain colors. */
export interface LaptopArt {
  frame: string;
  base: string;
  icon: string;
}

const localShot = (id: number): string => `/api/shot?id=${id}`;

function plural(count: number, one: string): string {
  return `${count} ${one}${count === 1 ? '' : 's'}`;
}

function message(title: string, text: string): HTMLElement {
  const box = el('div', 'laptop-message');
  box.append(el('b', '', title), el('p', '', text));
  return box;
}

/** Remote text only ever goes in as text, and the link was rebuilt from checked parts when the file was read. */
function workItem(item: ActivityItem): HTMLElement {
  const link = el('a', item.type === 'pr' ? `work is-${item.state}` : 'work');
  link.href = item.url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  const place = item.type === 'pr' ? `${item.repo} #${item.number}` : item.repo;
  link.append(
    el('span', 'work-tag', item.type === 'pr' ? `PR ${item.state}` : 'commit'),
    el('span', 'work-title', item.title),
    el('span', 'work-meta', `${place} \u00b7 ${timeAgo(item.at)}`),
  );
  const row = el('li');
  row.append(link);
  return row;
}

const DELIVERY: Readonly<Record<GivenTask['delivery'], string>> = {
  delivered: 'Delivered',
  failed: 'Not delivered',
  pending: 'Not confirmed',
};

function givenList(tasks: readonly GivenTask[]): HTMLElement[] {
  if (tasks.length === 0) return [];
  const list = el('ol', 'history-updates');
  for (const { task, at, delivery } of tasks) {
    const item = el('li', 'history-update');
    item.append(el('time', 'history-time', `${timeAgo(at)}, ${DELIVERY[delivery]}`), el('p', 'given-task', task));
    list.append(item);
  }
  return [el('p', 'laptop-count', 'Tasks you gave'), list];
}

function stamp(at: string): string {
  return timeAgo(at);
}

/** What a laptop without any history has to say. */
const QUIET_LINES = [
  'A clean desktop, one tidy folder and a plant wallpaper. Ready for the first task.',
  'No history yet. The cursor is blinking with great enthusiasm.',
  'Nothing to report. The to-do list is enjoying its quiet moment.',
  'Fresh as a new notebook. Work shows up here after a check-in.',
];

function quietLine(id: string): string {
  return QUIET_LINES[hash(id) % QUIET_LINES.length]!;
}

export class LaptopView {
  private readonly root: HTMLElement;
  private readonly load: ActivityLoader;
  private readonly loadHistory: HistoryLoader | null;
  private readonly loadTasks: TaskListLoader | null;
  private readonly overlay = el('div', 'laptop');
  private readonly dialog = el('div', 'laptop-window');
  private readonly avatar = new Avatar();
  private readonly title = el('h2');
  private readonly note = el('p', 'laptop-note');
  private readonly live = el('p', 'laptop-live');
  private readonly head = el('header', 'laptop-head');
  private readonly scroller = el('div', 'laptop-scroll');
  private readonly lightbox = el('div', 'laptop-lightbox');
  private readonly lightboxImage = el('img', 'laptop-lightbox-image');
  /** Goes up with every open and close, so a slow download cannot fill somebody else's screen. */
  private visit = 0;
  private showcase: Showcase | null = null;
  private shotUrl: (id: number) => string = localShot;

  constructor(
    root: HTMLElement,
    onClose: () => void,
    load: ActivityLoader,
    loadHistory: HistoryLoader | null = null,
    loadTasks: TaskListLoader | null = null,
  ) {
    this.root = root;
    this.loadTasks = loadTasks;
    this.load = load;
    this.loadHistory = loadHistory;
    this.dialog.setAttribute('role', 'dialog');
    this.dialog.setAttribute('aria-modal', 'true');
    this.dialog.tabIndex = -1;

    const close = button('btn btn-close', '\u00d7', onClose);
    close.setAttribute('aria-label', 'Close laptop');
    const titles = el('div', 'laptop-titles');
    titles.append(this.title, this.note);
    this.head.append(this.avatar.node, titles, close);

    this.scroller.tabIndex = 0;
    this.scroller.setAttribute('role', 'region');

    const screen = el('div', 'laptop-screen');
    screen.append(this.head, this.live, this.scroller);
    const lid = el('div', 'laptop-lid');
    lid.append(screen);
    this.dialog.append(lid, el('div', 'laptop-deck'));
    this.overlay.append(this.dialog);
    this.lightbox.hidden = true;
    this.lightboxImage.alt = '';
    this.lightbox.append(this.lightboxImage);
    this.overlay.append(this.lightbox);
    this.overlay.hidden = true;
    root.append(this.overlay);

    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) onClose();
    });
    this.lightbox.addEventListener('click', () => this.closeShot());
    handleDialogKeys(this.dialog, this.scroller);
    this.dialog.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.lightbox.hidden) {
        e.preventDefault();
        this.closeShot();
        return;
      }
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key === 'ArrowLeft') this.showcase?.flip(-1);
      if (e.key === 'ArrowRight') this.showcase?.flip(1);
    });
  }

  setArt(art: LaptopArt): void {
    for (const name of ['frame', 'base'] as const) {
      void loadImage(art[name]).then((img) => {
        if (!img) return;
        this.root.style.setProperty(`--art-laptop-${name}`, cssUrl(img));
        this.root.classList.add(`has-laptop-${name}`);
      });
    }
    void loadImage(art.icon).then((img) => {
      if (!img) return;
      img.className = 'laptop-icon';
      img.alt = '';
      img.draggable = false;
      this.head.prepend(img);
    });
  }

  open(owner: LaptopOwner): void {
    const visit = ++this.visit;
    this.avatar.set(owner.portrait, owner.name);
    this.title.textContent = `${owner.name}'s laptop`;
    this.dialog.setAttribute('aria-label', `${owner.name}'s laptop`);
    this.note.textContent = '';
    this.showLive(owner.live);
    this.showcase = null;
    this.closeShot();
    this.overlay.hidden = false;
    this.dialog.classList.remove('is-job', 'is-light');
    this.dialog.classList.toggle('is-repo', !owner.shared && repoLaptop(owner.id) !== null);
    this.shotUrl = owner.shared ? (id) => owner.shared!.shotUrl(id) : localShot;
    this.scroller.setAttribute('aria-label', 'Work history');
    this.scroller.replaceChildren(message('Starting up...', 'Fetching recent work.'));
    this.scroller.focus({ preventScroll: true });
    void this.fill(owner, visit);
  }

  close(): void {
    this.visit += 1;
    if (this.overlay.hidden) return;
    releaseFocus(this.overlay);
    this.overlay.hidden = true;
    this.closeShot();
    this.showcase = null;
    this.scroller.replaceChildren();
  }

  private async fill(owner: LaptopOwner, visit: number): Promise<void> {
    // Another office's laptop never touches the history or the activity file of this one.
    if (owner.shared) {
      const tasks = owner.shared.level === 'status' ? [] : await owner.shared.load();
      if (visit === this.visit) this.renderShared(owner.name, owner.shared, tasks);
      return;
    }
    const tasks = owner.showTasks && this.loadTasks ? this.loadTasks(owner.id) : null;
    const history = this.loadHistory ? await this.loadHistory(owner.id) : null;
    if (visit !== this.visit) return;
    // Project pictures live in the activity file, even after sync has stored the repo list.
    const activity = repoLaptop(owner.id) !== null ? await this.load() : null;
    if (visit !== this.visit) return;
    const given = tasks ? ((await tasks)?.tasks ?? []) : [];
    if (visit !== this.visit) return;
    this.render(owner, history, activity, given);
  }

  private render(owner: LaptopOwner, history: BotHistory | null, activity: Activity | null, given: readonly GivenTask[]): void {
    const parts: HTMLElement[] = givenList(given);
    const shown = (history?.tasks ?? []).filter((task) => task.summary || task.updates.length > 0 || task.shots.length > 0);
    const latest = shown[0];
    const hasHistoryShot = shown.some((task) => task.shots.length > 0);
    const feed = activity ? feedFor(owner.id, activity) : null;
    this.showcase = feed && feed.projects.length > 0 ? new Showcase(feed.projects) : null;
    const showcaseNode = this.showcase?.node ?? null;

    if (latest) {
      parts.push(this.taskCard(latest, true));
      if (latest.shots.length > 0) parts.push(this.shotRow(latest, false));
      if (!hasHistoryShot && showcaseNode) parts.push(showcaseNode);
      if (latest.updates.length > 0) parts.push(this.updateFeed(latest));
      const earlier = shown.slice(1);
      if (earlier.length > 0) {
        parts.push(el('p', 'laptop-count', 'Earlier tasks'));
        for (const task of earlier) parts.push(this.earlierTask(task));
      }
    } else {
      parts.push(message('Nothing recorded yet', quietLine(owner.id)));
      if (showcaseNode) parts.push(showcaseNode);
    }

    if (hasHistoryShot && showcaseNode) parts.push(showcaseNode);

    const repos = history?.repos ?? [];
    if (repos.length > 0) {
      parts.push(el('p', 'laptop-count', `${plural(repos.filter((item) => item.type === 'commit').length, 'recent commit')}, ${plural(repos.filter((item) => item.type === 'pr').length, 'pull request')}`));
      const list = el('ul', 'work-list');
      list.append(...repos.map((item) => workItem({
        type: item.type,
        repo: item.repo,
        title: item.title,
        url: item.url,
        at: item.at,
        ...(item.type === 'pr' ? { number: item.number ?? 0, state: (item.state as 'open' | 'merged' | 'closed') ?? 'open' } : {}),
      } as ActivityItem)));
      parts.push(list);
    } else if (feed && feed.items.length > 0) {
      this.note.textContent = '';
      const pulls = feed.items.filter((item) => item.type === 'pr').length;
      const list = el('ul', 'work-list');
      list.append(...feed.items.map(workItem));
      parts.push(
        el('p', 'laptop-count', `${plural(feed.items.length - pulls, 'recent commit')}, ${plural(pulls, 'pull request')}`),
        list,
      );
    }

    this.scroller.scrollTop = 0;
    this.scroller.replaceChildren(...parts);
  }

  private renderShared(name: string, shared: SharedLaptop, tasks: FloorTask[] | null): void {
    const { officeName, level } = shared;
    const parts: HTMLElement[] = [];
    if (level === 'status') {
      parts.push(message('Only desk status is shared', `${officeName} shares whether ${name} is working, and nothing else. Task titles, history and screenshots stay private.`));
    } else if (!tasks) {
      parts.push(message('Could not load the history', `${officeName} did not answer. Close the laptop and try again.`));
    } else {
      if (level === 'titles') parts.push(el('p', 'laptop-count', `${officeName} shares task titles only`));
      if (tasks.length === 0) parts.push(message('Nothing recorded yet', quietLine(name)));
      tasks.forEach((task, i) => {
        if (i === 0) {
          parts.push(this.taskCard(task, true));
          if (task.shots.length > 0) parts.push(this.shotRow(task, false));
          if (task.updates.length > 0) parts.push(this.updateFeed(task));
        } else {
          parts.push(this.earlierTask(task));
        }
      });
    }
    this.scroller.scrollTop = 0;
    this.scroller.replaceChildren(...parts);
  }

  private fillTask(card: HTMLElement, task: HistoryTask): void {
    const state = task.state === 'done' ? 'Done' : 'In progress';
    card.append(el('p', 'history-state', state));
    if (task.summary) card.append(el('p', 'history-summary', task.summary));
    if (task.project) card.append(el('p', 'history-project', task.project));
    card.append(el('p', 'history-time', stamp(task.started_at)));
  }

  private taskCard(task: HistoryTask, lead: boolean): HTMLElement {
    const card = el('article', lead ? 'history-task is-lead' : 'history-task');
    this.fillTask(card, task);
    return card;
  }

  private earlierTask(task: HistoryTask): HTMLElement {
    const block = el('div', 'history-earlier');
    const updates = task.updates.length > 0 ? this.updateFeed(task) : null;
    if (updates) {
      updates.hidden = true;
      const open = button('history-task history-open', '', () => {
        const show = updates.hidden;
        updates.hidden = !show;
        open.setAttribute('aria-expanded', show ? 'true' : 'false');
      });
      open.setAttribute('aria-expanded', 'false');
      this.fillTask(open, task);
      block.append(open);
    } else {
      block.append(this.taskCard(task, false));
    }
    if (task.shots.length > 0) block.append(this.shotRow(task, true));
    if (updates) block.append(updates);
    return block;
  }

  private updateFeed(task: HistoryTask): HTMLElement {
    const list = el('ol', 'history-updates');
    for (const update of task.updates) {
      const item = el('li', 'history-update');
      item.append(el('time', 'history-time', stamp(update.at)), el('p', '', update.text));
      list.append(item);
    }
    return list;
  }

  private shotRow(task: HistoryTask, earlier: boolean): HTMLElement {
    const row = el('div', earlier ? 'history-shots is-compact' : 'history-shots');
    for (const shot of task.shots) {
      const img = el('img', 'history-shot');
      img.src = this.shotUrl(shot.id);
      img.alt = earlier ? 'Screenshot of earlier work' : 'Screenshot of the latest work';
      if (earlier) img.loading = 'lazy';
      const open = button('history-shot-open', '', () => this.openShot(img.src));
      open.setAttribute('aria-label', earlier ? 'Enlarge earlier screenshot' : 'Enlarge screenshot');
      open.append(img);
      row.append(open);
    }
    return row;
  }

  private openShot(src: string): void {
    this.lightboxImage.src = src;
    this.lightbox.hidden = false;
  }

  private closeShot(): void {
    this.lightbox.hidden = true;
    this.lightboxImage.removeAttribute('src');
  }

  private showLive(live: LiveNote | undefined): void {
    this.live.hidden = !live;
    if (!live) return;
    const badge = el('span', live.working ? 'live-badge is-working' : 'live-badge', live.label);
    this.live.replaceChildren(badge, el('span', '', live.task ?? (live.working ? 'At the desk right now.' : 'Taking a break.')));
  }
}
