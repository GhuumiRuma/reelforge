import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { dayKey } from '../lib/cloudBrowse';
import { Sheet } from './common';

interface Props {
  /** selected day as YYYY-MM-DD, or null for no day filter */
  value: string | null;
  onChange: (day: string | null) => void;
  onClose: () => void;
}

/** Month calendar dialog for choosing a single day. Picking a day applies it and closes. */
export function CalendarSheet({ value, onChange, onClose }: Props) {
  const today = new Date();
  const initial = value ? new Date(`${value}T00:00`) : today;
  const [month, setMonth] = useState(() => new Date(initial.getFullYear(), initial.getMonth(), 1));

  const first = month.getDay();
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (number | null)[] = [...Array<null>(first).fill(null), ...Array.from({ length: count }, (_, i) => i + 1)];
  const shift = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Date(2023, 0, 1 + i).toLocaleDateString(undefined, { weekday: 'narrow' }),
  );
  const todayKey = dayKey(today);

  return (
    <Sheet title="Pick a day" onClose={onClose} tall closeIcon="x">
      <div className="cal">
        <div className="cal-head">
          <button className="icon-btn" aria-label="Previous month" onClick={() => shift(-1)}>
            <ChevronLeft size={18} />
          </button>
          <b aria-live="polite">
            {month.toLocaleDateString(undefined, { calendar: 'gregory', month: 'long', year: 'numeric' })}
          </b>
          <button className="icon-btn" aria-label="Next month" onClick={() => shift(1)}>
            <ChevronRight size={18} />
          </button>
        </div>
        <div className="cal-grid" role="group" aria-label="Days in month">
          {weekdays.map((w, i) => (
            <span key={i} className="cal-dow" aria-hidden>
              {w}
            </span>
          ))}
          {cells.map((d, i) => {
            if (d === null) return <span key={`b${i}`} />;
            const date = new Date(month.getFullYear(), month.getMonth(), d);
            const key = dayKey(date);
            return (
              <button
                key={key}
                className="cal-day"
                aria-pressed={key === value}
                aria-current={key === todayKey ? 'date' : undefined}
                aria-label={date.toLocaleDateString(undefined, { calendar: 'gregory', dateStyle: 'full' })}
                onClick={() => {
                  onChange(key);
                  onClose();
                }}
              >
                {d}
              </button>
            );
          })}
        </div>
        <button
          className="secondary-btn"
          disabled={value === null}
          onClick={() => {
            onChange(null);
            onClose();
          }}
        >
          Clear day
        </button>
      </div>
    </Sheet>
  );
}
