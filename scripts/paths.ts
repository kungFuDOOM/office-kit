import { fileURLToPath } from 'node:url';

const path = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));

/** Where a public copy of the game is served, if there is one, with a slash at the end. */
export const LIVE_ROOT = process.env.OFFICE_PUBLIC_URL?.replace(/\/*$/, '/') ?? '';
/** Everything in public ends up on the site. */
export const PUBLIC_DIR = path('../public/');
export const ACTIVITY_FILE = path('../public/activity.json');
export const PREVIEW_DIR = path('../public/previews/');
/** Outside public and outside git, because it holds names that may not be published. */
export const PLAN_FILE = path('../node_modules/.cache/office/capture-plan.json');
