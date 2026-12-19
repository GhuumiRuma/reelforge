import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { RecordingInfo } from '../../../engine/camera/session';
import { outputSeconds, totalDuration } from '../../../engine/camera/takes';
import type { Take } from '../../../engine/camera/takes';
import { formatTime } from '../../../lib/shared/util';

/** Id of the open tray, so the tab that opened it can point at it. */
export const TRAY_ID = 'cam-tray';

/**
 * Seconds of finished video the take in progress has made so far, redrawn ten times a second. It lives here, not in the
 * screen, so only the two readouts redraw while filming.
 */
function useLiveSeconds(recording: RecordingInfo | null): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!recording) return;
    setNow(performance.now());
    const id = setInterval(() => setNow(performance.now()), 100);
    return () => clearInterval(id);
  }, [recording]);
  if (!recording) return 0;
  return Math.max(0, now - recording.startedAt) / 1000 / recording.speed;
}

interface MeterProps {
  takes: readonly Take[];
  recording: RecordingInfo | null;
}

/** Each segment shows its share of the finished video, including the take in progress. */
export function TakeBar({ takes, recording }: MeterProps) {
  const live = useLiveSeconds(recording);
  const span = totalDuration(takes) + live;
  return (
    <div className="cam-takebar" aria-hidden>
      {takes.map((take) => (
        <i key={take.id} style={{ flexGrow: outputSeconds(take) / span }} />
      ))}
      {live > 0 && <i className="live" style={{ flexGrow: live / span }} />}
    </div>
  );
}

/** Elapsed time at the selected playback speeds. */
export function Readout({ takes, recording }: MeterProps) {
  const live = useLiveSeconds(recording);
  return (
    <div className="cam-readout tnum">
      {recording && <span className="cam-dot" aria-hidden />}
      <span>{formatTime(totalDuration(takes) + live)}</span>
    </div>
  );
}

export type RecordState = 'idle' | 'counting' | 'recording';

const RECORD_LABEL: Record<RecordState, string> = {
  idle: 'Start recording',
  counting: 'Cancel countdown',
  recording: 'Stop recording',
};

export function RecordButton({ state, disabled, onClick }: { state: RecordState; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" className="cam-record" data-state={state} aria-label={RECORD_LABEL[state]} disabled={disabled} onClick={onClick}>
      <span />
    </button>
  );
}

/** A round button on the right edge. The short label under it says what it is, or its setting when it has one. */
export function RailButton({
  icon,
  label,
  name,
  on,
  pressed,
  expanded,
  disabled,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  /** what a screen reader says, including the setting */
  name: string;
  /** the control is doing something now, such as a speed other than normal */
  on?: boolean;
  pressed?: boolean;
  expanded?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="cam-rail-btn"
      data-on={on || undefined}
      aria-label={name}
      aria-pressed={pressed}
      aria-expanded={expanded}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="cam-rail-icon" aria-hidden>
        {icon}
      </span>
      <span className="cam-rail-label" aria-hidden>
        {label}
      </span>
    </button>
  );
}

/** A tab that opens or closes its tray. */
export function TabButton({ icon, label, open, onClick }: { icon: ReactNode; label: string; open: boolean; onClick: () => void }) {
  return (
    <button type="button" className="cam-tab" aria-expanded={open} aria-controls={open ? TRAY_ID : undefined} onClick={onClick}>
      {icon}
      <span>{label}</span>
    </button>
  );
}
