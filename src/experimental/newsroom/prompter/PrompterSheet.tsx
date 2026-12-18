import { useMemo } from 'react';
import { Gauge } from 'lucide-react';
import { formatPercent } from '../../../lib/shared/format';
import { formatTime } from '../../../lib/shared/util';
import { Sheet, Slider, Toggle } from '../../../ui/shared/common';
import { countWords, scriptTextFor } from '../model';
import { wordsNote } from '../parts';
import { OPACITY, SIZE, WPM, fitWpm } from './prompter';
import { activeStory, useNewsroom } from '../store';
import '../newsroom.css';

/**
 * How the teleprompter looks and moves. It is a compact sheet over the camera, so the prompter stays in view above it
 * and shows each change as it is made.
 */
export function PrompterSheet({ onClose }: { onClose: () => void }) {
  const prefs = useNewsroom((s) => s.prefs);
  const setPrefs = useNewsroom((s) => s.setPrefs);
  const story = useNewsroom(activeStory);
  const text = useNewsroom((s) => {
    const current = activeStory(s);
    return current ? scriptTextFor(current, s.scripts) : '';
  });
  const words = useMemo(() => countWords(text), [text]);
  const seconds = story?.seconds ?? 0;
  const fit = words > 0 && seconds > 0 ? fitWpm(words, seconds) : null;
  const needed = fit === null ? 0 : Math.round((words / seconds) * 60);

  return (
    <Sheet title="Teleprompter" onClose={onClose}>
      <Slider
        label="Speed"
        value={prefs.wpm}
        min={WPM.min}
        max={WPM.max}
        step={WPM.step}
        format={(v) => `${v} wpm`}
        onChange={(wpm) => setPrefs({ wpm })}
      />
      <div className="nr-fit">
        <button type="button" className="secondary-btn" disabled={fit === null || fit === prefs.wpm} onClick={() => fit !== null && setPrefs({ wpm: fit })}>
          <Gauge size={18} aria-hidden />
          Fit to {formatTime(seconds)}
        </button>
        <p className="note tnum">
          {fit === null
            ? 'Fits the speed to the time planned for the story, once it has words.'
            : needed === fit
              ? `${wordsNote(words, fit)}, to fill the planned time.`
              : `The planned time needs about ${needed} wpm. ${fit} is the closest it goes.`}
        </p>
      </div>
      <Slider label="Text size" value={prefs.size} min={SIZE.min} max={SIZE.max} step={SIZE.step} format={(v) => `${v} px`} onChange={(size) => setPrefs({ size })} />
      <Slider
        label="Background"
        value={prefs.opacity}
        min={OPACITY.min}
        max={OPACITY.max}
        step={0.05}
        format={formatPercent}
        onChange={(opacity) => setPrefs({ opacity })}
      />
      <Toggle checked={prefs.autoStart} onChange={(autoStart) => setPrefs({ autoStart })} label="Scroll when recording starts" hint="Otherwise the script waits for you to play it." />
      <Toggle checked={prefs.band} onChange={(band) => setPrefs({ band })} label="Reading line" hint="Marks where to read." />
      <Toggle checked={prefs.mirror} onChange={(mirror) => setPrefs({ mirror })} label="Mirror the text" hint="For a teleprompter glass that reflects the screen." />
    </Sheet>
  );
}
