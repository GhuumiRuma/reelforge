import { describe, expect, it } from 'vitest';
import { FEATURES, availableFeatures } from './features';

const ids = (slots: Parameters<typeof availableFeatures>[1]) => availableFeatures(FEATURES, slots).map((f) => f.id);

describe('availableFeatures', () => {
  it('leaves the downloaders out when the private code is missing, and keeps the features that need no slot', () => {
    expect(ids({ YouTubeDownload: null, SocialDownload: null })).toEqual(['library-quick-connect', 'newsroom']);
  });

  it('lists each downloader only with its own slot', () => {
    expect(ids({ YouTubeDownload: {}, SocialDownload: null })).toEqual(['youtube-download', 'library-quick-connect', 'newsroom']);
    expect(ids({ YouTubeDownload: null, SocialDownload: {} })).toEqual(['social-download', 'library-quick-connect', 'newsroom']);
  });

  it('lists everything, in order, when the private code is part of the build', () => {
    expect(ids({ YouTubeDownload: {}, SocialDownload: {} })).toEqual(FEATURES.map((f) => f.id));
  });

  it('keeps features that need no slot, even when no slots are given', () => {
    const plain = { id: 'plain', name: 'Plain', description: 'Needs nothing.' };
    expect(availableFeatures([plain, { ...plain, id: 'needs', requires: 'HomeButton' }], {})).toEqual([plain]);
  });
});
