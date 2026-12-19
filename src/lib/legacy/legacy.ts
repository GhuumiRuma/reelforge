/** The previous GitHub Pages host is a different browser origin, even though the repository redirects. */
export const LEGACY_WEB_ORIGIN = 'https://ghuumiruma.github.io';
export const LEGACY_WEB_URL = `${LEGACY_WEB_ORIGIN}/reelforge/`;
export const CURRENT_WEB_ORIGIN = 'https://ghuumi.github.io';

export function isMovedWebOrigin(origin: string): boolean {
  return origin === CURRENT_WEB_ORIGIN;
}

export const isCurrentMovedWebOrigin = (): boolean =>
  typeof window !== 'undefined' && typeof window.location?.origin === 'string' && isMovedWebOrigin(window.location.origin);

export const legacyExportName = 'reelforge-legacy-export.js';
