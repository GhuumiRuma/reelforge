import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CameraKitState } from '../../ui/camera/kit';
import { cardOf, newScript, newShow, updateStory, type Script, type Show, type TakeMeta } from './model';
import { DEFAULT_PREFS } from './prompter';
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
const { NewsroomScreen } = await import('./NewsroomScreen');
const { PrompterDock } = await import('./PrompterDock');
const { SegmentStrip } = await import('./SegmentStrip');
const { StorySheet } = await import('./StorySheet');

const NOW = 1_700_000_000_000;
const SCRIPT = 'Good evening. Tonight we begin.';

const idle: CameraKitState = { recording: null, counting: false };
const counting: CameraKitState = { recording: null, counting: true };
const recording: CameraKitState = { recording: { startedAt: 0, speed: 1 }, counting: false };

/** The state of an open Newsroom: a show of five stories, the second chosen and reading SCRIPT. */
function open(over: Partial<NewsroomState> = {}, script = SCRIPT): Show {
  const base = newShow('Evening news', NOW);
  const show = updateStory(base, base.stories[1].id, { script });
  fake.state = {
    status: 'ready',
    problem: null,
    shows: [show],
    scripts: [],
    takes: [],
    unsaved: [],
    prefs: DEFAULT_PREFS,
    showId: show.id,
    storyId: show.stories[1].id,
    ...over,
  } as NewsroomState;
  return show;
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

beforeEach(() => open());

describe('the teleprompter', () => {
  it('shows the words of the chosen story with the controls a presenter sets before they begin', () => {
    const html = renderToStaticMarkup(<PrompterDock {...idle} />);
    expect(html).toContain('aria-label="Teleprompter"');
    expect(html).toContain(SCRIPT);
    for (const name of ['Play the script', 'Back to the start', 'Slower', 'Faster', 'Smaller text', 'Larger text']) expect(html).toContain(`aria-label="${name}"`);
    expect(html).toContain('<b class="tnum">150</b>');
    expect(html).toContain('--nr-size:30px');
    for (const flag of ['data-empty', 'data-mirror', 'data-live']) expect(html).not.toContain(flag);
  });

  it('keeps to the speed and play controls while it counts down and records, so a text size can’t change mid take', () => {
    for (const state of [counting, recording]) {
      const html = renderToStaticMarkup(<PrompterDock {...state} />);
      expect(html).toContain('aria-label="Speed"');
      expect(html).toContain('aria-label="Play the script"');
      expect(html).not.toContain('Back to the start');
      expect(html).not.toContain('aria-label="Text size"');
    }
    expect(renderToStaticMarkup(<PrompterDock {...recording} />)).toContain('data-live="true"');
    expect(renderToStaticMarkup(<PrompterDock {...counting} />)).not.toContain('data-live');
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
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toContain(`>${SCRIPT}</textarea>`);
    expect(html).toContain('5 words · about 00:02 at 150 wpm · planned 01:00');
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
});
