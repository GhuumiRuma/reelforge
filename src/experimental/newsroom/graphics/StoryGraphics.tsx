import { useId } from 'react';
import { Toggle } from '../../../ui/shared/common';
import { graphicsFor } from './graphics';
import { LIMITS, type Story } from '../model';
import { activeShow, useNewsroom } from '../store';
import '../newsroom.css';

/** What a story puts over the picture: the words of its lower third, which graphics show, and the look it is filmed in. */
export function StoryGraphics({ story }: { story: Story }) {
  const ids = useId();
  const looks = useNewsroom((s) => s.looks);
  const updateStory = useNewsroom((s) => s.updateStory);
  // a look that was deleted is the same as none
  const lookId = looks.some((l) => l.id === story.lookId) ? story.lookId : null;
  // a ticker that is on but has nothing to crawl draws nothing, which would look like a fault
  const tickerBare = useNewsroom((s) => story.showTicker && graphicsFor(story, s.graphics, activeShow(s)).ticker === null);

  const field = (key: 'headline' | 'presenter' | 'role' | 'location', label: string, placeholder: string) => (
    <div className="field">
      <label className="field-label" htmlFor={`${ids}-${key}`}>
        {label}
      </label>
      <input
        id={`${ids}-${key}`}
        className="input"
        value={story[key]}
        maxLength={LIMITS.field}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(e) => updateStory(story.id, { [key]: e.target.value })}
      />
    </div>
  );

  return (
    <>
      {field('headline', 'Headline', 'What the story is about')}
      {field('presenter', 'Presenter', 'Who is speaking')}
      {field('role', 'Role', 'Anchor, Reporter…')}
      {field('location', 'Location', 'Where the story is from')}

      <div className="field" role="group" aria-labelledby={`${ids}-show`}>
        <span className="field-label" id={`${ids}-show`}>
          Graphics in this story
        </span>
        <Toggle checked={story.showBug} onChange={(showBug) => updateStory(story.id, { showBug })} label="Network bug" hint="The network’s name over the picture." />
        <Toggle checked={story.showLowerThird} onChange={(showLowerThird) => updateStory(story.id, { showLowerThird })} label="Lower third" hint="Who is speaking, and the headline." />
        <Toggle checked={story.showTicker} onChange={(showTicker) => updateStory(story.id, { showTicker })} label="Ticker" hint="Headlines crawling across the picture." />
        {tickerBare && (
          <p className="note" role="status">
            Nothing for the ticker to crawl yet. Give a story a headline, or type some under Ticker headlines in Graphics.
          </p>
        )}
      </div>

      <div className="field" role="group" aria-labelledby={`${ids}-look`}>
        <span className="field-label" id={`${ids}-look`}>
          Look
        </span>
        <div className="chips wrap">
          <button type="button" className="chip" aria-pressed={lookId === null} onClick={() => updateStory(story.id, { lookId: null })}>
            Unchanged
          </button>
          {looks.map((l) => (
            <button key={l.id} type="button" className="chip" aria-pressed={l.id === lookId} onClick={() => updateStory(story.id, { lookId: l.id })}>
              {l.name}
            </button>
          ))}
        </div>
        <p className="note">
          {looks.length > 0
            ? 'The camera takes on this look when the story opens. Unchanged leaves it as you set it.'
            : 'Set the camera the way you like it, then save it as a look in the camera.'}
        </p>
      </div>
    </>
  );
}
