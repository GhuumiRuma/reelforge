import { useId, useMemo, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { plural } from '../../../lib/shared/format';
import { formatTime } from '../../../lib/shared/util';
import { Sheet } from '../../../ui/shared/common';
import { confirmDialog } from '../../../ui/shared/dialog';
import { LIMITS, allTypes, byName, countWords, nextSectionType, readSeconds, scriptUsage, scriptWords, typeOf, type Script } from '../model';
import { NameField, UndoRedo, wordsNote } from '../parts';
import { activeShow, useNewsroom } from '../store';
import '../newsroom.css';

/** How many scripts it takes for the library to be worth searching. */
const SEARCH_FROM = 5;

interface Props {
  /** the script to open on, rather than the list of them */
  scriptId?: string;
  onClose: () => void;
}

/** The library of scripts: the words are written once, in sections for each kind of story, and any story can read them. */
export function ScriptsSheet({ scriptId, onClose }: Props) {
  const scripts = useNewsroom((s) => s.scripts);
  const [open, setOpen] = useState<string | null>(scriptId ?? null);
  // a script that is gone, taken back by undo for one, leaves the list
  const script = open ? (scripts.find((s) => s.id === open) ?? null) : null;

  return (
    <Sheet title={script ? 'Edit script' : 'Scripts'} tall onClose={onClose} actions={<UndoRedo />}>
      {script ? <ScriptEditor script={script} onBack={() => setOpen(null)} /> : <ScriptList onOpen={setOpen} />}
    </Sheet>
  );
}

function ScriptList({ onOpen }: { onOpen: (id: string) => void }) {
  const scripts = useNewsroom((s) => s.scripts);
  const shows = useNewsroom((s) => s.shows);
  const wpm = useNewsroom((s) => s.prefs.wpm);
  const [query, setQuery] = useState('');
  const sorted = useMemo(() => [...scripts].sort(byName), [scripts]);
  const uses = useMemo(() => scriptUsage(shows), [shows]);
  const needle = query.trim().toLowerCase();
  const shown = needle ? sorted.filter((s) => s.name.toLowerCase().includes(needle)) : sorted;

  const create = () => {
    const id = useNewsroom.getState().createScript();
    if (id) onOpen(id);
  };

  return (
    <>
      <p className="note">Write the words once, in a section for each kind of story. Any story can then read them from here.</p>
      {scripts.length >= SEARCH_FROM && (
        <input
          className="input"
          type="search"
          inputMode="search"
          enterKeyHint="search"
          aria-label="Search scripts"
          placeholder="Search scripts"
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      {scripts.length === 0 ? (
        <div className="empty">
          <b>No scripts yet</b>
          <span>A story can always use its own words. A script is for words you want to reuse or keep in one place.</span>
        </div>
      ) : shown.length === 0 ? (
        <div className="empty">
          <b>No match</b>
          <span>No script is called “{query.trim()}”.</span>
        </div>
      ) : (
        <ul className="nr-list nr-scripts" aria-label="Scripts">
          {shown.map((s) => {
            const words = scriptWords(s);
            const n = uses.get(s.id) ?? 0;
            return (
              <li key={s.id} className="nr-story">
                <button type="button" className="nr-open" onClick={() => onOpen(s.id)}>
                  <span className="nr-info">
                    <span className="nr-title">{s.name}</span>
                    <small className="nr-meta tnum">
                      {plural(s.sections.length, 'section')} · {plural(words, 'word')} · {formatTime(readSeconds(words, wpm))}
                      {n > 0 && ` · read by ${plural(n, 'story', 'stories')}`}
                    </small>
                  </span>
                  <ChevronRight size={18} aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <button type="button" className="secondary-btn block" onClick={create}>
        <Plus size={20} aria-hidden />
        New script
      </button>
    </>
  );
}

function ScriptEditor({ script, onBack }: { script: Script; onBack: () => void }) {
  const ids = useId();
  const shows = useNewsroom((s) => s.shows);
  const show = useNewsroom(activeShow);
  const custom = useNewsroom((s) => s.types);
  const wpm = useNewsroom((s) => s.prefs.wpm);
  const types = useMemo(() => allTypes(custom), [custom]);
  const reads = scriptUsage(shows).get(script.id) ?? 0;
  const words = scriptWords(script);
  const last = script.sections.length - 1;

  const remove = async () => {
    const sure = await confirmDialog({
      title: `Delete “${script.name}”?`,
      message: reads
        ? `${plural(reads, 'story', 'stories')} reading it will go back to their own words, which are empty. You can undo this.`
        : 'You can undo this.',
      confirm: 'Delete',
      danger: true,
    });
    if (!sure) return;
    useNewsroom.getState().deleteScript(script.id);
    onBack();
  };

  return (
    <>
      <button type="button" className="text-btn nr-back" onClick={onBack}>
        <ArrowLeft size={18} aria-hidden />
        All scripts
      </button>

      <div className="field">
        <label className="field-label" htmlFor={`${ids}-name`}>
          Name
        </label>
        <NameField id={`${ids}-name`} value={script.name} max={LIMITS.name} onChange={(name) => useNewsroom.getState().renameScript(script.id, name)} />
      </div>

      <ol className="nr-sections" aria-label="Sections">
        {script.sections.map((section, i) => {
          const n = countWords(section.text);
          const known = types.some((t) => t.id === section.typeId);
          return (
            <li key={section.id} className="nr-section">
              <div className="nr-section-head">
                <select
                  className="input"
                  aria-label={`Type of section ${i + 1}`}
                  value={section.typeId}
                  onChange={(e) => useNewsroom.getState().updateSection(script.id, section.id, { typeId: e.target.value })}
                >
                  {types.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                  {!known && <option value={section.typeId}>{typeOf(section.typeId).name}</option>}
                </select>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Move section ${i + 1} up`}
                  disabled={i === 0}
                  onClick={() => useNewsroom.getState().moveSection(script.id, section.id, i - 1)}
                >
                  <ArrowUp size={20} aria-hidden />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Move section ${i + 1} down`}
                  disabled={i === last}
                  onClick={() => useNewsroom.getState().moveSection(script.id, section.id, i + 1)}
                >
                  <ArrowDown size={20} aria-hidden />
                </button>
              </div>
              <textarea
                className="input nr-section-text"
                rows={5}
                value={section.text}
                maxLength={LIMITS.text}
                placeholder="Type or paste the words to read."
                aria-label={`Words for section ${i + 1}`}
                onChange={(e) => useNewsroom.getState().updateSection(script.id, section.id, { text: e.target.value })}
              />
              <div className="nr-section-foot">
                <p className="note tnum">{n ? wordsNote(n, wpm) : 'No words yet.'}</p>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Delete section ${i + 1}`}
                  onClick={() => useNewsroom.getState().removeSection(script.id, section.id)}
                >
                  <Trash2 size={20} aria-hidden />
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      {script.sections.length === 0 && <p className="note">This script has no sections. Add one to start writing.</p>}

      <button
        type="button"
        className="secondary-btn block"
        disabled={script.sections.length >= LIMITS.sections}
        onClick={() => useNewsroom.getState().addSection(script.id, nextSectionType(script, show))}
      >
        <Plus size={20} aria-hidden />
        Add section
      </button>

      <p className="note tnum">
        {words ? `In all, ${wordsNote(words, wpm)}.` : 'No words yet.'}
        {reads > 0 && ` Read by ${plural(reads, 'story', 'stories')}.`}
      </p>

      <button type="button" className="text-btn danger" onClick={() => void remove()}>
        <Trash2 size={18} aria-hidden /> Delete script
      </button>
    </>
  );
}
