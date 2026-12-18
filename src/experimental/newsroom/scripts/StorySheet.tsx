import { useEffect, useId, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { plural } from '../../../lib/shared/format';
import { formatTime } from '../../../lib/shared/util';
import { Segmented, Sheet, Slider } from '../../../ui/shared/common';
import { confirmDialog } from '../../../ui/shared/dialog';
import { useNewsroomActions } from '../context';
import { LIMITS, SECONDS, allTypes, byName, countWords, scriptTextFor, takesOf } from '../model';
import { NameField, UndoRedo, askForType, wordsNote } from '../parts';
import { activeShow, useNewsroom } from '../store';
import { StoryGraphics } from '../graphics/StoryGraphics';
import '../newsroom.css';

/** Where the planned-time slider tops out. A story planned longer than this stretches the slider to fit it. */
const SLIDER_MAX = 300;
const SLIDER_SNAPS = [30, 60, 90, 120, 180, 240, 300];

interface Props {
  storyId: string;
  /** from the camera, where moving and deleting stories would pull the story out from under the next take */
  compact: boolean;
  onClose: () => void;
}

/** One story's name, kind, planned time and words. The words are its own or a script's from the library. */
export function StorySheet({ storyId, compact, onClose }: Props) {
  const show = useNewsroom(activeShow);
  const takes = useNewsroom((s) => s.takes);
  const scripts = useNewsroom((s) => s.scripts);
  const custom = useNewsroom((s) => s.types);
  const wpm = useNewsroom((s) => s.prefs.wpm);
  const updateStory = useNewsroom((s) => s.updateStory);
  const moveStory = useNewsroom((s) => s.moveStory);
  const removeStory = useNewsroom((s) => s.removeStory);
  const { editScript } = useNewsroomActions();
  const ids = useId();
  // set from the moment a library script is asked for until one is chosen, so the choice has somewhere to be made
  const [choosing, setChoosing] = useState(false);
  const types = useMemo(() => allTypes(custom), [custom]);
  const library = useMemo(() => [...scripts].sort(byName), [scripts]);
  const story = show?.stories.find((s) => s.id === storyId) ?? null;

  // a story that is gone, because it was deleted here or by a backup restore, leaves nothing to edit
  useEffect(() => {
    if (!story) onClose();
  }, [story, onClose]);
  if (!show || !story) return null;

  const at = show.stories.indexOf(story);
  const linked = story.scriptId ? (scripts.find((s) => s.id === story.scriptId) ?? null) : null;
  const fromLibrary = story.scriptId !== null || choosing;
  const text = scriptTextFor(story, scripts);
  const words = countWords(text);
  const count = words ? `${wordsNote(words, wpm)} · planned ${formatTime(story.seconds)}` : 'No words yet.';

  const newType = async () => {
    const id = await askForType();
    if (id) updateStory(story.id, { typeId: id });
  };

  const newScript = () => {
    const id = useNewsroom.getState().createScript();
    if (!id) return;
    updateStory(story.id, { scriptId: id });
    editScript(id);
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
    <Sheet title="Edit story" tall onClose={onClose} actions={!compact && <UndoRedo />}>
      <div className="field">
        <label className="field-label" htmlFor={`${ids}-name`}>
          Name
        </label>
        <NameField id={`${ids}-name`} value={story.slug} max={LIMITS.name} onChange={(slug) => updateStory(story.id, { slug })} />
      </div>

      <div className="field" role="group" aria-labelledby={`${ids}-type`}>
        <span className="field-label" id={`${ids}-type`}>
          Type
        </span>
        <div className="chips wrap">
          {types.map((t) => (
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
          <button type="button" className="chip" onClick={() => void newType()}>
            <Plus size={16} aria-hidden />
            New type
          </button>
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

      <div className="field" role="group" aria-labelledby={`${ids}-words`}>
        <span className="field-label" id={`${ids}-words`}>
          Words
        </span>
        <Segmented
          label="Where the words come from"
          value={fromLibrary ? 'library' : 'own'}
          options={[
            { value: 'own', label: 'Its own' },
            { value: 'library', label: 'From a script' },
          ]}
          onChange={(from) => {
            setChoosing(from === 'library');
            if (from === 'own') updateStory(story.id, { scriptId: null });
          }}
        />
      </div>

      {fromLibrary ? (
        <>
          {library.length === 0 ? (
            <div className="empty">
              <b>No scripts yet</b>
              <span>Write one to read here, and to reuse in other stories.</span>
              <button type="button" className="secondary-btn" onClick={newScript}>
                <Plus size={18} aria-hidden />
                New script
              </button>
            </div>
          ) : (
            <div className="field">
              <label className="field-label" htmlFor={`${ids}-script`}>
                Script
              </label>
              <select
                id={`${ids}-script`}
                className="input"
                value={story.scriptId ?? ''}
                onChange={(e) => updateStory(story.id, { scriptId: e.target.value || null })}
              >
                <option value="">Choose a script…</option>
                {library.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
                {story.scriptId && !linked && <option value={story.scriptId}>A script that is gone</option>}
              </select>
            </div>
          )}
          {story.scriptId && !linked && <p className="note">That script is gone. Until another is chosen, the story reads its own words.</p>}
          {linked && (
            <div className="field">
              <span className="field-label" id={`${ids}-preview`}>
                It will read
              </span>
              <div className="nr-preview" role="region" tabIndex={0} aria-labelledby={`${ids}-preview`}>
                {text || 'This script has no words yet.'}
              </div>
              <p className="note tnum">{count}</p>
              <button type="button" className="secondary-btn" onClick={() => editScript(linked.id)}>
                Edit this script
              </button>
            </div>
          )}
        </>
      ) : (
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
            {count}
          </p>
          {story.script.length >= LIMITS.text && <p className="note">That is as many words as a story can hold.</p>}
        </div>
      )}

      <StoryGraphics story={story} />

      {!compact && (
        <>
          <div className="btn-row nr-moves">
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
