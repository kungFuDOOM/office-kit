/** Which floor the player is on. Floor 1 is this office, every other floor is a game of its own, read only. */
import type { Game, RemoteFloor } from '../game';
import type { WorldData } from '../types';
import { floorQuery, type FloorRef, type FloorView, type LinksClient } from './client';
import { ACCESS_NAMES, SHARE_NAMES } from './types';
import { floorId, floorStatus, floorWorld, rosterKey } from './world';
import { ELEVATOR_SPOT } from '../world/elevator';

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
}

interface Visit {
  ref: FloorRef;
  game: Game;
  view: FloorView;
  roster: string;
  /** 2 and up for guest floors. */
  number: number | null;
}

export function floorTitle(view: FloorView, ref: FloorRef, number: number | null): string {
  if (ref.kind === 'guest') return `Floor ${number ?? 2}: Guest - ${view.officeName}`;
  return `Visiting: ${view.officeName} - ${ACCESS_NAMES[view.accessLevel]} (${SHARE_NAMES[view.shareLevel]})`;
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
  async go(ref: FloorRef, number: number | null = null): Promise<boolean> {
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
    const game = this.build(ref, view);
    this.visit = { ref, game, view, roster: rosterKey(view.bots), number };
    game.start();
    game.teleport('lobby', ELEVATOR_SPOT.x, ELEVATOR_SPOT.y);
    this.deps.bar(floorTitle(view, ref, number));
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
    const same = roster === visit.roster && view.shareLevel === visit.view.shareLevel;
    visit.view = view;
    if (same) {
      visit.game.applyStatus('local', floorStatus(view.bots));
    } else {
      const { map, player } = visit.game.getState();
      visit.game.suspend();
      visit.game = this.build(visit.ref, view);
      visit.roster = roster;
      visit.game.start();
      visit.game.teleport(map, player.x, player.y);
    }
    this.deps.bar(floorTitle(view, visit.ref, visit.number));
  }

  private build(ref: FloorRef, view: FloorView): Game {
    const world = floorWorld(this.deps.empty, view.officeName, view.bots);
    const botAt = (id: string) => view.bots.findIndex((_, i) => floorId(i) === id);
    this.deps.show(world);
    const game = this.deps.makeGame(world, {
      officeName: view.officeName,
      shareLevel: view.shareLevel,
      laptop: (id) => {
        const bot = view.bots[botAt(id)];
        return {
          officeName: view.officeName,
          level: view.shareLevel,
          load: () => (bot ? this.deps.client.tasks(ref, bot.id, view.shareLevel) : Promise.resolve(null)),
          shotUrl: (shot) => this.deps.client.shotUrl(ref, shot),
        };
      },
    });
    game.applyStatus('local', floorStatus(view.bots));
    return game;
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
