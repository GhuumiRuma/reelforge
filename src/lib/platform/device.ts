import { isNativeApp } from '../shared/util';

/**
 * Phone-specific glue: on-screen keyboard tracking, iOS keyboard priming and file picking.
 */

/**
 * Keeps the root `--kb` CSS variable and `data-kb` marker synchronized with the visual viewport.
 *
 * The callback is DOM-only and listens for viewport resize/scroll plus focus-out; it performs no
 * persistence. Unsupported visual-viewport environments are ignored.
 */
export function trackKeyboard() {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  const update = () => {
    const raw = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    const kb = raw > 60 ? raw : 0;
    root.style.setProperty('--kb', `${kb}px`);
    if (kb) root.setAttribute('data-kb', '');
    else root.removeAttribute('data-kb');
  };
  vv.addEventListener('resize', update);
  vv.addEventListener('scroll', update);
  update();
  // iOS sometimes leaves the page scrolled after the keyboard closes.
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      const a = document.activeElement;
      if (!a || !(a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement)) window.scrollTo(0, 0);
    }, 50);
  });
}

let primer: HTMLInputElement | null = null;
let beforePrimer: HTMLElement | null = null;

/** A hidden keyboard primer isn't the control that opened the next modal. */
export function focusOpener() {
  const active = document.activeElement;
  if (active === primer) return beforePrimer;
  return active instanceof HTMLElement ? active : null;
}

/** Hand the opener to a queued prompt without blurring its primed keyboard. */
export function restoreFocus(opener: HTMLElement) {
  if (document.activeElement === primer) beforePrimer = opener;
  else opener.focus({ preventScroll: true });
}

/**
 * iOS only opens the keyboard for focus() calls made during a tap. Call this synchronously in the
 * tap handler; the real input can then take focus when it mounts and the keyboard stays up.
 */
export function primeKeyboard() {
  if (!primer) {
    primer = document.createElement('input');
    primer.type = 'text';
    primer.setAttribute('aria-hidden', 'true');
    primer.tabIndex = -1;
    primer.style.cssText =
      'position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0;font-size:16px;border:0;padding:0;pointer-events:none;';
    document.body.appendChild(primer);
  }
  beforePrimer = focusOpener();
  primer.focus({ preventScroll: true });
  primer.onblur = () => { beforePrimer = null; };
}

/**
 * Opens the browser/OS file picker and resolves the selected files.
 *
 * The hidden input must be created and clicked synchronously during the triggering gesture for
 * iOS/Android browser restrictions. It is removed after change/cancel; cancellation resolves to
 * `[]` rather than rejecting.
 */
export function pickFiles(accept: string, multiple = true): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.style.cssText = 'position:fixed;left:-1000px;top:0;opacity:0;';
    let done = false;
    const finish = (files: File[]) => {
      if (done) return;
      done = true;
      input.remove();
      resolve(files);
    };
    input.addEventListener('change', () => finish(Array.from(input.files ?? [])));
    input.addEventListener('cancel', () => finish([]));
    document.body.appendChild(input);
    input.click();
  });
}

/**
 * Shares a file through the Android/native or Web Share sheet when supported.
 *
 * It reports user cancellation separately from unsupported browsers. Native or web-share failures
 * other than cancellation reject to the caller; no file content is sent to a Reelly? service.
 */
export async function shareFile(file: File, title: string): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (isNativeApp()) return (await import('./native')).nativeShare(file, title);
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (!nav.share || !nav.canShare?.({ files: [file] })) return 'unsupported';
  try {
    await nav.share({ files: [file], title });
    return 'shared';
  } catch (e) {
    if ((e as Error).name === 'AbortError') return 'cancelled';
    throw e;
  }
}

/** Reports whether the current browser exposes the WebCodecs video encoder API. */
export const canEncodeVideo = () => typeof VideoEncoder !== 'undefined';

/** Subset of navigator used without assuming the wake-lock API exists. */
type WakeLockNav = Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } };

/**
 * Requests a screen wake lock for a long local job such as export/captions.
 * Unsupported or denied APIs resolve to `null`; the caller is responsible for releasing a lock.
 */
export async function acquireWakeLock(): Promise<{ release(): Promise<void> } | null> {
  try {
    return (await (navigator as WakeLockNav).wakeLock?.request('screen')) ?? null;
  } catch {
    return null;
  }
}

/**
 * Keeps the screen on for a job that may outlast a trip to another app, until the returned function is
 * called. The browser drops a wake lock whenever the page is hidden, so it is asked for again each time
 * the page comes back.
 */
export function holdWakeLock(): () => void {
  if (typeof document === 'undefined') return () => {};
  let held = true;
  let lock: Promise<{ release(): Promise<void> } | null> | null = null;
  const releaseLock = () => {
    const pending = lock;
    lock = null;
    void pending?.then((current) => current?.release()).catch(() => undefined);
  };
  const take = () => {
    releaseLock();
    if (held && document.visibilityState !== 'hidden') lock = acquireWakeLock();
  };
  document.addEventListener('visibilitychange', take);
  take();
  return () => {
    if (!held) return;
    held = false;
    document.removeEventListener('visibilitychange', take);
    releaseLock();
  };
}
