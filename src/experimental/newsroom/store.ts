/**
 * The Newsroom's state, and the saving of it.
 *
 * Shows, scripts and take details are held here in full and written to IndexedDB (db.ts) as they change. Edits to a
 * show are saved a moment after the last one, and straight away when the app is hidden. Every write goes through one
 * queue, so writes land in the order they were made and always carry the latest version of what they save. A take's
 * video is held in memory from the moment it is recorded until it is saved, so a save that fails can be tried again.
 */
import { create } from 'zustand';
import type { TakeResult } from '../../engine/camera/session';
import type { LivePicture } from '../../engine/camera/state';
import { errorMessage } from '../../lib/shared/errors';
import { plural } from '../../lib/shared/format';
import { debounce, uid } from '../../lib/shared/util';
import { toast } from '../../state/editor/store';
import * as storage from './storage/db';
import type { StoryTakes } from './storage/db';
import {
  DEFAULT_GRAPHICS,
  GRAPHICS_LIMITS,
  canAddLook,
  graphicsCardOf,
  graphicsFor,
  newLook,
  removeLook,
  renameLook as renameInLooks,
  sanitizeGraphics,
  sanitizeLooks,
  type GraphicsPrefs,
  type SavedLook,
} from './graphics/graphics';
import {
  LIMITS,
  addSection as addToScript,
  addStory as addToShow,
  canAddType,
  cardOf,
  freshName,
  freshScriptName,
  moveSection as moveInScript,
  moveStory as moveInShow,
  newScript,
  newSection,
  newShow,
  newStory,
  newType,
  removeSection as removeFromScript,
  removeStory as removeFromShow,
  removeType as withoutType,
  renameScript as renameInScript,
  renameShow as renameInShow,
  renameType as renameInTypes,
  retypeSections,
  retypeStories,
  sanitizeTypes,
  unlinkLook,
  unlinkScript,
  updateSection as updateInScript,
  updateStory as updateInShow,
  type RundownType,
  type Script,
  type ScriptSection,
  type Show,
  type StoryCard,
  type StoryPatch,
  type TakeMeta,
} from './model';
import { DEFAULT_PREFS, sanitizePrefs, type PrompterPrefs } from './prompter/prompter';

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
  /** the types made by the presenter, the same in every show. The built-in types are in model.ts */
  types: readonly RundownType[];
  takes: TakeMeta[];
  unsaved: UnsavedTake[];
  prefs: PrompterPrefs;
  /** the style of the graphics, the same for every story */
  graphics: GraphicsPrefs;
  /** the camera setups the presenter saved. They are kept apart from the shows and aren't part of undo */
  looks: readonly SavedLook[];
  showId: string | null;
  storyId: string | null;
  /** the Desk's first-time note has been read */
  seenIntro: boolean;
  /** what undo and redo would change, for the buttons that name it, or null when there is nothing to undo or redo */
  undoLabel: string | null;
  redoLabel: string | null;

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
  /** Adds an empty script to the library, and gives its id, or null when the library is full. */
  createScript(): string | null;
  renameScript(id: string, name: string): void;
  deleteScript(id: string): void;
  /** Adds an empty section to a script, and gives its id, or null when the script is full. */
  addSection(scriptId: string, typeId?: string): string | null;
  updateSection(scriptId: string, id: string, patch: Partial<Omit<ScriptSection, 'id'>>): void;
  removeSection(scriptId: string, id: string): void;
  moveSection(scriptId: string, id: string, to: number): void;
  /** Adds a type, and gives its id, or null when the name is empty or there are as many types as can be kept. */
  addType(name: string): string | null;
  renameType(id: string, name: string): void;
  /** Deletes a type. The stories and script sections that had it become Report. */
  removeType(id: string): void;
  /** Reverses the latest change to the shows, scripts and types, and redo puts it back. */
  undo(): void;
  redo(): void;
  dismissIntro(): void;
  setPrefs(patch: Partial<PrompterPrefs>): void;
  setGraphics(patch: Partial<GraphicsPrefs>): void;
  /** Keeps a camera setup under a name, and gives its id, or null when the name is empty or as many looks as can be kept are saved. */
  saveLook(name: string, picture: LivePicture): string | null;
  renameLook(id: string, name: string): void;
  /** Deletes a look. The stories filmed in it go back to leaving the camera as it is. */
  deleteLook(id: string): void;
  /** A recording is starting for the selected story. */
  beginTake(): void;
  /** The recording that began has ended, and its file is ready. */
  finishTake(result: TakeResult): Promise<void>;
  retryTake(id: string): Promise<void>;
  discardTake(id: string): void;
  /** Makes this take the one its story keeps. */
  setCurrentTake(id: string): Promise<void>;
  /** Marks a take as looked over and ready for the show, or not. */
  setRefined(id: string, refined: boolean): Promise<void>;
  /** Deletes a take and its video. */
  deleteTake(id: string): Promise<void>;
}

let queue: Promise<void> = Promise.resolve();
/** Shows and scripts with changes that are not saved yet. */
const dirty = new Set<string>();
const dirtyScripts = new Set<string>();
/** Required writes whose latest attempt failed, by the document or setting they would update. */
const failedSaves = new Map<string, Error>();
let binding: Binding | null = null;
let loading: Promise<void> | null = null;
let listening = false;
let failing = false;

const saveError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(errorMessage(error, "Couldn't save your changes."));

/** Runs `job` after every job queued before it, whether or not those succeeded. */
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Saves a required change and keeps its failure visible to backup and restore until a later attempt succeeds. */
function enqueueRequired<T>(key: string, job: () => Promise<T>): Promise<T> {
  return enqueue(job).then(
    (result) => {
      failedSaves.delete(key);
      return result;
    },
    (error) => {
      failedSaves.set(key, saveError(error));
      throw error;
    },
  );
}

/** Saves what is waiting in `ids`, as it stands now. It stops at the first failure and keeps that one and the rest waiting. */
async function drain(kind: string, ids: Set<string>, save: (id: string) => Promise<void>): Promise<boolean> {
  for (const id of [...ids]) {
    ids.delete(id);
    try {
      await save(id);
      failedSaves.delete(`${kind}:${id}`);
    } catch (error) {
      ids.add(id);
      failedSaves.set(`${kind}:${id}`, saveError(error));
      if (!failing) toast(`Couldn't save your changes. ${errorMessage(error)}`, 'error');
      failing = true;
      return false;
    }
  }
  return true;
}

function saveDocs(): Promise<void> {
  return enqueue(async () => {
    const now = () => useNewsroom.getState();
    const shows = await drain('document', dirty, async (id) => {
      const show = now().shows.find((s) => s.id === id);
      if (show) await storage.putShow(show);
    });
    const scripts = await drain('document', dirtyScripts, async (id) => {
      const script = now().scripts.find((s) => s.id === id);
      await (script ? storage.putScript(script) : storage.deleteScript(id));
    });
    if (shows && scripts) failing = false;
  });
}

const autosave = debounce(() => void saveDocs(), 500);

/** Remembers a choice, such as the show last open. Losing one is not worth telling anyone. */
function remember(key: string, value: unknown): void {
  enqueue(() => storage.putSetting(key, value)).catch(() => undefined);
}

/** Saves a setting included in the backup, so a failed write cannot be mistaken for settled data. */
function rememberRequired(key: string, value: unknown): Promise<void> {
  return enqueueRequired(`setting:${key}`, () => storage.putSetting(key, value));
}

/** Saves the custom types straight away: they change rarely, and a story that uses one needs it back. */
function saveTypes(types: readonly RundownType[]): void {
  rememberRequired('types', types).catch((error) => toast(`Couldn't save your types. ${errorMessage(error)}`, 'error'));
}

let prefsChanged = false;
const rememberPrefs = debounce(() => {
  if (!prefsChanged) return;
  prefsChanged = false;
  rememberRequired('prefs', useNewsroom.getState().prefs).catch(() => undefined);
}, 400);

let graphicsChanged = false;
const rememberGraphics = debounce(() => {
  if (!graphicsChanged) return;
  graphicsChanged = false;
  rememberRequired('graphics', useNewsroom.getState().graphics).catch(() => undefined);
}, 400);

/** A look is worth telling about when it can't be kept, unlike a choice such as the speed. A rename is saved once the typing pauses. */
let looksChanged = false;
const saveLooks = debounce(() => {
  if (!looksChanged) return;
  looksChanged = false;
  rememberRequired('looks', useNewsroom.getState().looks).catch((error) => toast(`Couldn't save your looks. ${errorMessage(error)}`, 'error'));
}, 400);

/** Starts saving whatever is waiting, and resolves once everything queued so far has been written. */
export function flushSaves(): Promise<void> {
  autosave.flush();
  rememberPrefs.flush();
  rememberGraphics.flush();
  saveLooks.flush();
  return queue;
}

/** Waits for queued saves and rejects when backup or restore would otherwise read unsaved Newsroom state. */
export async function flushSavesChecked(): Promise<void> {
  await flushSaves();
  const failed = failedSaves.values().next();
  if (!failed.done) throw failed.value;
  const state = useNewsroom.getState();
  if (dirty.size || dirtyScripts.size || state.unsaved.length) {
    const take = state.unsaved.find((entry) => entry.error)?.error;
    throw new Error(`The Newsroom still has changes that couldn't be saved.${take ? ` ${take}` : ''}`);
  }
}

/**
 * Has the Newsroom read what is saved again the next time it opens, after something else, such as restoring a backup,
 * has changed what is saved. Takes that are still waiting to be saved stay where they are.
 */
export async function refreshFromStorage(): Promise<void> {
  await loading;
  clearHistory();
  useNewsroom.setState({ status: 'idle', problem: null });
}

/** One change that undo can reverse. It keeps how each document the change touched looked before it. */
interface Step {
  label: string;
  /** changes with the same key that come close together are kept as one step, so typing a script is a single undo */
  key: string | null;
  at: number;
  shows: Map<string, Show>;
  /** a script is null where it didn't exist yet */
  scripts: Map<string, Script | null>;
  /** the custom types, when the step changed them */
  types: readonly RundownType[] | null;
}

/** The documents a change puts in place of the ones that are there. A script that maps to null is deleted. */
interface Change {
  shows?: ReadonlyMap<string, Show>;
  scripts?: ReadonlyMap<string, Script | null>;
  types?: readonly RundownType[] | null;
}

const HISTORY = { steps: 50, mergeMs: 1500 } as const;
let undoSteps: Step[] = [];
let redoSteps: Step[] = [];

function publishHistory(): void {
  useNewsroom.setState({
    undoLabel: undoSteps[undoSteps.length - 1]?.label ?? null,
    redoLabel: redoSteps[redoSteps.length - 1]?.label ?? null,
  });
}

function clearHistory(): void {
  undoSteps = [];
  redoSteps = [];
  publishHistory();
}

/**
 * Puts the changed documents in place and saves them soon. It gives back a step that holds what they replaced, or null
 * when nothing was different. Each document is replaced whole, so a change to one never touches another.
 */
function apply(change: Change, label: string, key: string | null): Step | null {
  const state = useNewsroom.getState();
  const now = Date.now();
  const step: Step = { label, key, at: now, shows: new Map(), scripts: new Map(), types: null };
  const shows = state.shows.map((show) => {
    const next = change.shows?.get(show.id);
    if (!next || next === show) return show;
    step.shows.set(show.id, show);
    dirty.add(show.id);
    return { ...next, touchedAt: now };
  });
  let scripts = state.scripts;
  for (const [id, next] of change.scripts ?? []) {
    const before = scripts.find((s) => s.id === id) ?? null;
    if (next === before) continue;
    step.scripts.set(id, before);
    dirtyScripts.add(id);
    const put = next && { ...next, touchedAt: now };
    scripts = !put ? scripts.filter((s) => s.id !== id) : before ? scripts.map((s) => (s.id === id ? put : s)) : [...scripts, put];
  }
  const types = change.types && change.types !== state.types ? change.types : state.types;
  if (types !== state.types) step.types = state.types;
  if (!step.shows.size && !step.scripts.size && !step.types) return null;
  useNewsroom.setState({ shows, scripts, types });
  if (step.types) saveTypes(types);
  autosave();
  return step;
}

/** Changes documents so that undo can take the change back. Changes made close together under one key are a single step. */
function commit(label: string, key: string | null, change: Change): boolean {
  const step = apply(change, label, key);
  if (!step) return false;
  const top = undoSteps[undoSteps.length - 1];
  if (key && top?.key === key && step.at - top.at < HISTORY.mergeMs) {
    for (const [id, doc] of step.shows) if (!top.shows.has(id)) top.shows.set(id, doc);
    for (const [id, doc] of step.scripts) if (!top.scripts.has(id)) top.scripts.set(id, doc);
    top.types ??= step.types;
    top.at = step.at;
  } else {
    undoSteps.push(step);
    if (undoSteps.length > HISTORY.steps) undoSteps.shift();
  }
  redoSteps = [];
  publishHistory();
  return true;
}

/** Takes the latest step off one stack, puts its documents back, and puts what they replaced on the other stack. */
function rewind(from: Step[], to: Step[]): void {
  const step = from.pop();
  if (!step) return;
  const inverse = apply({ shows: step.shows, scripts: step.scripts, types: step.types }, step.label, null);
  if (inverse) to.push(inverse);
  // a story that came back or went away may have changed which one is open
  const state = useNewsroom.getState();
  const show = activeShow(state);
  if (show && !show.stories.some((s) => s.id === state.storyId)) {
    const storyId = show.stories[0]?.id ?? null;
    useNewsroom.setState({ storyId });
    remember('storyId', storyId);
  }
  publishHistory();
}

const EDIT_LABELS: Partial<Record<string, string>> = {
  script: 'Edit script',
  slug: 'Rename story',
  seconds: 'Change planned time',
  headline: 'Edit headline',
  presenter: 'Edit presenter',
  role: 'Edit role',
  location: 'Edit location',
  showBug: 'Change graphics',
  showLowerThird: 'Change graphics',
  showTicker: 'Change graphics',
  lookId: 'Change look',
};

/** What to call a change to a story, and the key that lets a run of such changes become one step. */
function describeEdit(id: string, patch: StoryPatch): { label: string; key: string | null } {
  const fields = Object.keys(patch);
  if (fields.includes('scriptId')) return { label: 'Change script', key: null };
  if (fields.length !== 1) return { label: 'Edit story', key: null };
  const [field] = fields;
  if (field === 'typeId') return { label: 'Change type', key: null };
  return { label: EDIT_LABELS[field] ?? 'Edit story', key: `story:${id}:${field}` };
}

/** A map of one show, for a change that touches only it. */
const onlyShow = (show: Show): Map<string, Show> => new Map([[show.id, show]]);

export const activeShow = (s: Pick<NewsroomState, 'shows' | 'showId'>): Show | null => s.shows.find((x) => x.id === s.showId) ?? null;

export const activeStory = (s: Pick<NewsroomState, 'shows' | 'showId' | 'storyId'>) =>
  activeShow(s)?.stories.find((x) => x.id === s.storyId) ?? null;

/** The story a recording would be for, with the graphics it would be filmed with. */
function bindingFor(state: NewsroomState): Binding | null {
  const show = activeShow(state);
  const story = activeStory(state);
  if (!show || !story) return null;
  return { showId: show.id, storyId: story.id, card: cardOf(story, graphicsCardOf(graphicsFor(story, state.graphics, show))) };
}

const replaceTakes = (all: readonly TakeMeta[], saved: StoryTakes): TakeMeta[] => [...all.filter((t) => t.storyId !== saved.storyId), ...saved.takes];

function whyNotSaved(error: unknown): string {
  return error instanceof Error && error.name === 'QuotaExceededError' ? 'There is not enough storage left.' : errorMessage(error);
}

/** Runs a change to one take in storage, then brings the take list up to date with what it left. */
function changeTake(id: string, job: () => Promise<StoryTakes | null>, failure: string): Promise<void> {
  return enqueue(job).then(
    (saved) => {
      // a take that is gone from storage is gone from the list too
      useNewsroom.setState((s) => ({ takes: saved ? replaceTakes(s.takes, saved) : s.takes.filter((t) => t.id !== id) }));
    },
    (error) => {
      toast(`${failure} ${whyNotSaved(error)}`, 'error');
    },
  );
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
  types: [],
  takes: [],
  unsaved: [],
  prefs: DEFAULT_PREFS,
  graphics: DEFAULT_GRAPHICS,
  looks: [],
  showId: null,
  storyId: null,
  seenIntro: false,
  undoLabel: null,
  redoLabel: null,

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
          types: sanitizeTypes(data.settings.get('types')),
          takes: data.takes,
          prefs: sanitizePrefs(data.settings.get('prefs')),
          graphics: sanitizeGraphics(data.settings.get('graphics')),
          looks: sanitizeLooks(data.settings.get('looks')),
          showId: show.id,
          storyId: story?.id ?? null,
          seenIntro: data.settings.get('seenIntro') === true,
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
    // undo is for the show that is open, so it starts over when another one is
    if (id !== get().showId) clearHistory();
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
    const show = get().shows.find((s) => s.id === id);
    if (show) commit('Rename show', `show:${id}:name`, { shows: onlyShow(renameInShow(show, name)) });
  },

  deleteShow(id) {
    if (!get().shows.some((s) => s.id === id)) return;
    // a step that points at the deleted show would bring it back
    clearHistory();
    dirty.delete(id);
    const rest = get().shows.filter((s) => s.id !== id);
    const fresh = rest.length ? null : newShow();
    set((s) => ({
      shows: fresh ? [fresh] : rest,
      takes: s.takes.filter((t) => t.showId !== id),
      unsaved: s.unsaved.filter((u) => u.meta.showId !== id),
    }));
    enqueueRequired(`document:${id}`, () => storage.deleteShowData(id)).catch((error) =>
      toast(`Couldn't delete the show. ${errorMessage(error)}`, 'error'),
    );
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
    const story = newStory(typeId, {}, get().types);
    if (!commit('Add story', null, { shows: onlyShow(addToShow(show, story, at)) })) {
      toast(`A show can hold up to ${LIMITS.stories} stories.`);
      return null;
    }
    return story.id;
  },

  updateStory(id, patch) {
    const show = activeShow(get());
    if (!show) return;
    const { label, key } = describeEdit(id, patch);
    commit(label, key, { shows: onlyShow(updateInShow(show, id, patch)) });
  },

  removeStory(id) {
    const show = activeShow(get());
    const at = show?.stories.findIndex((s) => s.id === id) ?? -1;
    if (!show || at < 0) return;
    const rest = removeFromShow(show, id);
    if (!commit('Delete story', null, { shows: onlyShow(rest) })) return;
    // the deletion writes the whole show with the story gone, so nothing is left to autosave for it
    dirty.delete(show.id);
    set((s) => ({
      takes: s.takes.filter((t) => t.storyId !== id),
      unsaved: s.unsaved.filter((u) => u.meta.storyId !== id),
      storyId: s.storyId === id ? (rest.stories[at] ?? rest.stories[at - 1])?.id ?? null : s.storyId,
    }));
    remember('storyId', get().storyId);
    enqueueRequired(`document:${show.id}`, async () => {
      const latest = get().shows.find((s) => s.id === show.id);
      if (latest) await storage.deleteStory(latest, id);
    }).catch((error) => toast(`Couldn't delete the story. ${errorMessage(error)}`, 'error'));
  },

  moveStory(id, to) {
    const show = activeShow(get());
    if (show) commit('Move story', null, { shows: onlyShow(moveInShow(show, id, to)) });
  },

  createScript() {
    if (get().scripts.length >= LIMITS.scripts) {
      toast(`The library can hold up to ${LIMITS.scripts} scripts. Delete one to make another.`);
      return null;
    }
    const script = newScript(freshScriptName(get().scripts));
    commit('New script', null, { scripts: new Map([[script.id, script]]) });
    return script.id;
  },

  renameScript(id, name) {
    const script = get().scripts.find((s) => s.id === id);
    if (script) commit('Rename script', `script:${id}:name`, { scripts: new Map([[id, renameInScript(script, name)]]) });
  },

  deleteScript(id) {
    if (!get().scripts.some((s) => s.id === id)) return;
    // stories that read the script go back to their own words, which start empty as they do in StreamStudio
    const shows = new Map<string, Show>();
    for (const show of get().shows) {
      const next = unlinkScript(show, id);
      if (next !== show) shows.set(show.id, next);
    }
    commit('Delete script', null, { scripts: new Map([[id, null]]), shows });
  },

  addSection(scriptId, typeId) {
    const script = get().scripts.find((s) => s.id === scriptId);
    if (!script) return null;
    if (script.sections.length >= LIMITS.sections) {
      toast(`A script can hold up to ${LIMITS.sections} sections.`);
      return null;
    }
    const section = newSection(typeId);
    commit('Add section', null, { scripts: new Map([[scriptId, addToScript(script, section)]]) });
    return section.id;
  },

  updateSection(scriptId, id, patch) {
    const script = get().scripts.find((s) => s.id === scriptId);
    if (!script) return;
    const words = Object.keys(patch).length === 1 && 'text' in patch;
    commit(words ? 'Edit script' : 'Change section type', words ? `section:${id}:text` : null, {
      scripts: new Map([[scriptId, updateInScript(script, id, patch)]]),
    });
  },

  removeSection(scriptId, id) {
    const script = get().scripts.find((s) => s.id === scriptId);
    if (script) commit('Delete section', null, { scripts: new Map([[scriptId, removeFromScript(script, id)]]) });
  },

  moveSection(scriptId, id, to) {
    const script = get().scripts.find((s) => s.id === scriptId);
    if (script) commit('Move section', null, { scripts: new Map([[scriptId, moveInScript(script, id, to)]]) });
  },

  addType(name) {
    const types = get().types;
    if (!canAddType(types)) {
      toast(`You can have up to ${LIMITS.types} types, counting the ones that come built in.`);
      return null;
    }
    const type = newType(name);
    if (!type) return null;
    commit('Add type', null, { types: [...types, type] });
    return type.id;
  },

  renameType(id, name) {
    commit('Rename type', `type:${id}:name`, { types: renameInTypes(get().types, id, name) });
  },

  removeType(id) {
    const types = get().types;
    if (!types.some((t) => t.id === id)) return;
    // what had the type becomes Report, since a story or a section always has a type
    const shows = new Map<string, Show>();
    for (const show of get().shows) {
      const next = retypeStories(show, id);
      if (next !== show) shows.set(show.id, next);
    }
    const scripts = new Map<string, Script>();
    for (const script of get().scripts) {
      const next = retypeSections(script, id);
      if (next !== script) scripts.set(script.id, next);
    }
    commit('Delete type', null, { types: withoutType(types, id), shows, scripts });
  },

  undo() {
    rewind(undoSteps, redoSteps);
  },

  redo() {
    rewind(redoSteps, undoSteps);
  },

  dismissIntro() {
    set({ seenIntro: true });
    remember('seenIntro', true);
  },

  setPrefs(patch) {
    set((s) => ({ prefs: sanitizePrefs({ ...s.prefs, ...patch }) }));
    prefsChanged = true;
    rememberPrefs();
  },

  setGraphics(patch) {
    set((s) => ({ graphics: sanitizeGraphics({ ...s.graphics, ...patch }) }));
    graphicsChanged = true;
    rememberGraphics();
  },

  saveLook(name, picture) {
    const looks = get().looks;
    if (!canAddLook(looks)) {
      toast(`You can keep up to ${GRAPHICS_LIMITS.looks} looks. Delete one to save another.`);
      return null;
    }
    const made = newLook(name, picture);
    if (!made) return null;
    const look = { ...made, name: freshName(looks, made.name) };
    set({ looks: [...looks, look] });
    looksChanged = true;
    saveLooks();
    return look.id;
  },

  renameLook(id, name) {
    const looks = renameInLooks(get().looks, id, name);
    if (looks === get().looks) return;
    set({ looks });
    looksChanged = true;
    saveLooks();
  },

  deleteLook(id) {
    const looks = removeLook(get().looks, id);
    if (looks === get().looks) return;
    set({ looks });
    looksChanged = true;
    saveLooks();
    // the stories filmed in it leave the camera as it is. A look isn't part of undo, so neither is this
    const shows = new Map<string, Show>();
    for (const show of get().shows) {
      const next = unlinkLook(show, id);
      if (next !== show) shows.set(show.id, next);
    }
    if (shows.size) apply({ shows }, 'Delete look', null);
  },

  beginTake() {
    binding = bindingFor(get());
  },

  async finishTake({ file, seconds, speed }) {
    const bound = binding ?? bindingFor(get());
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

  setCurrentTake(id) {
    return changeTake(id, () => storage.setCurrentTake(id), "Couldn't change which take is kept.");
  },

  setRefined(id, refined) {
    return changeTake(id, () => storage.setRefined(id, refined), "Couldn't change the take.");
  },

  deleteTake(id) {
    return changeTake(id, () => storage.deleteTake(id), "Couldn't delete the take.");
  },
}));
