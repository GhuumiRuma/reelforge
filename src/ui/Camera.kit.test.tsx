import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { initialLiveState, pictureOf } from '../engine/live/state';
import { Camera } from './Camera';
import type { CameraKit, CameraKitState } from './camera/kit';

// The parts are components of their own, as a kit's must be, and say what they were given.
const Top = ({ recording, counting }: CameraKitState) => <p data-part="top" data-busy={recording !== null || counting} />;
const Strip = () => <p data-part="strip" />;
const kit: CameraKit = { Top, Strip, doneLabel: 'Finish segment', onTake: vi.fn(), onExit: vi.fn() };

const part = (html: string, open: string, close: string) => html.slice(html.indexOf(open), html.indexOf(close, html.indexOf(open)));

describe('the camera with a kit', () => {
  it('shows the picture alone in the part that is recorded, whatever the kit adds', () => {
    const view = '<div class="cam-stage"><div class="cam-view"></div></div>';
    expect(renderToStaticMarkup(<Camera />)).toContain(view);
    expect(renderToStaticMarkup(<Camera kit={kit} />)).toContain(view);
  });

  it('puts the kit’s top under the close button and its strip above the effects', () => {
    const html = renderToStaticMarkup(<Camera kit={kit} />);
    const top = part(html, '<header class="cam-top">', '</header>');
    const bottom = part(html, '<div class="cam-bottom">', '<nav class="cam-tabs"');
    expect(top.indexOf('cam-close')).toBeGreaterThan(-1);
    expect(top.indexOf('data-part="top"')).toBeGreaterThan(top.indexOf('cam-top-row'));
    expect(top).not.toContain('data-part="strip"');
    expect(bottom).toContain('data-part="strip"');
    expect(html.match(/data-part=/g)).toHaveLength(2);
    expect(top).toContain('data-busy="false"');
  });

  it('swaps the camera’s own take list for the kit’s: no take bar, no undo, no speed, and its own button to finish', () => {
    const html = renderToStaticMarkup(<Camera kit={kit} />);
    expect(html).not.toContain('cam-takebar');
    expect(html).not.toContain('Delete the last take');
    expect(html).not.toContain('Speed, ');
    expect(html).not.toContain('Next');
    expect(html).toMatch(/<button[^>]*class="cam-next"[^>]*aria-label="Finish segment"[^>]*><span>Finish segment<\/span>/);
    // what is left of the camera is all still there
    for (const name of ['Camera options', 'Timer', 'Mirror the picture', 'Start recording']) expect(html).toContain(`aria-label="${name}"`);
    for (const tab of ['Looks', 'MagicMirror', 'Green screen', 'Stickers', 'Text', 'Frames']) expect(html).toContain(`<span>${tab}</span>`);
  });

  it('draws its graphics and looks into the picture, not into the screen, so the markup is the same with or without them', () => {
    const graphics: CameraKit = {
      ...kit,
      overlays: [{ id: 'bug', box: { x: 0.5, y: 0.08, w: 0.46, h: 0.05 }, paint: () => {} }],
      look: { picture: pictureOf(initialLiveState()) },
      onPicture: vi.fn(),
    };
    expect(renderToStaticMarkup(<Camera kit={graphics} />)).toBe(renderToStaticMarkup(<Camera kit={kit} />));
  });
});

describe('the camera without a kit', () => {
  it('is the camera it was: take bar, undo, speed, Next, and nothing of a kit', () => {
    const html = renderToStaticMarkup(<Camera />);
    expect(html).toContain('cam-takebar');
    expect(html).toContain('aria-label="Delete the last take"');
    expect(html).toContain('aria-label="Speed, 1×"');
    expect(html).toContain('aria-label="Next, finish recording"');
    expect(html).not.toContain('data-part=');
  });
});
