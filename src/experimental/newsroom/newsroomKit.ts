import type { CameraKit } from '../../ui/camera/kit';
import { PrompterDock } from './PrompterDock';
import { SegmentStrip } from './SegmentStrip';
import { useNewsroom } from './store';

/**
 * What the Newsroom adds to the camera: the teleprompter over the top, the stories along the bottom, and every take
 * kept under the story it was recorded for. `onExit` takes the screen back once the camera has closed.
 *
 * The camera needs the same object, and the same parts, on every render, so make it once.
 */
export function newsroomKit(onExit: () => void): CameraKit {
  return {
    Top: PrompterDock,
    Strip: SegmentStrip,
    doneLabel: 'Done',
    onBegin: () => useNewsroom.getState().beginTake(),
    onTake: (take) => void useNewsroom.getState().finishTake(take),
    onExit,
  };
}
