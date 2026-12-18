import { Ban } from 'lucide-react';
import { useMemo, useSyncExternalStore } from 'react';
import { effectsOf, effectsVersion, onEffectsChanged } from '../../../engine/camera/effects/effects';
import type { EffectKind, EffectOf } from '../../../engine/camera/effects/effects';
import { newSticker } from '../../../engine/camera/state';
import type { StickerLive } from '../../../engine/camera/state';
import { formatPercent } from '../../../lib/shared/format';
import { Slider } from '../../shared/common';
import { tileArt } from '../preview';
import { Tile, Tiles, Tray } from '../controls/Tray';

/** Every effect of a kind, kept current: an effect registered while the camera is open appears in its tray. */
export function useEffects<K extends EffectKind>(kind: K): EffectOf<K>[] {
  const version = useSyncExternalStore(onEffectsChanged, effectsVersion);
  return useMemo(() => effectsOf(kind), [kind, version]);
}

export function LooksTray({ look, amount, onLook, onAmount }: { look: string; amount: number; onLook: (id: string) => void; onAmount: (value: number) => void }) {
  const looks = useEffects('look');
  return (
    <Tray label="Looks">
      <Tiles label="Look">
        {looks.map((def) => (
          <Tile key={def.id} label={def.name} selected={def.id === look} onClick={() => onLook(def.id)} art={tileArt(def)} />
        ))}
      </Tiles>
      {look !== 'none' && <Slider label="Strength" value={amount} min={0} max={1} step={0.01} format={formatPercent} onChange={onAmount} />}
    </Tray>
  );
}

export function FramesTray({ frame, onFrame }: { frame: string; onFrame: (id: string) => void }) {
  const frames = useEffects('frame');
  return (
    <Tray label="Frames">
      <Tiles label="Frame">
        <Tile label="None" selected={frame === 'none'} onClick={() => onFrame('none')}>
          <Ban size={20} />
        </Tile>
        {frames.map((def) => (
          <Tile key={def.id} label={def.name} selected={def.id === frame} onClick={() => onFrame(def.id)} art={tileArt(def)} />
        ))}
      </Tiles>
    </Tray>
  );
}

export function StickersTray({ count, onAdd }: { count: number; onAdd: (item: StickerLive) => void }) {
  const stickers = useEffects('sticker');
  return (
    <Tray label="Stickers">
      <Tiles label="Stickers">
        {stickers.map((def) => (
          <Tile key={def.id} label={def.name} onClick={() => onAdd(newSticker(def.id, count))} art={tileArt(def)} />
        ))}
      </Tiles>
      <p className="cam-hint">Tap a sticker to place it. Drag it to move it, and pinch to resize and turn it.</p>
    </Tray>
  );
}
