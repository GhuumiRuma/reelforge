import { useEffect, useMemo, useReducer } from 'react';
import type { LiveOverlay } from '../../../engine/camera/rendering/overlay';
import { fontEvents, isFontReady } from '../../../lib/editor/text';
import { graphicsFor, previewFor, snapshotKey, type GraphicsSnapshot } from './graphics';
import { bugOverlay, fontsFor, lowerThirdOverlay, tickerOverlay } from './graphicsPaint';
import type { ThemeId } from '../model';
import { activeShow, activeStory, useNewsroom, type NewsroomState } from '../store';

/** Whether every face the theme draws with is loaded. It starts loading any that isn't. */
const loaded = (theme: ThemeId) => fontsFor(theme).every((face) => isFontReady(face.family, face.weight));

/**
 * Whether the fonts a theme draws with are loaded. They load a moment after they are first asked for, and a graphic
 * drawn before that would stay empty, so anything that draws waits for this.
 */
export function useFontsReady(theme: ThemeId): boolean {
  const [, again] = useReducer((n: number) => n + 1, 0);
  const ready = loaded(theme);
  useEffect(() => {
    if (ready) return;
    // every font that loads says so, so only the change that completes this theme is worth drawing again for
    const check = () => {
      if (loaded(theme)) again();
    };
    fontEvents.addEventListener('loaded', check);
    return () => fontEvents.removeEventListener('loaded', check);
  }, [theme, ready]);
  return ready;
}

/**
 * Overlays for whatever `read` says. Each is made again only when it says something different: the camera makes a new
 * canvas for every new painter, and the ticker starts over with its own, so typing a presenter's name leaves the ticker
 * running. The store is asked for a key, so a change that doesn't show on the picture, such as typing the script,
 * draws nothing.
 */
function useOverlaysFor(read: (state: NewsroomState) => GraphicsSnapshot): readonly LiveOverlay[] {
  const key = useNewsroom((s) => snapshotKey(read(s)));
  const snapshot = useMemo(() => JSON.parse(key) as GraphicsSnapshot, [key]);
  const { theme, bug } = snapshot;
  const ready = useFontsReady(theme);
  // the cards are new objects with every key, so what they say stands in for them
  const lowerKey = JSON.stringify(snapshot.lowerThird);
  const tickerKey = JSON.stringify(snapshot.ticker);
  const bugOne = useMemo(() => (ready && bug ? bugOverlay(theme, bug) : null), [ready, theme, bug]);
  const lowerOne = useMemo(() => (ready && snapshot.lowerThird ? lowerThirdOverlay(theme, snapshot.lowerThird) : null), [ready, theme, lowerKey]);
  const tickerOne = useMemo(() => (ready && snapshot.ticker ? tickerOverlay(theme, snapshot.ticker) : null), [ready, theme, tickerKey]);
  return useMemo(() => [bugOne, lowerOne, tickerOne].filter((o): o is LiveOverlay => o !== null), [bugOne, lowerOne, tickerOne]);
}

const ofStory = (s: NewsroomState) => graphicsFor(activeStory(s), s.graphics, activeShow(s));
const ofStyle = (s: NewsroomState) => previewFor(activeStory(s), s.graphics, activeShow(s));

/** The graphics for the story that is open, as overlays for the camera. */
export const useOverlays = () => useOverlaysFor(ofStory);

/** All three graphics, for the sheet that sets their style. Whatever the story has off, and sample words where it has none. */
export const useStyleOverlays = () => useOverlaysFor(ofStyle);
