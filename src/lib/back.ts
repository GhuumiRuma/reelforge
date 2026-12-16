/**
 * Browser-history-backed stack for modal back-button behavior.
 *
 * Entries are registered while a sheet or dialog is open so Android's hardware back action (and
 * iOS's history gesture) closes the topmost surface. Programmatic `history.back()` calls are
 * tracked separately because their `popstate` event arrives asynchronously.
 */
import { useEffect, useRef } from 'react';

/**
 * Hardware/gesture "back" support: every open sheet or dialog pushes a history entry so the
 * Android back button (or iOS edge swipe in the installed app) closes it instead of leaving.
 */
interface Entry {
  id: number;
  close: () => void;
  surface: boolean;
  /** whether its history entry exists yet (pushes wait for pending programmatic backs) */
  pushed: boolean;
}

const stack: Entry[] = [];
let seq = 0;
let ignore = 0;
let ignoreTimer: ReturnType<typeof setTimeout> | null = null;
const waitingForClear = new Set<() => void>();

function notifyClear() {
  if (stack.length || ignore) return;
  for (const resume of waitingForClear) resume();
}

/**
 * Pushes history entries for handlers that were queued while an ignored programmatic back was
 * still in flight. Ordering is preserved so the most recently opened surface remains on top.
 */
function flushPushes() {
  for (const e of stack) {
    if (e.pushed) continue;
    e.pushed = true;
    history.pushState({ rfBack: e.id }, '');
  }
  notifyClear();
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    if (ignore > 0) {
      ignore--;
      if (ignore === 0) {
        if (ignoreTimer) clearTimeout(ignoreTimer);
        ignoreTimer = null;
        flushPushes();
      }
      return;
    }
    stack.pop()?.close();
    notifyClear();
  });
}

/**
 * Registers a handler as the next browser-back target.
 *
 * The returned release function removes the handler and rewinds its matching history entry when
 * the surface closes for another reason. Releases made during an in-flight rewind are coalesced;
 * the fallback timer prevents an unobserved `popstate` from permanently blocking later pushes.
 * This function requires a browser `history` implementation.
 *
 * @param close Callback invoked if a user pop targets this entry.
 * @param surface Whether this entry represents a sheet or dialog for Escape handling.
 * @returns An idempotent cleanup function suitable for component unmounts.
 */
export function pushBack(close: () => void, surface = true): () => void {
  const id = ++seq;
  // history.back() is asynchronous; pushing before it lands would make it pop the new entry.
  const e: Entry = { id, close, surface, pushed: ignore === 0 };
  stack.push(e);
  if (e.pushed) history.pushState({ rfBack: id }, '');
  return () => {
    const i = stack.findIndex((x) => x.id === id);
    if (i < 0) return;
    stack.splice(i, 1);
    if (!e.pushed) return;
    ignore++;
    history.back();
    // Safety net in case the popstate never arrives (should not happen).
    if (ignoreTimer) clearTimeout(ignoreTimer);
    ignoreTimer = setTimeout(() => {
      ignore = 0;
      ignoreTimer = null;
      flushPushes();
    }, 1500);
  };
}

/**
 * Hooks a mounted component into the browser-back stack while `active` is true.
 *
 * If `onBack` returns or resolves to `false` (for example after a canceled confirmation), the same handler
 * is re-armed behind a fresh history entry. The callback is read through a ref so a changed render
 * value is used without unregistering the history entry. Inactive changes and unmounts release the
 * entry only when the component did not already consume it.
 * Non-surface entries still receive native Back but do not participate in Escape handling.
 */
export function useBack(active: boolean, onBack: () => void | boolean | Promise<void | boolean>, surface = true) {
  const ref = useRef(onBack);
  ref.current = onBack;
  useEffect(() => {
    if (!active) return;
    let activeEffect = true;
    let popped = false;
    let release = () => {};
    const arm = () => {
      popped = false;
      release = pushBack(() => {
        popped = true;
        const result = ref.current();
        if (result === false) arm();
        else if (result instanceof Promise) void result.then(closed => {
          if (closed === false && activeEffect) arm();
        });
      }, surface);
    };
    arm();
    return () => {
      activeEffect = false;
      if (!popped) release();
    };
  }, [active, surface]);
}

/** Returns the number of currently registered sheet/dialog back targets. */
export function backDepth(): number {
  return stack.filter((entry) => entry.surface).length;
}

/** Returns all native Back targets, including non-surface editor guards. */
export function backTargetDepth(): number {
  return stack.length;
}

/** Whether a programmatic history rewind is still in flight. */
export function backRewinding(): boolean {
  return ignore > 0;
}

/**
 * Waits until queued programmatic history rewinds have produced their `popstate` events.
 *
 * The timeout makes the wait best-effort for browsers that do not dispatch the event; in that case
 * the caller may continue while `flushPushes` is expected to recover later entries.
 */
export function settled(timeoutMs = 600): Promise<void> {
  const until = performance.now() + timeoutMs;
  return new Promise((resolve) => {
    const check = () => (ignore === 0 || performance.now() > until ? resolve() : setTimeout(check, 16));
    check();
  });
}

/**
 * Resolves once the sheets and dialogs closed a moment ago have unmounted and given their history entries back.
 *
 * Await it before navigating from a screen that had one open: an entry still on the stack is the one a route
 * change would replace or pop.
 */
export async function afterClosing(): Promise<void> {
  const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  await frame();
  await frame();
  await settled();
}

/** Defer an unsolicited route change without dismissing a busy sheet or replacing its history entry. */
export function whenBackStackClear(run: () => void): () => void {
  let cancelled = false;
  const check = async () => {
    waitingForClear.delete(check);
    // A pop can re-arm its handler or open another dialog during React cleanup.
    await afterClosing();
    if (cancelled) return;
    if (stack.length || ignore) waitingForClear.add(check);
    else run();
  };
  void check();
  return () => {
    cancelled = true;
    waitingForClear.delete(check);
  };
}
