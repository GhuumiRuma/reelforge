import { useBack } from '../lib/back';
import { useEditor } from '../state/store';

/** Undo editor changes before leaving, while sheets and dialogs remain higher back targets. */
export function useEditorBack(active: boolean, leave: () => void) {
  useBack(active, () => {
    const state = useEditor.getState();
    if (state.gestureBase) state.endGesture();
    const current = useEditor.getState();
    if (current.past.length) {
      current.undo();
      return false;
    }
    leave();
  });
}
