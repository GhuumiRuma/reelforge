import { ImageIcon, ImagePlus, LoaderCircle, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  WATERMARK_OPACITY_MIN,
  WATERMARK_POSITIONS,
  WATERMARK_SIZE_MAX,
  WATERMARK_SIZE_MIN,
  type MediaAsset,
  type WatermarkPosition,
} from '../../../types';
import { pickFiles } from '../../../lib/platform/device';
import { formatPercent } from '../../../lib/shared/format';
import { haptic } from '../../../lib/platform/haptics';
import { getBlob, getImage, loadAssets } from '../../../lib/media';
import { useEditor } from '../../../state/editor/store';
import { importWatermark } from '../actions';
import { gesture, Sheet, Slider, Toggle } from '../../shared/common';

const POSITION_LABELS: Record<WatermarkPosition, string> = {
  'top-left': 'Top left',
  'top-center': 'Top center',
  'top-right': 'Top right',
  'center-left': 'Center left',
  center: 'Center',
  'center-right': 'Center right',
  'bottom-left': 'Bottom left',
  'bottom-center': 'Bottom center',
  'bottom-right': 'Bottom right',
};

function dotPosition(position: WatermarkPosition): { left: string; top: string } {
  return {
    left: position.endsWith('left') ? '24%' : position.endsWith('right') ? '76%' : '50%',
    top: position.startsWith('top-') ? '25%' : position.startsWith('bottom-') ? '75%' : '50%',
  };
}

/** Project-wide creator branding controls; no Reelly? mark is added implicitly. */
export function WatermarkSheet({ onClose }: { onClose: () => void }) {
  const watermark = useEditor((s) => s.project?.watermark ?? null);
  const apply = useEditor((s) => s.apply);
  const [busy, setBusy] = useState(false);
  const [asset, setAsset] = useState<MediaAsset | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [missing, setMissing] = useState(false);
  const mediaId = watermark?.mediaId ?? null;

  useEffect(() => {
    let alive = true;
    let ownedUrl: string | null = null;
    setAsset(null);
    setUrl(null);
    setMissing(false);
    setLoading(!!mediaId);
    if (!mediaId) return;
    void Promise.all([loadAssets([mediaId]), getBlob(mediaId), getImage(mediaId)])
      .then(([assets, blob]) => {
        if (!alive) return;
        const next = assets[mediaId];
        setLoading(false);
        if (!next || next.kind !== 'image' || !blob) {
          setMissing(true);
          return;
        }
        ownedUrl = URL.createObjectURL(blob);
        setAsset(next);
        setUrl(ownedUrl);
      })
      .catch(() => {
        if (!alive) return;
        setLoading(false);
        setMissing(true);
      });
    return () => {
      alive = false;
      if (ownedUrl) URL.revokeObjectURL(ownedUrl);
    };
  }, [mediaId]);

  const choose = () => {
    if (busy) return;
    // The picker must open in the original tap on iOS.
    void pickFiles('image/*', false).then(async (files) => {
      const file = files[0];
      if (!file) return;
      setBusy(true);
      try {
        await importWatermark(file);
      } finally {
        setBusy(false);
      }
    });
  };

  const setPosition = (position: WatermarkPosition) => {
    if (!watermark || position === watermark.position) return;
    apply((d) => {
      if (d.watermark) d.watermark.position = position;
    });
    haptic('light');
  };

  const remove = () => {
    apply((d) => {
      delete d.watermark;
    });
    haptic('light');
  };

  return (
    <Sheet title="Watermark" onClose={onClose} busy={busy ? 'Adding your watermark…' : false}>
      {!watermark ? (
        <div className="watermark-empty">
          <span className="watermark-empty-icon" aria-hidden>
            <ImagePlus size={26} />
          </span>
          <b>Add your own mark</b>
          <p>Choose a logo or other image. Reelly? does not add branding to your videos.</p>
          <button className="primary-btn block" disabled={busy} onClick={choose}>
            {busy ? <LoaderCircle className="spin" size={20} aria-hidden /> : <ImagePlus size={20} aria-hidden />}
            Choose image
          </button>
          <p className="note">Transparent PNG, JPEG, or WebP. Your image stays on this device.</p>
        </div>
      ) : (
        <>
          <div className="watermark-source">
            <span className="watermark-image" aria-hidden>
              {url ? <img src={url} alt="" /> : loading ? <LoaderCircle className="spin" size={22} /> : <ImageIcon size={22} />}
            </span>
            <span className="watermark-file">
              <b>{asset?.name ?? (loading ? 'Loading image…' : 'Watermark image')}</b>
              <small>{missing ? 'Image is unavailable' : 'Stored with this project'}</small>
            </span>
            <button className="secondary-btn" disabled={busy} onClick={choose}>
              {busy ? <LoaderCircle className="spin" size={17} aria-hidden /> : <ImagePlus size={17} aria-hidden />}
              Replace
            </button>
          </div>
          {missing && (
            <p className="error-text">The watermark image is unavailable. Replace it so it appears in previews and exports.</p>
          )}

          <Toggle
            checked={watermark.enabled}
            disabled={busy}
            label="Show watermark"
            hint="Appears in every frame of this project"
            onChange={(enabled) =>
              apply((d) => {
                if (d.watermark) d.watermark.enabled = enabled;
              })
            }
          />

          <div className="watermark-controls" aria-disabled={!watermark.enabled || busy}>
            <div className="field">
              <span className="field-label">Position</span>
              <div className="watermark-position-grid" role="group" aria-label="Watermark position">
                {WATERMARK_POSITIONS.map((position) => (
                  <button
                    key={position}
                    className="watermark-position"
                    aria-label={`Place watermark ${POSITION_LABELS[position].toLowerCase()}`}
                    aria-pressed={watermark.position === position}
                    disabled={!watermark.enabled || busy}
                    onClick={() => setPosition(position)}
                  >
                    <span className="watermark-position-frame" aria-hidden>
                      <i style={dotPosition(position)} />
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <Slider
              label="Size"
              value={watermark.size}
              min={WATERMARK_SIZE_MIN}
              max={WATERMARK_SIZE_MAX}
              step={0.01}
              format={formatPercent}
              disabled={!watermark.enabled || busy}
              {...gesture}
              onChange={(size) =>
                apply(
                  (d) => {
                    if (d.watermark) d.watermark.size = size;
                  },
                  { merge: 'watermark-size' },
                )
              }
            />
            <Slider
              label="Opacity"
              value={watermark.opacity}
              min={WATERMARK_OPACITY_MIN}
              max={1}
              step={0.01}
              format={formatPercent}
              disabled={!watermark.enabled || busy}
              {...gesture}
              onChange={(opacity) =>
                apply(
                  (d) => {
                    if (d.watermark) d.watermark.opacity = opacity;
                  },
                  { merge: 'watermark-opacity' },
                )
              }
            />
          </div>

          <p className="note">The bottom-right placement and a little transparency work well for most vertical videos.</p>
          <button className="text-btn danger" disabled={busy} onClick={remove}>
            <Trash2 size={17} aria-hidden />
            Remove watermark
          </button>
        </>
      )}
    </Sheet>
  );
}
