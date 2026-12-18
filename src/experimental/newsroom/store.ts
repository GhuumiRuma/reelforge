/**
 * The Newsroom's state, and the saving of it.
 *
 * Shows, scripts and take details are held here in full and written to IndexedDB (db.ts) as they change. Edits to a
 * show are saved a moment after the last one, and straight away when the app is hidden. Every write goes through one
 * queue, so writes land in the order they were made and always carry the latest version of what they save. A take's
 * video is held in memory from the moment it is recorded until it is saved, so a save that fails can be tried again.
 */
import { create } from 'zustand';
import type { TakeResult } from '../../engine/live/session';
import { errorMessage } from '../../lib/errors';
import { plural } from '../../lib/format';
import { debounce, uid } from '../../lib/util';
import { toast } from '../../state/store';
import * as storage from './db';
import type { StoryTakes } from './db';
import {
  LIMITS,
  addStory as addToShow,
  cardOf,
  moveStory as moveInShow,
  newShow,
  newStory,
  removeStory as removeFromShow,
  renameShow as renameInShow,
  updateStory as updateInShow,
  type Script,
  type Show,
  type StoryCard,
  type StoryPatch,
  type TakeMeta,
} from './model';
import { DEFAULT_PREFS, sanitizePrefs, type PrompterPrefs } from './prompter';

/** A take whose video is held in memory until it has been saved. */
export interface UnsavedTake {
  meta: TakeMeta;
  file: File;
  saving: boolean;
  /** why the last save failed */
  error: string | null;
}

/** The story a recording is for, fixed when the recording starts. */
interface Binding {
  showId: string;
  storyId: string;
  card: StoryCard;
}

export interface NewsroomState {
  status: 'idle' | 'loading' | 'ready' | 'failed';
  /** why loading failed, or what a load that went through had to leave out */
  problem: string | null;
  shows: Show[];
  scripts: Script[];
  takes: TakeMeta[];
  unsaved: UnsavedTake[];
  prefs: PrompterPrefs;
  showId: string | null;
  storyId: string | null;

  load(): Promise<void>;
  selectShow(id: string): void;
  createShow(name?: string): string | null;
  renameShow(id: string, name: string): void;
  deleteShow(id: string): void;
  selectStory(id: string): void;
  addStory(typeId?: string, at?: number): string | null;
  updateStory(id: string, patch: StoryPatch): void;
  removeStory(id: string): void;
  moveStory(id: string, to: number): void;
  setPrefs(patch: Partial<PrompterPrefs>): void;
  /** A recording is starting for the selected story. */
  beginTake(): void;
  /** The recording that began has ended, and its file is ready. */
  finishTake(result: TakeResult): Promise<void>;
  retryTake(id: string): Promise<void>;
  discardTake(id: string): void;
}

let queue: Promise<void> = Promise.resolve();
/** Shows with changes that are not saved yet. */
const dirty = new Set<string>();
let binding: Binding | null = null;
let loading: Promise<void> | null = null;
let listening = false;
let failing = false;

/** Runs `job` after every job queued before it, whether or not those succeeded. */
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function saveShows(): Promise<void> {
  return enqueue(async () => {
    for (const id of [...dirty]) {
      const show = useNewsroom.getState().shows.find((s) => s.id === id);
      dirty.delete(id);
      if (!show) continue;
      try {
        await storage.putShow(show);
        failing = false;
      } catch (error) {
        dirty.add(id);
        if (!failing) toast(`Couldn't save your changes. ${errorMessage(error)}`, 'error');
        failing = true;
        return;
      }
    }
  });
}

const autosave = debounce(() => void saveShows(), 500);

/** Remembers a choice, such as the show last open. Losing one is not worth telling anyone. */
function remember(key: string, value: unknown): void {
  enqueue(() => storage.putSetting(key, value)).catch(() => undefined);
}

let prefsChanged = false;
const rememberPrefs = debounce(() => {
  if (!prefsChanged) return;
  prefsChanged = false;
  remember('prefs', useNewsroom.getState().prefs);
}, 400);

/** Starts saving whatever is waiting, and resolves once everything queued so far has been written. */
export function flushSaves(): Promise<void> {
  autosave.flush();
  rememberPrefs.flush();
  return queue;
}

/** Changes one show, and saves it soon. It does nothing if the change comes back the same. */
function edit(showId: string, change: (show: Show) => Show): boolean {
  const before = useNewsroom.getState().shows.find((s) => s.id === showId);
  if (!before) return false;
  const after = change(before);
  if (after === before) return false;
  useNewsroom.setState((s) => ({ shows: s.shows.map((x) => (x.id === showId ? { ...after, touchedAt: Date.now() } : x)) }));
  dirty.add(showId);
  autosave();
  return true;
}

export const activeShow = (s: Pick<NewsroomState, 'shows' | 'showId'>): Show | null => s.shows.find((x) => x.id === s.showId) ?? null;

export const activeStory = (s: Pick<NewsroomState, 'shows' | 'showId' | 'storyId'>) =>
  activeShow(s)?.stories.find((x) => x.id === s.storyId) ?? null;

const replaceTakes = (all: readonly TakeMeta[], saved: StoryTakes): TakeMeta[] => [...all.filter((t) => t.storyId !== saved.storyId), ...saved.takes];

function whyNotSaved(error: unknown): string {
  return error instanceof Error && error.name === 'QuotaExceededError' ? 'There is not enough storage left.' : errorMessage(error);
}

/** Saves a take that is held in memory, and drops it from memory once it is safe. */
function persist(entry: UnsavedTake): Promise<void> {
  const id = entry.meta.id;
  return enqueue(async () => {
    try {
      const saved = await storage.saveTake(entry.meta, entry.file);
      useNewsroom.setState((s) =>
        // a take whose story or show was deleted while it saved is cleaned up by that deletion, which runs after this
        s.unsaved.some((u) => u.meta.id === id)
          ? { unsaved: s.unsaved.filter((u) => u.meta.id !== id), takes: replaceTakes(s.takes, saved) }
          : s,
      );
    } catch (error) {
      const message = whyNotSaved(error);
      useNewsroom.setState((s) => ({ unsaved: s.unsaved.map((u) => (u.meta.id === id ? { ...u, saving: false, error: message } : u)) }));
      toast(`Couldn't save your take. ${message}`, 'error');
    }
  });
}

/** Saves changes when the app is hidden, which may be the last chance. */
function listen(): void {
  if (listening || typeof document === 'undefined') return;
  listening = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushSaves();
  });
  window.addEventListener('pagehide', () => void flushSaves());
}

export const useNewsroom = create<NewsroomState>()((set, get) => ({
  status: 'idle',
  problem: null,
  shows: [],
  scripts: [],
  takes: [],
  unsaved: [],
  prefs: DEFAULT_PREFS,
  showId: null,
  storyId: null,

  load() {
    if (loading) return loading;
    if (get().status === 'ready') return Promise.resolve();
    set({ status: 'loading', problem: null });
    loading = (async () => {
      try {
        const data = await storage.loadAll();
        const shows = data.shows.sort((a, b) => b.touchedAt - a.touchedAt);
        if (!shows.length) {
          const first = newShow();
          await storage.putShow(first);
          shows.push(first);
        }
        const show = shows.find((s) => s.id === data.settings.get('showId')) ?? shows[0];
        const story = show.stories.find((s) => s.id === data.settings.get('storyId')) ?? show.stories[0];
        set({
          status: 'ready',
          problem: data.skipped ? `${plural(data.skipped, 'saved item')} couldn't be read and ${data.skipped === 1 ? 'was' : 'were'} left alone.` : null,
          shows,
          scripts: data.scripts,
          takes: data.takes,
          prefs: sanitizePrefs(data.settings.get('prefs')),
          showId: show.id,
          storyId: story?.id ?? null,
        });
        listen();
      } catch (error) {
        set({ status: 'failed', problem: errorMessage(error, "Couldn't open the Newsroom.") });
      } finally {
        loading = null;
      }
    })();
    return loading;
  },

  selectShow(id) {
    const show = get().shows.find((s) => s.id === id);
    if (!show) return;
    const storyId = show.stories[0]?.id ?? null;
    set({ showId: id, storyId });
    remember('showId', id);
    remember('storyId', storyId);
  },

  createShow(name = 'New show') {
    if (get().shows.length >= LIMITS.shows) {
      toast(`You can keep up to ${LIMITS.shows} shows. Delete one to make another.`);
      return null;
    }
    const show = newShow(name, Date.now(), false);
    set((s) => ({ shows: [show, ...s.shows] }));
    dirty.add(show.id);
    autosave();
    get().selectShow(show.id);
    return show.id;
  },

  renameShow(id, name) {
    edit(id, (show) => renameInShow(show, name));
  },

  deleteShow(id) {
    if (!get().shows.some((s) => s.id === id)) return;
    dirty.delete(id);
    const rest = get().shows.filter((s) => s.id !== id);
    const fresh = rest.length ? null : newShow();
    set((s) => ({
      shows: fresh ? [fresh] : rest,
      takes: s.takes.filter((t) => t.showId !== id),
      unsaved: s.unsaved.filter((u) => u.meta.showId !== id),
    }));
    enqueue(() => storage.deleteShowData(id)).catch((error) => toast(`Couldn't delete the show. ${errorMessage(error)}`, 'error'));
    if (fresh) {
      dirty.add(fresh.id);
      autosave();
    }
    if (get().showId === id) get().selectShow((fresh ?? rest[0]).id);
  },

  selectStory(id) {
    if (!activeShow(get())?.stories.some((s) => s.id === id)) return;
    set({ storyId: id });
    remember('storyId', id);
  },

  addStory(typeId, at) {
    const show = activeShow(get());
    if (!show) return null;
    const story = newStory(typeId);
    if (!edit(show.id, (s) => addToShow(s, story, at))) {
      toast(`A show can hold up to ${LIMITS.stories} stories.`);
      return null;
    }
    return story.id;
  },

  updateStory(id, patch) {
    const show = activeShow(get());
    if (show) edit(show.id, (s) => updateInShow(s, id, patch));
  },

  removeStory(id) {
    const show = activeShow(get());
    const at = show?.stories.findIndex((s) => s.id === id) ?? -1;
    if (!show || at < 0) return;
    const rest = removeFromShow(show, id);
    // the deletion writes the whole show with the story gone, so nothing is left to autosave for it
    dirty.delete(show.id);
    set((s) => ({
      shows: s.shows.map((x) => (x.id === show.id ? { ...rest, touchedAt: Date.now() } : x)),
      takes: s.takes.filter((t) => t.storyId !== id),
      unsaved: s.unsaved.filter((u) => u.meta.storyId !== id),
      storyId: s.storyId === id ? (rest.stories[at] ?? rest.stories[at - 1])?.id ?? null : s.storyId,
    }));
    remember('storyId', get().storyId);
    enqueue(async () => {
      const latest = get().shows.find((s) => s.id === show.id);
      if (latest) await storage.deleteStory(latest, id);
    }).catch((error) => toast(`Couldn't delete the story. ${errorMessage(error)}`, 'error'));
  },

  moveStory(id, to) {
    const show = activeShow(get());
    if (show) edit(show.id, (s) => moveInShow(s, id, to));
  },

  setPrefs(patch) {
    set((s) => ({ prefs: sanitizePrefs({ ...s.prefs, ...patch }) }));
    prefsChanged = true;
    rememberPrefs();
  },

  beginTake() {
    const state = get();
    const show = activeShow(state);
    const story = activeStory(state);
    binding = show && story ? { showId: show.id, storyId: story.id, card: cardOf(story) } : null;
  },

  async finishTake({ file, seconds, speed }) {
    const state = get();
    const show = activeShow(state);
    const story = activeStory(state);
    const bound = binding ?? (show && story ? { showId: show.id, storyId: story.id, card: cardOf(story) } : null);
    binding = null;
    if (!bound) {
      toast("This take couldn't be matched to a story, so it wasn't kept.", 'error');
      return;
    }
    const meta: TakeMeta = {
      id: uid('tk_'),
      showId: bound.showId,
      storyId: bound.storyId,
      createdAt: Date.now(),
      seconds,
      speed,
      bytes: file.size,
      mime: file.type,
      name: file.name,
      current: true,
      refined: false,
      card: bound.card,
    };
    const entry: UnsavedTake = { meta, file, saving: true, error: null };
    set((s) => ({ unsaved: [...s.unsaved, entry] }));
    await persist(entry);
  },

  retryTake(id) {
    const entry = get().unsaved.find((u) => u.meta.id === id && !u.saving);
    if (!entry) return Promise.resolve();
    const next: UnsavedTake = { ...entry, saving: true, error: null };
    set((s) => ({ unsaved: s.unsaved.map((u) => (u.meta.id === id ? next : u)) }));
    return persist(next);
  },

  discardTake(id) {
    set((s) => ({ unsaved: s.unsaved.filter((u) => u.meta.id !== id || u.saving) }));
  },
}));
