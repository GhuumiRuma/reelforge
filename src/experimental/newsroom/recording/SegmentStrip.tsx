import { useEffect, useMemo, useRef } from 'react';
import { Clapperboard, Palette, Pencil } from 'lucide-react';
import type { CameraKitState } from '../../../ui/camera/kit';
import { useNewsroomActions } from '../context';
import { currentTakes, statusOf } from '../model';
import { STATUS_LABELS, UnsavedNotice } from '../parts';
import { activeShow, useNewsroom } from '../store';
import '../newsroom.css';

/**
 * The stories along the bottom of the camera. Between takes a tap picks the story the prompter reads and the next
 * take belongs to. While a take runs it shrinks to a line naming the story, so the story can't change under a take.
 */
export function SegmentStrip({ recording, counting }: CameraKitState) {
  const show = useNewsroom(activeShow);
  const storyId = useNewsroom((s) => s.storyId);
  const takes = useNewsroom((s) => s.takes);
  const selectStory = useNewsroom((s) => s.selectStory);
  const { editStory, reviewStory, openGraphics } = useNewsroomActions();
  const busy = recording !== null || counting;
  const current = useMemo(() => currentTakes(takes), [takes]);
  const chosen = useRef<HTMLButtonElement>(null);

  // the strip scrolls sideways, so the chosen story is brought into view when it changes and when the chips come back
  useEffect(() => {
    chosen.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [storyId, busy]);

  const stories = show?.stories ?? [];
  const at = stories.findIndex((s) => s.id === storyId);
  const story = at < 0 ? null : stories[at];

  if (busy) {
    return (
      <div className="nr-strip">
        <div className="nr-row">
          <p className="nr-now">
            {story ? (
              <>
                <b className="tnum">
                  Story {at + 1} of {stories.length}
                </b>
                <span className="nr-slug">{story.slug}</span>
              </>
            ) : (
              <b>No story chosen</b>
            )}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="nr-strip">
      <UnsavedNotice />
      <div className="nr-row">
        <div className="nr-chips" role="group" aria-label="Stories">
          {stories.map((s, i) => {
            const status = statusOf(current.get(s.id));
            const on = s.id === storyId;
            return (
              <button
                key={s.id}
                ref={on ? chosen : undefined}
                type="button"
                className="nr-seg"
                aria-current={on ? 'true' : undefined}
                aria-label={`Story ${i + 1}, ${s.slug}, ${STATUS_LABELS[status]}`}
                onClick={() => selectStory(s.id)}
              >
                <b className="nr-num tnum">{i + 1}</b>
                <span className="nr-slug">{s.slug}</span>
                <i className="nr-dot" data-status={status} aria-hidden />
              </button>
            );
          })}
        </div>
        {story && current.has(story.id) && (
          <button type="button" className="nr-script nr-review" aria-label="Review takes" aria-haspopup="dialog" onClick={() => reviewStory(story.id)}>
            <Clapperboard size={18} aria-hidden />
          </button>
        )}
        <button type="button" className="nr-script nr-review" aria-label="Graphics and looks" aria-haspopup="dialog" onClick={openGraphics}>
          <Palette size={18} aria-hidden />
        </button>
        {story && (
          <button type="button" className="nr-script" aria-label="Edit script" aria-haspopup="dialog" onClick={() => editStory(story.id)}>
            <Pencil size={18} aria-hidden />
            <span>Script</span>
          </button>
        )}
      </div>
    </div>
  );
}
