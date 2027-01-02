import type { Vec2 } from '../types';
import type { Input } from './input';

/** Finger travel, in css px, for full speed. */
const STICK_RADIUS = 52;
/** The base trails the finger past this distance so reversing stays quick. */
const STICK_LEASH = STICK_RADIUS * 1.3;

export function isTouchDevice(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true;
}

/** Drag offset to a -1..1 vector, rescaled so speed ramps up from zero at the deadzone edge. */
export function stickVector(dx: number, dy: number, radius: number, deadzone = 0.18): Vec2 {
  const distance = Math.hypot(dx, dy);
  const amount = distance / radius;
  if (!(radius > 0) || !Number.isFinite(amount) || amount <= deadzone) return { x: 0, y: 0 };
  const strength = Math.min(1, (amount - deadzone) / (1 - deadzone));
  return { x: (dx / distance) * strength + 0, y: (dy / distance) * strength + 0 };
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

function capture(node: Element, pointerId: number): void {
  try {
    node.setPointerCapture(pointerId);
  } catch {
    // The pointer may already be gone, the up and cancel handlers still cover it.
  }
}

export class TouchControls {
  private readonly root: HTMLElement;
  private readonly input: Input;
  private readonly layer = make('div', 'touch');
  private readonly zone = make('div', 'stick-zone');
  private readonly stick = make('div', 'stick');
  private readonly knob = make('div', 'stick-knob');
  private readonly talk = make('button', 'talk');
  private readonly talkLabel = make('span', 'talk-label');
  private readonly whip = make('button', 'whip');
  private readonly whipLabel = make('span', 'whip-label');
  private readonly laptop = make('button', 'laptop-button');
  private readonly laptopLabel = make('span', 'laptop-label');

  private touchSeen = isTouchDevice();
  private wanted = false;
  private shown = false;
  private talkEnabled = false;
  private stickPointer: number | null = null;
  private talkPointer: number | null = null;
  private whipPointer: number | null = null;
  private laptopPointer: number | null = null;
  private originX = 0;
  private originY = 0;

  constructor(root: HTMLElement, input: Input) {
    this.root = root;
    this.input = input;

    this.stick.append(this.knob);
    this.talk.type = 'button';
    this.talk.tabIndex = -1;
    this.talkLabel.textContent = 'Talk';
    this.talk.append(this.talkLabel);
    this.talk.setAttribute('aria-disabled', 'true');
    this.layer.hidden = true;
    this.whip.type = 'button';
    this.whip.tabIndex = -1;
    this.whipLabel.textContent = 'Whip';
    this.whip.append(this.whipLabel);
    this.laptop.type = 'button';
    this.laptop.tabIndex = -1;
    this.laptop.hidden = true;
    this.laptopLabel.textContent = 'Laptop';
    this.laptop.append(this.laptopLabel);
    this.layer.append(this.zone, this.stick, this.laptop, this.whip, this.talk);
    root.append(this.layer);

    this.zone.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.startStick(e);
    });
    this.zone.addEventListener('pointermove', this.onStickMove);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      this.zone.addEventListener(type, (e) => {
        if (e.pointerId === this.stickPointer) this.endStick();
      });
      this.talk.addEventListener(type, (e) => {
        if (e.pointerId === this.talkPointer) this.endTalkPress();
      });
      this.whip.addEventListener(type, (e) => {
        if (e.pointerId === this.whipPointer) this.endWhipPress();
      });
      this.laptop.addEventListener(type, (e) => {
        if (e.pointerId === this.laptopPointer) this.endLaptopPress();
      });
    }

    this.talk.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (!this.talkEnabled || this.talkPointer !== null) return;
      this.talkPointer = e.pointerId;
      capture(this.talk, e.pointerId);
      this.talk.classList.add('is-down');
      this.input.pressInteract();
    });
    // Assistive tech sends a click with no pointer sequence before it.
    this.talk.addEventListener('click', (e) => {
      if (e.detail === 0 && this.talkEnabled) this.input.pressInteract();
    });

    this.whip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.whipPointer !== null) return;
      this.whipPointer = e.pointerId;
      capture(this.whip, e.pointerId);
      this.whip.classList.add('is-down');
      this.input.pressWhip();
    });
    this.whip.addEventListener('click', (e) => {
      if (e.detail === 0) this.input.pressWhip();
    });

    this.laptop.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.laptopPointer !== null) return;
      this.laptopPointer = e.pointerId;
      capture(this.laptop, e.pointerId);
      this.laptop.classList.add('is-down');
      this.input.pressLaptop();
    });
    this.laptop.addEventListener('click', (e) => {
      if (e.detail === 0) this.input.pressLaptop();
    });
    // A mouse click must not leave focus here, or Space would press the button instead of reaching the game.
    for (const node of [this.talk, this.whip, this.laptop]) node.addEventListener('mousedown', (e) => e.preventDefault());

    // Without this, the tap that opens a dialogue also clicks the panel that appears under the finger.
    const swallow = (e: Event): void => {
      if (e.cancelable) e.preventDefault();
    };
    this.zone.addEventListener('touchstart', swallow, { passive: false });
    this.talk.addEventListener('touchstart', swallow, { passive: false });
    this.whip.addEventListener('touchstart', swallow, { passive: false });
    this.laptop.addEventListener('touchstart', swallow, { passive: false });

    window.addEventListener('pointerdown', this.onFirstTouch, true);
    window.addEventListener('blur', () => this.reset());
  }

  setVisible(v: boolean): void {
    if (v === this.wanted) return;
    this.wanted = v;
    this.sync();
  }

  setTalkEnabled(enabled: boolean, label = 'Talk'): void {
    if (enabled !== this.talkEnabled) {
      this.talkEnabled = enabled;
      this.talk.classList.toggle('is-ready', enabled);
      this.talk.setAttribute('aria-disabled', String(!enabled));
    }
    if (this.talkLabel.textContent !== label) this.talkLabel.textContent = label;
  }

  /** There is no whip on a visit to another office. */
  setWhipAllowed(allowed: boolean): void {
    this.whip.hidden = !allowed;
    if (!allowed) this.endWhipPress();
  }

  /** Lights the button up while a slacker is within reach. */
  setWhipHot(hot: boolean): void {
    this.whip.classList.toggle('is-ready', hot);
  }

  /** Shows the laptop button while there is a laptop within reach. */
  setLaptopNear(near: boolean): void {
    this.laptop.hidden = !near;
    if (!near) this.endLaptopPress();
  }

  setWhipIcon(url: string): void {
    this.setIcon(this.whip, url);
  }

  setLaptopIcon(url: string): void {
    this.setIcon(this.laptop, url);
  }

  private setIcon(button: HTMLButtonElement, url: string): void {
    const icon = document.createElement('img');
    icon.alt = '';
    icon.draggable = false;
    icon.addEventListener('load', () => {
      button.classList.add('has-icon');
      button.prepend(icon);
    });
    icon.src = url;
  }

  reset(): void {
    this.endStick();
    this.endTalkPress();
    this.endWhipPress();
    this.endLaptopPress();
  }

  private sync(): void {
    const show = this.wanted && this.touchSeen;
    if (show === this.shown) return;
    this.shown = show;
    if (!show) this.reset();
    this.layer.hidden = !show;
    this.root.classList.toggle('touch-on', show);
  }

  /** Hybrid laptops report a fine pointer, so the controls appear from the first real touch. */
  private readonly onFirstTouch = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch') return;
    window.removeEventListener('pointerdown', this.onFirstTouch, true);
    if (this.touchSeen) return;
    this.touchSeen = true;
    this.sync();
    if (!this.shown || (e.target as Element).closest?.('button, a, [role="dialog"]')) return;
    const box = this.zone.getBoundingClientRect();
    if (e.clientX <= box.right && e.clientY >= box.top) this.startStick(e);
  };

  private startStick(e: PointerEvent): void {
    if (this.stickPointer !== null) return;
    this.stickPointer = e.pointerId;
    capture(this.zone, e.pointerId);
    this.originX = e.clientX;
    this.originY = e.clientY;
    this.stick.classList.add('is-active');
    this.placeStick();
    this.input.setStick(0, 0);
  }

  private readonly onStickMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.stickPointer) return;
    let dx = e.clientX - this.originX;
    let dy = e.clientY - this.originY;
    const distance = Math.hypot(dx, dy);
    if (distance > STICK_LEASH) {
      const keep = STICK_LEASH / distance;
      dx *= keep;
      dy *= keep;
      this.originX = e.clientX - dx;
      this.originY = e.clientY - dy;
      this.placeStick();
    }
    const reach = Math.min(1, STICK_RADIUS / Math.max(1, Math.hypot(dx, dy)));
    this.knob.style.transform = `translate(${dx * reach}px, ${dy * reach}px)`;
    const v = stickVector(dx, dy, STICK_RADIUS);
    this.input.setStick(v.x, v.y);
  };

  private placeStick(): void {
    const box = this.layer.getBoundingClientRect();
    const half = this.stick.offsetWidth / 2;
    this.stick.style.left = `${this.originX - box.left - half}px`;
    this.stick.style.top = `${this.originY - box.top - half}px`;
    this.stick.style.bottom = 'auto';
  }

  private endStick(): void {
    this.stickPointer = null;
    this.input.setStick(0, 0);
    this.stick.classList.remove('is-active');
    this.stick.removeAttribute('style');
    this.knob.removeAttribute('style');
  }

  private endTalkPress(): void {
    this.talkPointer = null;
    this.talk.classList.remove('is-down');
  }

  private endWhipPress(): void {
    this.whipPointer = null;
    this.whip.classList.remove('is-down');
  }

  private endLaptopPress(): void {
    this.laptopPointer = null;
    this.laptop.classList.remove('is-down');
  }
}
