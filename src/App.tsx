import { CircleCheck, TriangleAlert } from 'lucide-react';
import { useEffect } from 'react';
import { experimental } from '@experimental';
import { androidBack } from './lib/navigation/androidBack';
import { backDepth } from './lib/navigation/back';
import { useRoute, type Route } from './lib/navigation/route';
import { useEditor } from './state/editor/store';
import { Camera } from './ui/camera/Camera';
import { CloudExplorer } from './ui/cloud/explorer/CloudExplorer';
import { Progress } from './ui/shared/common';
import { DialogHost } from './ui/shared/dialog';
import { Editor } from './ui/editor/Editor';
import { Home } from './ui/home/Home';
import { Studio } from './ui/Studio';
import { ScreenRecorder } from './ui/ScreenRecorder';

// Only Reelly? Experimental has one (see src/experimental).
const { Newsroom } = experimental;

/**
 * Selects the active top-level screen and mounts feedback UI shared by every route.
 *
 * Routing is hash/history based rather than a client-side router. Escape mirrors
 * the native back action only while a sheet or dialog has registered a back-stack
 * entry, so ordinary key presses never navigate away from the app.
 */
export function App() {
  const route = useRoute();
  useEffect(() => {
    // Escape behaves like the phone's back button: it closes the topmost sheet or dialog.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && backDepth() > 0) {
        e.preventDefault();
        history.back();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('reelforgeBack', androidBack);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('reelforgeBack', androidBack);
    };
  }, []);
  return (
    <>
      <Screen route={route} />
      <ScreenRecorder />
      <TaskPill />
      <Toasts />
      <DialogHost />
    </>
  );
}

/** Mounts the screen for a route. A different project ID remounts the editor so no state carries over. */
function Screen({ route }: { route: Route }) {
  switch (route.name) {
    case 'editor':
      return <Editor key={route.id} id={route.id} />;
    case 'studio':
      return <Studio />;
    case 'camera':
      return <Camera />;
    case 'cloud':
      return <CloudExplorer />;
    case 'newsroom':
      return Newsroom ? <Newsroom.Screen /> : <Home />;
    default:
      return <Home />;
  }
}

/**
 * Renders the editor store's bounded toast queue as a polite live region.
 *
 * Each toast is a button so it can be dismissed with either pointer or keyboard;
 * store-owned timers also remove it after its severity-specific lifetime.
 */
function Toasts() {
  const toasts = useEditor((s) => s.toasts);
  const dismiss = useEditor((s) => s.dismissToast);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <button key={t.id} className={`toast ${t.kind}`} onClick={() => dismiss(t.id)}>
          {t.kind === 'error' && <TriangleAlert size={18} aria-hidden />}
          {t.kind === 'success' && <CircleCheck size={18} aria-hidden />}
          <span>{t.text}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * Shows long-running work, such as local transcription or export, above the UI.
 *
 * A `null` progress value represents an indeterminate task, while numeric values
 * are normalized by the shared progress component.
 */
function TaskPill() {
  const task = useEditor((s) => s.task);
  if (!task) return null;
  return (
    <div className="task" role="status" aria-live="polite">
      <span>{task.label}</span>
      <Progress value={task.progress} />
    </div>
  );
}
