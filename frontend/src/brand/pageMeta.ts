/** What each address is called in the browser tab, in search results and in the visit counts. */
export interface PageMeta {
  title: string;
  description?: string;
  /** Only pages a stranger can use belong in search results. */
  isPublic: boolean;
  /** The name the server counts it under (backend/src/monitoring/monitoring.controller.ts). */
  counted: 'home' | 'login' | 'register' | 'privacy' | 'terms' | 'not-found' | 'app';
}

export const HOME_TITLE = 'vidzzora.com';
export const HOME_DESCRIPTION =
  'Vidzzora turns one sentence into a narrated, captioned video with its own painting for every line, and posts it to your YouTube channel.';

const PUBLIC: Record<string, PageMeta> = {
  '/': { title: HOME_TITLE, description: HOME_DESCRIPTION, isPublic: true, counted: 'home' },
  '/login': { title: 'Log in | Vidzzora', description: 'Log in to Vidzzora and carry on with your videos.', isPublic: true, counted: 'login' },
  '/register': { title: 'Create an account | Vidzzora', description: 'Create a Vidzzora account and make your first narrated video from one sentence.', isPublic: true, counted: 'register' },
  '/privacy': { title: 'Privacy policy | Vidzzora', description: 'What Vidzzora saves about you, who receives it and how you delete it.', isPublic: true, counted: 'privacy' },
  '/terms': { title: 'Terms of service | Vidzzora', description: 'The terms for using Vidzzora.', isPublic: true, counted: 'terms' },
};

/** The first match wins, so the more exact address comes first. */
const PRIVATE: [RegExp, string][] = [
  [/^\/forgot-password$/, 'Forgot your password'],
  [/^\/reset-password$/, 'Choose a new password'],
  [/^\/confirm-email$/, 'Confirm your email'],
  [/^\/dashboard$/, 'Dashboard'],
  [/^\/projects$/, 'Projects'],
  [/^\/projects\/new$/, 'New video'],
  [/^\/projects\/[^/]+\/edit$/, 'Edit video'],
  [/^\/projects\/[^/]+$/, 'Video'],
  [/^\/channels$/, 'Channels'],
  [/^\/schedules$/, 'Schedules'],
  [/^\/uploads$/, 'Uploads'],
  [/^\/voice$/, 'Voice'],
  [/^\/images$/, 'Images'],
  [/^\/account$/, 'Account'],
  [/^\/guide$/, 'Guide'],
  [/^\/admin$/, 'Overview'],
  [/^\/admin\/plans$/, 'Plans'],
  [/^\/admin\/settings$/, 'Settings'],
  [/^\/admin\/users$/, 'Users'],
  [/^\/admin\/presets$/, 'Styles'],
  [/^\/admin\/audit$/, 'Activity log'],
];

/** The addresses for the sitemap. */
export const PUBLIC_PATHS = Object.keys(PUBLIC);

export function pageMeta(path: string): PageMeta {
  const clean = path.length > 1 ? path.replace(/\/+$/, '') : path;
  if (Object.hasOwn(PUBLIC, clean)) return PUBLIC[clean];
  const name = PRIVATE.find(([re]) => re.test(clean))?.[1];
  return name ? { title: `${name} | Vidzzora`, isPublic: false, counted: 'app' } : { title: 'Page not found | Vidzzora', isPublic: false, counted: 'not-found' };
}
