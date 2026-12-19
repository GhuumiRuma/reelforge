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
  order: number;
}

const stack: Entry[] = [];
let nextOrder = 0;
const waitingForClear = new Set<() => void>();
let markers = 0;
let rewind: Promise<void> | undefined;
let finishRewind: ((level: number) => void) | undefined;

function marker(state: { rfBack?: number } | null | undefined) {
  const level = state?.rfBack ?? 0;
  return Number.isSafeInteger(level) && level > 0 ? level : 0;
}

function rewindOne(from: number) {
  const browser = history;
  const recover = () => {
    // A traversal may have moved silently, or length may count only Forward entries.
    let current = marker(browser.state);
    if (current === from) {
      const { rfBack, ...route } = browser.state;
      browser.replaceState(route, '');
      current = 0;
    }
    finishRewind?.(current);
  };
  rewind = new Promise((resolve) => {
    const timer = setTimeout(recover, 1500);
    finishRewind = (current) => {
      if (current === from) return;
      clearTimeout(timer);
      rewind = undefined;
      finishRewind = undefined;
      resolve();
      markers = Math.min(markers, current);
      syncHistory(current);
    };
  });
  if (browser.length === 1 || window.navigation?.canGoBack === false) recover();
  else browser.back();
}

// History markers represent levels, not components. Removing a lower layer or
// replacing a sheet during a rewind only changes the desired number of levels.
function syncHistory(current = markers) {
  if (rewind) return;
  // Drain reload/Forward entries before arming new targets. Legacy IDs are not levels.
  if (current > markers || markers > stack.length) return rewindOne(current);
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

// Screen effects can register late, and a compact sheet can become busy under a dialog.
export function overlayPriority({ kind, modal }: Pick<Overlay, 'kind' | 'modal'>) {
  if (kind === 'guard') return 0;
  if (kind === 'surface') return 1;
  if (kind === 'sheet') return modal ? 3 : 2;
  return 4;
}

function sortStack() {
  stack.sort((a, b) => overlayPriority(a) - overlayPriority(b) || a.order - b.order);
}

/** A change in blocking state must not consume a Back level or reset a pending close. */
export function setOverlayModal(element: HTMLElement, modal: boolean) {
  const entry = stack.find((item) => item.element === element);
  if (!entry || entry.modal === modal) return false;
  entry.modal = modal;
  sortStack();
  return true;
}

export function openOverlay(overlay: Overlay) {
  const entry = { ...overlay, closing: false, order: nextOrder++ };
  stack.push(entry);
  sortStack();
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
    // A delayed event may describe a state already replaced after timeout.
    const current = window.history ? marker(history.state)
      : 'state' in event ? marker(event.state) : Math.max(0, markers - 1);
    if (finishRewind) return finishRewind(current);
    if (current >= markers) return syncHistory(current);
    markers = current;
    const entry = stack.at(-1);
    if (entry) void dismiss(entry);
    syncHistory();
  });
  syncHistory(marker(window.history?.state));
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
