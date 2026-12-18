import { backTargetDepth, backRewinding } from './back';
import { backgroundNativeApp } from '../platform/native';
import { goHome, parseRoute } from './route';
import { pause } from '../../state/editor/runtime';
import { flushSave, toast } from '../../state/editor/store';

let navigationPending = false;

function waitForNavigation() {
  navigationPending = true;
  const done = () => {
    navigationPending = false;
    clearTimeout(timer);
    window.removeEventListener('popstate', done);
    window.removeEventListener('hashchange', done);
  };
  const timer = setTimeout(done, 1500);
  window.addEventListener('popstate', done);
  window.addEventListener('hashchange', done);
}

/** Dispatches Android Back to the same history-backed surfaces as browser Back. */
export function androidBack() {
  if (navigationPending || backRewinding()) return;
  if (backTargetDepth() > 0) {
    waitForNavigation();
    history.back();
    return;
  }
  const route = parseRoute(location.hash);
  if (route.name === 'home') {
    void backgroundNativeApp().catch((error: unknown) => {
      console.error('Could not background Reelly?', error);
      toast('Could not leave Reelly?.', 'error');
    });
  } else if (route.name !== 'camera') {
    if (route.name === 'editor') {
      pause();
      flushSave();
    }
    waitForNavigation();
    goHome();
  }
}
