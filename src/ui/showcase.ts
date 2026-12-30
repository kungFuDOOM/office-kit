import { timeAgo, type Project } from '../laptop/botFeed';
import type { Preview } from '../laptop/feed';
import { assetUrl } from '../world/loader';
import { button, el } from './dom';

function link(className: string, url: string): HTMLAnchorElement {
  const node = el('a', className);
  node.href = url;
  node.target = '_blank';
  node.rel = 'noopener noreferrer';
  return node;
}

/** Stands in for a picture that does not exist or does not load. */
function noPreview(repo: string): HTMLElement {
  const card = el('div', 'shot shot-none');
  const icon = el('span', 'shot-icon', Array.from(repo)[0]?.toUpperCase() ?? '?');
  icon.setAttribute('aria-hidden', 'true');
  card.append(icon, el('b', '', 'No preview'), el('span', '', `There is no picture of ${repo} right now.`));
  return card;
}

function shot(preview: Preview, onError: () => void): HTMLElement {
  const node = link('shot', preview.site);
  node.setAttribute('aria-label', `Open ${preview.repo}`);
  const img = el('img');
  img.alt = `Screenshot of ${preview.repo}`;
  img.width = 640;
  img.height = 360;
  img.draggable = false;
  img.addEventListener('load', () => node.classList.add('is-loaded'));
  img.addEventListener('error', onError);
  // The file name stays the same between deployments, so the time keeps an old picture out of the way.
  img.src = `${assetUrl(preview.image)}?v=${Date.parse(preview.at)}`;
  const open = el('span', 'shot-open', 'Open');
  open.setAttribute('aria-hidden', 'true');
  node.append(img, open);
  return node;
}

/** The picture of a coder's latest project, with buttons to flip through the ones before it. */
export class Showcase {
  readonly node = el('section', 'showcase');
  private readonly projects: readonly Project[];
  private readonly frame = el('div', 'showcase-frame');
  private readonly name = el('b', 'showcase-name');
  private readonly commit = link('showcase-commit', '');
  private readonly when = el('span', 'showcase-when');
  private readonly count = el('span', 'showcase-count');
  /** Kept, so flipping back does not load a picture again. */
  private readonly shots = new Map<number, HTMLElement>();
  private index = 0;

  constructor(projects: readonly Project[]) {
    this.projects = projects;
    this.node.setAttribute('aria-label', 'Latest projects');
    const info = el('div', 'showcase-info');
    const about = el('div', 'showcase-about');
    about.setAttribute('aria-live', 'polite');
    about.append(this.name, this.commit, this.when);
    info.append(about);
    if (projects.length > 1) {
      const flip = (label: string, text: string, step: number): HTMLElement => {
        const node = button('btn showcase-flip', text, () => this.flip(step));
        node.setAttribute('aria-label', label);
        return node;
      };
      // Not the arrows that some phones turn into emoji.
      const nav = el('div', 'showcase-nav');
      nav.append(flip('Newer project', '\u25c4', -1), this.count, flip('Older project', '\u25ba', 1));
      info.append(nav);
    }
    this.node.append(this.frame, info);
    this.show();
  }

  /** Goes around at both ends. */
  flip(step: number): void {
    const { length } = this.projects;
    if (length < 2) return;
    this.index = (this.index + step + length) % length;
    this.show();
  }

  private show(): void {
    const { index } = this;
    const project = this.projects[index];
    if (!project) return;
    this.name.textContent = project.repo;
    this.commit.textContent = project.title;
    this.commit.href = project.url;
    this.when.textContent = `${index === 0 ? 'Last worked on' : 'Worked on'} ${timeAgo(project.at)}`;
    this.count.textContent = `${index + 1} / ${this.projects.length}`;
    if (!this.shots.has(index)) this.shots.set(index, this.makeShot(index, project));
    this.frame.replaceChildren(this.shots.get(index)!);
  }

  private makeShot(index: number, { repo, preview }: Project): HTMLElement {
    if (!preview) return noPreview(repo);
    return shot(preview, () => {
      this.shots.set(index, noPreview(repo));
      if (index === this.index) this.show();
    });
  }
}
