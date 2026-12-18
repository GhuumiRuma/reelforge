import { useEffect, useId, useRef } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { plural } from '../../../lib/shared/format';
import { toast } from '../../../state/editor/store';
import { Segmented, Sheet, Slider } from '../../../ui/shared/common';
import { confirmDialog, promptDialog } from '../../../ui/shared/dialog';
import { useNewsroomActions } from '../context';
import { GRAPHICS_LIMITS, THEME_NAMES, TICKER_SPEED, canAddLook, type SavedLook } from './graphics';
import { FRAME, PREVIEW, drawOverlays, type PreviewLayers } from './graphicsPaint';
import { THEME_IDS } from '../model';
import { NameField } from '../parts';
import { activeShow, useNewsroom } from '../store';
import { useStyleOverlays } from './useOverlays';
import { useReducedMotion } from '../useReducedMotion';
import '../newsroom.css';

/** The graphics as they sit in the frame, drawn by the painters the recording uses. */
function Preview() {
  const overlays = useStyleOverlays();
  const reduced = useReducedMotion();
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const layers: PreviewLayers = new Map();
    const draw = (t: number) => {
      ctx.clearRect(0, 0, FRAME.w, PREVIEW.height);
      drawOverlays(ctx, overlays, layers, t);
    };
    // only the ticker moves, and it holds still for a person who asked the page not to
    if (reduced || !overlays.some((o) => o.animated)) {
      draw(0);
      return;
    }
    let begin: number | null = null;
    let frame = 0;
    const tick = (now: number) => {
      begin ??= now;
      draw((now - begin) / 1000);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [overlays, reduced]);

  return (
    <div className="nr-gfx-preview">
      <canvas ref={canvas} width={FRAME.w} height={PREVIEW.height} role="img" aria-label="The network bug, the lower third and the ticker, as they sit over the picture" />
    </div>
  );
}

/** How the graphics look, for every story: the theme, the names and the ticker's words and speed. */
function Style() {
  const ids = useId();
  const graphics = useNewsroom((s) => s.graphics);
  const setGraphics = useNewsroom((s) => s.setGraphics);
  const showName = useNewsroom((s) => activeShow(s)?.name);

  return (
    <>
      <div className="field" role="group" aria-labelledby={`${ids}-theme`}>
        <span className="field-label" id={`${ids}-theme`}>
          Theme
        </span>
        <Segmented
          label="Theme of the graphics"
          value={graphics.theme}
          options={THEME_IDS.map((id) => ({ value: id, label: THEME_NAMES[id] }))}
          onChange={(theme) => setGraphics({ theme })}
        />
      </div>

      <div className="field">
        <label className="field-label" htmlFor={`${ids}-network`}>
          Network name
        </label>
        <input
          id={`${ids}-network`}
          className="input"
          value={graphics.network}
          maxLength={GRAPHICS_LIMITS.network}
          placeholder={showName || 'Your network'}
          autoComplete="off"
          onChange={(e) => setGraphics({ network: e.target.value })}
        />
      </div>

      <div className="field">
        <label className="field-label" htmlFor={`${ids}-tag`}>
          Ticker tag
        </label>
        <input
          id={`${ids}-tag`}
          className="input"
          value={graphics.tickerLabel}
          maxLength={GRAPHICS_LIMITS.label}
          placeholder="None"
          autoComplete="off"
          onChange={(e) => setGraphics({ tickerLabel: e.target.value })}
        />
      </div>

      <div className="field">
        <label className="field-label" htmlFor={`${ids}-slogan`}>
          Ticker slogan
        </label>
        <input
          id={`${ids}-slogan`}
          className="input"
          value={graphics.slogan}
          maxLength={GRAPHICS_LIMITS.slogan}
          placeholder="Opens each pass of the ticker"
          autoComplete="off"
          onChange={(e) => setGraphics({ slogan: e.target.value })}
        />
      </div>

      <div className="field">
        <label className="field-label" htmlFor={`${ids}-lines`}>
          Ticker headlines
        </label>
        <textarea
          id={`${ids}-lines`}
          className="input"
          rows={4}
          value={graphics.lines}
          maxLength={GRAPHICS_LIMITS.lines}
          placeholder="One headline to a line"
          aria-describedby={`${ids}-lines-hint`}
          onChange={(e) => setGraphics({ lines: e.target.value })}
        />
        <p className="note" id={`${ids}-lines-hint`}>
          Left empty, the ticker runs the headlines of the show’s own stories.
        </p>
      </div>

      <Slider
        label="Ticker speed"
        value={graphics.tickerSpeed}
        min={TICKER_SPEED.min}
        max={TICKER_SPEED.max}
        step={TICKER_SPEED.step}
        format={(v) => `${v} px/s`}
        onChange={(tickerSpeed) => setGraphics({ tickerSpeed })}
      />
    </>
  );
}

/** What a look is, in the words both places use. */
const LOOK_NOTE = 'A look keeps the filter, makeup, cutout, backdrop, frame and zoom.';

/**
 * The saved camera looks. In the camera a tap puts one on, and the current setup can be saved as another. At the desk
 * they can be renamed and deleted, since only the camera knows how its picture is set.
 */
function Looks({ live }: { live: boolean }) {
  const ids = useId();
  const looks = useNewsroom((s) => s.looks);
  const { applyLook, currentPicture } = useNewsroomActions();
  const room = canAddLook(looks);

  const save = async () => {
    const name = await promptDialog({ title: 'Name this look', placeholder: 'Studio, Outdoor…', confirm: 'Save' });
    if (!name?.trim()) return;
    const picture = currentPicture();
    if (!picture) {
      toast('The camera isn’t ready yet.');
      return;
    }
    const state = useNewsroom.getState();
    const id = state.saveLook(name, picture);
    const saved = id ? useNewsroom.getState().looks.find((l) => l.id === id) : undefined;
    if (saved) toast(`Saved the look “${saved.name}”.`);
  };

  const remove = async (look: SavedLook) => {
    const used = useNewsroom.getState().shows.reduce((n, show) => n + show.stories.filter((s) => s.lookId === look.id).length, 0);
    const sure = await confirmDialog({
      title: `Delete “${look.name}”?`,
      message: used ? `${plural(used, 'story', 'stories')} set to this look will leave the camera as it is. This can’t be undone.` : 'This can’t be undone.',
      confirm: 'Delete',
      danger: true,
    });
    if (sure) useNewsroom.getState().deleteLook(look.id);
  };

  if (live) {
    return (
      <div className="field" role="group" aria-labelledby={`${ids}-looks`}>
        <span className="field-label" id={`${ids}-looks`}>
          Look
        </span>
        <div className="chips wrap">
          <button type="button" className="chip" onClick={() => applyLook(null)}>
            Plain
          </button>
          {looks.map((l) => (
            <button key={l.id} type="button" className="chip" onClick={() => applyLook(l.id)}>
              {l.name}
            </button>
          ))}
          <button type="button" className="chip" disabled={!room} onClick={() => void save()}>
            <Plus size={16} aria-hidden />
            Save current look
          </button>
        </div>
        <p className="note">
          {room ? `Set the picture the way you like it, then save it. ${LOOK_NOTE}` : `That’s the most looks there can be. Delete one at the desk to save another.`}
        </p>
      </div>
    );
  }

  return (
    <div className="field" role="group" aria-labelledby={`${ids}-looks`}>
      <span className="field-label" id={`${ids}-looks`}>
        Looks
      </span>
      {looks.length > 0 ? (
        <ul className="nr-types" aria-label="Your looks">
          {looks.map((l, i) => (
            <li key={l.id} className="nr-type">
              <NameField
                id={`${ids}-${l.id}`}
                value={l.name}
                max={GRAPHICS_LIMITS.lookName}
                label={`Name of look ${i + 1}`}
                onChange={(next) => useNewsroom.getState().renameLook(l.id, next)}
              />
              <button type="button" className="icon-btn" aria-label={`Delete ${l.name}`} onClick={() => void remove(l)}>
                <Trash2 size={20} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="empty">
          <b>No looks yet</b>
          <span>Open the camera, set the picture, and save it as a look there.</span>
        </div>
      )}
      <p className="note">{LOOK_NOTE} Choose one in a story to film it that way.</p>
    </div>
  );
}

interface Props {
  /** over the camera, where the picture already shows the graphics and the looks are what is wanted */
  live: boolean;
  onClose: () => void;
}

/** How the graphics look, and the camera looks to put on. A compact sheet in the camera, a tall one at the desk, where it adds a preview. */
export function GraphicsSheet({ live, onClose }: Props) {
  return (
    <Sheet title="Graphics and looks" tall={!live} onClose={onClose}>
      {live ? (
        <>
          <Looks live />
          <Style />
        </>
      ) : (
        <>
          <Preview />
          <Style />
          <Looks live={false} />
        </>
      )}
    </Sheet>
  );
}
