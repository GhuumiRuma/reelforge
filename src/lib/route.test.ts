import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('location', { hash: '', replace: vi.fn() });
  vi.stubGlobal('history', { back: vi.fn() });
});

afterEach(() => vi.unstubAllGlobals());

const load = () => import('./route');

it('reads every screen from the hash and falls back to Home', async () => {
  const { parseRoute } = await load();
  expect(parseRoute('')).toEqual({ name: 'home' });
  expect(parseRoute('#/')).toEqual({ name: 'home' });
  expect(parseRoute('#/studio')).toEqual({ name: 'studio' });
  expect(parseRoute('#/camera')).toEqual({ name: 'camera' });
  expect(parseRoute('#/cloud')).toEqual({ name: 'cloud' });
  expect(parseRoute('#/p/p_abc-123')).toEqual({ name: 'editor', id: 'p_abc-123' });
  // Near misses are not screens.
  expect(parseRoute('#/cameras')).toEqual({ name: 'home' });
  expect(parseRoute('#/cloudy')).toEqual({ name: 'home' });
  expect(parseRoute('#/p/')).toEqual({ name: 'home' });
});

it('pushes the camera and the cloud files on top of Home', async () => {
  const { openCamera, openCloud } = await load();
  openCamera();
  expect(location.hash).toBe('#/camera');
  openCloud();
  expect(location.hash).toBe('#/cloud');
});

it('replaces the screen that made the project, so leaving the editor goes Home', async () => {
  const { openCamera, openProject, goHome } = await load();
  openCamera();
  openProject('p_1', { replace: true });
  expect(location.replace).toHaveBeenCalledWith('#/p/p_1');
  expect(location.hash).toBe('#/camera');
  goHome();
  expect(history.back).toHaveBeenCalledOnce();
  expect(location.replace).toHaveBeenCalledTimes(1);
});

it('still pushes a project that is opened from Home', async () => {
  const { openProject } = await load();
  openProject('p_2');
  expect(location.hash).toBe('#/p/p_2');
  expect(location.replace).not.toHaveBeenCalled();
});

it('goes Home by replacing when the screen was opened directly', async () => {
  const { goHome } = await load();
  goHome();
  expect(location.replace).toHaveBeenCalledWith('#/');
  expect(history.back).not.toHaveBeenCalled();
});

it('stops expecting an earlier screen once Home is showing again', async () => {
  const { openCloud, goHome } = await load();
  openCloud();
  location.hash = '#/';
  window.dispatchEvent(new Event('hashchange'));
  goHome();
  expect(location.replace).toHaveBeenCalledWith('#/');
  expect(history.back).not.toHaveBeenCalled();
});
