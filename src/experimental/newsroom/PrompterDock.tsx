import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent, WheelEvent } from 'react';
import { AArrowDown, AArrowUp, ChevronDown, ChevronUp, Minus, Pause, Play, Plus, RotateCcw } from 'lucide-react';
import { clamp, formatTime } from '../../lib/util';
import type { CameraKitState } from '../../ui/camera/kit';
import { countWords, scriptTextFor } from './model';
import { pixelsPerSecond, nudge, progressOf, READ_LINE, secondsLeft, SIZE, stepPage, stepScroll, stepSize, stepWpm, WPM } from './prompter';
import { activeStory, useNewsroom } from './store';
import './newsroom.css';

const REDUCED = '(prefers-reduced-motion: reduce)';
/** How far an arrow key moves the text, in pixels. */
const ARROW = 48;
/** How far a finger has to move before a touch on the script is a drag and not a tap, in pixels. */
const SLOP = 6;

interface Drag {
  id: number;
  y: number;
  moved: boolean;
}

function watchMotion(notify: () => void): () => void {
  const query = window.matchMedia?.(REDUCED);
  query?.addEventListener('change', notify);
  return () => query?.removeEventListener('change', notify);
}

/** Whether the system asks for less motion. Then the script moves a page at a time and never scrolls by itself. */
function useReducedMotion(): boolean {
  return useSyncExternalStore(
    watchMotion,
    () => window.matchMedia?.(REDUCED).matches ?? false,
    () => false,
  );
}

/**
 * The teleprompter. It sits over the camera, under the lens, and outside the picture, so it is seen by the presenter and
 * never recorded. It scrolls while a take is being recorded, and a touch on it pauses it or moves it by hand.
 */
export function PrompterDock({ recording, counting }: CameraKitState) {
  const text = useNewsroom((s) => {
    const story = activeStory(s);
    return story ? scriptTextFor(story, s.scripts) : '';
  });
  const storyId = useNewsroom((s) => s.storyId);
  const prefs = useNewsroom((s) => s.prefs);
  const setPrefs = useNewsroom((s) => s.setPrefs);
  const reduced = useReducedMotion();
  const live = recording !== null;
  const busy = live || counting;
  const words = useMemo(() => countWords(text), [text]);
  const empty = words === 0;

  const view = useRef<HTMLDivElement>(null);
  const block = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLElement>(null);
  // How far the text has moved up and how tall it is drawn, in pixels. They change every frame, so they stay out of React.
  const pos = useRef(0);
  const span = useRef(0);
  const drag = useRef<Drag | null>(null);
  const shown = useRef(-1);
  const latest = useRef({ wpm: prefs.wpm, words, reduced });
  latest.current = { wpm: prefs.wpm, words, reduced };
  const [playing, setPlaying] = useState(false);
  const [left, setLeft] = useState(0);

  const draw = () => {
    if (block.current) block.current.style.transform = `translate3d(0, ${-pos.current}px, 0)`;
    if (fill.current) fill.current.style.transform = `scaleX(${progressOf(pos.current, span.current)})`;
  };
  const rate = () => pixelsPerSecond(latest.current.wpm, span.current, latest.current.words);
  /** Keeps the time left to the whole second, so it is drawn once a second and not every frame. */
  const refreshLeft = () => {
    const seconds = Math.ceil(secondsLeft(pos.current, span.current, rate()));
    if (seconds === shown.current) return;
    shown.current = seconds;
    setLeft(seconds);
  };
  const seek = (to: number) => {
    pos.current = clamp(to, 0, span.current);
    draw();
    refreshLeft();
  };
  const page = (direction: 1 | -1) => seek(stepPage(pos.current, view.current?.clientHeight ?? 0, span.current, direction));
  /** Reads the height the text is drawn at, and keeps the place in the script when it changes, as when the text size does. */
  const measure = () => {
    const before = span.current;
    const next = block.current?.offsetHeight ?? 0;
    if (next === before) return;
    span.current = next;
    pos.current = before > 0 && next > 0 ? (pos.current / before) * next : 0;
    draw();
    refreshLeft();
  };

  // Another story, or other words, begin again at the top.
  useLayoutEffect(() => {
    pos.current = 0;
    setPlaying(false);
    measure();
    draw();
    refreshLeft();
  }, [text, storyId]);

  useLayoutEffect(() => {
    measure();
    const el = block.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const watcher = new ResizeObserver(measure);
    watcher.observe(el);
    return () => watcher.disconnect();
  }, [empty]);

  useLayoutEffect(() => refreshLeft(), [prefs.wpm]);

  // A take begins at the top and scrolls until it ends; the countdown before it holds the top in view.
  useEffect(() => {
    if (live) {
      seek(0);
      if (!latest.current.reduced && latest.current.words > 0) setPlaying(true);
    } else {
      setPlaying(false);
    }
  }, [live]);

  useEffect(() => {
    if (!counting) return;
    seek(0);
    setPlaying(false);
  }, [counting]);

  useEffect(() => {
    if (reduced) {
      setPlaying(false);
      return;
    }
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      if (!(span.current > 0)) {
        setPlaying(false);
        return;
      }
      if (!drag.current) {
        const step = stepScroll(pos.current, last, now, rate(), span.current);
        pos.current = step.pos;
        draw();
        refreshLeft();
        if (step.atEnd) {
          setPlaying(false);
          return;
        }
      }
      last = now;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [playing, reduced]);

  const toggle = () => {
    if (empty) return;
    if (reduced) {
      page(1);
    } else if (playing) {
      setPlaying(false);
    } else {
      if (pos.current >= span.current) seek(0);
      setPlaying(true);
    }
  };

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || drag.current) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer is gone already */
    }
    drag.current = { id: e.pointerId, y: e.clientY, moved: false };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.abs(dy) < SLOP) return;
    d.moved = true;
    d.y = e.clientY;
    seek(nudge(pos.current, dy, span.current));
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (!d.moved) toggle();
  };
  const cancel = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id === e.pointerId) drag.current = null;
  };
  const wheel = (e: WheelEvent<HTMLDivElement>) => seek(nudge(pos.current, -e.deltaY, span.current));
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    let act: (() => void) | null = null;
    switch (e.key) {
      case ' ':
      case 'Enter':
        act = toggle;
        break;
      case 'ArrowDown':
        act = () => seek(pos.current + ARROW);
        break;
      case 'ArrowUp':
        act = () => seek(pos.current - ARROW);
        break;
      case 'PageDown':
        act = () => page(1);
        break;
      case 'PageUp':
        act = () => page(-1);
        break;
      case 'Home':
        act = () => seek(0);
        break;
      case 'End':
        act = () => seek(span.current);
        break;
    }
    if (!act) return;
    e.preventDefault();
    act();
  };

  const style = { '--nr-opacity': prefs.opacity, '--nr-size': `${prefs.size}px`, '--nr-read': `${Math.round(READ_LINE * 100)}%` } as CSSProperties;

  return (
    <section className="nr-dock" aria-label="Teleprompter" data-empty={empty || undefined} data-mirror={prefs.mirror || undefined} data-live={live || undefined} style={style}>
      {empty ? (
        <p className="nr-empty">No script yet. Use Script below to write one.</p>
      ) : (
        <>
          <div
            ref={view}
            className="nr-view"
            role="group"
            aria-label="Script"
            tabIndex={0}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={cancel}
            onLostPointerCapture={cancel}
            onWheel={wheel}
            onKeyDown={key}
          >
            <div className="nr-band" aria-hidden />
            <div className="nr-flip">
              <div ref={block} className="nr-text">
                {text}
              </div>
            </div>
            <span className="nr-left tnum" aria-hidden>
              {formatTime(left)} left
            </span>
          </div>
          <div className="nr-progress" aria-hidden>
            <i ref={fill} />
          </div>
          <div className="nr-bar">
            <div className="nr-group">
              {reduced ? (
                <>
                  <button type="button" className="nr-btn" aria-label="Earlier lines" onClick={() => page(-1)}>
                    <ChevronUp size={22} aria-hidden />
                  </button>
                  <button type="button" className="nr-btn big primary" aria-label="Later lines" onClick={() => page(1)}>
                    <ChevronDown size={22} aria-hidden />
                  </button>
                </>
              ) : (
                <button type="button" className="nr-btn big primary" aria-label={playing ? 'Pause the script' : 'Play the script'} onClick={toggle}>
                  {playing ? <Pause size={22} aria-hidden /> : <Play size={22} aria-hidden />}
                </button>
              )}
              {!busy && (
                <button
                  type="button"
                  className="nr-btn"
                  aria-label="Back to the start"
                  onClick={() => {
                    setPlaying(false);
                    seek(0);
                  }}
                >
                  <RotateCcw size={20} aria-hidden />
                </button>
              )}
            </div>
            <div className="nr-group" role="group" aria-label="Speed">
              <button type="button" className="nr-btn" aria-label="Slower" disabled={prefs.wpm <= WPM.min} onClick={() => setPrefs({ wpm: stepWpm(prefs.wpm, -1) })}>
                <Minus size={20} aria-hidden />
              </button>
              <span className="nr-value">
                <b className="tnum">{prefs.wpm}</b>
                <small>wpm</small>
              </span>
              <button type="button" className="nr-btn" aria-label="Faster" disabled={prefs.wpm >= WPM.max} onClick={() => setPrefs({ wpm: stepWpm(prefs.wpm, 1) })}>
                <Plus size={20} aria-hidden />
              </button>
            </div>
            {!busy && (
              <div className="nr-group" role="group" aria-label="Text size">
                <button type="button" className="nr-btn" aria-label="Smaller text" disabled={prefs.size <= SIZE.min} onClick={() => setPrefs({ size: stepSize(prefs.size, -1) })}>
                  <AArrowDown size={22} aria-hidden />
                </button>
                <button type="button" className="nr-btn" aria-label="Larger text" disabled={prefs.size >= SIZE.max} onClick={() => setPrefs({ size: stepSize(prefs.size, 1) })}>
                  <AArrowUp size={22} aria-hidden />
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
