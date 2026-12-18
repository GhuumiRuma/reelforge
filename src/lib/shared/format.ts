/** A 0–1 fraction as a whole percent, such as `0.456` → `46%`. */
export const formatPercent = (fraction: number): string => `${Math.round(fraction * 100)}%`;

/** `1 clip`, `2 clips`. Pass `many` for irregular plurals. */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
