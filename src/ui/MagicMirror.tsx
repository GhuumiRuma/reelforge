import { useEffect, useRef, useState } from 'react';
import { prepareMakeup } from '../engine/magicMirror/magicMirror';
import { markLibraryChanged } from '../lib/db';
import { errorMessage } from '../lib/shared/errors';
import {
  hasMakeup, toFaceLook, readMakeupPresets, saveMakeupPresets,
  type Makeup, type MakeupPreset,
} from '../lib/magicMirror/magicMirror';
import { choices, linerColor, lookName, MAX_LOOK_LENGTH, parseFaceLook, readFaceLook, type FaceLook } from '../lib/magicMirror/faceLook';
import { shareFile } from '../lib/platform/device';
import { downloadBlob, safeFileName } from '../lib/shared/util';
import { toast } from '../state/editor/store';
import { Sheet, Slider, updateItem } from './shared/common';
import type { ImageItem, VideoItem } from '../types';

const LABELS: Record<string, string> = {
  smoothing: 'Smooth skin', tone: 'Even out skin tone', glow: 'Soft glow', shine: 'Reduce shine',
  underEyes: 'Under eyes', eyes: 'Eyes', teeth: 'Whiten teeth', warmth: 'Skin warmth',
  texture: 'Keep skin texture', lift: 'Height', color2: 'Crease color', innerColor: 'Inner corner color',
  innerAmount: 'Inner corner', cornerColor: 'Outer corner color', cornerAmount: 'Outer corner',
  wingAngle: 'Wing angle', linerColor: 'Lip liner color', liner: 'Lip liner', cat: 'Cat eye',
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

function starter() {
  const look = readFaceLook({ kind: 'face-look', who: 'main' })!;
  for (const part of Object.values(look.makeup)) part.on = true;
  return look;
}

function label(key: string) {
  return LABELS[key] ?? key[0].toUpperCase() + key.slice(1);
}

export function MagicMirror({
  value, onApply,
}: {
  value?: Makeup;
  onApply?: (makeup: Makeup | undefined) => void;
}) {
  const [draft, setDraft] = useState(() => toFaceLook(value) ?? starter());
  const [presets, setPresets] = useState<MakeupPreset[]>([]);
  const [name, setName] = useState(draft.name);
  const picker = useRef<HTMLInputElement>(null);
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
    setLoading(true);
    try {
      if (hasMakeup(draft)) await prepareMakeup();
      if (active.current) onApply({ ...draft, name: lookName(name) });
    } catch (error) {
      console.error(error);
      if (active.current) toast(errorMessage(error, 'Could not load MagicMirror.'), 'error');
    } finally {
      if (active.current) setLoading(false);
    }
  };

  const importLook = async (file: File) => {
    setLoading(true);
    try {
      if (file.size > MAX_LOOK_LENGTH * 4) throw new Error('This look file is too large.');
      const look = parseFaceLook(await file.text());
      setDraft(look);
      setName(look.name || lookName(file.name.replace(/\.json$/i, '')));
    } catch (error) {
      toast(error instanceof SyntaxError ? 'This file is not valid JSON.' : errorMessage(error), 'error');
    } finally {
      setLoading(false);
    }
  };
  const exportLook = async () => {
    try {
      const look = readFaceLook({ ...draft, name })!;
      const file = new File([JSON.stringify(look, null, 2)], `${safeFileName(look.name, 'Look')}.json`, { type: 'application/json' });
      if (await shareFile(file, file.name) === 'unsupported') downloadBlob(file, file.name);
    } catch (error) {
      toast(errorMessage(error, 'Could not export this look.'), 'error');
    }
  };
  const edit = (group: 'makeup' | 'touchUp', key: string, part: { on: boolean }, field: string, next: string | number | boolean | undefined) => {
    setDraft((current: FaceLook) => ({
      ...current, [group]: { ...current[group], [key]: { ...part, [field]: next } },
    }));
  };

  return (
    <div className="makeup-controls">
      <p className="note">
        {onApply ? 'If no face is detected, the picture stays unchanged.' : 'Save looks to use in the camera or on an existing clip.'}
      </p>
      <div className="makeup-actions">
        <input hidden ref={picker} type="file" accept=".json,application/json" onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void importLook(file);
        }} />
        <button className="secondary-btn" disabled={loading} onClick={() => picker.current?.click()}>Import look</button>
        <button className="secondary-btn" disabled={loading} onClick={() => void exportLook()}>Export look</button>
      </div>
      {presets.length > 0 && (
        <label className="field">
          <span className="field-label">Saved looks</span>
          <select className="input" disabled={loading} value={selected?.name ?? ''} onChange={(event) => {
            const preset = presets.find((item) => item.name === event.target.value);
            setName(preset?.name ?? '');
            setDraft(toFaceLook(preset?.makeup) ?? starter());
          }}>
            <option value="">Custom look</option>
            {presets.map((preset) => <option key={preset.name}>{preset.name}</option>)}
          </select>
        </label>
      )}
      <Slider label="Overall intensity" value={Math.round(draft.intensity * 100)} min={0} max={100} disabled={loading}
        format={(v) => `${v}%`} onChange={(v) => setDraft({ ...draft, intensity: v / 100 })} />
      <select aria-label="Apply to" className="input" disabled={loading} value={draft.who}
        onChange={(event) => setDraft({ ...draft, who: event.target.value === 'main' ? 'main' : 'everyone' })}>
        <option value="main">Main face</option>
        <option value="everyone">Everyone (up to 4 faces)</option>
      </select>
      {(['makeup', 'touchUp'] as const).map((group) => (
        <section className="makeup-controls" key={group}>
          <b>{group === 'makeup' ? 'Makeup' : 'Touch up'}</b>
          {Object.entries(draft[group]).map(([key, part]) => (
            <details key={key}>
              <summary>{label(key)} · {part.on ? 'On' : 'Off'}</summary>
              <fieldset className="makeup-controls" disabled={loading}>
                <label><input type="checkbox" checked={part.on}
                  onChange={(event) => edit(group, key, part, 'on', event.target.checked)} /> Enable {label(key)}</label>
                {Object.entries(part).map(([field, v]) => {
                  if (field === 'on') return null;
                  const change = (next: string | number | undefined) => edit(group, key, part, field, next);
                  if (typeof v === 'number') return (
                    <Slider key={field} label={key === 'warmth' ? 'Cooler to warmer' : label(field)}
                      value={Math.round(v * 100)} min={key === 'warmth' ? -100 : 0} max={100}
                      disabled={loading} format={(n) => `${n}%`} onChange={(n) => change(n / 100)} />
                  );
                  if (typeof v !== 'string' && v !== undefined) return null;
                  if (choices[field]) return (
                    <label key={field}>{label(field)}
                      <select className="input" value={v} onChange={(event) => change(event.target.value)}>
                        {choices[field].map((id) => <option key={id} value={id}>{label(id)}</option>)}
                      </select>
                    </label>
                  );
                  return (
                    <div key={field} className="makeup-actions">
                      <label className="makeup-feature">
                        <input type="color" value={v ?? linerColor(draft.makeup.lips.color)} onChange={(event) => change(event.target.value)} />
                        {label(field)}
                      </label>
                      {field === 'linerColor' && v && <button className="text-btn" onClick={() => change(undefined)}>Match lipstick</button>}
                    </div>
                  );
                })}
              </fieldset>
            </details>
          ))}
        </section>
      ))}
      {onApply && (
        <div className="makeup-actions">
          <button className="primary-btn" disabled={loading} onClick={() => void apply()}>{loading ? 'Loading face tracker…' : 'Apply makeup'}</button>
          <button className="secondary-btn" disabled={loading || !value} onClick={() => onApply(undefined)}>Turn off</button>
        </div>
      )}
      <label className="field">
        <span className="field-label">Preset name</span>
        <input className="input" value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
      </label>
      <div className="makeup-actions">
        <button className="secondary-btn" disabled={!name.trim()} onClick={() => {
          const preset = { name: name.trim(), makeup: { ...draft, name: lookName(name) } };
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
