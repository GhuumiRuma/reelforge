import { useSyncExternalStore } from 'react';

const REDUCED = '(prefers-reduced-motion: reduce)';

function watchMotion(notify: () => void): () => void {
  const query = window.matchMedia?.(REDUCED);
  query?.addEventListener('change', notify);
  return () => query?.removeEventListener('change', notify);
}

/** Whether the system asks for less motion. Then the script moves a page at a time and never scrolls by itself, and the preview's ticker stands still. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    watchMotion,
    () => window.matchMedia?.(REDUCED).matches ?? false,
    () => false,
  );
}
