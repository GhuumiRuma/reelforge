import { useEffect, useMemo, useState } from 'react';
import { Film, Trash2 } from 'lucide-react';
import { afterClosing } from '../../../lib/navigation/back';
import { errorMessage } from '../../../lib/shared/errors';
import { plural } from '../../../lib/shared/format';
import { ago, formatBytes, formatTime } from '../../../lib/shared/util';
import { toast } from '../../../state/editor/store';
import { startProject } from '../../../ui/editor/actions';
import { Sheet, Toggle } from '../../../ui/shared/common';
import { confirmDialog } from '../../../ui/shared/dialog';
import { assembleTake } from './assemble';
import { getTakeBlob } from '../storage/db';
import { graphicsNote } from '../graphics/graphics';
import { takesOf } from '../model';
import { activeShow, useNewsroom } from '../store';
import '../newsroom.css';

interface Props {
  storyId: string;
  /** from the camera, where the editor is out of reach */
  compact: boolean;
  onClose: () => void;
}

/** A story's takes, to watch, to choose the one the show keeps, to mark ready, and to delete. */
export function ReviewSheet({ storyId, compact, onClose }: Props) {
  const show = useNewsroom(activeShow);
  const takes = useNewsroom((s) => s.takes);
  const story = show?.stories.find((s) => s.id === storyId) ?? null;
  const list = useMemo(() => takesOf(takes, storyId), [takes, storyId]);
  const [picked, setPicked] = useState<string | null>(null);
  const [video, setVideo] = useState<{ id: string; url: string | null; unreadable: boolean } | null>(null);
  const [opening, setOpening] = useState(false);
  // the one looked at is the one chosen, else the one the show keeps, which is the one that is wanted most often
  const take = list.find((t) => t.id === picked) ?? list.find((t) => t.current) ?? list[0] ?? null;
  const takeId = take?.id ?? null;

  // with the story gone, or its last take, there is nothing left to review
  useEffect(() => {
    if (!story || list.length === 0) onClose();
  }, [story, list.length, onClose]);

  useEffect(() => {
    if (!takeId) return;
    let live = true;
    let url: string | null = null;
    getTakeBlob(takeId).then(
      (blob) => {
        if (!live) return;
        if (blob) url = URL.createObjectURL(blob);
        setVideo({ id: takeId, url, unreadable: !blob });
      },
      () => live && setVideo({ id: takeId, url: null, unreadable: true }),
    );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [takeId]);

  if (!show || !story || !take) return null;

  const number = list.length - list.indexOf(take);
  const ready = video?.id === take.id ? video : null;

  const edit = async () => {
    if (opening) return;
    setOpening(true);
    try {
      const { files, speeds } = await assembleTake(show, take);
      if (!files.length) {
        toast('This take’s video can’t be read.', 'error');
        return;
      }
      onClose();
      await afterClosing();
      await startProject(files, { name: `${show.name} – ${story.slug}`, speeds });
    } catch (error) {
      toast(`Couldn’t open the take in the editor. ${errorMessage(error)}`, 'error');
    } finally {
      setOpening(false);
    }
  };

  const remove = async () => {
    const others = list.length > 1;
    const sure = await confirmDialog({
      title: `Delete take ${number}?`,
      message: take.current && others ? 'The latest of the other takes will be used instead. This can’t be undone.' : 'This can’t be undone.',
      confirm: 'Delete',
      danger: true,
    });
    if (sure) void useNewsroom.getState().deleteTake(take.id);
  };

  return (
    <Sheet title="Review takes" tall onClose={onClose}>
      <p className="note tnum">
        {story.slug} · {plural(list.length, 'take')}
      </p>

      {ready?.url ? (
        <video key={take.id} className="nr-video" src={ready.url} controls playsInline preload="metadata" aria-label={`Take ${number} of ${story.slug}`} />
      ) : (
        <div className="nr-video" role={ready?.unreadable ? 'alert' : 'status'}>
          {ready?.unreadable ? 'This take’s video can’t be read. It may have been removed from this device.' : 'Opening the take…'}
        </div>
      )}

      <p className="note">{graphicsNote(take.card.graphics)}</p>

      <ol className="nr-list nr-takes" aria-label="Takes">
        {list.map((t, i) => (
          <li key={t.id} className="nr-story" data-active={t.id === take.id || undefined}>
            <button type="button" className="nr-open" aria-pressed={t.id === take.id} onClick={() => setPicked(t.id)}>
              <b className="nr-num tnum">{list.length - i}</b>
              <span className="nr-info">
                <span className="nr-title">Take {list.length - i}</span>
                <small className="nr-meta tnum">
                  {ago(t.createdAt)} · {formatTime(t.seconds)} · {formatBytes(t.bytes)}
                  {t.current && <span className="nr-chip">In the show</span>}
                  {t.refined && (
                    <span className="nr-chip" data-status="ready">
                      Ready
                    </span>
                  )}
                </small>
              </span>
            </button>
          </li>
        ))}
      </ol>

      {!take.current && (
        <button type="button" className="primary-btn block" onClick={() => void useNewsroom.getState().setCurrentTake(take.id)}>
          Use this take in the show
        </button>
      )}
      <Toggle
        checked={take.refined}
        onChange={(refined) => void useNewsroom.getState().setRefined(take.id, refined)}
        label="Ready"
        hint="This take is finished. The story shows as ready."
      />
      <div className="btn-row">
        {!compact && (
          <button type="button" className="secondary-btn" disabled={opening} onClick={() => void edit()}>
            <Film size={18} aria-hidden />
            Open in editor
          </button>
        )}
        <button type="button" className="secondary-btn nr-danger" onClick={() => void remove()}>
          <Trash2 size={18} aria-hidden />
          Delete take
        </button>
      </div>
    </Sheet>
  );
}
