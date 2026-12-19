import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { focusOpener, restoreFocus } from '../../lib/platform/device';
import { closeTop, openOverlay, top, type CloseHandler } from '../../lib/navigation/overlay';

interface ModalProps {
  kind: 'sheet' | 'confirm' | 'prompt' | 'menu';
  titleId?: string;
  descriptionId?: string;
  initialFocus?: RefObject<HTMLElement | null>;
  onClose: CloseHandler;
  children: ReactNode;
  compact?: boolean;
}

function tabStops(layer: HTMLElement) {
  return Array.from(layer.querySelectorAll<HTMLElement>(
    'button, input, textarea, select, summary, a[href], [tabindex], [contenteditable="true"], video[controls], audio[controls]',
  )).filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') &&
    el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
}

function trapTab(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== 'Tab' || event.defaultPrevented) return;
  const layer = event.currentTarget;
  const stops = tabStops(layer);
  const first = stops[0] ?? layer;
  const last = stops.at(-1) ?? layer;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !stops.includes(active) || active === (event.shiftKey ? first : last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

/** Sibling portals keep a nested confirmation outside the inert sheet beneath it. */
export function Modal({ kind, titleId, descriptionId, initialFocus, onClose, compact, children }: ModalProps) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const layer = ref.current!;
    const opener = focusOpener();
    const root = document.getElementById('root')!;
    const background = top()?.element ?? root;
    const release = openOverlay({ kind, modal: true, element: layer, onClose: () => close.current() });
    background.inert = true;
    const initial = initialFocus?.current ?? tabStops(layer)[0] ?? layer;
    initial.focus({ preventScroll: true });
    if (kind === 'prompt' && initial instanceof HTMLInputElement) initial.select();
    return () => {
      release();
      if (layer.inert) return;
      const previous = top()?.element;
      (previous ?? root).inert = false;
      if (opener?.isConnected && (!previous || previous.contains(opener))) restoreFocus(opener);
      else if (previous) restoreFocus(previous);
    };
  }, [kind, initialFocus]);

  const centered = kind === 'prompt' || kind === 'confirm';
  const content = (
    <div
      ref={ref}
      role={kind === 'confirm' ? 'alertdialog' : 'dialog'}
      aria-modal
      aria-labelledby={titleId}
      aria-label={titleId ? undefined : 'Options'}
      aria-describedby={descriptionId}
      tabIndex={-1}
      className={centered ? 'modal-layer dialog-wrap' : 'modal-layer'}
      onKeyDown={trapTab}
      onClick={(event) => {
        if (event.target === event.currentTarget) void closeTop();
      }}
    >
      {!centered && <div className={`scrim${compact ? ' compact' : ''}`} aria-hidden onClick={() => void closeTop()} />}
      {children}
    </div>
  );
  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}
