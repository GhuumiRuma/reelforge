import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiveSession, type LiveCallbacks } from './session';

vi.mock('../gl', () => ({
  Compositor: class {
    dispose() {}
  },
}));
vi.mock('../../lib/device', () => ({ acquireWakeLock: async () => null }));

function camera(facingMode: string, zoom?: number) {
  return {
    getSettings: () => ({ facingMode, zoom }),
    getCapabilities: () => ({ zoom: { min: 1, max: 8, step: 0.1 } }),
    applyConstraints: vi.fn().mockResolvedValue(undefined),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    stop: vi.fn(),
  };
}

function setup(front = camera('user', 3), back = camera('environment', 2)) {
  class Stream {
    constructor(private tracks: MediaStreamTrack[]) {}
    getTracks() { return this.tracks; }
    getVideoTracks() { return this.tracks; }
    getAudioTracks() { return []; }
  }
  const getUserMedia = vi.fn()
    .mockResolvedValueOnce(new Stream([front as unknown as MediaStreamTrack]))
    .mockResolvedValueOnce(new Stream([back as unknown as MediaStreamTrack]));
  vi.stubGlobal('navigator', {
    mediaDevices: {
      getUserMedia,
      enumerateDevices: async () => [{ kind: 'videoinput' }, { kind: 'videoinput' }],
    },
  });
  vi.stubGlobal('window', { isSecureContext: true });
  vi.stubGlobal('MediaStream', Stream);
  vi.stubGlobal('MediaRecorder', { isTypeSupported: () => true });
  vi.stubGlobal('HTMLCanvasElement', class { captureStream() {} });
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('document', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    createElement: () => ({
      style: {},
      setAttribute: vi.fn(),
      remove: vi.fn(),
      play: async () => undefined,
      readyState: 2,
      videoWidth: 960,
      videoHeight: 1280,
    }),
  });
  const callbacks: LiveCallbacks = {
    onQuads: vi.fn(),
    onRecording: vi.fn(),
    onTake: vi.fn(),
    onCutout: vi.fn(),
    onNotice: vi.fn(),
    onFail: vi.fn(),
  };
  const session = new LiveSession({ appendChild: vi.fn() } as unknown as HTMLElement, callbacks);
  return { session, getUserMedia, front, back, callbacks };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('opening the camera at its widest view', () => {
  it('requests an uncropped feed on opening and flipping, and resets both lens zooms', async () => {
    const { session, getUserMedia, front, back } = setup();
    try {
      await session.open();
      expect(await session.flip()).toBe('environment');
      expect(getUserMedia).toHaveBeenCalledTimes(2);
      for (const [request] of getUserMedia.mock.calls) {
        expect(request.video.width).toEqual({ ideal: 1280 });
        expect(request.video.height).toEqual({ ideal: 720 });
        expect(request.video.resizeMode).toEqual({ ideal: 'none' });
        expect(request.video.advanced).toEqual([{ width: { min: 720 }, height: { min: 720 } }]);
        expect(request.video).not.toHaveProperty('aspectRatio');
      }
      expect(front.applyConstraints).toHaveBeenCalledWith({ advanced: [{ zoom: 1 }] });
      expect(back.applyConstraints).toHaveBeenCalledWith({ advanced: [{ zoom: 1 }] });
    } finally {
      session.dispose();
    }
  });

  it('resets lens zoom even when the device omits the current zoom setting', async () => {
    const { session, front } = setup(camera('user'));
    try {
      await session.open();
      expect(front.applyConstraints).toHaveBeenCalledWith({ advanced: [{ zoom: 1 }] });
    } finally {
      session.dispose();
    }
  });

  it('keeps the camera usable and reports a rejected lens zoom reset', async () => {
    const { session, front, callbacks } = setup();
    front.applyConstraints.mockRejectedValueOnce(new Error('Lens busy'));
    try {
      await session.open();
      expect(callbacks.onNotice).toHaveBeenCalledWith(expect.stringContaining('previous lens zoom'));
      expect(session.facing).toBe('user');
    } finally {
      session.dispose();
    }
  });
});
