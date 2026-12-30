import { vi } from 'vitest';

/** Just enough of a page to build the laptop in. It has no layout and no styles. */
export class FakeNode {
  children: FakeNode[] = [];
  parent: FakeNode | null = null;
  className = '';
  hidden = false;
  tabIndex = 0;
  scrollTop = 0;
  href = '';
  src = '';
  alt = '';
  loading = '';
  readonly attributes = new Map<string, string>();
  readonly style = { setProperty: vi.fn() } as unknown as CSSStyleDeclaration;
  readonly classList = {
    add: (...names: string[]) => names.forEach((name) => this.classList.toggle(name, true)),
    remove: (...names: string[]) => names.forEach((name) => this.classList.toggle(name, false)),
    contains: (name: string) => this.className.split(' ').includes(name),
    toggle: (name: string, on: boolean) => {
      const rest = this.className.split(' ').filter((other) => other && other !== name);
      this.className = (on ? [...rest, name] : rest).join(' ');
    },
  };
  private readonly listeners = new Map<string, ((event: unknown) => void)[]>();
  private text = '';

  constructor(readonly tag: string) {}

  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join(' ');
  }

  set textContent(value: string) {
    this.replaceChildren();
    this.text = value;
  }

  append(...nodes: (FakeNode | string)[]): void {
    for (const item of nodes) {
      const node = typeof item === 'string' ? new FakeNode('#text') : item;
      if (typeof item === 'string') node.text = item;
      if (node.parent) node.parent.children = node.parent.children.filter((child) => child !== node);
      node.parent = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes: FakeNode[]): void {
    for (const child of this.children) child.parent = null;
    this.children = [];
    this.text = '';
    this.append(...nodes);
  }

  setAttribute(name: string, value: string): void {
    if (name === 'class') this.className = value;
    this.attributes.set(name, value);
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  addEventListener(type: string, run: (event: unknown) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), run]);
  }

  /** Runs the listeners of this node only, nothing bubbles. */
  fire(type: string, event: object = {}): void {
    for (const run of this.listeners.get(type) ?? []) run(event);
  }

  focus(): void {}
  blur(): void {}

  contains(node: FakeNode): boolean {
    return node === this || this.children.some((child) => child.contains(node));
  }

  all(match: (node: FakeNode) => boolean): FakeNode[] {
    return this.children.flatMap((child) => [...(match(child) ? [child] : []), ...child.all(match)]);
  }

  byClass(name: string): FakeNode[] {
    return this.all((node) => node.classList.contains(name));
  }
}

export function installFakeDom(options: { reducedMotion?: boolean } = {}): void {
  const create = (tag: string): FakeNode => new FakeNode(tag);
  vi.stubGlobal('HTMLElement', FakeNode);
  vi.stubGlobal('document', {
    createElement: create,
    createElementNS: (_: string, tag: string) => create(tag),
    activeElement: null,
  });
  vi.stubGlobal('window', {
    matchMedia: () => ({ matches: options.reducedMotion ?? false }),
    // Looked up on every call, so fake timers work.
    setInterval: (run: () => void, ms: number) => setInterval(run, ms),
    clearInterval: (id: number) => clearInterval(id),
  });
}
