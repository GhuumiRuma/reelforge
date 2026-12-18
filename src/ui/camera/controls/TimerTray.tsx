import type { ReactNode } from 'react';
import { COUNTDOWNS, SPEEDS, STOP_AFTERS, formatSpeed } from '../../../engine/camera/takes';
import type { CameraPrefs } from '../../../engine/camera/takes';
import { Segmented } from '../../shared/common';
import { Tray } from './Tray';

const seconds = (n: number) => (n === 0 ? 'Off' : `${n} s`);

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="cam-field">
      <span className="cam-field-label">{label}</span>
      {children}
    </div>
  );
}

export function TimerTray({ prefs, onPrefs }: { prefs: CameraPrefs; onPrefs: (patch: Partial<CameraPrefs>) => void }) {
  return (
    <Tray label="Timer">
      <Field label="Countdown before recording">
        <Segmented label="Countdown" value={prefs.countdown} options={COUNTDOWNS.map((n) => ({ value: n, label: seconds(n) }))} onChange={(countdown) => onPrefs({ countdown })} />
      </Field>
      <Field label="Stop each take after">
        <Segmented label="Stop each take after" value={prefs.stopAfter} options={STOP_AFTERS.map((n) => ({ value: n, label: seconds(n) }))} onChange={(stopAfter) => onPrefs({ stopAfter })} />
      </Field>
    </Tray>
  );
}

export function SpeedTray({ speed, onSpeed }: { speed: number; onSpeed: (speed: number) => void }) {
  return (
    <Tray label="Speed">
      <Field label="Speed of the next take">
        <Segmented label="Speed" value={speed} options={SPEEDS.map((n) => ({ value: n, label: formatSpeed(n) }))} onChange={onSpeed} />
      </Field>
      <p className="cam-hint">Takes play back at this speed in your project. Slow ones stretch what you record, and fast ones squeeze it.</p>
    </Tray>
  );
}
