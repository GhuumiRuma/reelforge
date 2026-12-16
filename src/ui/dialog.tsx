/**
 * Promise-based modal commands. A single Zustand request is rendered by DialogHost,
 * allowing any synchronous action handler to await confirm/prompt/menu decisions
 * without creating local React dialog state.
 */
import { Check } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { primeKeyboard } from '../lib/device';
import { Modal } from './Modal';

export interface MenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  /** marks the current choice when the menu is a list of options */
  checked?: boolean;
  /** the chosen action opens a text field (keeps the iOS keyboard reachable) */
  keyboard?: boolean;
}

type Req =
  | { kind: 'confirm'; title: string; message?: string; confirm: string; danger?: boolean; resolve: (v: boolean) => void }
  | { kind: 'prompt'; title: string; value: string; placeholder?: string; confirm: string; resolve: (v: string | null) => void }
  | { kind: 'menu'; title?: string; items: MenuItem[]; resolve: (v: string | null) => void };

const useDialog = create<{ req: Req | null; seq: number }>(() => ({ req: null, seq: 0 }));

/** Replaces an open request, resolving the previous promise as cancelled. */
function show(req: Req) {
  const prev = useDialog.getState().req;
  if (prev) cancel(prev);
  useDialog.setState((s) => ({ req, seq: s.seq + 1 }));
}

/** Resolves a request with the cancellation value appropriate to its discriminant. */
function cancel(r: Req) {
  if (r.kind === 'confirm') r.resolve(false);
  else r.resolve(null);
}

/** Clears only the still-current request, then resolves the caller's promise. */
function finish(r: Req, fn: () => void) {
  if (useDialog.getState().req === r) useDialog.setState({ req: null });
  fn();
}

/** Opens an alert-style confirmation and resolves `true` only for its affirmative action. */
export function confirmDialog(o: { title: string; message?: string; confirm?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => show({ kind: 'confirm', confirm: 'OK', ...o, resolve }));
}

/** Call synchronously from a tap so the iOS keyboard can open. */
export function promptDialog(o: { title: string; value?: string; placeholder?: string; confirm?: string }): Promise<string | null> {
  primeKeyboard();
  return new Promise((resolve) => show({ kind: 'prompt', value: '', confirm: 'Save', ...o, resolve }));
}

/** Opens an accessible action sheet and resolves the chosen item ID or `null`. */
export function menuDialog(o: { title?: string; items: MenuItem[] }): Promise<string | null> {
  return new Promise((resolve) => show({ kind: 'menu', ...o, resolve }));
}

/** Mounts the current promise request, remounting each view by request sequence. */
export function DialogHost() {
  const { req, seq } = useDialog();
  if (!req) return null;
  if (req.kind === 'confirm') return <ConfirmView key={seq} r={req} />;
  if (req.kind === 'prompt') return <PromptView key={seq} r={req} />;
  return <MenuView key={seq} r={req} />;
}

/** Focuses Cancel initially and routes back, scrim, and button dismissal safely. */
function ConfirmView({ r }: { r: Extract<Req, { kind: 'confirm' }> }) {
  const id = useId();
  /** Finishes this exact request with the chosen confirmation value. */
  const close = (v: boolean) => finish(r, () => r.resolve(v));
  return (
    <Modal kind="confirm" titleId={`${id}-t`} descriptionId={r.message ? `${id}-m` : undefined} onClose={() => close(false)}>
      <div className="dialog">
        <h2 id={`${id}-t`}>{r.title}</h2>
        {r.message && <p id={`${id}-m`}>{r.message}</p>}
        <div className="actions">
          <button className="text-btn" onClick={() => close(false)}>
            Cancel
          </button>
          <button className={`text-btn${r.danger ? ' danger' : ''}`} onClick={() => close(true)}>
            {r.confirm}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Selects the current prompt value on focus and submits only a non-blank string. */
function PromptView({ r }: { r: Extract<Req, { kind: 'prompt' }> }) {
  const id = useId();
  const [v, setV] = useState(r.value);
  /** Resolves trimmed submission or cancellation while preserving request identity. */
  const close = (val: string | null) => finish(r, () => r.resolve(val));
  const ok = v.trim().length > 0;
  return (
    <Modal kind="prompt" titleId={`${id}-t`} onClose={() => close(null)}>
      <form
        className="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) close(v.trim());
        }}
      >
        <h2 id={`${id}-t`}>{r.title}</h2>
        <input
          className="input"
          value={v}
          placeholder={r.placeholder}
          aria-labelledby={`${id}-t`}
          maxLength={80}
          enterKeyHint="done"
          autoComplete="off"
          onChange={(e) => setV(e.target.value)}
        />
        <div className="actions">
          <button type="button" className="text-btn" onClick={() => close(null)}>
            Cancel
          </button>
          <button type="submit" className="text-btn accent" disabled={!ok}>
            {r.confirm}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Renders checked menu choices in a modal sheet and primes keyboard-linked actions. */
function MenuView({ r }: { r: Extract<Req, { kind: 'menu' }> }) {
  const id = useId();
  /** Resolves an item ID (or cancellation) and removes this menu from the host. */
  const close = (val: string | null) => finish(r, () => r.resolve(val));
  return (
    <Modal kind="menu" titleId={r.title ? `${id}-t` : undefined} onClose={() => close(null)}>
      <div className="sheet menu-sheet">
        {r.title && (
          <div className="sheet-head">
            <h2 id={`${id}-t`}>{r.title}</h2>
          </div>
        )}
        <div className="list" style={{ padding: r.title ? '0 0 8px' : '8px 0' }}>
          {r.items.map((it) => (
            <button
              key={it.id}
              className={`menu-item${it.danger ? ' danger' : ''}`}
              aria-pressed={it.checked}
              onClick={() => {
                if (it.keyboard) primeKeyboard();
                close(it.id);
              }}
            >
              {it.icon}
              {it.label}
              {it.checked && <Check className="menu-check" size={20} />}
            </button>
          ))}
          <button className="menu-item" onClick={() => close(null)}>
            <span className="dim">Cancel</span>
          </button>
        </div>
      </div>
    </Modal>
  );
}
