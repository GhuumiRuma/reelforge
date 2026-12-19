import { expect, it } from 'vitest';
import { abortError, isAbortError, throwIfAborted } from './abort';

it('builds a cancellation that isAbortError recognizes', () => {
  const error = abortError();
  expect(error.name).toBe('AbortError');
  expect(error.message).toBe('Cancelled');
  expect(abortError('Export cancelled').message).toBe('Export cancelled');
  expect(isAbortError(error)).toBe(true);
});

it('recognizes cancellation by name only, including plain objects', () => {
  expect(isAbortError({ name: 'AbortError' })).toBe(true);
  expect(isAbortError(new Error('boom'))).toBe(false);
  expect(isAbortError(null)).toBe(false);
  expect(isAbortError(undefined)).toBe(false);
  expect(isAbortError('AbortError')).toBe(false);
});

it('throws only after the signal fires', () => {
  const ctl = new AbortController();
  expect(() => throwIfAborted(ctl.signal)).not.toThrow();
  expect(() => throwIfAborted(undefined)).not.toThrow();
  expect(() => throwIfAborted(null)).not.toThrow();
  ctl.abort();
  expect(() => throwIfAborted(ctl.signal)).toThrow('Cancelled');
  expect(() => throwIfAborted(ctl.signal, 'Aborted')).toThrow('Aborted');
});
