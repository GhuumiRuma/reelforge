import { useMemo, useState } from 'react';
import { ChevronDown, Clapperboard, Film, Info, Palette, Pencil, Plus, ScrollText, Tags, Trash2, Video } from 'lucide-react';
import { errorMessage } from '../../lib/shared/errors';
import { plural } from '../../lib/shared/format';
import { formatTime } from '../../lib/shared/util';
import { toast } from '../../state/editor/store';
import { startProject } from '../../ui/editor/actions';
import { confirmDialog, menuDialog, promptDialog } from '../../ui/shared/dialog';
import type { MenuItem } from '../../ui/shared/dialog';
import { assemble } from './recording/assemble';
import { useNewsroomActions } from './context';
import { allTypes, currentTakes, plannedSeconds, statusOf, typeOf } from './model';
import { StatusChip, UndoRedo, UnsavedNotice, askForType } from './parts';
import { activeShow, useNewsroom } from './store';
import './newsroom.css';

/** The menu's way to a kind of story that doesn't exist yet. No type id looks like this. */
const NEW_TYPE = '+type';

/** The rundown: the stories of the show in the order they are filmed, with a way into the camera for each. */
export function Desk({ onRecord }: { onRecord: () => void }) {
  const shows = useNewsroom((s) => s.shows);
  const show = useNewsroom(activeShow);
  const storyId = useNewsroom((s) => s.storyId);
  const takes = useNewsroom((s) => s.takes);
  const custom = useNewsroom((s) => s.types);
  const seenIntro = useNewsroom((s) => s.seenIntro);
  const saving = useNewsroom((s) => s.unsaved.some((u) => u.saving));
  const { editStory, editScript, reviewStory, manageTypes, openGraphics } = useNewsroomActions();
  const [opening, setOpening] = useState(false);
  const current = useMemo(() => currentTakes(takes), [takes]);
  if (!show) return null;

  const stories = show.stories;
  const story = stories.find((s) => s.id === storyId) ?? stories[0] ?? null;
  const recorded = stories.filter((s) => current.has(s.id)).length;

  const record = (id: string) => {
    useNewsroom.getState().selectStory(id);
    onRecord();
  };

  const addStory = async () => {
    const pick = await menuDialog({
      title: 'Add a story',
      items: [
        ...allTypes(custom).map((t) => ({ id: t.id, label: `${t.name} · ${formatTime(t.seconds)}` })),
        { id: NEW_TYPE, label: 'New type…', icon: <Plus size={20} aria-hidden />, keyboard: true },
      ],
    });
    if (!pick) return;
    const typeId = pick === NEW_TYPE ? await askForType() : pick;
    if (!typeId) return;
    const id = useNewsroom.getState().addStory(typeId);
    if (id) editStory(id);
  };

  const manageShows = async () => {
    const items: MenuItem[] = [
      ...shows.map((s) => ({ id: `show:${s.id}`, label: s.name, checked: s.id === show.id })),
      { id: 'new', label: 'New show', icon: <Plus size={20} aria-hidden />, keyboard: true },
      { id: 'rename', label: 'Rename this show', icon: <Pencil size={20} aria-hidden />, keyboard: true },
      { id: 'delete', label: 'Delete this show', icon: <Trash2 size={20} aria-hidden />, danger: true },
    ];
    const pick = await menuDialog({ title: 'Shows', items });
    const state = useNewsroom.getState();
    if (!pick) return;
    if (pick.startsWith('show:')) {
      state.selectShow(pick.slice('show:'.length));
    } else if (pick === 'new') {
      const name = await promptDialog({ title: 'Name the show', placeholder: 'My show', confirm: 'Create' });
      if (name !== null) state.createShow(name.trim() || undefined);
    } else if (pick === 'rename') {
      const name = await promptDialog({ title: 'Rename the show', value: show.name, confirm: 'Rename' });
      if (name !== null) state.renameShow(show.id, name);
    } else if (pick === 'delete') {
      const n = takes.filter((t) => t.showId === show.id).length;
      const sure = await confirmDialog({
        title: `Delete “${show.name}”?`,
        message: n ? `Its stories and ${plural(n, 'take')} will be deleted.` : 'Its stories will be deleted.',
        confirm: 'Delete',
        danger: true,
      });
      if (sure) state.deleteShow(show.id);
    }
  };

  /** Sends each story's current take to the editor, in rundown order. */
  const openInEditor = async () => {
    if (opening || saving) return;
    setOpening(true);
    try {
      const { files, speeds, missing } = await assemble(show, takes);
      if (missing) toast(`${plural(missing, 'take')} couldn’t be read, so they were left out.`, 'error');
      if (files.length) await startProject(files, { name: show.name, speeds });
    } catch (error) {
      toast(`Couldn’t open the show in the editor. ${errorMessage(error)}`, 'error');
    } finally {
      setOpening(false);
    }
  };

  return (
    <>
      <section className="nr-deskhead" aria-label="Show">
        <div className="nr-deskrow">
          <button type="button" className="nr-show" aria-haspopup="dialog" onClick={() => void manageShows()}>
            <span>{show.name}</span>
            <ChevronDown size={18} aria-hidden />
          </button>
          <div className="nr-undo">
            <UndoRedo />
          </div>
        </div>
        <p className="note tnum">
          {plural(stories.length, 'story', 'stories')} · planned {formatTime(plannedSeconds(show))} · {recorded} of {stories.length} recorded
          {saving ? ' · Saving…' : ''}
        </p>
      </section>

      {!seenIntro && (
        <div className="notice" role="note">
          <Info size={20} aria-hidden />
          <div className="body">
            <b>The teleprompter is only for you</b>
            <p>
              It sits over the camera and is never in the video. Shows, scripts and takes are kept on this device. Back up from Home to keep them safe.
            </p>
            <div className="notice-actions">
              <button type="button" className="secondary-btn" onClick={() => useNewsroom.getState().dismissIntro()}>
                Got it
              </button>
            </div>
          </div>
        </div>
      )}

      <UnsavedNotice />

      {story ? (
        <button type="button" className="primary-btn block nr-go" onClick={() => record(story.id)}>
          <Video size={20} aria-hidden />
          <span>Record {story.slug}</span>
        </button>
      ) : (
        <div className="empty">
          <b>No stories yet</b>
          <span>Add the first story of the show, then record it with the teleprompter.</span>
        </div>
      )}

      {stories.length > 0 && (
        <ol className="nr-list" aria-label="Rundown">
          {stories.map((s, i) => {
            const take = current.get(s.id);
            const on = s.id === story?.id;
            return (
              <li key={s.id} className="nr-story" data-active={on || undefined}>
                <button type="button" className="nr-open" aria-haspopup="dialog" aria-current={on ? 'true' : undefined} onClick={() => editStory(s.id)}>
                  <b className="nr-num tnum">{i + 1}</b>
                  <span className="nr-info">
                    <span className="nr-title">{s.slug}</span>
                    <small className="nr-meta tnum">
                      {typeOf(s.typeId, custom).name} · {formatTime(s.seconds)}
                      {take ? ` · took ${formatTime(take.seconds)}` : ''}
                      <StatusChip status={statusOf(take)} />
                    </small>
                  </span>
                </button>
                {take && (
                  <button type="button" className="icon-btn nr-watch" aria-label={`Review takes of ${s.slug}`} aria-haspopup="dialog" onClick={() => reviewStory(s.id)}>
                    <Clapperboard size={22} aria-hidden />
                  </button>
                )}
                <button type="button" className="icon-btn nr-rec" aria-label={`Record ${s.slug}`} onClick={() => record(s.id)}>
                  <Video size={22} aria-hidden />
                </button>
              </li>
            );
          })}
        </ol>
      )}

      <button type="button" className="secondary-btn block" onClick={() => void addStory()}>
        <Plus size={20} aria-hidden />
        Add story
      </button>

      <div className="btn-row nr-tools">
        <button type="button" className="secondary-btn" aria-haspopup="dialog" onClick={() => editScript()}>
          <ScrollText size={20} aria-hidden />
          Scripts
        </button>
        <button type="button" className="secondary-btn" aria-haspopup="dialog" onClick={manageTypes}>
          <Tags size={20} aria-hidden />
          Types
        </button>
        <button type="button" className="secondary-btn" aria-haspopup="dialog" onClick={openGraphics}>
          <Palette size={20} aria-hidden />
          Graphics
        </button>
      </div>

      {recorded > 0 && (
        <div className="nr-assemble">
          <button type="button" className="secondary-btn block" disabled={opening || saving} onClick={() => void openInEditor()}>
            <Film size={20} aria-hidden />
            Open show in editor
          </button>
          <p className="note">Puts the current take of each story in the editor, in order.</p>
        </div>
      )}
    </>
  );
}
