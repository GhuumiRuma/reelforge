import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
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

function trapTab(event: KeyboardEvent) {
  if (event.key !== 'Tab' || event.defaultPrevented) return;
  const layer = event.currentTarget as HTMLElement;
  const stops = tabStops(layer);
  const first = stops[0] ?? layer;
  const last = stops.at(-1) ?? layer;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !stops.includes(active) || active === (event.shiftKey ? first : last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

// Move the portal host, not its React children: switching layers must not stop a recording.
function placeFeedback(host = document.getElementById('app-feedback')) {
  const active = top();
  const parent = active?.modal && active.element ? active.element : document.body;
  if (host && host.parentElement !== parent) parent.append(host);
}

export function FeedbackPortal({ children }: { children: ReactNode }) {
  const [host] = useState(() => document.createElement('div'));
  useLayoutEffect(() => {
    host.id = 'app-feedback';
    placeFeedback(host);
    return () => host.remove();
  }, [host]);
  return createPortal(children, host);
}

// A parent can disappear before its child. Keep the whole path back to the launcher.
const openers = new WeakMap<HTMLElement, (HTMLElement | null)[]>();

/** Sibling portals keep a nested confirmation outside the inert sheet beneath it. */
export function Modal({ kind, titleId, descriptionId, initialFocus, onClose, compact, children }: ModalProps) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const modal = !compact;
  useLayoutEffect(() => {
    const layer = ref.current!;
    const root = document.getElementById('root')!;
    const background = top()?.element;
    // A busy-state change reuses the same layer, not a new launcher.
    const path = openers.get(layer) ?? [focusOpener(), ...(background ? openers.get(background) ?? [] : [])];
    openers.set(layer, path);
    const release = openOverlay({ kind, modal, element: layer, onClose: () => close.current() });
    layer.inert = top()?.element !== layer;
    if (!layer.inert) {
      if (background) background.inert = true;
      root.inert = modal;
      const initial = initialFocus?.current ?? tabStops(layer)[0] ?? layer;
      initial.focus({ preventScroll: true });
      if (kind === 'prompt' && initial instanceof HTMLInputElement) initial.select();
      placeFeedback();
    }
    // A native listener also receives keys from the separate feedback portal.
    if (modal) layer.addEventListener('keydown', trapTab);
    return () => {
      if (modal) layer.removeEventListener('keydown', trapTab);
      release();
      if (layer.inert) return;
      const previous = top();
      root.inert = !!previous?.modal;
      if (previous?.element) previous.element.inert = false;
      placeFeedback();
      if (!modal && !layer.contains(focusOpener())) return;
      const opener = path.find((el) => el?.isConnected && el !== document.body &&
        (!previous?.modal || previous.element?.contains(el)));
      if (opener) restoreFocus(opener);
      else if (previous?.element) restoreFocus(previous.element);
    };
  }, [kind, initialFocus, modal]);

  const centered = kind === 'prompt' || kind === 'confirm';
  const content = (
    <div
      ref={ref}
      role={kind === 'confirm' ? 'alertdialog' : 'dialog'}
      aria-modal={modal || undefined}
      aria-labelledby={titleId}
      aria-label={titleId ? undefined : 'Options'}
      aria-describedby={descriptionId}
      tabIndex={-1}
      className={centered ? 'modal-layer dialog-wrap' : compact ? 'modal-layer compact' : 'modal-layer'}
      onClick={centered ? (event) => {
        if (event.target === event.currentTarget) void closeTop();
      } : undefined}
    >
      {!centered && modal && <div className="scrim" aria-hidden onClick={() => void closeTop()} />}
      {children}
    </div>
  );
  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}
