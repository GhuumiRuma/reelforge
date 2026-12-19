/** Compatibility API for screens that handle Back without rendering a modal. */
import { openOverlay, useOverlay, type CloseHandler } from './overlay';

export {
  afterClosed as afterClosing,
  depth as backDepth,
  targetDepth as backTargetDepth,
  rewinding as backRewinding,
  settled,
  whenBackStackClear,
} from './overlay';

function target(onClose: CloseHandler, surface: boolean) {
  return { kind: surface ? 'surface' : 'guard', modal: false, onClose } as const;
}

export function pushBack(close: () => void, surface = true) {
  return openOverlay(target(close, surface));
}

export function useBack(active: boolean, onBack: CloseHandler, surface = true) {
  useOverlay(active, target(onBack, surface));
}
