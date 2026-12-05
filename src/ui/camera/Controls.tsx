import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { RecordingInfo } from '../../engine/live/session';
import { outputSeconds, remainingBudget, totalDuration } from '../../engine/live/takes';
import type { Take } from '../../engine/live/takes';
import { formatTime } from '../../lib/util';

/** Id of the open tray, so the tab that opened it can point at it. */
export const TRAY_ID = 'cam-tray';

/**
 * Seconds of finished video the take in progress has made so far, redrawn ten times a second. It lives here, not in the
 * screen, so only the two readouts redraw while filming.
 */
function useLiveSeconds(recording: RecordingInfo | null, room: number): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!recording) return;
    setNow(performance.now());
    const id = setInterval(() => setNow(performance.now()), 100);
    return () => clearInterval(id);
  }, [recording]);
  if (!recording) return 0;
  return Math.min(Math.max(0, now - recording.startedAt) / 1000 / recording.speed, room);
}

interface MeterProps {
  takes: readonly Take[];
  recording: RecordingInfo | null;
  limit: number;
}

/** One segment for each take along the top, and one growing while a take is being recorded. */
export function TakeBar({ takes, recording, limit }: MeterProps) {
  const live = useLiveSeconds(recording, remainingBudget(takes, limit));
  const used = totalDuration(takes) + live;
  const span = Math.max(limit, used);
  return (
    <div className="cam-takebar" aria-hidden>
      {takes.map((take) => (
        <i key={take.id} style={{ flexGrow: outputSeconds(take) / span }} />
      ))}
      {live > 0 && <i className="live" style={{ flexGrow: live / span }} />}
      {span > used && <b style={{ flexGrow: (span - used) / span }} />}
    </div>
  );
}

/** How much video there is of how much is allowed. */
export function Readout({ takes, recording, limit }: MeterProps) {
  const live = useLiveSeconds(recording, remainingBudget(takes, limit));
  return (
    <div className="cam-readout tnum">
      {recording && <span className="cam-dot" aria-hidden />}
      <span>{formatTime(totalDuration(takes) + live)}</span>
      <span className="cam-readout-limit">/ {formatTime(limit)}</span>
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
