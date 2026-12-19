import type { CameraKit } from '../../../ui/camera/kit';
import { PrompterDock } from '../prompter/PrompterDock';
import { SegmentStrip } from './SegmentStrip';
import { useNewsroom } from '../store';

/**
 * What the Newsroom adds to the camera: the teleprompter over the top, the stories along the bottom, and every take
 * kept under the story it was recorded for. `onExit` takes the screen back once the camera has closed, and `onPicture`
 * hears how the picture is set, so a look can be saved from it. The graphics and the look to put on come from the screen,
 * which adds them to this.
 *
 * The camera needs the same object, and the same parts, on every render, so make it once.
 */
export function newsroomKit(onExit: () => void, onPicture?: CameraKit['onPicture']): CameraKit {
  return {
    Top: PrompterDock,
    Strip: SegmentStrip,
    doneLabel: 'Done',
    onBegin: () => useNewsroom.getState().beginTake(),
    onTake: (take) => void useNewsroom.getState().finishTake(take),
    onPicture,
    onExit,
  };
}
