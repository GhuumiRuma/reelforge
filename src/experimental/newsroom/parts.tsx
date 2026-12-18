import { TriangleAlert } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { plural } from '../../lib/format';
import { confirmDialog } from '../../ui/dialog';
import { activeShow, useNewsroom } from './store';
import type { StoryStatus } from './model';

export const STATUS_LABELS: Record<StoryStatus, string> = { draft: 'Draft', edit: 'Edit', ready: 'Ready' };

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
