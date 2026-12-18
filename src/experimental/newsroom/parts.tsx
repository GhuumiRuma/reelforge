import { useState } from 'react';
import { Redo2, TriangleAlert, Undo2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { plural } from '../../lib/shared/format';
import { formatTime } from '../../lib/shared/util';
import { confirmDialog, promptDialog } from '../../ui/shared/dialog';
import { activeShow, useNewsroom } from './store';
import { readSeconds, type StoryStatus } from './model';

export const STATUS_LABELS: Record<StoryStatus, string> = { draft: 'Draft', edit: 'Edit', ready: 'Ready' };

/** How much there is to read and how long it takes, such as “120 words · about 0:48 at 150 wpm”. */
export function wordsNote(words: number, wpm: number): string {
  return `${plural(words, 'word')} · about ${formatTime(readSeconds(words, wpm))} at ${wpm} wpm`;
}

/** Asks for the name of a new kind of story and makes it. Resolves to its id, or to null when none was made. */
export async function askForType(): Promise<string | null> {
  const name = await promptDialog({ title: 'New story type', placeholder: 'Interview, Weather map…', confirm: 'Add' });
  return name?.trim() ? useNewsroom.getState().addType(name) : null;
}

/** Buttons that take back the latest change to the shows, scripts and types, and put it back. They say what they would change. */
export function UndoRedo() {
  const undoLabel = useNewsroom((s) => s.undoLabel);
  const redoLabel = useNewsroom((s) => s.redoLabel);
  return (
    <>
      <button
        type="button"
        className="icon-btn"
        aria-label={undoLabel ? `Undo ${undoLabel.toLowerCase()}` : 'Undo'}
        disabled={!undoLabel}
        onClick={() => useNewsroom.getState().undo()}
      >
        <Undo2 size={22} aria-hidden />
      </button>
      <button
        type="button"
        className="icon-btn"
        aria-label={redoLabel ? `Redo ${redoLabel.toLowerCase()}` : 'Redo'}
        disabled={!redoLabel}
        onClick={() => useNewsroom.getState().redo()}
      >
        <Redo2 size={22} aria-hidden />
      </button>
    </>
  );
}

interface NameFieldProps {
  id: string;
  /** the name as it is kept, which is never empty */
  value: string;
  max: number;
  onChange: (name: string) => void;
  label?: string;
  placeholder?: string;
}

/**
 * A field for a name that can't be empty. What is typed is passed on as it goes, but a name with nothing in it is not,
 * so the field can be cleared to type another. It goes back to the kept name when it is left empty, or when the name
 * changes some other way, such as with undo.
 */
export function NameField({ id, value, max, onChange, label, placeholder }: NameFieldProps) {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (draft.trim() !== value) setDraft(value);
  }
  return (
    <input
      id={id}
      className="input"
      value={draft}
      maxLength={max}
      aria-label={label}
      placeholder={placeholder}
      autoComplete="off"
      onChange={(e) => {
        setDraft(e.target.value);
        if (e.target.value.trim()) onChange(e.target.value);
      }}
      onBlur={() => {
        if (!draft.trim()) setDraft(value);
      }}
    />
  );
}

/** Where a story stands, in the words StreamStudio's rundown uses. */
export function StatusChip({ status }: { status: StoryStatus }) {
  return (
    <span className="nr-chip" data-status={status}>
      {STATUS_LABELS[status]}
    </span>
  );
}

/** Takes that were recorded but couldn't be saved. They stay in memory, so this is the way to keep or let go of them. */
export function UnsavedNotice() {
  const failed = useNewsroom(useShallow((s) => s.unsaved.filter((u) => u.error)));
  const slug = useNewsroom((s) => {
    const first = s.unsaved.find((u) => u.error);
    return first ? activeShow(s)?.stories.find((x) => x.id === first.meta.storyId)?.slug : undefined;
  });
  if (!failed.length) return null;

  const retry = () => {
    for (const u of failed) void useNewsroom.getState().retryTake(u.meta.id);
  };
  const discard = async () => {
    const sure = await confirmDialog({
      title: failed.length === 1 ? 'Discard this take?' : `Discard ${failed.length} takes?`,
      message: 'They were never saved, so they can’t be brought back.',
      confirm: 'Discard',
      danger: true,
    });
    if (sure) for (const u of failed) useNewsroom.getState().discardTake(u.meta.id);
  };

  return (
    <div className="nr-notice" role="status">
      <TriangleAlert size={18} aria-hidden />
      <p>
        {failed.length === 1 ? `A take${slug ? ` of ${slug}` : ''} wasn’t saved.` : `${plural(failed.length, 'take')} weren’t saved.`} {failed[0].error}
      </p>
      <div className="notice-actions">
        <button type="button" className="text-btn" onClick={retry}>
          Try again
        </button>
        <button type="button" className="text-btn danger" onClick={() => void discard()}>
          Discard
        </button>
      </div>
    </div>
  );
}
