import { drawGame, drawIcon, ICON_SIZE } from '../arcade/draw';
import { Effects } from '../arcade/effects';
import { HighScores } from '../arcade/scores';
import { ArcadeSession, RESUME_TIME } from '../arcade/session';
import { GAMES, gameInfo, idleInput, VIEW_H, VIEW_W, type ArcadeInput, type Dir, type GameId } from '../arcade/types';
import { ArcadeAudio } from '../audio/arcade';
import { isTouchDevice } from '../input/touch';
import { button, el, handleDialogKeys, releaseFocus } from './dom';

const KEY_DIRS: Readonly<Record<string, Dir>> = {
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
};
const ACTION_CODES: ReadonlySet<string> = new Set(['Space', 'Enter', 'NumpadEnter']);
const ARROWS: Readonly<Record<Dir, string>> = { up: '▲', down: '▼', left: '◀', right: '▶' };
/** Finger travel, in css pixels, that counts as a swipe rather than a tap. */
const SWIPE = 18;
/** The middle of the pad, as a share of its half width, where a thumb can rest without steering. */
const PAD_CENTER = 0.2;
/** The last moments of a game stay in view this long before the score covers them. */
const LAST_LOOK = 0.7;

/** What a thumb on the pad means, from its offset to the middle in half widths. */
export function padDirs(dx: number, dy: number, mode: 'sideways' | 'one' | 'both'): Dir[] {
  const across: Dir = dx < 0 ? 'left' : 'right';
  const along: Dir = dy < 0 ? 'up' : 'down';
  if (mode === 'sideways') return Math.abs(dx) < PAD_CENTER / 2 ? [] : [across];
  const x = Math.abs(dx);
  const y = Math.abs(dy);
  if (Math.hypot(x, y) < PAD_CENTER) return [];
  if (mode === 'one') return [x > y ? across : along];
  // Eight even slices: two directions at once near the corners.
  return [...(x > y * 0.414 ? [across] : []), ...(y > x * 0.414 ? [along] : [])];
}

/** The arcade cabinet overlay: screen, game picker, keys and on screen buttons. */
export class ArcadeView {
  private readonly session = new ArcadeSession(new HighScores());
  private readonly effects = new Effects();
  private readonly audio = new ArcadeAudio();
  private readonly overlay = el('div', 'arcade');
  private readonly cabinet = el('div', 'arcade-cabinet');
  private readonly title = el('h2', 'arcade-title');
  private readonly scoreLine = el('p', 'arcade-score');
  private readonly pauseButton: HTMLButtonElement;
  private readonly gamesButton: HTMLButtonElement;
  private readonly soundButton: HTMLButtonElement;
  private readonly screen = el('div', 'arcade-screen');
  private readonly canvas = el('canvas', 'arcade-canvas');
  private readonly picker = el('div', 'arcade-picker');
  private readonly message = el('div', 'arcade-message');
  private readonly hint = el('p', 'arcade-hint');
  private readonly cards = new Map<GameId, { node: HTMLButtonElement; best: HTMLElement }>();
  private readonly dpad = el('div', 'arcade-dpad');
  private readonly pads = new Map<Dir, HTMLButtonElement>();
  private readonly actionButton = el('button', 'arcade-action');

  /** Keys and buttons that are down, by name of the source. */
  private readonly held = new Map<string, Dir | 'fire'>();
  private turns: Dir[] = [];
  private action = false;
  private dragX = 0;
  private dragY = 0;
  private swipe: { id: number; x: number; y: number; moved: boolean } | null = null;
  /** The finger on the pad, and where it points. */
  private thumb: { id: number; dirs: Dir[] } | null = null;
  private touchSeen = false;
  private shown = '';
  private said = '';

  constructor(
    root: HTMLElement,
    private readonly onClose: () => void,
  ) {
    this.overlay.hidden = true;
    this.cabinet.setAttribute('role', 'dialog');
    this.cabinet.setAttribute('aria-modal', 'true');
    this.cabinet.setAttribute('aria-label', 'Arcade cabinet');
    this.cabinet.tabIndex = -1;

    const close = button('arcade-small arcade-close', '×', () => this.onClose());
    close.setAttribute('aria-label', 'Close the arcade');
    this.pauseButton = button('arcade-small', 'Pause', () => {
      this.session.togglePause();
      this.refresh();
    });
    const marquee = el('div', 'arcade-marquee');
    const names = el('div', 'arcade-names');
    names.append(this.title, this.scoreLine);
    this.gamesButton = button('arcade-small', 'Games', () => this.back());
    this.gamesButton.setAttribute('aria-label', 'Back to the games');
    this.soundButton = button('arcade-small arcade-sound', '♪', () => this.toggleSound());
    marquee.append(names, this.gamesButton, this.soundButton, this.pauseButton, close);
    this.showSound();

    this.canvas.width = VIEW_W;
    this.canvas.height = VIEW_H;
    this.canvas.setAttribute('aria-hidden', 'true');
    for (const game of GAMES) {
      const node = button('arcade-card', '', () => this.start(game.id));
      const best = el('span', 'arcade-card-best');
      const words = el('span', 'arcade-card-words');
      words.append(el('b', '', game.name), el('small', '', game.blurb));
      const icon = el('canvas', 'arcade-card-icon');
      icon.width = ICON_SIZE;
      icon.height = ICON_SIZE;
      icon.setAttribute('aria-hidden', 'true');
      const ink = icon.getContext?.('2d');
      if (ink) drawIcon(ink, game.id);
      node.append(icon, words, best);
      // Only a mouse that really moves, not one that happens to rest where the card appears.
      node.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse' || (!e.movementX && !e.movementY) || this.session.selected === game.id) return;
        this.session.select(game.id);
        this.refresh();
      });
      node.addEventListener('focus', () => {
        this.session.select(game.id);
        this.refresh();
      });
      this.cards.set(game.id, { node, best });
      this.picker.append(node);
    }
    this.message.setAttribute('role', 'status');
    this.screen.append(this.canvas, this.picker, this.message, el('div', 'arcade-scanlines'));
    this.bindScreen();

    for (const dir of ['up', 'left', 'right', 'down'] as const) {
      const pad = el('button', `arcade-pad to-${dir}`, ARROWS[dir]);
      pad.setAttribute('aria-label', `Move ${dir}`);
      pad.type = 'button';
      // Keyboard and assistive tech send a click with no pointer before it.
      pad.addEventListener('click', (e) => {
        if (e.detail === 0) this.steer(dir);
      });
      this.pads.set(dir, pad);
      this.dpad.append(pad);
    }
    this.bindDpad();
    this.bindAction();

    const deck = el('div', 'arcade-deck');
    deck.append(this.dpad, this.screen, this.actionButton);
    this.cabinet.append(marquee, deck, this.hint);
    this.overlay.append(this.cabinet);
    // A click must not move the focus onto a button, or Space would press it again instead of playing.
    this.cabinet.addEventListener('mousedown', (e) => {
      e.preventDefault();
      this.cabinet.focus({ preventScroll: true });
    });
    for (const type of ['pointerdown', 'pointerup', 'touchend'] as const) {
      this.overlay.addEventListener(type, () => this.audio.unlock(), { capture: true, passive: true });
    }
    handleDialogKeys(this.cabinet, this.screen);
    root.append(this.overlay);

    window.addEventListener?.(
      'pointerdown',
      (e) => {
        if (e.pointerType !== 'touch') return;
        if (this.touchSeen) return;
        this.touchSeen = true;
        this.overlay.classList.add('has-pads');
        if (!this.overlay.hidden) this.refresh(true);
      },
      true,
    );
  }

  setReducedMotion(reduced: boolean): void {
    this.effects.motion = !reduced;
    this.effects.clear();
    this.overlay.classList.toggle('is-still', reduced);
  }

  open(game: GameId): void {
    this.session.open(game);
    this.release();
    this.effects.clear();
    this.overlay.hidden = false;
    this.touchSeen ||= isTouchDevice();
    this.overlay.classList.toggle('has-pads', this.touchSeen);
    // Before the game's own listeners, so that nothing pressed here reaches the office.
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('keyup', this.onKeyUp, true);
    window.addEventListener('blur', this.onAway);
    window.addEventListener('pagehide', this.onAway);
    document.addEventListener('visibilitychange', this.onHidden);
    this.refresh(true);
    this.draw();
    this.cabinet.focus({ preventScroll: true });
  }

  close(): void {
    if (this.overlay.hidden) return;
    this.session.leave();
    this.release();
    this.effects.clear();
    this.audio.sleep();
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('keyup', this.onKeyUp, true);
    window.removeEventListener('blur', this.onAway);
    window.removeEventListener('pagehide', this.onAway);
    document.removeEventListener('visibilitychange', this.onHidden);
    releaseFocus(this.overlay);
    this.overlay.hidden = true;
  }

  /** Advances the running game by real elapsed seconds. */
  frame(elapsed: number): void {
    if (this.overlay.hidden) return;
    const { session, effects } = this;
    const dt = Math.min(Math.max(elapsed, 0), 0.1);
    // A hit holds the picture for a blink. Presses made meanwhile wait for the next step.
    if (session.paused || !effects.holds(dt)) session.update(dt, this.takeInput());
    for (const event of session.takeEvents()) {
      effects.add(event);
      this.audio.play(event.cue);
    }
    effects.update(session.paused ? 0 : dt, session.game);
    this.refresh();
    this.draw();
  }

  private takeInput(): ArcadeInput {
    const input = idleInput();
    for (const what of this.held.values()) input[what] = true;
    input.turns = this.turns;
    input.action = this.action;
    input.dragX = this.dragX;
    input.dragY = this.dragY;
    this.turns = [];
    this.action = false;
    this.dragX = 0;
    this.dragY = 0;
    return input;
  }

  private release(): void {
    this.held.clear();
    this.swipe = null;
    this.thumb = null;
    this.takeInput();
    for (const node of [...this.pads.values(), this.actionButton]) node.classList.remove('is-down');
  }

  private start(id: GameId): void {
    this.release();
    this.effects.clear();
    this.session.play(id);
    this.refresh();
    this.cabinet.focus({ preventScroll: true });
  }

  /** A direction from a key, a button or a swipe. */
  private steer(dir: Dir): void {
    if (this.session.game) {
      this.turns.push(dir);
      return;
    }
    this.session.move(dir === 'up' || dir === 'left' ? -1 : 1);
    const selected = this.cards.get(this.session.selected)!.node;
    if ([...this.cards.values()].some(({ node }) => node === document.activeElement)) selected.focus();
    this.refresh();
  }

  /** The action button, or a tap on the screen. */
  private press(): void {
    if (this.session.game) this.action = true;
    else this.start(this.session.selected);
  }

  private back(): void {
    if (!this.session.game) {
      this.onClose();
      return;
    }
    this.release();
    this.effects.clear();
    this.session.leave();
    this.refresh();
    this.cabinet.focus({ preventScroll: true });
  }

  private toggleSound(): void {
    this.audio.toggle();
    this.audio.unlock();
    this.showSound();
    this.audio.play('paddle');
  }

  private showSound(): void {
    this.soundButton.classList.toggle('is-off', this.audio.muted);
    this.soundButton.setAttribute('aria-label', this.audio.muted ? 'Turn sound on' : 'Turn sound off');
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    const target = event.target as Node;
    // Something on top of the arcade, such as the passcode box, keeps its own keys.
    if (target !== document.body && !this.overlay.contains(target)) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.code === 'Tab') return;
    event.stopPropagation();
    this.audio.unlock();
    const onButton = (target as Element).closest?.('button') != null;
    // Enter and Space press a button that has the focus, as everywhere else.
    if (onButton && ACTION_CODES.has(event.code)) return;

    const dir = KEY_DIRS[event.code];
    if (dir) {
      event.preventDefault();
      this.held.set(event.code, dir);
      if (!event.repeat) this.steer(dir);
    } else if (ACTION_CODES.has(event.code)) {
      event.preventDefault();
      this.held.set(event.code, 'fire');
      if (!event.repeat) this.press();
    } else if (event.code === 'KeyP') {
      event.preventDefault();
      if (!event.repeat) this.session.togglePause();
      this.refresh();
    } else if (event.code === 'KeyM') {
      event.preventDefault();
      if (!event.repeat) this.toggleSound();
    } else if (event.code === 'Escape') {
      event.preventDefault();
      if (!event.repeat) this.back();
    }
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.held.delete(event.code);
  };

  private readonly onAway = (): void => {
    this.release();
    this.session.pause();
    // The page may never come back, so the score so far is kept right away.
    this.session.save();
    this.refresh();
  };

  private readonly onHidden = (): void => {
    if (document.visibilityState === 'hidden') this.onAway();
  };

  /** The whole pad is one control, so a thumb can slide from one direction to the next. */
  private bindDpad(): void {
    const { dpad } = this;
    dpad.addEventListener('pointerdown', (e) => {
      if (this.thumb) return;
      e.preventDefault();
      this.thumb = { id: e.pointerId, dirs: [] };
      hold(dpad, e.pointerId);
      this.aim(e);
    });
    dpad.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.thumb?.id) this.aim(e);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      dpad.addEventListener(type, (e) => {
        if (e.pointerId !== this.thumb?.id) return;
        this.point([]);
        this.thumb = null;
      });
    }
  }

  private aim(e: PointerEvent): void {
    const box = this.dpad.getBoundingClientRect();
    const dx = (e.clientX - box.left) / Math.max(box.width / 2, 1) - 1;
    const dy = (e.clientY - box.top) / Math.max(box.height / 2, 1) - 1;
    const kind = this.session.game?.kind;
    const dirs = padDirs(dx, dy, kind === 'bricks' ? 'sideways' : kind === 'shooter' ? 'both' : 'one');
    // Sliding over the middle keeps the last direction.
    if (dirs.length > 0) this.point(dirs);
  }

  private point(dirs: Dir[]): void {
    if (!this.thumb) return;
    const before = this.thumb.dirs;
    this.thumb.dirs = dirs;
    for (const [dir, pad] of this.pads) {
      const on = dirs.includes(dir);
      pad.classList.toggle('is-down', on);
      if (on && this.session.game) this.held.set(`pad-${dir}`, dir);
      else this.held.delete(`pad-${dir}`);
      if (on && !before.includes(dir)) this.steer(dir);
    }
  }

  private bindAction(): void {
    const node = this.actionButton;
    node.type = 'button';
    node.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      hold(node, e.pointerId);
      this.press();
      node.classList.add('is-down');
      if (this.session.game) this.held.set('pad-fire', 'fire');
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      node.addEventListener(type, () => {
        node.classList.remove('is-down');
        this.held.delete('pad-fire');
      });
    }
    node.addEventListener('click', (e) => {
      if (e.detail === 0) this.press();
    });
  }

  /** Swipe to steer the snake, drag to move the paddle, drag to fly and fire, tap to carry on. */
  private bindScreen(): void {
    this.screen.addEventListener('pointerdown', (e) => {
      if (this.swipe || !this.session.game || (e.target as Element).closest?.('button')) return;
      e.preventDefault();
      this.swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
      hold(this.screen, e.pointerId);
      const { game, paused } = this.session;
      if (game.kind === 'shooter' && game.status === 'playing' && !paused) this.held.set('screen', 'fire');
    });
    this.screen.addEventListener('pointermove', (e) => {
      const { swipe, session } = this;
      if (!swipe || e.pointerId !== swipe.id || !session.game) return;
      const dx = e.clientX - swipe.x;
      const dy = e.clientY - swipe.y;
      if (session.game.kind === 'snake') {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE) return;
        this.turns.push(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up');
      } else {
        if (!swipe.moved && Math.hypot(dx, dy) < 6) return;
        const scale = VIEW_W / Math.max(this.canvas.getBoundingClientRect().width, 1);
        if (!session.paused) {
          this.dragX += dx * scale * 1.2;
          this.dragY += dy * scale * 1.2;
        }
      }
      Object.assign(swipe, { x: e.clientX, y: e.clientY, moved: true });
    });
    const end = (e: PointerEvent, tapped: boolean): void => {
      if (!this.swipe || e.pointerId !== this.swipe.id) return;
      const fired = this.held.delete('screen');
      if (tapped && !this.swipe.moved && !(fired && this.session.game?.status === 'playing')) this.press();
      this.swipe = null;
    };
    this.screen.addEventListener('pointerup', (e) => end(e, true));
    this.screen.addEventListener('pointercancel', (e) => end(e, false));
  }

  private draw(): void {
    const ctx = this.canvas.getContext?.('2d');
    if (ctx) drawGame(ctx, this.session.game, this.effects);
  }

  /** Brings the words around the picture up to date, touching the page only when something changed. */
  private refresh(all = false): void {
    const { session } = this;
    const { game, selected, paused, newBest } = session;
    const info = gameInfo(selected);
    const best = session.scores.get(selected);
    const lives = game && game.kind !== 'snake' ? game.lives : null;
    const level = game?.kind === 'bricks' ? game.level : null;
    const words = this.words();
    const key = [!!game, selected, paused, newBest, game?.status, game?.score, best, lives, level, ...words].join('|');
    if (key === this.shown && !all) return;
    this.shown = key;

    this.title.textContent = game ? info.name : 'Arcade';
    const parts = game
      ? [
          `Score ${game.score}`,
          `Best ${Math.max(best, game.score)}`,
          ...(level === null ? [] : [`Level ${level}`]),
          ...(lives === null ? [] : [`Lives ${lives}`]),
        ]
      : ['Pick a game'];
    this.scoreLine.textContent = parts.join('   ');
    this.scoreLine.classList.toggle('is-best', !!game && newBest && session.bestBefore > 0);
    this.picker.hidden = !!game;
    for (const [id, card] of this.cards) {
      const score = session.scores.get(id);
      card.node.classList.toggle('is-selected', id === selected);
      card.node.setAttribute('aria-current', String(id === selected));
      card.best.textContent = score > 0 ? `Best ${score}` : 'No score yet';
    }

    const text = words.join('|');
    if (text !== this.said || all) {
      this.said = text;
      this.message.hidden = words.length === 0;
      this.message.replaceChildren(
        ...words.map((line, i) => el('p', i === 0 ? 'arcade-headline' : 'arcade-line', line)),
      );
    }
    // While the game is in play its picture stays clear, with the words below the action.
    this.message.classList.toggle('is-clear', game?.status === 'playing' && !paused);
    this.gamesButton.hidden = !game;
    this.pauseButton.hidden = game?.status !== 'playing';
    this.pauseButton.textContent = paused ? 'Resume' : 'Pause';

    const vertical = !game || info.vertical;
    this.dpad.classList.toggle('is-flat', !vertical);
    for (const dir of ['up', 'down'] as const) this.pads.get(dir)!.classList.toggle('is-unused', !vertical);
    this.actionButton.textContent = !game
      ? 'Play'
      : paused
        ? 'Resume'
        : game.status === 'over'
          ? 'Again'
          : game.status === 'ready'
            ? 'Start'
            : info.action;
    // The snake only steers, so the button is out of the way while it runs. The same goes for a ball in play.
    const idle = game?.kind === 'snake' || (game?.kind === 'bricks' && !game.serving);
    this.actionButton.classList.toggle('is-unused', idle && game?.status === 'playing' && !paused);
    this.hint.textContent = game
      ? `${info.keys}, P pauses, M is sound, Esc goes back to the games`
      : 'Arrows choose, Space or Enter starts, M is sound, Esc returns to the office';
  }

  private words(): string[] {
    const { game, paused, newBest, selected, resumeIn } = this.session;
    if (!game) return [];
    const info = gameInfo(selected);
    const press = this.touchSeen ? 'Tap' : 'Press Space';
    if (paused) return ['Paused', `${press} to resume`];
    if (game.status === 'ready') {
      return [info.name, info.blurb, this.touchSeen ? info.touch : info.keys, `${press} to start`];
    }
    if (game.status === 'over') {
      if (game.overFor < LAST_LOOK) return [];
      const full = game.kind === 'snake' && game.won;
      return [
        full ? 'The board is full, you win!' : 'Game over',
        `Score ${game.score}`,
        newBest ? 'New high score!' : `High score ${this.session.scores.get(selected)}`,
        `${press} to play again`,
      ];
    }
    if (resumeIn > 0) return [String(Math.ceil((resumeIn / RESUME_TIME) * 3))];
    if (game.kind !== 'bricks' || !game.serving) return [];
    return [`Level ${game.level}`, `${press} to launch`];
  }
}

function hold(node: Element, pointerId: number): void {
  try {
    node.setPointerCapture(pointerId);
  } catch {
    // The pointer may already be gone, the up and cancel handlers still cover it.
  }
}
