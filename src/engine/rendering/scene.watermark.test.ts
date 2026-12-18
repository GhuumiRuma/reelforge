import { describe, expect, it, vi } from 'vitest';
import type { MediaAsset } from '../../types';
import { colorItem, newProject } from '../../lib/editor/defaults';
import { buildFrame, TextCache, type FrameProvider, type FrameSource } from './scene';

const logo: MediaAsset = {
  id: 'logo',
  name: 'creator-logo.png',
  kind: 'image',
  mime: 'image/png',
  size: 10,
  duration: 0,
  width: 600,
  height: 300,
  hasAudio: false,
  canDecodeVideo: false,
  canDecodeAudio: false,
  createdAt: 1,
};

const source = { width: logo.width, height: logo.height } as TexImageSource;

function provider(watermark: (mediaId: string) => FrameSource | null = () => ({ source, version: 1 })): FrameProvider {
  return {
    video: () => null,
    image: () => null,
    watermark,
  };
}

describe('custom watermark scene', () => {
  it('composites a safe-corner image above every timeline layer', () => {
    const project = newProject('Branded');
    project.overlays.push(colorItem('#ffffff', 0, 1, true));
    project.watermark = {
      mediaId: logo.id,
      enabled: true,
      position: 'bottom-right',
      size: 0.2,
      opacity: 0.55,
    };

    const { spec } = buildFrame(project, 0, {
      W: 1080,
      H: 1920,
      asset: (id) => (id === logo.id ? logo : undefined),
      provider: provider(),
      texts: new TextCache(),
      seed: 0,
    });

    expect(spec.layers).toHaveLength(2);
    const mark = spec.layers[1];
    expect(mark.tex?.key).toBe('watermark:logo');
    expect(mark.w).toBeCloseTo(216);
    expect(mark.h).toBeCloseTo(108);
    expect(mark.cx).toBeCloseTo(934.2);
    expect(mark.cy).toBeCloseTo(1828.2);
    expect(mark.opacity).toBeCloseTo(0.55);
  });

  it('does not request or render a disabled watermark', () => {
    const project = newProject('Hidden');
    project.watermark = {
      mediaId: logo.id,
      enabled: false,
      position: 'center',
      size: 0.2,
      opacity: 1,
    };
    const watermark = vi.fn((_mediaId: string) => ({ source, version: 1 }));

    const { spec } = buildFrame(project, 0, {
      W: 1080,
      H: 1920,
      asset: () => logo,
      provider: provider(watermark),
      texts: new TextCache(),
      seed: 0,
    });

    expect(spec.layers).toEqual([]);
    expect(watermark).not.toHaveBeenCalled();
  });
});
