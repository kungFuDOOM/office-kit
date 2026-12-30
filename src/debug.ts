import type { Game, GameState } from './game';
import type { SlackKind } from './sim/activity';

export interface OfficeDebug {
  getState(): GameState;
  teleport(map: string, x: number, y: number): boolean;
  /** Makes a coworker in any room start slacking. Returns false for an unknown id or kind. */
  slack(id: string, kind?: SlackKind): boolean;
  /** Shows how a coworker reacts to a new task, by id or name. Only in this browser. */
  task(name: string): boolean;
}

declare global {
  interface Window {
    officeGame?: OfficeDebug;
  }
}

/** Small hook for automated checks, on the floor in view. State is a fresh copy, so callers cannot change the game with it. */
export function installDebug(game: () => Game): void {
  window.officeGame = Object.freeze({
    getState: () => game().getState(),
    teleport: (map: string, x: number, y: number) => game().teleport(map, x, y),
    slack: (id: string, kind?: SlackKind) => game().slack(id, kind),
    task: (name: string) => game().previewTask(name),
  });
}
