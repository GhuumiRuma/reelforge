import type { CSSProperties, MouseEventHandler, ReactNode } from 'react';

/** The panel above the camera's tab row. It sits over the picture, so the preview stays visible while it is open. */
export function Tray({ label, children, onMouseDown }: { label: string; children: ReactNode; onMouseDown?: MouseEventHandler<HTMLElement> }) {
  return (
    <section className="cam-tray" aria-label={label} onMouseDown={onMouseDown}>
      {children}
    </section>
  );
}

/** A row of tiles that scrolls sideways, as long as the list is. */
export function Tiles({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="cam-tiles" role="group" aria-label={label}>
      {children}
    </div>
  );
}

/** One choice in a tile row: a small picture over a short name. Children show when there is no picture to paint. */
export function Tile({
  label,
  selected,
  onClick,
  art,
  children,
  disabled,
  title,
}: {
  label: string;
  /** leave out for a tile that does something instead of choosing something */
  selected?: boolean;
  onClick: () => void;
  art?: CSSProperties;
  children?: ReactNode;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button type="button" className="cam-tile" aria-pressed={selected} disabled={disabled} title={title} onClick={onClick}>
      <span className="cam-tile-art" style={art} aria-hidden>
        {children}
      </span>
      <span className="cam-tile-label">{label}</span>
    </button>
  );
}
