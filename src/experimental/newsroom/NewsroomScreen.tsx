import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { goHome } from '../../lib/route';
import { Camera } from '../../ui/Camera';
import { Progress } from '../../ui/common';
import { NewsroomProvider, type NewsroomActions } from './context';
import { Desk } from './Desk';
import { newsroomKit } from './newsroomKit';
import { PrompterSheet } from './PrompterSheet';
import { ReviewSheet } from './ReviewSheet';
import { ScriptsSheet } from './ScriptsSheet';
import { StorySheet } from './StorySheet';
import { useNewsroom } from './store';
import { TypesSheet } from './TypesSheet';
import './newsroom.css';

type Mode = 'desk' | 'camera';

/** A sheet that is open: which one, and the story or script it is about when it is about one. */
interface Layer {
  key: number;
  kind: 'story' | 'scripts' | 'types' | 'review' | 'prompter';
  id?: string;
}

interface LayerSheetProps {
  layer: Layer;
  under: boolean;
  compact: boolean;
  close: (key: number) => void;
}

function LayerSheet({ layer, under, compact, close }: LayerSheetProps) {
  const { key, kind, id } = layer;
  const onClose = useCallback(() => close(key), [close, key]);
  return (
    // a sheet under another stays mounted, with its words and its place in the back stack, but is neither seen nor reached
    <div className="nr-layer" data-under={under || undefined}>
      {kind === 'story' && id && <StorySheet storyId={id} compact={compact} onClose={onClose} />}
      {kind === 'review' && id && <ReviewSheet storyId={id} compact={compact} onClose={onClose} />}
      {kind === 'scripts' && <ScriptsSheet scriptId={id} onClose={onClose} />}
      {kind === 'types' && <TypesSheet onClose={onClose} />}
      {kind === 'prompter' && <PrompterSheet onClose={onClose} />}
    </div>
  );
}

/**
 * The Newsroom: a desk to plan the show on, and the camera to record each story on.
 *
 * The camera is the app's own, fitted with the teleprompter and the stories. It takes the whole screen in place of the
 * desk, so the desk can't be scrolled behind it, and it hands the screen back when it closes. The sheets are drawn
 * here, outside the camera, because the camera is a layer of its own and a sheet inside it would be drawn under it.
 * A sheet can open another (a story its script), so they are kept as a stack, the last on top.
 */
export function NewsroomScreen() {
  const status = useNewsroom((s) => s.status);
  const problem = useNewsroom((s) => s.problem);
  const [mode, setMode] = useState<Mode>('desk');
  const [layers, setLayers] = useState<Layer[]>([]);
  const scrolled = useRef(0);
  const keys = useRef(0);

  useEffect(() => {
    void useNewsroom.getState().load();
  }, []);

  // the sheets go with the camera: a compact one, like the teleprompter's, can be left open under its Done button
  const kit = useMemo(
    () =>
      newsroomKit(() => {
        setLayers([]);
        setMode('desk');
      }),
    [],
  );
  const open = useCallback((kind: Layer['kind'], id?: string) => {
    const key = ++keys.current;
    setLayers((all) => (all.some((l) => l.kind === kind && l.id === id) ? all : [...all, { key, kind, id }]));
  }, []);
  const close = useCallback((key: number) => setLayers((all) => all.filter((l) => l.key !== key)), []);
  const actions = useMemo<NewsroomActions>(
    () => ({
      editStory: (id) => {
        useNewsroom.getState().selectStory(id);
        open('story', id);
      },
      editScript: (id) => open('scripts', id),
      reviewStory: (id) => open('review', id),
      openPrompter: () => open('prompter'),
      manageTypes: () => open('types'),
    }),
    [open],
  );

  const record = () => {
    scrolled.current = window.scrollY;
    setMode('camera');
  };

  // the desk is built again when the camera closes, so it is put back where it was
  useLayoutEffect(() => {
    if (mode === 'desk') window.scrollTo(0, scrolled.current);
  }, [mode]);

  const ready = status === 'ready';

  return (
    <NewsroomProvider value={actions}>
      {ready && mode === 'camera' ? (
        <Camera kit={kit} />
      ) : (
        <main className="studio">
          <header className="studio-head">
            <button type="button" className="icon-btn" aria-label="Back" onClick={goHome}>
              <ArrowLeft size={22} aria-hidden />
            </button>
            <h1>Newsroom</h1>
          </header>
          {ready && (
            <>
              {problem && (
                <p className="note" role="status">
                  {problem}
                </p>
              )}
              <Desk onRecord={record} />
            </>
          )}
          {status === 'failed' && (
            <div className="notice" role="alert">
              <div className="body">
                <b>The Newsroom didn’t open</b>
                <p>{problem}</p>
                <div className="notice-actions">
                  <button type="button" className="text-btn accent" onClick={() => void useNewsroom.getState().load()}>
                    Try again
                  </button>
                </div>
              </div>
            </div>
          )}
          {!ready && status !== 'failed' && <Progress value={null} label="Opening the Newsroom" />}
        </main>
      )}
      {ready &&
        layers.map((layer, i) => <LayerSheet key={layer.key} layer={layer} under={i < layers.length - 1} compact={mode === 'camera'} close={close} />)}
    </NewsroomProvider>
  );
}
