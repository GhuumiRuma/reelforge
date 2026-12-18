/**
 * The Newsroom's data: shows made of stories, a library of scripts, and the takes recorded for a story.
 *
 * Everything here is pure. A show is the running order and a story is one item in it. A story reads its own text
 * unless it is linked to a script from the library. Takes live apart from the show (see db.ts), so saving a recording
 * never races the autosave of the running order, and a take stays put when its story is renamed or moved.
 */
import { clamp, uid } from '../../lib/shared/util';

/** The most a show, a script or a name can hold, so one bad import can't fill the phone. */
export const LIMITS = {
  shows: 20,
  stories: 100,
  scripts: 100,
  sections: 40,
  /** all the types a story can have, the built-in ones included */
  types: 32,
  /** characters in a custom type's name */
  typeName: 60,
  /** characters in one script section, or in one story's own text */
  text: 200_000,
  name: 80,
  field: 120,
  /** characters the ticker crawls through at most */
  ticker: 1000,
} as const;

/** The looks of the graphics. Classic is red and white, Glomerulus is maroon and gold. */
export const THEME_IDS = ['classic', 'glomerulus'] as const;
export type ThemeId = (typeof THEME_IDS)[number];

/** A story's target running time, in seconds. It sets the rundown total and what Fit to time aims for. */
export const SECONDS = { min: 5, max: 3600, fallback: 60 } as const;

/** What a story is, which decides its place in the show and which script section it reads. */
export interface RundownType {
  id: string;
  name: string;
  /** a sensible target running time for a new story of this type */
  seconds: number;
}

/** The types every show starts with. Custom types are added to these and are the same in every show. */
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

/** The built-in types, then the custom ones. */
export function allTypes(custom: readonly RundownType[] = []): RundownType[] {
  return [...BUILTIN_TYPES, ...custom];
}

/** Whether another custom type fits. The cap counts the built-in types too. */
export function canAddType(custom: readonly RundownType[]): boolean {
  return BUILTIN_TYPES.length + custom.length < LIMITS.types;
}

/** A custom type with this name, cut to length, or null when the name has nothing in it. It runs the usual time. */
export function newType(name: string): RundownType | null {
  const next = cut(name.trim(), LIMITS.typeName);
  return next ? { id: uid('ty_'), name: next, seconds: SECONDS.fallback } : null;
}

/** The custom types with one renamed. An empty name, a built-in type or an id nothing matches changes nothing. */
export function renameType(custom: readonly RundownType[], id: string, name: string): readonly RundownType[] {
  const next = cut(name.trim(), LIMITS.typeName);
  if (!next || !custom.some((t) => t.id === id && t.name !== next)) return custom;
  return custom.map((t) => (t.id === id ? { ...t, name: next } : t));
}

/** The custom types without this one. */
export function removeType(custom: readonly RundownType[], id: string): readonly RundownType[] {
  return custom.some((t) => t.id === id) ? custom.filter((t) => t.id !== id) : custom;
}

/** The type a story or section moves to when its own type is deleted. */
export const RETYPE_TO = 'report';

/** A copy of the show with every story of type `from` changed to `to`. */
export function retypeStories(show: Show, from: string, to = RETYPE_TO): Show {
  if (!show.stories.some((s) => s.typeId === from)) return show;
  return { ...show, stories: show.stories.map((s) => (s.typeId === from ? { ...s, typeId: to } : s)) };
}

/** A copy of the script with every section of type `from` changed to `to`. */
export function retypeSections(script: Script, from: string, to = RETYPE_TO): Script {
  if (!script.sections.some((s) => s.typeId === from)) return script;
  return { ...script, sections: script.sections.map((s) => (s.typeId === from ? { ...s, typeId: to } : s)) };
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
  /** put the network bug over this story */
  showBug: boolean;
  /** put a lower third over it, with the headline and who is speaking */
  showLowerThird: boolean;
  /** put the ticker over it */
  showTicker: boolean;
  /** the saved look this story is filmed in, or null to leave the camera as it is */
  lookId: string | null;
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

/** The graphics that were baked into a take, as text, so a take can say what it has and an editor can put them on again. */
export interface GraphicsCard {
  theme: ThemeId;
  /** the words on the network bug, or null when there was none */
  bug: string | null;
  /** whether a lower third showed the card's headline, presenter, role and location */
  lowerThird: boolean;
  /** what the ticker crawled, or null when there was none */
  ticker: string | null;
}

/** What a take has when no graphic was on it, as with every take made before there were graphics. */
export const NO_GRAPHICS: GraphicsCard = { theme: 'classic', bug: null, lowerThird: false, ticker: null };

/** What a story looked like when a take was recorded, so a graphic can be put on that take again later. */
export interface StoryCard {
  typeId: string;
  headline: string;
  presenter: string;
  role: string;
  location: string;
  graphics: GraphicsCard;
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

/** A story as the card a take keeps, with the graphics that were on it. */
export function cardOf(story: Story, graphics: GraphicsCard = NO_GRAPHICS): StoryCard {
  const { typeId, headline, presenter, role, location } = story;
  return { typeId, headline, presenter, role, location, graphics };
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
    showBug: true,
    showLowerThird: true,
    showTicker: false,
    lookId: null,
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

/** A script with one empty section. As in StreamStudio the section is for a report. */
export function newScript(name = 'New script', now = Date.now()): Script {
  return { id: uid('sc_'), name, touchedAt: now, sections: [newSection()] };
}

/** `base` when nothing in the list has that name yet, else "base 2", "base 3" and so on. Names compare without regard to case. */
export function freshName(items: readonly { name: string }[], base: string): string {
  const taken = new Set(items.map((s) => s.name.trim().toLowerCase()));
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base} ${n}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

/** A name for a new script that no other script has. */
export function freshScriptName(scripts: readonly Script[], base = 'New script'): string {
  return freshName(scripts, base);
}

/** A copy of the script with a new name, cut to length. A name with nothing in it changes nothing. */
export function renameScript(script: Script, name: string): Script {
  const next = cut(name.trim(), LIMITS.name);
  return next && next !== script.name ? { ...script, name: next } : script;
}

/** Orders scripts, or anything else with a name, the way a person reads a list: without regard to case, with 2 before 10. */
export function byName(a: { name: string }, b: { name: string }): number {
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
}

/** A script section of this type, empty unless it is given words. */
export function newSection(typeId = RETYPE_TO, text = ''): ScriptSection {
  return { id: uid('sec_'), typeId, text: cut(text, LIMITS.text) };
}

/** A copy of the script with `section` added at `at`, or at the end. A full script comes back as it was. */
export function addSection(script: Script, section: ScriptSection, at = script.sections.length): Script {
  if (script.sections.length >= LIMITS.sections) return script;
  const sections = script.sections.slice();
  sections.splice(clamp(at, 0, sections.length), 0, section);
  return { ...script, sections };
}

/** A copy of the script with a section's type or words changed. An id that isn't in the script, or a change that leaves the section as it was, changes nothing. */
export function updateSection(script: Script, id: string, patch: Partial<Omit<ScriptSection, 'id'>>): Script {
  const section = script.sections.find((s) => s.id === id);
  if (!section) return script;
  const next = { ...patch };
  if (next.text !== undefined) next.text = cut(next.text, LIMITS.text);
  if (next.typeId !== undefined && !idOf(next.typeId)) delete next.typeId;
  if ((Object.keys(next) as (keyof typeof next)[]).every((k) => section[k] === next[k])) return script;
  return { ...script, sections: script.sections.map((s) => (s.id === id ? { ...s, ...next } : s)) };
}

/** A copy of the script without the section. */
export function removeSection(script: Script, id: string): Script {
  return script.sections.some((s) => s.id === id) ? { ...script, sections: script.sections.filter((s) => s.id !== id) } : script;
}

/** A copy of the script with the section moved to position `to`. */
export function moveSection(script: Script, id: string, to: number): Script {
  const from = script.sections.findIndex((s) => s.id === id);
  const end = clamp(to, 0, script.sections.length - 1);
  if (from < 0 || from === end) return script;
  const sections = script.sections.slice();
  const [section] = sections.splice(from, 1);
  sections.splice(end, 0, section);
  return { ...script, sections };
}

/** All the words in a script, counted section by section. */
export function scriptWords(script: Script): number {
  return script.sections.reduce((sum, s) => sum + countWords(s.text), 0);
}

/**
 * A copy of the show where the stories that read this script read their own words again. As in StreamStudio those words
 * start empty, so a script that was deleted never comes back through a story's old text.
 */
export function unlinkScript(show: Show, scriptId: string): Show {
  if (!show.stories.some((s) => s.scriptId === scriptId)) return show;
  return { ...show, stories: show.stories.map((s) => (s.scriptId === scriptId ? { ...s, scriptId: null, script: '' } : s)) };
}

/** A copy of the show where the stories filmed in this look leave the camera as it is. */
export function unlinkLook(show: Show, lookId: string): Show {
  if (!show.stories.some((s) => s.lookId === lookId)) return show;
  return { ...show, stories: show.stories.map((s) => (s.lookId === lookId ? { ...s, lookId: null } : s)) };
}

/** How many stories, across all the shows, read each script. */
export function scriptUsage(shows: readonly Show[]): Map<string, number> {
  const uses = new Map<string, number>();
  for (const show of shows) {
    for (const story of show.stories) if (story.scriptId) uses.set(story.scriptId, (uses.get(story.scriptId) ?? 0) + 1);
  }
  return uses;
}

/** The type for a script's next section: the first kind of story in the show that the script has no section for yet. */
export function nextSectionType(script: Script, show: Show | null): string {
  const have = new Set(script.sections.map((s) => s.typeId));
  return show?.stories.find((s) => !have.has(s.typeId))?.typeId ?? RETYPE_TO;
}

/** A copy of the show with `story` added at `at`, or at the end. A full show comes back as it was. */
export function addStory(show: Show, story: Story, at = show.stories.length): Show {
  if (show.stories.length >= LIMITS.stories) return show;
  const stories = show.stories.slice();
  stories.splice(clamp(at, 0, stories.length), 0, story);
  return { ...show, stories };
}

/** A copy of the show with the story's fields changed. An id that isn't in the show, or a change that leaves the story as it was, changes nothing. */
export function updateStory(show: Show, id: string, patch: StoryPatch): Show {
  const story = show.stories.find((s) => s.id === id);
  if (!story) return show;
  const next = fit(patch);
  if (next.seconds !== undefined) next.seconds = clampSeconds(next.seconds);
  if ((Object.keys(next) as (keyof StoryPatch)[]).every((k) => story[k] === next[k])) return show;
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

/** Cuts a text to a length without leaving half of an emoji or other surrogate pair at the end. Anything but a text is an empty one. */
export function cut(value: unknown, max: number): string {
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
  if (next.lookId !== undefined) next.lookId = idOf(next.lookId);
  return next;
}

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const finite = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
/** A saved item's id: a text of up to 64 characters, or null. */
export const idOf = (v: unknown): string | null => (typeof v === 'string' && v !== '' && v.length <= 64 ? v : null);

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
    showBug: raw.showBug !== false,
    showLowerThird: raw.showLowerThird !== false,
    showTicker: raw.showTicker === true,
    lookId: idOf(raw.lookId),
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
    sections.push({ id: sectionId, typeId: idOf(item.typeId) ?? RETYPE_TO, text: cut(item.text, LIMITS.text) });
  }
  return { id, name: cut(raw.name, LIMITS.name) || 'Script', touchedAt: finite(raw.touchedAt, 0), sections };
}

/** The custom types read back from storage or a backup. Ones that are bad, repeated or reuse a built-in id are dropped. */
export function sanitizeTypes(raw: unknown): RundownType[] {
  const seen = new Set<string>(BUILTIN_TYPES.map((t) => t.id));
  const types: RundownType[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    if (!isRecord(item)) continue;
    const id = idOf(item.id);
    const name = cut(typeof item.name === 'string' ? item.name.trim() : '', LIMITS.typeName);
    if (!id || !name || seen.has(id) || BUILTIN_TYPES.length + types.length >= LIMITS.types) continue;
    seen.add(id);
    types.push({ id, name, seconds: SECONDS.fallback });
  }
  return types;
}

/** A take's graphics read back from storage. A take with none on record (one made before there were graphics) had none. */
function sanitizeGraphicsCard(raw: unknown): GraphicsCard {
  if (!isRecord(raw)) return NO_GRAPHICS;
  const words = (v: unknown, max: number) => cut(v, max).trim() || null;
  return {
    theme: THEME_IDS.find((id) => id === raw.theme) ?? NO_GRAPHICS.theme,
    bug: words(raw.bug, LIMITS.name),
    lowerThird: raw.lowerThird === true,
    ticker: words(raw.ticker, LIMITS.ticker),
  };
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
      graphics: sanitizeGraphicsCard(card.graphics),
    },
  };
}
