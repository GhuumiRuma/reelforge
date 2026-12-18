import { useEffect, useId } from 'react';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { plural } from '../../lib/format';
import { formatTime } from '../../lib/util';
import { Slider, Sheet } from '../../ui/common';
import { confirmDialog } from '../../ui/dialog';
import { BUILTIN_TYPES, LIMITS, SECONDS, countWords, readSeconds, takesOf, typeOf } from './model';
import { activeShow, useNewsroom } from './store';
import './newsroom.css';

/** Where the planned-time slider tops out. A story planned longer than this stretches the slider to fit it. */
const SLIDER_MAX = 300;
const SLIDER_SNAPS = [30, 60, 90, 120, 180, 240, 300];

interface Props {
  storyId: string;
  /** from the camera, where moving and deleting stories would pull the story out from under the next take */
  compact: boolean;
  onClose: () => void;
}

/** One story's name, kind, planned time and words. */
export function StorySheet({ storyId, compact, onClose }: Props) {
  const show = useNewsroom(activeShow);
  const takes = useNewsroom((s) => s.takes);
  const wpm = useNewsroom((s) => s.prefs.wpm);
  const updateStory = useNewsroom((s) => s.updateStory);
  const moveStory = useNewsroom((s) => s.moveStory);
  const removeStory = useNewsroom((s) => s.removeStory);
  const ids = useId();
  const story = show?.stories.find((s) => s.id === storyId) ?? null;

  // a story that is gone, because it was deleted here or by a backup restore, leaves nothing to edit
  useEffect(() => {
    if (!story) onClose();
  }, [story, onClose]);
  if (!show || !story) return null;

  const at = show.stories.indexOf(story);
  const words = countWords(story.script);

  const close = () => {
    // a story needs a name to be found by in the rundown
    if (!story.slug.trim()) updateStory(story.id, { slug: typeOf(story.typeId).name });
    onClose();
  };

  const remove = async () => {
    const n = takesOf(takes, story.id).length;
    const sure = await confirmDialog({
      title: `Delete “${story.slug}”?`,
      message: n ? `Its ${plural(n, 'take')} will be deleted too.` : 'Its words will be deleted too.',
      confirm: 'Delete',
      danger: true,
    });
    if (!sure) return;
    removeStory(story.id);
    onClose();
  };

  return (
    <Sheet title="Edit story" tall onClose={close}>
      <div className="field">
        <label className="field-label" htmlFor={`${ids}-name`}>
          Name
        </label>
        <input
          id={`${ids}-name`}
          className="input"
          value={story.slug}
          maxLength={LIMITS.name}
          autoComplete="off"
          onChange={(e) => updateStory(story.id, { slug: e.target.value })}
        />
      </div>

      <div className="field" role="group" aria-labelledby={`${ids}-type`}>
        <span className="field-label" id={`${ids}-type`}>
          Type
        </span>
        <div className="chips wrap">
          {BUILTIN_TYPES.map((t) => (
            <button
              key={t.id}
              type="button"
              className="chip"
              aria-pressed={t.id === story.typeId}
              onClick={() => updateStory(story.id, { typeId: t.id })}
            >
              {t.name}
            </button>
          ))}
        </div>
      </div>

      <Slider
        label="Planned time"
        value={story.seconds}
        min={SECONDS.min}
        max={Math.max(SLIDER_MAX, story.seconds)}
        step={5}
        snaps={SLIDER_SNAPS}
        format={formatTime}
        onChange={(seconds) => updateStory(story.id, { seconds })}
      />

      <div className="field">
        <label className="field-label" htmlFor={`${ids}-script`}>
          Script
        </label>
        <textarea
          id={`${ids}-script`}
          className="input nr-script-text"
          rows={10}
          value={story.script}
          maxLength={LIMITS.text}
          placeholder="Type or paste the words to read."
          aria-describedby={`${ids}-count`}
          onChange={(e) => updateStory(story.id, { script: e.target.value })}
        />
        <p className="note tnum" id={`${ids}-count`}>
          {words
            ? `${plural(words, 'word')} · about ${formatTime(readSeconds(words, wpm))} at ${wpm} wpm · planned ${formatTime(story.seconds)}`
            : 'No words yet.'}
        </p>
      </div>

      {!compact && (
        <>
          <div className="btn-row">
            <button type="button" className="secondary-btn" disabled={at <= 0} onClick={() => moveStory(story.id, at - 1)}>
              <ArrowUp size={18} aria-hidden />
              Move up
            </button>
            <button
              type="button"
              className="secondary-btn"
              disabled={at >= show.stories.length - 1}
              onClick={() => moveStory(story.id, at + 1)}
            >
              <ArrowDown size={18} aria-hidden />
              Move down
            </button>
          </div>
          <button type="button" className="text-btn danger" onClick={() => void remove()}>
            <Trash2 size={18} aria-hidden /> Delete story
          </button>
        </>
      )}
    </Sheet>
  );
}
