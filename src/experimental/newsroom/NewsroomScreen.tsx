import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { goHome } from '../../lib/route';
import { Camera } from '../../ui/Camera';
import { Progress } from '../../ui/common';
import { NewsroomProvider, type NewsroomActions } from './context';
import { Desk } from './Desk';
import { newsroomKit } from './newsroomKit';
import { StorySheet } from './StorySheet';
import { useNewsroom } from './store';
import './newsroom.css';

type Mode = 'desk' | 'camera';

/**
 * The Newsroom: a desk to plan the show on, and the camera to record each story on.
 *
 * The camera is the app's own, fitted with the teleprompter and the stories. It takes the whole screen in place of the
 * desk, so the desk can't be scrolled behind it, and it hands the screen back when it closes. A story's sheet is drawn
 * here, outside the camera, because the camera is a layer of its own and a sheet inside it would be drawn under it.
 */
export function NewsroomScreen() {
  const status = useNewsroom((s) => s.status);
  const problem = useNewsroom((s) => s.problem);
  const [mode, setMode] = useState<Mode>('desk');
  const [editing, setEditing] = useState<string | null>(null);
  const scrolled = useRef(0);

  useEffect(() => {
    void useNewsroom.getState().load();
  }, []);

  const kit = useMemo(() => newsroomKit(() => setMode('desk')), []);
  const actions = useMemo<NewsroomActions>(
    () => ({
      editStory: (id) => {
        useNewsroom.getState().selectStory(id);
        setEditing(id);
      },
    }),
    [],
  );
  const closeEditor = useCallback(() => setEditing(null), []);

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
      {ready && editing && <StorySheet storyId={editing} compact={mode === 'camera'} onClose={closeEditor} />}
    </NewsroomProvider>
  );
}
