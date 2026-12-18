/**
 * The Newsroom's data: shows made of stories, a library of scripts, and the takes recorded for a story.
 *
 * Everything here is pure. A show is the running order and a story is one item in it. A story reads its own text
 * unless it is linked to a script from the library. Takes live apart from the show (see db.ts), so saving a recording
 * never races the autosave of the running order, and a take stays put when its story is renamed or moved.
 */
import { clamp, uid } from '../../lib/util';

/** The most a show, a script or a name can hold, so one bad import can't fill the phone. */
export const LIMITS = {
  shows: 20,
  stories: 100,
  scripts: 100,
  sections: 40,
  customTypes: 32,
  /** characters in one script section, or in one story's own text */
  text: 200_000,
  name: 80,
  field: 120,
} as const;

/** A story's target running time, in seconds. It sets the rundown total and what Fit to time aims for. */
export const SECONDS = { min: 5, max: 3600, fallback: 60 } as const;

/** What a story is, which decides its place in the show and which script section it reads. */
export interface RundownType {
  id: string;
  name: string;
  /** a sensible target running time for a new story of this type */
  seconds: number;
}

/** The types every show starts with. Custom types are added to these. */
export const BUILTIN_TYPES: readonly RundownType[] = [
  { id: 'open', name: 'Open', seconds: 15 },
  { id: 'top-story', name: 'Top story', seconds: 60 },
  { id: 'report', name: 'Report', seconds: 60 },
  { id: 'guest', name: 'Guest / interview', seconds: 90 },
  { id: 'weather', name: 'Weather', seconds: 30 },
  { id: 'sports', name: 'Sports', seconds: 45 },
  { id: 'break', name: 'Break', seconds: 30 },
  { id: 'close', name: 'Close', seconds: 15 },
];

const FALLBACK_TYPE: RundownType = { id: 'story', name: 'Story', seconds: SECONDS.fallback };

/** The type with this id, from the built-in and custom types. An id nothing matches (a deleted type) reads as Story. */
export function typeOf(id: string, custom: readonly RundownType[] = []): RundownType {
  return BUILTIN_TYPES.find((t) => t.id === id) ?? custom.find((t) => t.id === id) ?? FALLBACK_TYPE;
}

/** One item in a show's running order. */
export interface Story {
  id: string;
  typeId: string;
  /** the short name the rundown lists it by */
  slug: string;
  /** the headline a lower third shows */
  headline: string;
  presenter: string;
  role: string;
  location: string;
  /** target running time, in seconds */
  seconds: number;
  /** the words to read when no script from the library is linked */
  script: string;
  /** the library script this story reads, or null to read its own text */
  scriptId: string | null;
}

export type StoryPatch = Partial<Omit<Story, 'id'>>;

/** A running order, with the stories in the order they are shot and assembled. */
export interface Show {
  id: string;
  name: string;
  createdAt: number;
  touchedAt: number;
  stories: Story[];
}

/** A stretch of a script meant for one kind of story, so one script can hold a whole show's words. */
export interface ScriptSection {
  id: string;
  typeId: string;
  text: string;
}

/** Words kept in the library to be linked from stories of any show. */
export interface Script {
  id: string;
  name: string;
  touchedAt: number;
  sections: ScriptSection[];
}

/** What a story looked like when a take was recorded, so a graphic can be put on that take again later. */
export interface StoryCard {
  typeId: string;
  headline: string;
  presenter: string;
  role: string;
  location: string;
}

/** A recording of a story. The video bytes are stored beside it under the same id. */
export interface TakeMeta {
  id: string;
  showId: string;
  storyId: string;
  createdAt: number;
  /** seconds really recorded, which play for this much divided by the speed */
  seconds: number;
  /** how fast it plays in the project */
  speed: number;
  bytes: number;
  mime: string;
  /** the file name the editor gets */
  name: string;
  /** the one take of the story that is kept and assembled */
  current: boolean;
  /** the take has been looked over and is ready for the show */
  refined: boolean;
  card: StoryCard;
}

export type StoryStatus = 'draft' | 'edit' | 'ready';

/** Draft has no recording yet, Edit has one that hasn't been looked over, and Ready has been marked refined. */
export function statusOf(take: TakeMeta | null | undefined): StoryStatus {
  if (!take) return 'draft';
  return take.refined ? 'ready' : 'edit';
}

/** A story as the card a take keeps. */
export function cardOf(story: Story): StoryCard {
  const { typeId, headline, presenter, role, location } = story;
  return { typeId, headline, presenter, role, location };
}

/** Each story's current take. A story whose takes carry no current flag falls back to the latest of them. */
export function currentTakes(takes: readonly TakeMeta[]): Map<string, TakeMeta> {
  const pick = new Map<string, TakeMeta>();
  const rank = (t: TakeMeta) => (t.current ? 1 : 0);
  for (const take of takes) {
    const have = pick.get(take.storyId);
    if (!have || rank(take) > rank(have) || (rank(take) === rank(have) && take.createdAt > have.createdAt)) pick.set(take.storyId, take);
  }
  return pick;
}

/** A story's takes, newest first. */
export function takesOf(takes: readonly TakeMeta[], storyId: string): TakeMeta[] {
  return takes.filter((t) => t.storyId === storyId).sort((a, b) => b.createdAt - a.createdAt);
}

/** Words as a reader counts them: runs of anything that isn't a space. */
export function countWords(text: string): number {
  return text.match(/\S+/g)?.length ?? 0;
}

/** How long `words` take to read at `wpm` words a minute. */
export function readSeconds(words: number, wpm: number): number {
  return words > 0 && wpm > 0 ? (words / wpm) * 60 : 0;
}

/** A target running time, rounded to whole seconds and kept in range. */
export function clampSeconds(value: number): number {
  return Number.isFinite(value) ? clamp(Math.round(value), SECONDS.min, SECONDS.max) : SECONDS.fallback;
}

/**
 * The words the teleprompter shows for a story. Its own text unless it is linked to a script that still exists. A
 * linked script gives the sections for the story's type, or all of its filled sections when none are for that type.
 */
export function scriptTextFor(story: Story, scripts: readonly Script[]): string {
  const script = story.scriptId ? scripts.find((s) => s.id === story.scriptId) : undefined;
  if (!script) return story.script;
  const filled = script.sections.filter((s) => s.text.trim() !== '');
  const own = filled.filter((s) => s.typeId === story.typeId);
  return (own.length ? own : filled).map((s) => s.text.trim()).join('\n\n');
}

/** A story of this type, with its usual running time and a headline to replace. */
export function newStory(typeId = 'top-story', patch: StoryPatch = {}, custom: readonly RundownType[] = []): Story {
  const type = typeOf(typeId, custom);
  return {
    id: uid('st_'),
    typeId,
    slug: type === FALLBACK_TYPE ? 'New story' : type.name,
    headline: 'Your headline',
    presenter: 'Anchor',
    role: 'Anchor desk',
    location: '',
    seconds: type.seconds,
    script: '',
    scriptId: null,
    ...patch,
  };
}

const SAMPLE: readonly [typeId: string, slug: string, headline: string, script: string][] = [
  ['open', 'Welcome', 'Good evening', 'Good evening, and welcome to the show. Here is what we are covering tonight.'],
  [
    'top-story',
    'Top story',
    'Your top story',
    'Our top story tonight. Replace this text with your own words, then tap Record. The words scroll at the top of the screen while you film, and they never appear in your video.',
  ],
  ['report', 'Report', 'A closer look', 'Next, a closer look at the day. Change this script any time from the Desk, or tap Script while you are on camera.'],
  ['weather', 'Weather', 'Weather tonight', 'And now the weather. Clear skies ahead, with a light breeze by the evening.'],
  ['close', 'Sign off', 'Good night', 'That is all for tonight. Thanks for watching, and good night.'],
];

/** A new show with a short running order. With `example` its stories also have sample words, so a first recording has something to read. */
export function newShow(name = 'My show', now = Date.now(), example = true): Show {
  return {
    id: uid('sh_'),
    name: cut(name.trim(), LIMITS.name) || 'My show',
    createdAt: now,
    touchedAt: now,
    stories: SAMPLE.map(([typeId, slug, headline, script]) => newStory(typeId, { slug, headline, script: example ? script : '' })),
  };
}

/** A copy of the show with a new name, cut to length. A name with nothing in it changes nothing. */
export function renameShow(show: Show, name: string): Show {
  const next = cut(name.trim(), LIMITS.name);
  return next && next !== show.name ? { ...show, name: next } : show;
}

/** A script with one empty section. */
export function newScript(name = 'New script', now = Date.now()): Script {
  return { id: uid('sc_'), name, touchedAt: now, sections: [{ id: uid('sec_'), typeId: 'top-story', text: '' }] };
}

/** A copy of the show with `story` added at `at`, or at the end. A full show comes back as it was. */
export function addStory(show: Show, story: Story, at = show.stories.length): Show {
  if (show.stories.length >= LIMITS.stories) return show;
  const stories = show.stories.slice();
  stories.splice(clamp(at, 0, stories.length), 0, story);
  return { ...show, stories };
}

/** A copy of the show with the story's fields changed. An id that isn't in the show changes nothing. */
export function updateStory(show: Show, id: string, patch: StoryPatch): Show {
  if (!show.stories.some((s) => s.id === id)) return show;
  const next = fit(patch);
  if (next.seconds !== undefined) next.seconds = clampSeconds(next.seconds);
  return { ...show, stories: show.stories.map((s) => (s.id === id ? { ...s, ...next } : s)) };
}

/** A copy of the show without the story. */
export function removeStory(show: Show, id: string): Show {
  return show.stories.some((s) => s.id === id) ? { ...show, stories: show.stories.filter((s) => s.id !== id) } : show;
}

/** A copy of the show with the story moved to position `to`. */
export function moveStory(show: Show, id: string, to: number): Show {
  const from = show.stories.findIndex((s) => s.id === id);
  const end = clamp(to, 0, show.stories.length - 1);
  if (from < 0 || from === end) return show;
  const stories = show.stories.slice();
  const [story] = stories.splice(from, 1);
  stories.splice(end, 0, story);
  return { ...show, stories };
}

/** The sum of the stories' target running times. */
export function plannedSeconds(show: Show): number {
  return show.stories.reduce((sum, s) => sum + s.seconds, 0);
}

/** Cuts a text to a length without leaving half of an emoji or other surrogate pair at the end. */
function cut(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  if (value.length <= max) return value;
  const last = value.charCodeAt(max - 1);
  return value.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

/** A copy of a story patch with its text fields cut to length. */
function fit(patch: StoryPatch): StoryPatch {
  const next = { ...patch };
  for (const key of ['slug', 'headline', 'presenter', 'role', 'location'] as const) {
    if (next[key] !== undefined) next[key] = cut(next[key], key === 'slug' ? LIMITS.name : LIMITS.field);
  }
  if (next.script !== undefined) next.script = cut(next.script, LIMITS.text);
  return next;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const idOf = (v: unknown): string | null => (typeof v === 'string' && v !== '' && v.length <= 64 ? v : null);

function sanitizeStory(raw: unknown): Story | null {
  if (!isRecord(raw)) return null;
  const id = idOf(raw.id);
  if (!id) return null;
  const base = newStory();
  const text = (key: 'slug' | 'headline' | 'presenter' | 'role') =>
    typeof raw[key] === 'string' ? cut(raw[key], key === 'slug' ? LIMITS.name : LIMITS.field) : base[key];
  return {
    id,
    typeId: idOf(raw.typeId) ?? base.typeId,
    slug: text('slug'),
    headline: text('headline'),
    presenter: text('presenter'),
    role: text('role'),
    location: cut(raw.location, LIMITS.field),
    seconds: clampSeconds(finite(raw.seconds, SECONDS.fallback)),
    script: cut(raw.script, LIMITS.text),
    scriptId: idOf(raw.scriptId),
  };
}

/** A show read back from storage or a backup, or null when it isn't one. Bad stories are dropped and text is cut to length. */
export function sanitizeShow(raw: unknown): Show | null {
  if (!isRecord(raw)) return null;
  const id = idOf(raw.id);
  if (!id) return null;
  const seen = new Set<string>();
  const stories: Story[] = [];
  for (const item of Array.isArray(raw.stories) ? raw.stories : []) {
    const story = sanitizeStory(item);
    if (!story || seen.has(story.id) || stories.length >= LIMITS.stories) continue;
    seen.add(story.id);
    stories.push(story);
  }
  const createdAt = finite(raw.createdAt, 0);
  return { id, name: cut(raw.name, LIMITS.name) || 'My show', createdAt, touchedAt: finite(raw.touchedAt, createdAt), stories };
}

/** A script read back from storage or a backup, or null when it isn't one. */
export function sanitizeScript(raw: unknown): Script | null {
  if (!isRecord(raw)) return null;
  const id = idOf(raw.id);
  if (!id) return null;
  const seen = new Set<string>();
  const sections: ScriptSection[] = [];
  for (const item of Array.isArray(raw.sections) ? raw.sections : []) {
    if (!isRecord(item)) continue;
    const sectionId = idOf(item.id);
    if (!sectionId || seen.has(sectionId) || sections.length >= LIMITS.sections) continue;
    seen.add(sectionId);
    sections.push({ id: sectionId, typeId: idOf(item.typeId) ?? 'top-story', text: cut(item.text, LIMITS.text) });
  }
  return { id, name: cut(raw.name, LIMITS.name) || 'Script', touchedAt: finite(raw.touchedAt, 0), sections };
}

/** A take's record read back from storage or a backup, or null when it isn't one. */
export function sanitizeTake(raw: unknown): TakeMeta | null {
  if (!isRecord(raw)) return null;
  const id = idOf(raw.id);
  const showId = idOf(raw.showId);
  const storyId = idOf(raw.storyId);
  if (!id || !showId || !storyId) return null;
  const card = isRecord(raw.card) ? raw.card : {};
  const speed = finite(raw.speed, 1);
  return {
    id,
    showId,
    storyId,
    createdAt: finite(raw.createdAt, 0),
    seconds: Math.max(0, finite(raw.seconds, 0)),
    speed: speed > 0 ? speed : 1,
    bytes: Math.max(0, finite(raw.bytes, 0)),
    mime: cut(raw.mime, 80),
    name: cut(raw.name, LIMITS.field) || 'Take',
    current: raw.current === true,
    refined: raw.refined === true,
    card: {
      typeId: idOf(card.typeId) ?? 'top-story',
      headline: cut(card.headline, LIMITS.field),
      presenter: cut(card.presenter, LIMITS.field),
      role: cut(card.role, LIMITS.field),
      location: cut(card.location, LIMITS.field),
    },
  };
}
