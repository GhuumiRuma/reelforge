import { useId, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { plural } from '../../../lib/shared/format';
import { Sheet } from '../../../ui/shared/common';
import { confirmDialog } from '../../../ui/shared/dialog';
import { BUILTIN_TYPES, LIMITS, canAddType, type RundownType } from '../model';
import { NameField, UndoRedo } from '../parts';
import { useNewsroom } from '../store';
import '../newsroom.css';

/** The kinds of story. The built-in ones stay as they are; others can be added, renamed and deleted, for every show. */
export function TypesSheet({ onClose }: { onClose: () => void }) {
  const ids = useId();
  const custom = useNewsroom((s) => s.types);
  const [name, setName] = useState('');
  const room = canAddType(custom);

  const add = () => {
    if (!name.trim()) return;
    if (useNewsroom.getState().addType(name)) setName('');
  };

  const remove = async (type: RundownType) => {
    const { shows, scripts } = useNewsroom.getState();
    const stories = shows.reduce((n, show) => n + show.stories.filter((s) => s.typeId === type.id).length, 0);
    const sections = scripts.reduce((n, script) => n + script.sections.filter((s) => s.typeId === type.id).length, 0);
    const used = [stories && plural(stories, 'story', 'stories'), sections && plural(sections, 'section')].filter(Boolean).join(' and ');
    const sure = await confirmDialog({
      title: `Delete “${type.name}”?`,
      message: used ? `${used} of this type will become Report. You can undo this.` : 'No story or script uses it. You can undo this.',
      confirm: 'Delete',
      danger: true,
    });
    if (sure) useNewsroom.getState().removeType(type.id);
  };

  return (
    <Sheet title="Story types" tall onClose={onClose} actions={<UndoRedo />}>
      <p className="note">
        A story’s type decides where it starts and which part of a script it reads. You can have up to {LIMITS.types} types, counting the{' '}
        {BUILTIN_TYPES.length} that come built in.
      </p>

      <div className="field">
        <label className="field-label" htmlFor={`${ids}-new`}>
          New type
        </label>
        <div className="nr-add">
          <input
            id={`${ids}-new`}
            className="input"
            value={name}
            maxLength={LIMITS.typeName}
            placeholder="Interview, Weather map…"
            enterKeyHint="done"
            autoComplete="off"
            disabled={!room}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              add();
            }}
          />
          <button type="button" className="secondary-btn" disabled={!room || !name.trim()} onClick={add}>
            <Plus size={20} aria-hidden />
            Add
          </button>
        </div>
        {!room && <p className="note">That’s the most types there can be. Delete one to make another.</p>}
      </div>

      {custom.length > 0 && (
        <ul className="nr-types" aria-label="Your types">
          {custom.map((type, i) => (
            <li key={type.id} className="nr-type">
              <NameField
                id={`${ids}-${type.id}`}
                value={type.name}
                max={LIMITS.typeName}
                label={`Name of custom type ${i + 1}`}
                onChange={(next) => useNewsroom.getState().renameType(type.id, next)}
              />
              <button type="button" className="icon-btn" aria-label={`Delete ${type.name}`} onClick={() => void remove(type)}>
                <Trash2 size={20} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="field" role="group" aria-labelledby={`${ids}-builtin`}>
        <span className="field-label" id={`${ids}-builtin`}>
          Built in
        </span>
        <div className="chips wrap">
          {BUILTIN_TYPES.map((t) => (
            <span key={t.id} className="nr-fixed">
              {t.name}
            </span>
          ))}
        </div>
      </div>
    </Sheet>
  );
}
