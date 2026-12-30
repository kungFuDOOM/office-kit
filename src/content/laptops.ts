/**
 * The laptops that show public work, for coworkers who have repos in office.config.json. The team lead (zone
 * boss) without repos of their own shows github.defaultRepos. A repo named * means every public repo of
 * github.owner. Also used by scripts/previews.ts, which Node runs directly.
 */
import { CONFIG, type OfficeConfig } from '../config/office.ts';

export interface RepoLaptop {
  /** Public repos of the configured account, or 'all'. */
  repos: readonly string[] | 'all';
  /** Header above the coworker's own work. */
  header: string;
  /** Header for when their own repos have nothing to show. */
  quiet: string;
}

export function repoLaptops(config: OfficeConfig): Readonly<Record<string, RepoLaptop>> {
  if (!config.github.owner) return {};
  return Object.fromEntries(
    config.coworkers.flatMap(({ id, zone, repos }): [string, RepoLaptop][] => {
      const own = repos.length > 0 || zone !== 'boss' ? repos : config.github.defaultRepos;
      if (own.length === 0) return [];
      return [[id, {
        repos: own.includes('*') ? 'all' : own,
        header: 'Fresh from the keyboard.',
        quiet: 'Quiet branches lately, so here is what the team has been up to.',
      }]];
    }),
  );
}

export const REPO_LAPTOPS = repoLaptops(CONFIG);

/** Every repo somebody looks after, which is what a quiet coder may fall back to. */
export const TEAM_REPOS: readonly string[] = Object.values(REPO_LAPTOPS).flatMap(({ repos }) => (repos === 'all' ? [] : repos));

/** Null for everyone who does not work on repos. */
export function repoLaptop(id: string): RepoLaptop | null {
  return Object.hasOwn(REPO_LAPTOPS, id) ? (REPO_LAPTOPS[id] ?? null) : null;
}
