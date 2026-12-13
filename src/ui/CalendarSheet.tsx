import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { dayKey, spanDays, type DayRange } from '../lib/cloudBrowse';
import { Sheet } from './common';

interface Props {
  /** the chosen days, or null for no date filter */
  value: DayRange | null;
  onChange: (range: DayRange | null) => void;
  onClose: () => void;
}

/** Month calendar dialog for choosing a span of days: tap the first day, then the last, then Apply. */
export function CalendarSheet({ value, onChange, onClose }: Props) {
  const today = new Date();
  const initial = value ? new Date(`${value.to}T00:00`) : today;
  const [month, setMonth] = useState(() => new Date(initial.getFullYear(), initial.getMonth(), 1));
  const [draft, setDraft] = useState<DayRange | null>(value);
  /** after the first tap the next tap ends the span */
  const [ending, setEnding] = useState(false);

  const first = month.getDay();
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (number | null)[] = [...Array<null>(first).fill(null), ...Array.from({ length: count }, (_, i) => i + 1)];
  const shift = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Date(2023, 0, 1 + i).toLocaleDateString(undefined, { weekday: 'narrow' }),
  );
  const todayKey = dayKey(today);

  const pick = (key: string) => {
    if (ending && draft) {
      setDraft(spanDays(draft.from, key));
      setEnding(false);
    } else {
      setDraft({ from: key, to: key });
      setEnding(true);
    }
  };
  const finish = (range: DayRange | null) => {
    onChange(range);
    onClose();
  };

  return (
    <Sheet title="Pick dates" onClose={onClose} tall closeIcon="x">
      <div className="cal">
        <p className="cal-hint" aria-live="polite">
          {ending ? 'Now tap the last day, or Apply for just this day.' : 'Tap the first day, then the last day.'}
        </p>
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
            const edge = draft !== null && (key === draft.from || key === draft.to);
            const inside = draft !== null && key > draft.from && key < draft.to;
            return (
              <button
                key={key}
                className={`cal-day${inside ? ' in-range' : ''}`}
                aria-pressed={edge || inside}
                aria-current={key === todayKey ? 'date' : undefined}
                aria-label={date.toLocaleDateString(undefined, { calendar: 'gregory', dateStyle: 'full' })}
                onClick={() => pick(key)}
              >
                {d}
              </button>
            );
          })}
        </div>
        <div className="cal-actions">
          <button className="secondary-btn" disabled={value === null && draft === null} onClick={() => finish(null)}>
            Clear dates
          </button>
          <button className="primary-btn" disabled={draft === null} onClick={() => finish(draft)}>
            Apply
          </button>
        </div>
      </div>
    </Sheet>
  );
}