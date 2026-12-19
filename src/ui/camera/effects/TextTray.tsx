import { useEffect, useRef } from 'react';
import type { CSSProperties, MouseEvent } from 'react';
import { newText } from '../../../engine/camera/state';
import type { ItemPatch, TextLive } from '../../../engine/camera/state';
import { TEXT_PRESETS } from '../../../lib/editor/text';
import { rgba } from '../../../lib/shared/util';
import { Tile, Tiles, Tray } from '../controls/Tray';

const MAX_TEXT = 60;

/** Text typed but not placed yet. The screen keeps it, so closing the tray does not throw away what was typed. */
export interface TextDraft {
  text: string;
  presetId: string;
}

export const EMPTY_DRAFT: TextDraft = { text: '', presetId: TEXT_PRESETS[0]!.id };

/**
 * Keeps the field focused while a button is pressed. A press that took the focus would drop the keyboard layout first,
 * the tray would move out from under the finger, and the tap would land on something else and never reach the button.
 */
const keepFocus = (e: MouseEvent<HTMLElement>) => {
  if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
};

/** "Aa" in the look of a preset, so the tile shows the font, weight and color it will have on the picture. */
function sample(style: (typeof TEXT_PRESETS)[number]['style']): CSSProperties {
  const filled = (style.bgOpacity ?? 0) > 0.05 && style.bg;
  return {
    fontFamily: style.font ? `"${style.font}", sans-serif` : undefined,
    fontWeight: style.weight,
    fontStyle: style.italic ? 'italic' : undefined,
    color: style.color,
    background: filled ? rgba(style.bg!, style.bgOpacity ?? 1) : undefined,
    padding: filled ? '1px 6px' : undefined,
    borderRadius: filled ? 4 : undefined,
  };
}

export interface TextTrayProps {
  /** the text being changed, or null while adding new text */
  editing: TextLive | null;
  draft: TextDraft;
  /** how many stickers and text are on the picture, which spreads new ones apart */
  count: number;
  onDraft: (patch: Partial<TextDraft>) => void;
  /** returns false when the picture cannot take another item, so what was typed is kept */
  onAdd: (item: TextLive) => boolean;
  onUpdate: (id: string, patch: ItemPatch) => void;
  onDone: () => void;
  /** the keyboard is up, so the screen can give the tray the room */
  onTyping: (typing: boolean) => void;
}

export function TextTray({ editing, draft, count, onDraft, onAdd, onUpdate, onDone, onTyping }: TextTrayProps) {
  const input = useRef<HTMLInputElement>(null);
  const justAdded = useRef(false);
  const editingId = editing?.id;

  // Choosing to change text that is already placed is a clear wish to type, so open the keyboard. Text just added
  // from here is not: the person is done typing and wants to see it.
  useEffect(() => {
    if (!editingId) return;
    if (justAdded.current) justAdded.current = false;
    else input.current?.focus();
  }, [editingId]);

  const value = editing ? editing.text : draft.text;
  const chosen = editing ? editing.presetId : draft.presetId;

  const change = (text: string) => {
    if (editing) onUpdate(editing.id, { text });
    else onDraft({ text });
  };
  const choose = (presetId: string) => {
    if (editing) onUpdate(editing.id, { presetId });
    else onDraft({ presetId });
  };
  const submit = () => {
    if (editing) return onDone();
    const text = draft.text.trim();
    if (!text) return;
    justAdded.current = true;
    if (onAdd(newText(text, draft.presetId, count))) {
      onDraft({ text: '' });
      input.current?.blur();
    } else {
      justAdded.current = false;
    }
  };

  return (
    <Tray label="Text" onMouseDown={keepFocus}>
      <form
        className="cam-textrow"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <input
          ref={input}
          className="input"
          value={value}
          maxLength={MAX_TEXT}
          enterKeyHint="done"
          autoComplete="off"
          placeholder={editing ? 'Change the text' : 'Type something'}
          aria-label="Text on the video"
          onChange={(e) => change(e.target.value)}
          onFocus={() => onTyping(true)}
          onBlur={() => onTyping(false)}
        />
        <button type="submit" className="primary-btn" disabled={!editing && !draft.text.trim()}>
          {editing ? 'Done' : 'Add'}
        </button>
      </form>
      <Tiles label="Text style">
        {TEXT_PRESETS.map((preset) => (
          <Tile key={preset.id} label={preset.name} selected={preset.id === chosen} onClick={() => choose(preset.id)}>
            <span className="cam-aa" style={sample(preset.style)}>
              Aa
            </span>
          </Tile>
        ))}
      </Tiles>
    </Tray>
  );
}
