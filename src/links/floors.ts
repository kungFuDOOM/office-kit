/** Which floor the player is on. Floor 1 is this office, every other floor is a game of its own, read only. */
import type { Game, RemoteFloor } from '../game';
import type { WorldData } from '../types';
import { floorQuery, type FloorRef, type FloorView, type LinksClient } from './client';
import { ACCESS_NAMES, SHARE_NAMES } from './types';
import { FLOOR_MAP, floorId, floorOffice, floorStatus, floorWorld, rosterKey, type FloorLayout } from './world';

export const FLOOR_POLL_MS = 5000;

export interface FloorsDeps {
  home: Game;
  client: LinksClient;
  /** The office with nobody in it. */
  empty: WorldData;
  makeGame: (world: WorldData, remote: RemoteFloor) => Game;
  /** Points the renderer at the world of the floor in view. */
  show: (world: WorldData | null) => void;
  bar: (text: string | null) => void;
  toast: (text: string) => void;
  /** True on a screen taller than wide. */
  narrow?: () => boolean;
  /** True on a tall screen that has little height to spare. */
  squat?: () => boolean;
}

interface Visit {
  ref: FloorRef;
  game: Game;
  view: FloorView;
  roster: string;
  /** 2 and up for guest floors. */
  number: number | null;
  /** What this office called the invite of a guest floor. */
  label: string;
  narrow: boolean;
  squat: boolean;
}

/** The name of a guest floor: the label of its invite, or else who is on it. */
export const guestFloorName = (number: number, label: string, officeName: string): string =>
  `Floor ${number}: ${label || `Guest - ${officeName}`}`;

export function floorTitle(view: FloorView, ref: FloorRef, number: number | null, label = ''): string {
  if (ref.kind === 'guest') return guestFloorName(number ?? 2, label, view.officeName);
  return `Visiting: ${view.officeName} - ${ACCESS_NAMES[view.accessLevel]} (${SHARE_NAMES[view.shareLevel]})`;
}

/** What the plaque on the back wall says. */
function floorSign(view: FloorView, ref: FloorRef, number: number | null, label: string): Pick<FloorLayout, 'title' | 'subtitle'> {
  if (ref.kind === 'guest') return { title: floorTitle(view, ref, number, label), subtitle: `Guest team from ${view.officeName}` };
  return { title: `Visiting: ${view.officeName}`, subtitle: `${ACCESS_NAMES[view.accessLevel]} \u00b7 ${SHARE_NAMES[view.shareLevel]}` };
}

export class Floors {
  private visit: Visit | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Goes up with every change of floor, so a late answer cannot drag the player back. */
  private turn = 0;

  constructor(private readonly deps: FloorsDeps) {}

  get game(): Game {
    return this.visit?.game ?? this.deps.home;
  }

  get current(): FloorRef | null {
    return this.visit?.ref ?? null;
  }

  home(): void {
    this.turn += 1;
    clearTimeout(this.timer);
    if (!this.visit) return;
    this.visit.game.suspend();
    this.visit = null;
    this.deps.show(null);
    this.deps.bar(null);
    this.deps.home.resume();
  }

  /** False when that floor could not be fetched, and the player stays where they are. */
  async go(ref: FloorRef, number: number | null = null, label = ''): Promise<boolean> {
    const turn = ++this.turn;
    clearTimeout(this.timer);
    const result = await this.deps.client.floor(ref);
    if (turn !== this.turn) return false;
    if (!result.ok) {
      this.deps.toast(result.message);
      this.schedule();
      return false;
    }
    this.game.suspend();
    const view = result.value;
    const narrow = this.deps.narrow?.() ?? false;
    const squat = this.deps.squat?.() ?? false;
    // The bar comes first, so the screen already has its final size when the floor shows up.
    this.deps.bar(floorTitle(view, ref, number, label));
    const { game, arrival } = this.build(ref, view, number, label, narrow, squat);
    this.visit = { ref, game, view, roster: rosterKey(view.bots), number, label, narrow, squat };
    game.start();
    game.teleport(FLOOR_MAP, arrival.x, arrival.y);
    this.schedule();
    return true;
  }

  /** Fetches the floor in view again. */
  async refresh(): Promise<void> {
    const { visit } = this;
    if (!visit) return;
    const turn = this.turn;
    const result = await this.deps.client.floor(visit.ref);
    if (turn !== this.turn || this.visit !== visit) return;
    if (!result.ok) {
      // Revoked or unlinked. Anything else may pass, so the last picture stays up.
      if (result.status === 404 || result.status === 410) {
        this.deps.toast(result.message);
        this.home();
      }
      return;
    }
    const view = result.value;
    const roster = rosterKey(view.bots);
    const narrow = this.deps.narrow?.() ?? false;
    const squat = this.deps.squat?.() ?? false;
    const turned = narrow !== visit.narrow || squat !== visit.squat;
    const { view: old } = visit;
    const same =
      roster === visit.roster &&
      !turned &&
      view.shareLevel === old.shareLevel &&
      view.accessLevel === old.accessLevel &&
      view.officeName === old.officeName;
    visit.view = view;
    if (same) {
      visit.game.applyStatus('local', floorStatus(view.bots, floorOffice(visit.ref.kind, visit.ref.id)));
    } else {
      const { player } = visit.game.getState();
      visit.game.suspend();
      const { game, arrival } = this.build(visit.ref, view, visit.number, visit.label, narrow, squat);
      visit.game = game;
      visit.roster = roster;
      visit.narrow = narrow;
      visit.squat = squat;
      game.start();
      // Stays put where that is still possible. After turning the screen the room is another shape.
      if (turned || !game.teleport(FLOOR_MAP, player.x, player.y)) game.teleport(FLOOR_MAP, arrival.x, arrival.y);
    }
    this.deps.bar(floorTitle(view, visit.ref, visit.number, visit.label));
  }

  private build(ref: FloorRef, view: FloorView, number: number | null, label: string, narrow: boolean, squat: boolean) {
    const office = floorOffice(ref.kind, ref.id);
    const world = floorWorld(this.deps.empty, view.bots, { office, kind: ref.kind, narrow, squat, ...floorSign(view, ref, number, label) });
    this.deps.show(world);
    const game = this.deps.makeGame(world, {
      officeName: view.officeName,
      shareLevel: view.shareLevel,
      laptop: (id) => {
        const bot = view.bots.find((candidate) => floorId(office, candidate.id) === id);
        return {
          officeName: view.officeName,
          level: view.shareLevel,
          load: () => (bot ? this.deps.client.tasks(ref, bot.id, view.shareLevel) : Promise.resolve(null)),
          shotUrl: (shot) => this.deps.client.shotUrl(ref, shot),
        };
      },
    });
    game.applyStatus('local', floorStatus(view.bots, office));
    return { game, arrival: world.maps[FLOOR_MAP]!.linked!.arrival };
  }

  private schedule(): void {
    clearTimeout(this.timer);
    if (!this.visit) return;
    const key = floorQuery(this.visit.ref);
    this.timer = setTimeout(() => {
      const hidden = typeof document !== 'undefined' && document.hidden;
      void (hidden ? Promise.resolve() : this.refresh()).finally(() => {
        if (this.visit && floorQuery(this.visit.ref) === key) this.schedule();
      });
    }, FLOOR_POLL_MS);
  }
}
