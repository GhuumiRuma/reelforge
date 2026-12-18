import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initialLiveState, pictureOf } from '../../engine/camera/state';
import type { CameraKitState } from '../../ui/camera/kit';
import { DEFAULT_GRAPHICS, GRAPHICS_LIMITS, type SavedLook } from './graphics/graphics';
import { cardOf, newScript, newShow, updateStory, type Script, type Show, type TakeMeta } from './model';
import { DEFAULT_PREFS } from './prompter/prompter';
import type { NewsroomState, UnsavedTake } from './store';

// zustand gives a server render the store's first state, so a test of what the screen shows stands in for the store
// with plain state that it sets. The selectors the screens share (activeShow, activeStory) stay the real ones.
const fake = vi.hoisted(() => ({ state: {} as NewsroomState }));
vi.mock('./store', async (importOriginal) => {
  const real = await importOriginal<typeof import('./store')>();
  const useNewsroom = Object.assign(<T,>(select: (s: NewsroomState) => T) => select(fake.state), { getState: () => fake.state });
  return { ...real, useNewsroom };
});

const { Desk } = await import('./Desk');
const { GraphicsSheet } = await import('./graphics/GraphicsSheet');
const { NewsroomScreen } = await import('./NewsroomScreen');
const { PrompterDock } = await import('./prompter/PrompterDock');
const { PrompterSheet } = await import('./prompter/PrompterSheet');
const { ReviewSheet } = await import('./recording/ReviewSheet');
const { ScriptsSheet } = await import('./scripts/ScriptsSheet');
const { SegmentStrip } = await import('./recording/SegmentStrip');
const { StorySheet } = await import('./scripts/StorySheet');
const { TypesSheet } = await import('./scripts/TypesSheet');

const NOW = 1_700_000_000_000;
const SCRIPT = 'Good evening. Tonight we begin.';

const idle: CameraKitState = { recording: null, counting: false };
const counting: CameraKitState = { recording: null, counting: true };
const recording: CameraKitState = { recording: { startedAt: 0, speed: 1 }, counting: false };

/** A script of two sections: one for a top story and one for the weather. Its top story section has 3 words. */
const PACK: Script = {
  ...newScript('Evening pack', NOW),
  sections: [
    { id: 'sec_top', typeId: 'top-story', text: 'Lead with this.' },
    { id: 'sec_wet', typeId: 'weather', text: 'Then the weather, if it is dry.' },
  ],
};

/** The state of an open Newsroom: a show of five stories, the second chosen and reading SCRIPT. */
function open(over: Partial<NewsroomState> = {}, script = SCRIPT): Show {
  const base = newShow('Evening news', NOW);
  const show = updateStory(base, base.stories[1].id, { script });
  fake.state = {
    status: 'ready',
    problem: null,
    shows: [show],
    scripts: [],
    types: [],
    takes: [],
    unsaved: [],
    prefs: DEFAULT_PREFS,
    graphics: DEFAULT_GRAPHICS,
    looks: [],
    showId: show.id,
    storyId: show.stories[1].id,
    seenIntro: true,
    undoLabel: null,
    redoLabel: null,
    ...over,
  } as NewsroomState;
  return show;
}

/** The open show's chosen story, now reading `scriptId` from the library, which holds `scripts`. */
function readFrom(scriptId: string | null, scripts: Script[] = [PACK]): Show {
  const show = open();
  const linked = updateStory(show, show.stories[1].id, { scriptId });
  fake.state = { ...fake.state, scripts, shows: [linked] };
  return linked;
}

function takeOf(show: Show, at: number, over: Partial<TakeMeta> = {}): TakeMeta {
  const story = show.stories[at];
  return {
    id: `tk_${at}`,
    showId: show.id,
    storyId: story.id,
    createdAt: NOW,
    seconds: 42,
    speed: 1,
    bytes: 1000,
    mime: 'video/webm',
    name: 'Take.webm',
    current: true,
    refined: false,
    card: cardOf(story),
    ...over,
  };
}

const unsaved = (show: Show, error: string | null): UnsavedTake => ({ meta: takeOf(show, 1), file: new File(['x'], 'Take.webm'), saving: error === null, error });

const look = (name: string): SavedLook => ({ id: `lk_${name.toLowerCase().replace(/\W+/g, '_')}`, name, picture: pictureOf(initialLiveState()) });

beforeEach(() => open());

describe('the teleprompter', () => {
  it('shows the words of the chosen story with the controls a presenter sets before they begin', () => {
    const html = renderToStaticMarkup(<PrompterDock {...idle} />);
    expect(html).toContain('aria-label="Teleprompter"');
    expect(html).toContain(SCRIPT);
    for (const name of ['Play the script', 'Back to the start', 'Slower', 'Faster', 'Teleprompter settings']) expect(html).toContain(`aria-label="${name}"`);
    expect(html).toContain('<b class="tnum">150</b>');
    expect(html).toContain('--nr-size:30px');
    for (const flag of ['data-empty', 'data-mirror', 'data-live']) expect(html).not.toContain(flag);
  });

  it('keeps to the speed and play controls while it counts down and records, so a setting can’t change mid take', () => {
    for (const state of [counting, recording]) {
      const html = renderToStaticMarkup(<PrompterDock {...state} />);
      expect(html).toContain('aria-label="Speed"');
      expect(html).toContain('aria-label="Play the script"');
      expect(html).not.toContain('Back to the start');
      expect(html).not.toContain('Teleprompter settings');
    }
    expect(renderToStaticMarkup(<PrompterDock {...recording} />)).toContain('data-live="true"');
    expect(renderToStaticMarkup(<PrompterDock {...counting} />)).not.toContain('data-live');
  });

  it('marks where to read only while the presenter wants the reading line', () => {
    expect(renderToStaticMarkup(<PrompterDock {...idle} />)).toContain('class="nr-band"');
    open({ prefs: { ...DEFAULT_PREFS, band: false } });
    expect(renderToStaticMarkup(<PrompterDock {...idle} />)).not.toContain('nr-band');
  });

  it('flips the text only when the presenter asks for it', () => {
    open({ prefs: { ...DEFAULT_PREFS, mirror: true } });
    expect(renderToStaticMarkup(<PrompterDock {...idle} />)).toContain('data-mirror="true"');
  });

  it('says so when there is nothing to read, and offers no controls for it', () => {
    open({}, '  \n ');
    const html = renderToStaticMarkup(<PrompterDock {...idle} />);
    expect(html).toContain('data-empty="true"');
    expect(html).toContain('No script yet');
    expect(html).not.toContain('aria-label="Speed"');
    expect(html).not.toContain('aria-label="Script"');
  });

  it('reads a linked script in place of the story’s own words', () => {
    const script: Script = { ...newScript('Pack', NOW), sections: [{ id: 'sec_1', typeId: 'top-story', text: 'From the library.' }] };
    const base = open();
    const story = base.stories[1];
    fake.state = { ...fake.state, scripts: [script], shows: [updateStory(base, story.id, { scriptId: script.id })] };
    const html = renderToStaticMarkup(<PrompterDock {...idle} />);
    expect(html).toContain('From the library.');
    expect(html).not.toContain(SCRIPT);
  });
});

describe('the story strip', () => {
  it('lists the stories between takes, marks the chosen one, and says where each stands', () => {
    const show = open();
    fake.state = { ...fake.state, takes: [takeOf(show, 0), takeOf(show, 2, { refined: true })] };
    const html = renderToStaticMarkup(<SegmentStrip {...idle} />);
    expect(html.match(/class="nr-seg"/g)).toHaveLength(5);
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    expect(html).toMatch(/class="nr-seg" aria-current="true" aria-label="Story 2, Top story, Draft"/);
    expect(html).toContain('aria-label="Story 1, Welcome, Edit"');
    expect(html).toContain('aria-label="Story 3, Report, Ready"');
    expect(html).toContain('aria-label="Edit script"');
  });

  it('shrinks to the story being recorded, so no other can be picked under a take', () => {
    for (const state of [counting, recording]) {
      const html = renderToStaticMarkup(<SegmentStrip {...state} />);
      expect(html).toContain('Story 2 of 5');
      expect(html).toContain('Top story');
      expect(html).not.toContain('nr-seg');
      expect(html).not.toContain('Edit script');
    }
  });

  it('has no story to edit when none is chosen', () => {
    open({ storyId: null });
    expect(renderToStaticMarkup(<SegmentStrip {...idle} />)).not.toContain('Edit script');
    expect(renderToStaticMarkup(<SegmentStrip {...recording} />)).toContain('No story chosen');
  });

  it('offers to review the takes of the chosen story only once it has some, and not during a take', () => {
    const show = open();
    const review = 'aria-label="Review takes"';
    expect(renderToStaticMarkup(<SegmentStrip {...idle} />)).not.toContain(review);
    fake.state = { ...fake.state, takes: [takeOf(show, 0)] };
    expect(renderToStaticMarkup(<SegmentStrip {...idle} />)).not.toContain(review);
    fake.state = { ...fake.state, takes: [takeOf(show, 1)] };
    expect(renderToStaticMarkup(<SegmentStrip {...idle} />)).toContain(review);
    expect(renderToStaticMarkup(<SegmentStrip {...recording} />)).not.toContain(review);
  });

  it('opens the graphics and looks between takes, even with no story chosen, and not during one', () => {
    const graphics = 'aria-label="Graphics and looks"';
    expect(renderToStaticMarkup(<SegmentStrip {...idle} />)).toContain(graphics);
    for (const state of [counting, recording]) expect(renderToStaticMarkup(<SegmentStrip {...state} />)).not.toContain(graphics);
    open({ storyId: null });
    expect(renderToStaticMarkup(<SegmentStrip {...idle} />)).toContain(graphics);
  });

  it('tells of a take that wasn’t saved between takes, and not during one', () => {
    const show = open();
    fake.state = { ...fake.state, unsaved: [unsaved(show, 'The phone is full.')] };
    const html = renderToStaticMarkup(<SegmentStrip {...idle} />);
    expect(html).toContain('A take of Top story wasn’t saved. The phone is full.');
    expect(html).toContain('Try again');
    expect(html).toContain('Discard');
    expect(renderToStaticMarkup(<SegmentStrip {...recording} />)).not.toContain('wasn’t saved');
  });
});

describe('the desk', () => {
  const desk = () => renderToStaticMarkup(<Desk onRecord={() => undefined} />);

  it('lists the rundown and offers to record the chosen story', () => {
    const html = desk();
    expect(html).toContain('Evening news');
    expect(html).toContain('5 stories · planned 03:00 · 0 of 5 recorded');
    expect(html).toContain('Record Top story</span>');
    expect(html.match(/<li class="nr-story"/g)).toHaveLength(5);
    expect(html.match(/data-active="true"/g)).toHaveLength(1);
    for (const slug of ['Welcome', 'Top story', 'Report', 'Weather', 'Sign off']) expect(html).toContain(`aria-label="Record ${slug}"`);
    expect(html).toContain('Add story');
  });

  it('offers the show to the editor only once something is recorded, and says where each story stands', () => {
    expect(desk()).not.toContain('Open show in editor');
    const show = open();
    fake.state = { ...fake.state, takes: [takeOf(show, 0), takeOf(show, 2, { refined: true, seconds: 61 })] };
    const html = desk();
    expect(html).toContain('2 of 5 recorded');
    expect(html).toContain('Open show in editor');
    expect(html).toContain('took 00:42');
    expect(html).toContain('took 01:01');
    expect(html.match(/data-status="draft"/g)).toHaveLength(3);
    expect(html.match(/data-status="edit"/g)).toHaveLength(1);
    expect(html.match(/data-status="ready"/g)).toHaveLength(1);
    expect(html.match(/aria-label="Review takes of /g)).toHaveLength(2);
    expect(html).toContain('aria-label="Review takes of Welcome"');
    expect(html).not.toContain('aria-label="Review takes of Top story"');
  });

  it('waits to open the show in the editor while a take is saving', () => {
    const show = open();
    fake.state = { ...fake.state, takes: [takeOf(show, 0)], unsaved: [unsaved(show, null)] };
    expect(desk()).toContain('<div class="nr-assemble"><button type="button" class="secondary-btn block" disabled="">');

    fake.state = { ...fake.state, unsaved: [] };
    expect(desk()).toContain('<div class="nr-assemble"><button type="button" class="secondary-btn block">');
  });

  it('opens the script library, the story types and the graphics, and shows its first-run note only until it is dismissed', () => {
    const html = desk();
    expect(html).toContain('class="btn-row nr-tools"');
    for (const tool of ['Scripts', 'Types', 'Graphics']) expect(html).toContain(`${tool}</button>`);
    expect(html).not.toContain('The teleprompter is only for you');
    open({ seenIntro: false });
    const intro = desk();
    expect(intro).toContain('The teleprompter is only for you');
    expect(intro).toContain('never in the video');
    expect(intro).toContain('Got it');
  });

  it('can take back the last change and put it back, and says what each would change', () => {
    expect(desk()).toContain('aria-label="Undo" disabled=""');
    expect(desk()).toContain('aria-label="Redo" disabled=""');
    open({ undoLabel: 'Move story', redoLabel: 'Add story' });
    const html = desk();
    expect(html).toContain('aria-label="Undo move story"');
    expect(html).toContain('aria-label="Redo add story"');
    expect(html).not.toContain('disabled=""');
  });

  it('names the custom type of a story', () => {
    const show = open({ types: [{ id: 'ty_int', name: 'Interview', seconds: 90 }] });
    fake.state = { ...fake.state, shows: [updateStory(show, show.stories[1].id, { typeId: 'ty_int' })] };
    expect(desk()).toContain('Interview · 01:00');
  });

  it('says so while a take is being saved, and when a show has no stories', () => {
    const show = open();
    fake.state = { ...fake.state, unsaved: [unsaved(show, null)] };
    expect(desk()).toContain('Saving…');
    open({ shows: [{ ...show, stories: [] }], showId: show.id, storyId: null });
    const html = desk();
    expect(html).toContain('No stories yet');
    expect(html).not.toContain('Rundown');
    expect(html).not.toContain('Record ');
  });
});

describe('the Newsroom screen', () => {
  it('shows progress while it opens, and not the desk', () => {
    for (const status of ['idle', 'loading'] as const) {
      open({ status });
      const html = renderToStaticMarkup(<NewsroomScreen />);
      expect(html).toContain('<h1>Newsroom</h1>');
      expect(html).toContain('aria-label="Opening the Newsroom"');
      expect(html).not.toContain('Rundown');
    }
  });

  it('says why it didn’t open, with a way to try again', () => {
    open({ status: 'failed', problem: 'This browser can’t keep the Newsroom.' });
    const html = renderToStaticMarkup(<NewsroomScreen />);
    expect(html).toContain('role="alert"');
    expect(html).toContain('The Newsroom didn’t open');
    expect(html).toContain('This browser can’t keep the Newsroom.');
    expect(html).toContain('Try again');
    expect(html).not.toContain('aria-label="Opening the Newsroom"');
    expect(html).not.toContain('Rundown');
  });

  it('opens on the desk, with a note of anything the load had to leave out', () => {
    open({ problem: '1 show couldn’t be read.' });
    const html = renderToStaticMarkup(<NewsroomScreen />);
    expect(html).toContain('aria-label="Rundown"');
    expect(html).toContain('<p class="note" role="status">1 show couldn’t be read.</p>');
    expect(html).toContain('aria-label="Back"');
    expect(html).not.toContain('Opening the Newsroom');
  });
});

describe('the story sheet', () => {
  const sheet = (compact: boolean) => renderToStaticMarkup(<StorySheet storyId={fake.state.storyId!} compact={compact} onClose={() => undefined} />);

  it('edits the name, type, planned time and words, and counts what is written', () => {
    const html = sheet(false);
    expect(html).toContain('Edit story');
    expect(html).toContain('value="Top story"');
    expect(html).toContain('aria-pressed="true">Top story</button>');
    expect(html).toContain('aria-pressed="true">Its own</button>');
    // the type, where the words come from, and the look, which is none
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(3);
    expect(html).toContain(`>${SCRIPT}</textarea>`);
    expect(html).toContain('5 words · about 00:02 at 150 wpm · planned 01:00');
  });

  it('offers the custom types beside the built-in ones, with a way to make another', () => {
    open({ types: [{ id: 'ty_int', name: 'Interview', seconds: 90 }] });
    const html = sheet(false);
    expect(html).toContain('aria-pressed="false">Interview</button>');
    expect(html).toContain('New type</button>');
  });

  it('can take back its last change, but only from the desk, where nothing is being filmed', () => {
    open({ undoLabel: 'Edit script' });
    expect(sheet(false)).toContain('aria-label="Undo edit script"');
    expect(sheet(true)).not.toContain('aria-label="Undo');
  });

  it('can move and delete a story from the desk, but not from the camera, where the next take belongs to it', () => {
    const full = sheet(false);
    expect(full).toContain('Move up');
    expect(full).toContain('Move down');
    expect(full).toContain('Delete story');
    const compact = sheet(true);
    for (const gone of ['Move up', 'Move down', 'Delete story']) expect(compact).not.toContain(gone);
    expect(compact).toContain('Edit story');
  });

  it('leaves nothing to draw for a story that is gone', () => {
    expect(renderToStaticMarkup(<StorySheet storyId="st_gone" compact={false} onClose={() => undefined} />)).toBe('');
  });

  describe('the graphics of a story', () => {
    /** The chosen story, changed as `patch` says. */
    function change(patch: Parameters<typeof updateStory>[2], over: Partial<NewsroomState> = {}) {
      const show = open(over);
      fake.state = { ...fake.state, shows: [updateStory(show, show.stories[1].id, patch)] };
    }
    const switched = (html: string, label: string) => html.match(new RegExp(`aria-checked="(true|false)"><span>${label}<`))?.[1];

    it('sets the words of its lower third, and which of the graphics are on', () => {
      change({ headline: 'Budget vote', presenter: 'Ava Lin', role: 'Reporter', location: 'City Hall', showBug: false, showTicker: true });
      const html = sheet(false);
      for (const [label, value] of [['Headline', 'Budget vote'], ['Presenter', 'Ava Lin'], ['Role', 'Reporter'], ['Location', 'City Hall']]) {
        expect(html).toMatch(new RegExp(`>${label}</label><input[^>]*value="${value}"`));
      }
      expect(switched(html, 'Network bug')).toBe('false');
      expect(switched(html, 'Lower third')).toBe('true');
      expect(switched(html, 'Ticker')).toBe('true');
    });

    it('starts with the bug and the lower third on and the ticker off, as a new story has them', () => {
      const html = sheet(false);
      expect([switched(html, 'Network bug'), switched(html, 'Lower third'), switched(html, 'Ticker')]).toEqual(['true', 'true', 'false']);
    });

    it('says when the ticker is on with nothing to crawl, and says nothing once it has headlines or is off', () => {
      const said = 'Nothing for the ticker to crawl yet.';
      /** A show where no story has a headline and the chosen one has the ticker on. */
      const bare = (over: Partial<NewsroomState> = {}) => {
        let show = open(over);
        for (const s of show.stories) show = updateStory(show, s.id, { headline: '', showTicker: s.id === show.stories[1].id });
        fake.state = { ...fake.state, shows: [show] };
        return show;
      };

      const show = bare();
      expect(sheet(false)).toContain(said);
      // a headline on any story, or headlines typed for the ticker, are something to crawl
      fake.state = { ...fake.state, shows: [updateStory(show, show.stories[3].id, { headline: 'Budget vote' })] };
      expect(sheet(false)).not.toContain(said);
      bare({ graphics: { ...DEFAULT_GRAPHICS, lines: 'Budget vote' } });
      expect(sheet(false)).not.toContain(said);
      // with the ticker off there is nothing to say
      fake.state = { ...fake.state, shows: [updateStory(show, show.stories[1].id, { showTicker: false })] };
      expect(sheet(false)).not.toContain(said);
    });

    it('is filmed as the camera is set, until a saved look is chosen, and says how to make one', () => {
      const html = sheet(false);
      expect(html).toContain('aria-pressed="true">Unchanged</button>');
      expect(html).toContain('Set the camera the way you like it, then save it as a look in the camera.');
      expect(html).not.toContain('The camera takes on this look when the story opens.');
    });

    it('offers each saved look, and marks the one the story is filmed in', () => {
      change({ lookId: look('Outdoor').id }, { looks: [look('Studio'), look('Outdoor')] });
      const html = sheet(false);
      expect(html).toContain('aria-pressed="true">Outdoor</button>');
      expect(html).toContain('aria-pressed="false">Studio</button>');
      expect(html).toContain('aria-pressed="false">Unchanged</button>');
      expect(html).toContain('The camera takes on this look when the story opens. Unchanged leaves it as you set it.');
    });

    it('counts a look that was deleted as none, so the story is never filmed in a look that isn’t there', () => {
      change({ lookId: 'lk_gone' }, { looks: [look('Studio')] });
      const html = sheet(false);
      expect(html).toContain('aria-pressed="true">Unchanged</button>');
      expect(html).toContain('aria-pressed="false">Studio</button>');
    });

    it('is the same in the camera, where a story is set as it is about to be filmed', () => {
      change({ presenter: 'Ava Lin' });
      const html = sheet(true);
      expect(html).toContain('Graphics in this story');
      expect(html).toMatch(/>Presenter<\/label><input[^>]*value="Ava Lin"/);
    });
  });

  describe('reading from a script', () => {
    it('shows the words of the script for the story’s type, as they will be read, in place of a field to type in', () => {
      readFrom(PACK.id);
      const html = sheet(false);
      expect(html).toContain('aria-pressed="true">From a script</button>');
      expect(html).toContain(`<option value="${PACK.id}" selected="">Evening pack</option>`);
      expect(html).toContain('It will read');
      expect(html).toContain('>Lead with this.</div>');
      expect(html).not.toContain('Then the weather');
      expect(html).toContain('3 words · about 00:01 at 150 wpm · planned 01:00');
      expect(html).toContain('Edit this script');
      expect(html).not.toContain('<textarea');
    });

    it('offers every script of the library to choose from, in order of name', () => {
      readFrom(PACK.id, [newScript('Weekend', NOW), PACK, newScript('Afternoon', NOW)]);
      const html = sheet(false);
      const at = ['Choose a script…', 'Afternoon', 'Evening pack', 'Weekend'].map((name) => html.indexOf(`>${name}</option>`));
      expect(at.every((i) => i >= 0)).toBe(true);
      expect(at).toEqual([...at].sort((a, b) => a - b));
    });

    it('says when the script it read is gone, and keeps the choice open', () => {
      readFrom('sc_gone', []);
      const html = sheet(false);
      expect(html).toContain('No scripts yet');
      expect(html).toContain('That script is gone. Until another is chosen, the story reads its own words.');
      expect(html).not.toContain('Edit this script');
      readFrom('sc_gone', [PACK]);
      expect(sheet(false)).toContain('<option value="sc_gone" selected="">A script that is gone</option>');
    });

    it('says so when the script has nothing to read yet', () => {
      readFrom('sc_empty', [{ ...newScript('Empty', NOW), id: 'sc_empty' }]);
      const html = sheet(false);
      expect(html).toContain('This script has no words yet.');
      expect(html).toContain('No words yet.');
    });
  });
});

describe('the script library', () => {
  const library = (scriptId?: string) => renderToStaticMarkup(<ScriptsSheet scriptId={scriptId} onClose={() => undefined} />);

  it('says what a script is for when there are none, and offers to write one', () => {
    const html = library();
    expect(html).toContain('Scripts</h2>');
    expect(html).toContain('No scripts yet');
    expect(html).toContain('New script</button>');
    expect(html).not.toContain('aria-label="Scripts"');
    expect(html).toContain('aria-label="Undo" disabled=""');
  });

  it('lists the scripts by name with what is in each and how many stories read it', () => {
    readFrom(PACK.id, [PACK, newScript('Morning', NOW)]);
    const html = library();
    expect(html).toContain('aria-label="Scripts"');
    expect(html.match(/<li class="nr-story"/g)).toHaveLength(2);
    expect(html.indexOf('Evening pack')).toBeLessThan(html.indexOf('Morning'));
    expect(html).toContain('2 sections · 10 words · 00:04 · read by 1 story');
    expect(html).toContain('1 section · 0 words · 00:00');
    expect(html).not.toContain('Search scripts');
  });

  it('offers a search only once the library is long enough to need one', () => {
    const named = (names: string[]) => names.map((name) => newScript(name, NOW));
    readFrom(null, named(['Alpha', 'Bravo', 'Charlie', 'Delta']));
    expect(library()).not.toContain('Search scripts');
    readFrom(null, named(['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo']));
    expect(library()).toContain('aria-label="Search scripts"');
  });

  it('edits a script a section at a time, each for a kind of story, in order', () => {
    readFrom(PACK.id);
    const html = library(PACK.id);
    expect(html).toContain('Edit script</h2>');
    expect(html).toContain('All scripts');
    expect(html).toContain('value="Evening pack"');
    expect(html.match(/<li class="nr-section"/g)).toHaveLength(2);
    expect(html).toContain('<option value="top-story" selected="">Top story</option>');
    expect(html).toContain('<option value="weather" selected="">Weather</option>');
    expect(html).toContain('>Lead with this.</textarea>');
    expect(html).toContain('aria-label="Move section 1 up" disabled=""');
    expect(html).toContain('aria-label="Move section 2 down" disabled=""');
    expect(html).not.toContain('aria-label="Move section 1 down" disabled=""');
    expect(html).toContain('Add section');
    expect(html).toContain('In all, 10 words · about 00:04 at 150 wpm. Read by 1 story.');
    expect(html).toContain('Delete script');
  });

  it('keeps a section whose type has gone, under the name of the type it falls back to', () => {
    const odd: Script = { ...newScript('Odd', NOW), sections: [{ id: 'sec_x', typeId: 'ty_gone', text: 'Words.' }] };
    readFrom(null, [odd]);
    expect(library(odd.id)).toContain('<option value="ty_gone" selected="">Story</option>');
  });

  it('closes the editor for a script that has gone, as undo can do', () => {
    readFrom(null, []);
    const html = library('sc_gone');
    expect(html).toContain('Scripts</h2>');
    expect(html).toContain('No scripts yet');
  });
});

describe('the story types', () => {
  const types = () => renderToStaticMarkup(<TypesSheet onClose={() => undefined} />);

  it('shows the built-in types as fixed, and offers to add one', () => {
    const html = types();
    expect(html).toContain('Story types</h2>');
    expect(html.match(/class="nr-fixed"/g)).toHaveLength(8);
    for (const name of ['Open', 'Top story', 'Report', 'Guest / interview', 'Weather', 'Sports', 'Break', 'Close']) expect(html).toContain(`>${name}</span>`);
    expect(html).toContain('New type');
    expect(html).toContain('Add</button>');
    expect(html).not.toContain('Your types');
  });

  it('lists the types that were made, to rename and delete', () => {
    open({ types: [{ id: 'ty_int', name: 'Interview', seconds: 60 }] });
    const html = types();
    expect(html).toContain('aria-label="Your types"');
    expect(html).toContain('value="Interview"');
    expect(html).toContain('aria-label="Name of custom type 1"');
    expect(html).toContain('aria-label="Delete Interview"');
  });

  it('stops offering to add a type when there can be no more', () => {
    const newTypeInput = /<input[^>]*disabled=""/;
    expect(types()).not.toMatch(newTypeInput);
    expect(types()).not.toContain('most types there can be');
    open({ types: Array.from({ length: 24 }, (_, i) => ({ id: `ty_${i}`, name: `Type ${i + 1}`, seconds: 60 })) });
    const html = types();
    expect(html).toMatch(newTypeInput);
    expect(html).toContain('That’s the most types there can be. Delete one to make another.');
  });
});

describe('the graphics and looks', () => {
  const sheet = (live: boolean) => renderToStaticMarkup(<GraphicsSheet live={live} onClose={() => undefined} />);
  /** Whether the button that saves the camera as a look can't be pressed. */
  const saveDisabled = (html: string) => /<button[^>]*disabled=""[^>]*>(?:(?!<\/button>)[\s\S])*Save current look/.test(html);

  it('sets the theme, the names and the ticker for every story, at the desk and in the camera', () => {
    for (const live of [false, true]) {
      const html = sheet(live);
      expect(html).toContain('Graphics and looks</h2>');
      expect(html).toContain('aria-label="Theme of the graphics"');
      expect(html).toContain('aria-pressed="true">Classic</button>');
      expect(html).toContain('aria-pressed="false">Glomerulus</button>');
      for (const label of ['Network name', 'Ticker tag', 'Ticker slogan', 'Ticker headlines']) expect(html).toContain(`>${label}</label>`);
      expect(html).toContain('value="HEADLINES"');
      expect(html).toContain('aria-label="Ticker speed"');
      expect(html).toContain('120 px/s');
      expect(html).toContain('Left empty, the ticker runs the headlines of the show’s own stories.');
    }
  });

  it('suggests the name of the show for the network until another is typed', () => {
    expect(sheet(true)).toContain('placeholder="Evening news"');
    open({ graphics: { ...DEFAULT_GRAPHICS, theme: 'glomerulus', network: 'Channel 9', tickerSpeed: 200 } });
    const html = sheet(true);
    expect(html).toContain('value="Channel 9"');
    expect(html).toContain('aria-pressed="true">Glomerulus</button>');
    expect(html).toContain('200 px/s');
  });

  it('shows the graphics as they sit over the picture at the desk, where there is no camera to show them', () => {
    const desk = sheet(false);
    expect(desk).toContain('class="sheet tall"');
    expect(desk).toContain('<canvas');
    expect(desk).toContain('aria-label="The network bug, the lower third and the ticker, as they sit over the picture"');
    expect(desk.indexOf('<canvas')).toBeLessThan(desk.indexOf('Theme of the graphics'));
    expect(desk.indexOf('Theme of the graphics')).toBeLessThan(desk.indexOf('>Looks</span>'));
    const camera = sheet(true);
    expect(camera).not.toContain('class="sheet tall"');
    expect(camera).not.toContain('<canvas');
  });

  it('lists the looks at the desk to rename and delete, and says how one is made when there are none', () => {
    const none = sheet(false);
    expect(none).toContain('No looks yet');
    expect(none).toContain('Open the camera, set the picture, and save it as a look there.');
    expect(none).not.toContain('aria-label="Your looks"');
    open({ looks: [look('Studio'), look('Outdoor')] });
    const html = sheet(false);
    expect(html).toContain('aria-label="Your looks"');
    expect(html).toContain('value="Studio"');
    expect(html).toContain('aria-label="Name of look 2"');
    expect(html).toContain('aria-label="Delete Outdoor"');
    expect(html).toContain('Choose one in a story to film it that way.');
    expect(html).not.toContain('No looks yet');
    expect(html).not.toContain('Save current look');
  });

  it('puts a look on the camera with a tap, ahead of the style, and saves the picture as it is set', () => {
    open({ looks: [look('Studio')] });
    const html = sheet(true);
    for (const chip of ['Plain', 'Studio']) expect(html).toContain(`>${chip}</button>`);
    expect(html).toContain('Save current look</button>');
    expect(saveDisabled(html)).toBe(false);
    expect(html).toContain('Set the picture the way you like it, then save it. A look keeps the filter, makeup, cutout, backdrop, frame and zoom.');
    expect(html.indexOf('Save current look')).toBeLessThan(html.indexOf('Theme of the graphics'));
    expect(html).not.toContain('aria-label="Your looks"');
  });

  it('stops offering to save a look when there can be no more', () => {
    open({ looks: Array.from({ length: GRAPHICS_LIMITS.looks }, (_, i) => look(`Look ${i + 1}`)) });
    const html = sheet(true);
    expect(saveDisabled(html)).toBe(true);
    expect(html).toContain('That’s the most looks there can be. Delete one at the desk to save another.');
    expect(html).not.toContain('Set the picture the way you like it');
  });
});

describe('looking over takes', () => {
  const review = (compact = false) => renderToStaticMarkup(<ReviewSheet storyId={fake.state.storyId!} compact={compact} onClose={() => undefined} />);

  /** Two takes of the chosen story, the older one the one that is kept. */
  function twoTakes(): Show {
    const show = open();
    fake.state = {
      ...fake.state,
      takes: [takeOf(show, 1, { id: 'tk_old', createdAt: NOW, current: true }), takeOf(show, 1, { id: 'tk_new', createdAt: NOW + 60_000, current: false, refined: true })],
    };
    return show;
  }

  it('lists the takes of the story, newest first, and says which is in the show and which is ready', () => {
    twoTakes();
    const html = review();
    expect(html).toContain('Review takes</h2>');
    expect(html).toContain('Top story · 2 takes');
    expect(html).toContain('aria-label="Takes"');
    expect(html.indexOf('>Take 2<')).toBeLessThan(html.indexOf('>Take 1<'));
    expect(html).toContain('In the show');
    expect(html).toContain('data-status="ready">Ready');
    expect(html).toContain('00:42');
    expect(html).toContain('Opening the take…');
  });

  it('opens on the take the show keeps, and offers no button to keep it', () => {
    twoTakes();
    const html = review();
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-pressed="true"><b class="nr-num tnum">1<\/b>/);
    expect(html).not.toContain('Use this take in the show');
    expect(html).toContain('role="switch" aria-checked="false"');
  });

  it('keeps the editor out of reach from the camera, where it would take the recording with it', () => {
    twoTakes();
    expect(review()).toContain('Open in editor');
    expect(review(true)).not.toContain('Open in editor');
    expect(review(true)).toContain('Delete take');
  });

  it('says which graphics the take it opens on was filmed with', () => {
    const show = twoTakes();
    expect(review()).toContain('No graphics are in this take.');
    const card = cardOf(show.stories[1], { theme: 'classic', bug: 'Evening news', lowerThird: true, ticker: null });
    fake.state = { ...fake.state, takes: [takeOf(show, 1, { id: 'tk_old', current: true, card }), takeOf(show, 1, { id: 'tk_new', createdAt: NOW + 60_000, current: false })] };
    expect(review()).toContain('Graphics in this take: the network bug and a lower third.');
  });

  it('draws nothing for a story with no takes', () => {
    expect(review()).toBe('');
  });
});

describe('the teleprompter settings', () => {
  const settings = () => renderToStaticMarkup(<PrompterSheet onClose={() => undefined} />);
  const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ');
  /** The button that fits the pace to the planned time, when there is nothing for it to do. */
  const fitDisabled = /<button type="button" class="secondary-btn" disabled="">/;

  it('sets the pace, size and look of the teleprompter', () => {
    const html = settings();
    expect(html).toContain('Teleprompter</h2>');
    for (const label of ['Speed', 'Text size', 'Background']) expect(html).toContain(`aria-label="${label}"`);
    expect(html).toContain('150 wpm');
    expect(html).toContain('30 px');
    expect(html).toContain('85%');
    for (const label of ['Scroll when recording starts', 'Reading line', 'Mirror the text']) expect(html).toContain(label);
    expect(html).toContain('aria-checked="false"');
    expect(html.match(/aria-checked="true"/g)).toHaveLength(2);
  });

  it('fits the pace to the time planned for the story when the words allow it', () => {
    open({}, words(120));
    const html = settings();
    expect(html).toContain('Fit to 01:00');
    expect(html).toContain('120 words · about 01:00 at 120 wpm, to fill the planned time.');
    expect(html).not.toMatch(fitDisabled);
  });

  it('says how near the pace can come when the planned time is out of reach', () => {
    const html = settings();
    expect(html).toContain('The planned time needs about 5 wpm. 60 is the closest it goes.');
    expect(html).not.toMatch(fitDisabled);
  });

  it('has nothing to fit while the story has no words', () => {
    open({}, '');
    const html = settings();
    expect(html).toContain('Fits the speed to the time planned for the story, once it has words.');
    expect(html).toMatch(fitDisabled);
  });

  it('is done fitting once the pace is the one that fits', () => {
    open({ prefs: { ...DEFAULT_PREFS, wpm: 120 } }, words(120));
    expect(settings()).toMatch(fitDisabled);
  });
});
