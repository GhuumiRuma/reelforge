import { describe, expect, it } from 'vitest';
import { cameraConstraint, readCameraOptions } from './cameraOptions';

const track = (capabilities: Record<string, unknown>, settings: Record<string, unknown> = {}) =>
  ({
    getCapabilities: () => capabilities,
    getSettings: () => settings,
  }) as unknown as MediaStreamTrack;

describe('built-in camera controls', () => {
  it('exposes only ranges and choices the active lens reports as adjustable', () => {
    const options = readCameraOptions(
      track(
        {
          zoom: { min: 1, max: 8, step: 0.1 },
          exposureCompensation: { min: -2, max: 2, step: 0.1 },
          focusMode: ['manual', 'continuous'],
          facingMode: ['user', 'environment'],
        },
        { zoom: 2.3, exposureCompensation: -0.5, focusMode: 'continuous' },
      ),
    );
    expect(options).toEqual([
      { key: 'zoom', label: 'Lens zoom', format: 'zoom', kind: 'range', min: 1, max: 8, step: 0.1, value: 2.3 },
      { key: 'exposureCompensation', label: 'Exposure', format: 'signed', kind: 'range', min: -2, max: 2, step: 0.1, value: -0.5 },
      { key: 'focusMode', label: 'Focus', kind: 'choice', choices: ['manual', 'continuous'], value: 'continuous' },
    ]);
  });

  it('uses an available default for controls without a current setting', () => {
    expect(readCameraOptions(track({ whiteBalanceMode: ['continuous', 'manual'] }))).toMatchObject([
      { key: 'whiteBalanceMode', kind: 'choice', value: 'continuous' },
    ]);
    expect(readCameraOptions(track({ iso: { min: 100, max: 3200, step: 100 } }))).toMatchObject([
      { key: 'iso', kind: 'range', value: 100 },
    ]);
  });

  it('rejects values that are unsupported or outside the active lens range', () => {
    const camera = track({ zoom: { min: 1, max: 4, step: 0.1 }, focusMode: ['manual', 'continuous'] });
    expect(cameraConstraint(camera, 'zoom', 2.5)).toEqual({ zoom: 2.5 });
    expect(cameraConstraint(camera, 'zoom', 9)).toBeNull();
    expect(cameraConstraint(camera, 'focusMode', 'continuous')).toEqual({ focusMode: 'continuous' });
    expect(cameraConstraint(camera, 'focusMode', 'fixed')).toBeNull();
  });
});
