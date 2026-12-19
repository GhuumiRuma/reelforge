import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { focusOpener, restoreFocus } from '../../lib/platform/device';
import { closeTop, openOverlay, overlayPriority, setOverlayModal, top, type CloseHandler } from '../../lib/navigation/overlay';

interface ModalProps {
  kind: 'sheet' | 'confirm' | 'prompt' | 'menu';
  titleId?: string;
  descriptionId?: string;
  initialFocus?: RefObject<HTMLElement | null>;
  onClose: CloseHandler;
  children: ReactNode;
  compact?: boolean;
  busy?: boolean;
  under?: boolean;
}

function tabStops(layer: HTMLElement) {
  return Array.from(layer.querySelectorAll<HTMLElement>(
    'button, input, textarea, select, summary, a[href], [tabindex], [contenteditable="true"], video[controls], audio[controls]',
  )).filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') &&
    el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
}

function trapTab(event: KeyboardEvent) {
  if (event.key !== 'Tab' || event.defaultPrevented) return;
  const overlay = top();
  if (!overlay?.modal || !overlay.element) return;
  const layer = overlay.element;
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

function activateTop(background?: HTMLElement) {
  const active = top();
  if (background && background !== active?.element) background.inert = true;
  if (active?.element) active.element.inert = false;
  document.getElementById('root')!.inert = !!active?.modal;
  // A replaced control can leave focus on body, outside the layer and its feedback portal.
  if (active?.modal) document.addEventListener('keydown', trapTab);
  else document.removeEventListener('keydown', trapTab);
  placeFeedback();
  return active;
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
export function Modal({ kind, titleId, descriptionId, initialFocus, onClose, compact, busy = false, under, children }: ModalProps) {
  const ref = useRef<HTMLDivElement>(null);
  const modal = !compact || busy;
  const latest = useRef({ onClose, initialFocus, modal });
  latest.current = { onClose, initialFocus, modal };
  useLayoutEffect(() => {
    const layer = ref.current!;
    const background = top()?.element;
    const path = [focusOpener(), ...(background ? openers.get(background) ?? [] : [])];
    openers.set(layer, path);
    const release = openOverlay({ kind, modal: latest.current.modal, element: layer, onClose: () => latest.current.onClose() });
    layer.inert = top()?.element !== layer;
    if (!layer.inert) {
      activateTop(background);
      const initial = latest.current.initialFocus?.current ?? tabStops(layer)[0] ?? layer;
      initial.focus({ preventScroll: true });
      if (kind === 'prompt' && initial instanceof HTMLInputElement) initial.select();
    }
    return () => {
      release();
      if (layer.inert) return;
      const previous = activateTop();
      if (!latest.current.modal && !layer.contains(focusOpener())) return;
      const opener = path.find((el) => el?.isConnected && el !== document.body &&
        (!previous?.modal || previous.element?.contains(el)));
      if (opener) restoreFocus(opener);
      else if (previous?.element) restoreFocus(tabStops(previous.element)[0] ?? previous.element);
    };
  }, [kind]);

  useLayoutEffect(() => {
    const layer = ref.current!;
    const background = top()?.element;
    if (!setOverlayModal(layer, modal)) return;
    if (background !== layer && top()?.element !== layer) return;
    const active = activateTop(background);
    if (active?.element && (active.modal || active.element !== background) && !active.element.contains(focusOpener())) {
      restoreFocus(tabStops(active.element)[0] ?? active.element);
    }
  }, [modal]);

  const centered = kind === 'prompt' || kind === 'confirm';
  const content = (
    <div
      ref={ref}
      role={kind === 'confirm' ? 'alertdialog' : 'dialog'}
      aria-modal={modal || undefined}
      aria-labelledby={titleId}
      aria-label={titleId ? undefined : 'Options'}
      aria-describedby={descriptionId}
      data-under={under || undefined}
      style={{ zIndex: 60 + overlayPriority({ kind, modal }) }}
      tabIndex={-1}
      className={centered ? 'modal-layer dialog-wrap' : modal ? 'modal-layer' : 'modal-layer compact'}
      onClick={centered ? (event) => {
        if (event.target === event.currentTarget) void closeTop();
      } : undefined}
    >
      {!centered && modal && <div className={compact ? 'sheet-blocker' : 'scrim'} aria-hidden onClick={() => void closeTop()} />}
      {children}
    </div>
  );
  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}
