/** The message of an Error, otherwise `fallback`, otherwise the thrown value as text. */
export function errorMessage(error: unknown, fallback?: string): string {
  if (error instanceof Error) return error.message;
  return fallback ?? String(error ?? '');
}
