import { readFileSync } from 'node:fs';

// Vitest blanks CSS imports. Follow the entry's local imports in cascade order.
const entry = new URL('../styles.css', import.meta.url);
export const stylesheet = readFileSync(entry, 'utf8').replace(
  /@import\s+['"](\.\/[^'"]+\.css)['"];/g,
  (_, path: string) => readFileSync(new URL(path, entry), 'utf8'),
);

const bare = stylesheet.replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations in the rule whose selector is exactly `selector`. */
export function declarations(selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rule = new RegExp(`^${escaped} \\{([^}]*)\\}`, 'm').exec(bare);
  if (!rule) throw new Error(`No rule for ${selector}`);
  const out: Record<string, string> = {};
  for (const m of rule[1].matchAll(/([\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}
