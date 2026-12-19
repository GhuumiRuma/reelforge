import { useEffect, useRef } from 'react';
import { nextFrame } from '../shared/util';

export type CloseHandler = () => void | boolean | Promise<void | boolean>;
export interface Overlay {
  id?: string;
  kind: 'sheet' | 'confirm' | 'prompt' | 'menu' | 'surface' | 'guard';
  modal: boolean;
  element?: HTMLElement;
  onClose: CloseHandler;
}

interface Entry extends Overlay {
  closing: boolean;
}

const stack: Entry[] = [];
const waitingForClear = new Set<() => void>();
let markers = 0;
let rewind: Promise<void> | undefined;
let finishRewind: (() => void) | undefined;

// History markers represent levels, not components. Removing a lower layer or
// replacing a sheet during a rewind only changes the desired number of levels.
function syncHistory() {
  if (rewind) return;
  // Reload and Forward can land on a marker whose component no longer exists.
  // Inspect one entry at a time: older builds used IDs rather than levels.
  if (!markers && window.history?.state?.rfBack && history.length > 1) markers = 1;
  if (markers > stack.length) {
    rewind = new Promise((resolve) => { finishRewind = resolve; });
    history.back();
    return;
  }
  while (markers < stack.length) {
    history.pushState({ rfBack: markers + 1 }, '');
    markers++;
  }
  if (!stack.length) {
    for (const resume of waitingForClear) resume();
  }
}

function release(entry: Entry) {
  const index = stack.indexOf(entry);
  if (index < 0) return;
  stack.splice(index, 1);
  syncHistory();
}

export function openOverlay(overlay: Overlay) {
  const entry = { ...overlay, closing: false };
  // A screen's passive effect can register after a child's modal layout effect.
  const above = stack.findIndex((item) =>
    entry.kind === 'guard' ? item.kind !== 'guard' : !entry.modal && item.modal,
  );
  if (above >= 0) stack.splice(above, 0, entry);
  else stack.push(entry);
  syncHistory();
  return () => release(entry);
}

export function useOverlay(active: boolean, { id, kind, modal, element, onClose }: Overlay) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (active) return openOverlay({ id, kind, modal, element, onClose: () => close.current() });
  }, [active, id, kind, modal, element]);
}

export function top(): Readonly<Overlay> | undefined {
  return stack.at(-1);
}

export function depth() {
  return stack.filter((entry) => entry.kind !== 'guard').length;
}

export function targetDepth() {
  return stack.length;
}

// Keep an async veto in its original position, below any confirmation it opens.
async function dismiss(entry: Entry) {
  if (entry.closing) return false;
  entry.closing = true;
  try {
    const result = entry.onClose();
    if ((result instanceof Promise ? await result : result) === false) return false;
    release(entry);
    return true;
  } finally {
    entry.closing = false;
  }
}

export function closeTop() {
  const entry = stack.at(-1);
  return entry && entry.kind !== 'guard' ? dismiss(entry) : Promise.resolve(false);
}

export function handleEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || !depth()) return;
  event.preventDefault();
  if (!event.repeat) void closeTop();
}

/** Stop at a veto, a newly opened surface, or the route's native Back guard. */
export async function closeAll() {
  for (const entry of stack.slice().reverse()) {
    if (entry.kind === 'guard' || top() !== entry || !(await dismiss(entry))) break;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', (event) => {
    if (!markers) return syncHistory();
    if (!rewind && event.state?.rfBack > markers) {
      // Forward into a dismissed child must not close its still-open parent.
      markers = event.state.rfBack;
      return syncHistory();
    }
    markers = 'state' in event ? Math.min(markers - 1, event.state?.rfBack ?? 0) : markers - 1;
    if (rewind) {
      finishRewind?.();
      rewind = undefined;
      finishRewind = undefined;
    } else {
      const entry = stack.at(-1);
      if (entry) void dismiss(entry);
    }
    syncHistory();
  });
  syncHistory();
}

export function rewinding() {
  return !!rewind;
}

export async function settled() {
  while (rewind) await rewind;
}

/** Allow React to commit close state and run effect cleanups before navigating. */
export async function afterClosed() {
  await nextFrame();
  await nextFrame();
  await settled();
}

/** Defer an unsolicited route change without dismissing a busy sheet or replacing its history entry. */
export function whenBackStackClear(run: () => void): () => void {
  let cancelled = false;
  const check = async () => {
    waitingForClear.delete(check);
    // React may replace the dismissed layer with another dialog during cleanup.
    await afterClosed();
    if (cancelled) return;
    if (stack.length || rewind) waitingForClear.add(check);
    else run();
  };
  void check();
  return () => {
    cancelled = true;
    waitingForClear.delete(check);
  };
}
