import { describe, expect, it } from 'vitest';
import { LiveError, type LiveErrorCode, classifyLiveError, unsupportedReason } from './errors';

const CODES: LiveErrorCode[] = ['denied', 'no-camera', 'busy', 'insecure', 'unsupported', 'webgl', 'unknown'];

describe('whether the camera can work here at all', () => {
  const ok = { mediaDevices: true, secure: true, recorder: true, captureStream: true };

  it('lets a capable browser try', () => {
    expect(unsupportedReason(ok)).toBeNull();
  });

  it('blames the page when there is no camera API on an insecure one', () => {
    expect(unsupportedReason({ ...ok, mediaDevices: false, secure: false })).toBe('insecure');
  });

  it('blames the browser when there is no camera API on a secure page', () => {
    expect(unsupportedReason({ ...ok, mediaDevices: false })).toBe('unsupported');
  });

  it('needs a recorder and a way to capture the effects canvas', () => {
    expect(unsupportedReason({ ...ok, recorder: false })).toBe('unsupported');
    expect(unsupportedReason({ ...ok, captureStream: false })).toBe('unsupported');
  });

  it('does not count a missing secure flag against a browser that already has the camera API', () => {
    expect(unsupportedReason({ ...ok, secure: false })).toBeNull();
  });
});

describe('what to tell the person when the camera fails', () => {
  it.each([
    ['NotAllowedError', 'denied'],
    ['PermissionDeniedError', 'denied'],
    ['SecurityError', 'denied'],
    ['NotFoundError', 'no-camera'],
    ['DevicesNotFoundError', 'no-camera'],
    ['OverconstrainedError', 'no-camera'],
    ['ConstraintNotSatisfiedError', 'no-camera'],
    ['NotReadableError', 'busy'],
    ['TrackStartError', 'busy'],
    ['AbortError', 'busy'],
  ])('reads %s as %s', (name, code) => {
    expect(classifyLiveError({ name, message: 'raw browser text' }).code).toBe(code);
  });

  it('trusts the reason an error carries over its name or message', () => {
    expect(classifyLiveError(new LiveError('insecure', 'x')).code).toBe('insecure');
    expect(classifyLiveError({ code: 'webgl', name: 'NotAllowedError' }).code).toBe('webgl');
    expect(classifyLiveError({ code: 'busy', message: 'webgl' }).code).toBe('busy');
  });

  it('recognises a graphics failure by its message', () => {
    expect(classifyLiveError(new Error('Could not create a WebGL context')).code).toBe('webgl');
    expect(classifyLiveError(new Error('webgl2 is not available')).code).toBe('webgl');
  });

  it('is not fooled by names and codes that every object happens to have', () => {
    for (const word of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
      expect(classifyLiveError({ name: word }).code, word).toBe('unknown');
      expect(classifyLiveError({ code: word }).code, word).toBe('unknown');
    }
  });

  it('ignores a code it does not know and goes on to the name', () => {
    expect(classifyLiveError({ code: 'EACCES', name: 'NotFoundError' }).code).toBe('no-camera');
  });

  it('shows the browser\'s own words only when it has nothing better to say', () => {
    const unknown = classifyLiveError(new Error('Something odd happened'));
    expect(unknown).toMatchObject({ code: 'unknown', title: 'The camera did not start', message: 'Something odd happened', retry: true });
    const known = classifyLiveError({ name: 'NotAllowedError', message: 'Permission denied by system' });
    expect(known.message).not.toContain('Permission denied by system');
    expect(known.message).toMatch(/camera and microphone/);
  });

  it('keeps the standard wording when the error has no message', () => {
    expect(classifyLiveError(new Error('')).message).toBe('Something went wrong while opening it.');
    expect(classifyLiveError({ name: 'Weird' }).message).toBe('Something went wrong while opening it.');
  });

  it('copes with something that is not an error at all', () => {
    for (const thrown of [null, undefined, 'oops', 42, {}, []]) {
      expect(() => classifyLiveError(thrown)).not.toThrow();
      expect(classifyLiveError(thrown).code).toBe('unknown');
    }
  });

  it('says whether opening the camera again could help', () => {
    const retry = Object.fromEntries(CODES.map((code) => [code, classifyLiveError(new LiveError(code, '')).retry]));
    expect(retry).toEqual({ denied: true, 'no-camera': true, busy: true, unknown: true, insecure: false, unsupported: false, webgl: false });
  });

  it.each(CODES)('gives %s a heading and an explanation, and points the dead ends at picking a video', (code) => {
    const problem = classifyLiveError(new LiveError(code, ''));
    expect(problem.code).toBe(code);
    expect(problem.title.length).toBeGreaterThan(0);
    expect(problem.message.length).toBeGreaterThan(0);
    if (!problem.retry) expect(problem.message).toMatch(/pick a video/i);
  });
});

describe('an error the camera raises itself', () => {
  it('is an error that remembers why', () => {
    const error = new LiveError('webgl', 'no graphics');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('LiveError');
    expect(error.code).toBe('webgl');
    expect(error.message).toBe('no graphics');
  });
});
