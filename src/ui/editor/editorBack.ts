import { useBack } from '../../lib/navigation/back';
import { useEditor } from '../../state/editor/store';
import { cancelEditorPointers } from './editorPointers';

/**
 * Back leaves the editor, once sheets and dialogs above it have closed.
 * Edits autosave on the way out, so Back never reverts work; Undo does that on purpose.
 */
export function useEditorBack(active: boolean, leave: () => void) {
  useBack(active, () => {
    cancelEditorPointers();
    const state = useEditor.getState();
    if (state.gestureBase) state.endGesture();
    leave();
  }, false);
}
