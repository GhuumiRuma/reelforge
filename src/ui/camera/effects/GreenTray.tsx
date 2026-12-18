import { Droplet, ImagePlus, Images, Pipette } from 'lucide-react';
import type { CutoutStatus } from '../../../engine/camera/session';
import type { GreenMode, GreenState } from '../../../engine/camera/state';
import { formatPercent } from '../../../lib/shared/format';
import { Progress, Segmented, Slider, Swatches } from '../../shared/common';
import { useEffects } from './EffectTrays';
import { tileArt } from '../preview';
import { Tile, Tiles, Tray } from '../controls/Tray';

/** Cloth colors people actually hang up, starting with the one most screens are. */
const KEY_COLORS = ['#00b140', '#00ff00', '#0047bb', '#0000ff'];

const MODES: { value: GreenMode; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'color', label: 'Green screen' },
  { value: 'subject', label: 'Auto green screen' },
];

export interface GreenTrayProps {
  green: GreenState;
  backdrop: string;
  cutout: CutoutStatus;
  /** the photo or video the person added, once they have */
  mediaName: string | null;
  onGreen: (patch: Partial<GreenState>) => void;
  onBackdrop: (id: string) => void;
  onAddMedia: () => void;
  onPickColor: () => void;
  /** the picker shows the camera's own picture, which a take in progress would record, so it waits */
  pickDisabled: boolean;
}

export function GreenTray({ green, backdrop, cutout, mediaName, onGreen, onBackdrop, onAddMedia, onPickColor, pickDisabled }: GreenTrayProps) {
  const backdrops = useEffects('backdrop');
  const on = green.mode !== 'off';
  // A blurred room needs the cutout to find the person, so it has no meaning against a green cloth.
  const shown = green.mode === 'color' ? backdrops.filter((def) => !def.blurred) : backdrops;

  const setMode = (mode: GreenMode) => {
    onGreen({ mode });
    if (mode !== 'subject' && backdrops.some((def) => def.blurred && def.id === backdrop)) onBackdrop('none');
  };

  return (
    <Tray label="Green screen">
      <Segmented label="Green screen mode" value={green.mode} options={MODES} onChange={setMode} />

      {green.mode === 'color' && (
        <div className="cam-keyrow">
          <Swatches label="Screen color" value={green.color} colors={KEY_COLORS} onChange={(color) => onGreen({ color })} />
          <button
            type="button"
            className="icon-btn"
            aria-label="Pick the color from the video"
            title={pickDisabled ? 'Stop filming to pick a color' : 'Pick the color from the video'}
            disabled={pickDisabled}
            onClick={onPickColor}
          >
            <Pipette size={20} />
          </button>
        </div>
      )}
      {green.mode === 'color' && backdrop === 'none' && <p className="cam-hint">Hang a green cloth behind you, then choose what shows through it.</p>}

      {green.mode === 'subject' && (
        <div className="cam-status" role="status">
          {cutout.phase === 'loading' && (
            <>
              <span>Getting the cutout ready…</span>
              <Progress value={cutout.progress} label="Getting the cutout ready" />
            </>
          )}
        </div>
      )}
      {green.mode === 'subject' && <p className="cam-hint">Auto green screen follows you a beat behind. Choose a photo or video to replace the green checker.</p>}

      <Tiles label="Backdrop">
        <Tile label="Gallery" title="Add a photo or video from your device" onClick={onAddMedia}>
          <ImagePlus size={20} />
        </Tile>
        {mediaName !== null && (
          <Tile label={mediaName} title={mediaName} selected={on && backdrop === 'media'} onClick={() => onBackdrop('media')}>
            <Images size={20} />
          </Tile>
        )}
        {shown.map((def) => {
          const art = tileArt(def);
          return (
            <Tile key={def.id} label={def.name} selected={on && backdrop === def.id} onClick={() => onBackdrop(def.id)} art={art}>
              {art ? null : <Droplet size={20} />}
            </Tile>
          );
        })}
      </Tiles>

      {on && (
        <details className="cam-more">
          <summary>Fine-tune</summary>
          {green.mode === 'color' ? (
            <>
              <Slider label="Strength" value={green.similarity} min={0.05} max={0.6} step={0.01} format={formatPercent} onChange={(similarity) => onGreen({ similarity })} />
              <Slider
                label="Edge softness"
                value={green.smoothness}
                min={0}
                max={0.4}
                step={0.01}
                format={(v) => (v === 0 ? 'Off' : formatPercent(v / 0.4))}
                onChange={(smoothness) => onGreen({ smoothness })}
              />
            </>
          ) : (
            <Slider label="Edge softness" value={green.feather} min={0.01} max={0.49} step={0.01} format={formatPercent} onChange={(feather) => onGreen({ feather })} />
          )}
        </details>
      )}
    </Tray>
  );
}
