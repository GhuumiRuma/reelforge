/** Stop editor pointer handlers before a hardware Back changes project history. */
const cancelers = new Set<() => void>();

export function registerEditorPointerCancel(cancel: () => void): () => void {
  cancelers.add(cancel);
  return () => { cancelers.delete(cancel); };
}

export function cancelEditorPointers() {
  for (const cancel of cancelers) cancel();
}
