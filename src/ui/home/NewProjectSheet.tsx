import { useEffect, useRef, useState } from 'react';
import type { ClipMeta } from '../../types';
import { afterClosing } from '../../lib/navigation/back';
import { listClips } from '../../lib/db';
import { pickFiles } from '../../lib/platform/device';
import { errorMessage } from '../../lib/shared/errors';
import { clipFile } from '../../lib/library/library';
import { toast } from '../../state/editor/store';
import { startProject } from '../editor/actions';
import { Sheet } from '../shared/common';

type Choice = { asset: ClipMeta } | { file: File };

export function NewProjectSheet({ onClose }: { onClose: () => void }) {
  const [assets, setAssets] = useState<ClipMeta[]>([]);
  const [query, setQuery] = useState('');
  const [choices, setChoices] = useState<Choice[]>([]);
  const [busy, setBusy] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    void listClips().then((rows) => {
      if (active.current) setAssets(rows.map(({ meta }) => meta).filter((asset) => asset.kind !== 'audio'));
    }).catch((error) => {
      console.error(error);
      if (active.current) toast('Could not read the asset library.', 'error');
    });
    return () => { active.current = false; };
  }, []);

  const fromDevice = async () => {
    try {
      const files = await pickFiles('video/*,image/*');
      if (active.current) setChoices((current) => [...current, ...files.map((file) => ({ file }))]);
    } catch (error) {
      console.error(error);
      if (active.current) toast('Could not open the device picker.', 'error');
    }
  };

  const create = async () => {
    setBusy(true);
    try {
      const files = [];
      for (const choice of choices) {
        if ('file' in choice) files.push(choice.file);
        else {
          const file = await clipFile(choice.asset.id);
          if (!file) throw new Error(`"${choice.asset.name}" is no longer in the library.`);
          files.push(file);
        }
      }
      if (!active.current) return;
      onClose();
      await afterClosing();
      await startProject(files, { removals: choices.map((choice) => 'asset' in choice ? choice.asset.backgroundRemoval : undefined) });
    } catch (error) {
      console.error(error);
      toast(errorMessage(error, 'Could not open the selected files.'), 'error');
    } finally {
      if (active.current) setBusy(false);
    }
  };

  const visible = assets.filter(({ name }) => name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Sheet title="New project" onClose={onClose} tall closeIcon="x">
      <p className="note">Select clips, images and GIFs in timeline order, or add files from your device.</p>
      <button className="secondary-btn block" disabled={busy} onClick={() => void fromDevice()}>Add from device</button>
      {choices.some((choice) => 'file' in choice) && (
        <div className="list">
          {choices.map((choice, index) => 'file' in choice && (
            <label key={index} className="list-row">
              <input type="checkbox" checked disabled={busy} onChange={() => setChoices((current) => current.filter((_, i) => i !== index))} />
              <span>{index + 1}. {choice.file.name}</span>
            </label>
          ))}
        </div>
      )}
      <button className="primary-btn block" disabled={busy || !choices.length} onClick={() => void create()}>
        {busy ? 'Opening files…' : `Create project${choices.length ? ` (${choices.length})` : ''}`}
      </button>
      <input className="input" type="search" aria-label="Search visual assets" placeholder="Search visual assets" value={query} onChange={(event) => setQuery(event.target.value)} />
      <div className="list">
        {visible.length === 0 && <p className="note">No matching clips, images or GIFs.</p>}
        {visible.map((asset) => {
          const index = choices.findIndex((choice) => 'asset' in choice && choice.asset.id === asset.id);
          return (
            <label key={asset.id} className="list-row">
              <input type="checkbox" checked={index >= 0} disabled={busy} onChange={() => setChoices((current) =>
                index < 0 ? [...current, { asset }] : current.filter((choice) => !('asset' in choice && choice.asset.id === asset.id)),
              )} />
              <span className="grow">{index >= 0 && `${index + 1}. `}{asset.name} <small>{asset.kind === 'video' ? 'Clip' : asset.kind === 'gif' ? 'GIF' : 'Image'}</small></span>
            </label>
          );
        })}
      </div>
    </Sheet>
  );
}
