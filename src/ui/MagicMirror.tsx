import { useEffect, useRef, useState } from 'react';
import { prepareMakeup } from '../engine/magicMirror';
import { markLibraryChanged } from '../lib/db';
import { errorMessage } from '../lib/errors';
import {
  DEFAULT_MAKEUP, hasMakeup, MAKEUP_FEATURES, normalizeMakeup, readMakeupPresets, saveMakeupPresets,
  type Makeup, type MakeupPreset,
} from '../lib/magicMirror';
import { toast } from '../state/store';
import { Sheet, Slider, updateItem } from './common';
import type { ImageItem, VideoItem } from '../types';

const LABELS: Record<keyof Makeup, string> = {
  foundation: 'Foundation',
  blush: 'Blush',
  contour: 'Contour',
  highlight: 'Highlight',
  browSides: 'Brow sides',
  lips: 'Lip color',
  eyeshadow: 'Eyeshadow',
  eyeliner: 'Eyeliner',
  waterline: 'Waterline',
  lashes: 'Lashes',
  lowerLashes: 'Lower lashes',
  brows: 'Brows',
};

export function MagicMirror({
  value, onApply,
}: {
  value?: Makeup;
  onApply?: (makeup: Makeup | undefined) => void;
}) {
  const [draft, setDraft] = useState(() => normalizeMakeup(value) ?? DEFAULT_MAKEUP);
  const [presets, setPresets] = useState<MakeupPreset[]>([]);
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    try {
      setPresets(readMakeupPresets());
    } catch (error) {
      console.error(error);
      toast('Could not read saved MagicMirror presets.', 'error');
    }
    return () => { active.current = false; };
  }, []);

  const selected = presets.find((preset) => preset.name === name.trim());
  const persist = (next: MakeupPreset[]) => {
    try {
      saveMakeupPresets(next);
      markLibraryChanged();
      setPresets(next);
    } catch (error) {
      console.error(error);
      toast('Could not save your MagicMirror presets on this device.', 'error');
    }
  };
  const apply = async () => {
    if (!onApply) return;
    if (!hasMakeup(draft)) {
      onApply(undefined);
      return;
    }
    setLoading(true);
    try {
      await prepareMakeup();
      if (active.current) onApply(draft);
    } catch (error) {
      console.error(error);
      if (active.current) toast(errorMessage(error, 'Could not load MagicMirror.'), 'error');
    } finally {
      if (active.current) setLoading(false);
    }
  };

  return (
    <div className="makeup-controls">
      <p className="note">
        {onApply ? 'Makeup follows one face. If no face is detected, the picture stays unchanged.' : 'Save looks to use in the camera or on an existing clip.'}
      </p>
      {presets.length > 0 && (
        <label className="field">
          <span className="field-label">Saved looks</span>
          <select className="input" disabled={loading} value={selected?.name ?? ''} onChange={(event) => {
            const preset = presets.find((item) => item.name === event.target.value);
            setName(preset?.name ?? '');
            setDraft(preset?.makeup ?? DEFAULT_MAKEUP);
          }}>
            <option value="">Custom look</option>
            {presets.map((preset) => <option key={preset.name}>{preset.name}</option>)}
          </select>
        </label>
      )}
      {MAKEUP_FEATURES.map((part) => (
        <div className="makeup-feature" key={part}>
          <input type="color" aria-label={`${LABELS[part]} shade`} value={draft[part].color} disabled={loading} onChange={(event) =>
            setDraft((current) => ({ ...current, [part]: { ...current[part], color: event.target.value } }))
          } />
          <Slider label={LABELS[part]} value={Math.round(draft[part].amount * 100)} min={0} max={100} disabled={loading}
            format={(v) => `${v}%`} onChange={(amount) => setDraft((current) => ({ ...current, [part]: { ...current[part], amount: amount / 100 } }))} />
        </div>
      ))}
      {onApply && (
        <div className="makeup-actions">
          <button className="primary-btn" disabled={loading} onClick={() => void apply()}>{loading ? 'Loading face tracker…' : 'Apply makeup'}</button>
          <button className="secondary-btn" disabled={loading || !hasMakeup(value)} onClick={() => onApply(undefined)}>Turn off</button>
        </div>
      )}
      <label className="field">
        <span className="field-label">Preset name</span>
        <input className="input" value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
      </label>
      <div className="makeup-actions">
        <button className="secondary-btn" disabled={!name.trim()} onClick={() => {
          const preset = { name: name.trim(), makeup: draft };
          persist(selected ? presets.map((item) => item === selected ? preset : item) : [...presets, preset]);
        }}>{selected ? 'Update preset' : 'Save preset'}</button>
        {selected && <button className="text-btn" onClick={() => persist(presets.filter((item) => item !== selected))}>Delete preset</button>}
      </div>
    </div>
  );
}

export function MagicMirrorSheet({ item, onClose }: { item?: VideoItem | ImageItem; onClose: () => void }) {
  return (
    <Sheet title="MagicMirror" onClose={onClose} tall={!item}>
      <MagicMirror value={item?.makeup} onApply={item && ((makeup) => {
        updateItem<VideoItem | ImageItem>(item.id, (target) => {
          if (makeup) target.makeup = makeup;
          else delete target.makeup;
        });
      })} />
    </Sheet>
  );
}
