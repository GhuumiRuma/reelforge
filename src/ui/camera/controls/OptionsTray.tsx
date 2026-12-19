import type { CameraOption, CameraOptionFormat, CameraOptionKey } from '../../../engine/camera/cameraOptions';
import { MAX_CAMERA_ZOOM, MIN_CAMERA_ZOOM } from '../../../engine/camera/state';
import type { CameraFraming, CameraState } from '../../../engine/camera/state';
import { Segmented, Slider } from '../../shared/common';
import { Tray } from './Tray';

const FRAMING: { value: CameraFraming; label: string }[] = [
  { value: 'fit', label: 'Full view' },
  { value: 'fill', label: 'Fill frame' },
];

const EXPOSURE_TIME_UNIT_MICROSECONDS = 100;

const choiceLabel = (value: string) => value.replaceAll('-', ' ').replace(/^./, (letter) => letter.toUpperCase());

export function formatRange(value: number, min: number, max: number, format: CameraOptionFormat): string {
  switch (format) {
    case 'signed':
      return `${value > 0 ? '+' : ''}${Number(value.toFixed(2))}`;
    case 'percent':
      return `${Math.round(((value - min) / (max - min)) * 100)}%`;
    case 'time': {
      const microseconds = value * EXPOSURE_TIME_UNIT_MICROSECONDS;
      return microseconds >= 1000 ? `${Number((microseconds / 1000).toFixed(1))} ms` : `${Math.round(microseconds)} µs`;
    }
    case 'kelvin':
      return `${Math.round(value)} K`;
    case 'zoom':
      return `${Number(value.toFixed(1))}×`;
    case 'number':
      return String(Math.round(value));
  }
}

export function OptionsTray({
  camera,
  options,
  onCamera,
  onOption,
}: {
  camera: CameraState;
  options: readonly CameraOption[];
  onCamera: (patch: Partial<CameraState>) => void;
  onOption: (key: CameraOptionKey, value: number | string) => void;
}) {
  return (
    <Tray label="Camera options">
      <div className="cam-option-section">
        <span className="cam-field-label">Framing</span>
        <Segmented label="Camera framing" value={camera.framing} options={FRAMING} onChange={(framing) => onCamera({ framing })} />
      </div>
      <Slider
        label="Zoom"
        value={camera.zoom}
        min={MIN_CAMERA_ZOOM}
        max={MAX_CAMERA_ZOOM}
        step={0.05}
        format={(value) => `${Number(value.toFixed(1))}×`}
        onChange={(zoom) => onCamera({ zoom })}
      />
      <p className="cam-hint">Use one finger to place effects, or pinch an empty part of the picture to zoom.</p>

      {options.length > 0 ? (
        <div className="cam-device-options">
          <span className="cam-field-label">Built-in camera</span>
          {options.map((option) =>
            option.kind === 'choice' ? (
              <label className="cam-option-row" key={option.key}>
                <span>{option.label}</span>
                <select className="input" value={option.value} onChange={(event) => onOption(option.key, event.target.value)}>
                  {option.choices.map((choice) => (
                    <option key={choice} value={choice}>
                      {choiceLabel(choice)}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <Slider
                key={option.key}
                label={option.label}
                value={option.value}
                min={option.min}
                max={option.max}
                step={option.step}
                format={(value) => formatRange(value, option.min, option.max, option.format)}
                onChange={(value) => onOption(option.key, value)}
              />
            ),
          )}
        </div>
      ) : (
        <p className="cam-hint">This camera does not report any extra lens controls.</p>
      )}
    </Tray>
  );
}
