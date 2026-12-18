/** The rejection used everywhere to mean "the user cancelled", as opposed to a failure. */
export function abortError(message = 'Cancelled'): DOMException {
  return new DOMException(message, 'AbortError');
}

/** Throws `abortError` once `signal` has fired. A missing signal never aborts. */
export function throwIfAborted(signal?: AbortSignal | null, message?: string): void {
  if (signal?.aborted) throw abortError(message);
}

/** Detects cancellation by name, so it holds across realms (workers, iframes) and for rethrown plain errors. */
export function isAbortError(error: unknown): boolean {
  return (error as { name?: string } | null | undefined)?.name === 'AbortError';
}
