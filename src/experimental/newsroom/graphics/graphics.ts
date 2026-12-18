/**
 * What the Newsroom puts over the picture, as plain data: the style of the graphics, the camera looks a presenter
 * saves, and the words each graphic has for a story. Drawing them is graphicsPaint.ts. Nothing here touches the DOM.
 */
import { readPicture, type LivePicture } from '../../../engine/camera/state';
import { clamp, uid } from '../../../lib/shared/util';
import { LIMITS, THEME_IDS, cut, finite, idOf, isRecord, newStory, type GraphicsCard, type Show, type Story, type ThemeId } from '../model';

/** The most each setting can hold, so one long paste can't swamp the frame. */
export const GRAPHICS_LIMITS = {
  /** characters in the network bug's name */
  network: 40,
  slogan: 80,
  /** characters in the tag at the ticker's left end */
  label: 40,
  /** characters in one ticker headline */
  line: 120,
  /** characters in all the ticker's headlines together */
  lines: 2000,
  /** looks a presenter can keep */
  looks: 24,
  lookName: 40,
} as const;

/** How fast the ticker crawls, in pixels a second on the 720 pixel wide frame. */
export const TICKER_SPEED = { min: 30, max: 320, step: 10, fallback: 120 } as const;

/** What sits between the items of a ticker, and between a presenter's role and where they are. */
export const SEPARATOR = '  •  ';

export const THEME_NAMES: Record<ThemeId, string> = { classic: 'Classic', glomerulus: 'Glomerulus' };

/** The style of every graphic, the same for all stories and shows on this device. */
export interface GraphicsPrefs {
  theme: ThemeId;
  /** the name on the network bug. Empty means the name of the show. */
  network: string;
  /** a line that opens the ticker, such as a motto. May be empty. */
  slogan: string;
  /** the tag at the ticker's left end. Empty means no tag. */
  tickerLabel: string;
  tickerSpeed: number;
  /** the ticker's headlines, one to a line. With none the ticker runs the show's own headlines. */
  lines: string;
}

export const DEFAULT_GRAPHICS: GraphicsPrefs = {
  theme: 'classic',
  network: '',
  slogan: '',
  tickerLabel: 'HEADLINES',
  tickerSpeed: TICKER_SPEED.fallback,
  lines: '',
};

/** Graphics settings read back from storage or a backup. Anything missing or wrong gets its usual value. */
export function sanitizeGraphics(raw: unknown): GraphicsPrefs {
  const r = isRecord(raw) ? raw : {};
  const text = (v: unknown, max: number, fallback: string) => (typeof v === 'string' ? cut(v, max) : fallback);
  return {
    theme: THEME_IDS.find((id) => id === r.theme) ?? DEFAULT_GRAPHICS.theme,
    network: text(r.network, GRAPHICS_LIMITS.network, DEFAULT_GRAPHICS.network),
    slogan: text(r.slogan, GRAPHICS_LIMITS.slogan, DEFAULT_GRAPHICS.slogan),
    tickerLabel: text(r.tickerLabel, GRAPHICS_LIMITS.label, DEFAULT_GRAPHICS.tickerLabel),
    tickerSpeed: clamp(Math.round(finite(r.tickerSpeed, TICKER_SPEED.fallback)), TICKER_SPEED.min, TICKER_SPEED.max),
    lines: text(r.lines, GRAPHICS_LIMITS.lines, DEFAULT_GRAPHICS.lines),
  };
}

/** A camera setup a presenter saved: the filter, makeup, cutout, backdrop, frame and zoom, but not the mirror. */
export interface SavedLook {
  id: string;
  name: string;
  picture: LivePicture;
}

/** A look with this name, cut to length, or null when the name has nothing in it. */
export function newLook(name: string, picture: LivePicture): SavedLook | null {
  const next = cut(name.trim(), GRAPHICS_LIMITS.lookName);
  return next ? { id: uid('lk_'), name: next, picture } : null;
}

/** Whether another look fits. */
export function canAddLook(looks: readonly SavedLook[]): boolean {
  return looks.length < GRAPHICS_LIMITS.looks;
}

/** The looks with one renamed. An empty name, or an id nothing matches, changes nothing. */
export function renameLook(looks: readonly SavedLook[], id: string, name: string): readonly SavedLook[] {
  const next = cut(name.trim(), GRAPHICS_LIMITS.lookName);
  if (!next || !looks.some((l) => l.id === id && l.name !== next)) return looks;
  return looks.map((l) => (l.id === id ? { ...l, name: next } : l));
}

/** The looks without this one. */
export function removeLook(looks: readonly SavedLook[], id: string): readonly SavedLook[] {
  return looks.some((l) => l.id === id) ? looks.filter((l) => l.id !== id) : looks;
}

/** The saved looks read back from storage or a backup. Ones that are bad or repeated are dropped, and a picture is made safe to apply. */
export function sanitizeLooks(raw: unknown): SavedLook[] {
  const seen = new Set<string>();
  const looks: SavedLook[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    if (!isRecord(item) || looks.length >= GRAPHICS_LIMITS.looks) continue;
    const id = idOf(item.id);
    const name = cut(typeof item.name === 'string' ? item.name.trim() : '', GRAPHICS_LIMITS.lookName);
    const picture = readPicture(item.picture);
    if (!id || !name || !picture || seen.has(id)) continue;
    seen.add(id);
    looks.push({ id, name, picture });
  }
  return looks;
}

/** What each graphic says for one story. A graphic that is off, or has nothing to say, is null. */
export interface GraphicsSnapshot {
  theme: ThemeId;
  bug: string | null;
  lowerThird: { headline: string; presenter: string; subtitle: string } | null;
  ticker: { label: string; text: string; speed: number } | null;
}

/** The line under a presenter's name: their role, then where they are. */
export function subtitleOf(role: string, location: string): string {
  return [role, location]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(SEPARATOR);
}

/** The ticker's headlines from what was typed: the lines with something in them, each cut to length. */
export function tickerLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => cut(line.trim(), GRAPHICS_LIMITS.line))
    .filter(Boolean);
}

/**
 * What the ticker crawls: the slogan, then the headlines typed for it. With none typed it runs the headlines of the
 * show's stories, so a ticker that is switched on is never empty while the show has anything to say.
 */
export function tickerText(prefs: GraphicsPrefs, show: Show | null, story: Story): string {
  const typed = tickerLines(prefs.lines);
  const headlines = typed.length > 0 ? typed : (show?.stories ?? [story]).map((s) => s.headline.trim()).filter(Boolean);
  return cut([prefs.slogan.trim(), ...headlines].filter(Boolean).join(SEPARATOR), LIMITS.ticker);
}

/** What the graphics say while this story is on. With no story chosen there are none. */
export function graphicsFor(story: Story | null, prefs: GraphicsPrefs, show: Show | null): GraphicsSnapshot {
  if (!story) return { theme: prefs.theme, bug: null, lowerThird: null, ticker: null };
  const bug = story.showBug ? prefs.network.trim() || show?.name.trim() || '' : '';
  const headline = story.headline.trim();
  const presenter = story.presenter.trim();
  const subtitle = subtitleOf(story.role, story.location);
  const ticker = story.showTicker ? tickerText(prefs, show, story) : '';
  return {
    theme: prefs.theme,
    bug: bug || null,
    lowerThird: story.showLowerThird && (headline || presenter || subtitle) ? { headline, presenter, subtitle } : null,
    ticker: ticker ? { label: prefs.tickerLabel.trim(), text: ticker, speed: prefs.tickerSpeed } : null,
  };
}

/** What the preview in the graphics sheet says where a story has no words of its own. */
const SAMPLE = {
  bug: 'Your network',
  headline: 'Headline of the story',
  presenter: 'Presenter name',
  subtitle: `Role${SEPARATOR}Place`,
  ticker: `Your headlines crawl here${SEPARATOR}Type your own under Ticker`,
} as const;

/**
 * The graphics as the sheet's preview shows them: all three on, whatever the story has switched off, with sample words
 * for any that have none. It shows the style, so unlike a story's own graphics it is never blank.
 */
export function previewFor(story: Story | null, prefs: GraphicsPrefs, show: Show | null): GraphicsSnapshot {
  const all = graphicsFor({ ...(story ?? newStory()), showBug: true, showLowerThird: true, showTicker: true }, prefs, show);
  return {
    theme: all.theme,
    bug: all.bug ?? SAMPLE.bug,
    lowerThird: all.lowerThird ?? { headline: SAMPLE.headline, presenter: SAMPLE.presenter, subtitle: SAMPLE.subtitle },
    ticker: all.ticker ?? { label: prefs.tickerLabel.trim(), text: SAMPLE.ticker, speed: prefs.tickerSpeed },
  };
}

/** Two snapshots with the same key draw the same. A screen keeps its graphics while the key stays. */
export function snapshotKey(snapshot: GraphicsSnapshot): string {
  return JSON.stringify(snapshot);
}

/** The graphics a take is recorded with, as the card keeps them. */
export function graphicsCardOf(snapshot: GraphicsSnapshot): GraphicsCard {
  return { theme: snapshot.theme, bug: snapshot.bug, lowerThird: snapshot.lowerThird !== null, ticker: snapshot.ticker?.text ?? null };
}

/** A sentence on which graphics a take has, for when it is looked over. */
export function graphicsNote(card: GraphicsCard): string {
  const parts = [card.bug && 'the network bug', card.lowerThird && 'a lower third', card.ticker && 'the ticker'].filter((p): p is string => !!p);
  if (parts.length === 0) return 'No graphics are in this take.';
  const last = parts[parts.length - 1];
  return `Graphics in this take: ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${last}` : last}.`;
}
