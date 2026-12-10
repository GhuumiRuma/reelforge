import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isLibrarySetupCode, LIBRARY_SETUP_PATH, libraryAddress, resolveLibrarySetup } from './libraryConnect';

const ids = { tenantId: '11111111-1111-4111-8111-111111111111', clientId: '22222222-2222-4222-8222-222222222222' };
const broker = 'https://studio-broker.azurewebsites.net/';
const code = (payload: object) => `streamstudio-cloud-v1:${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
const fetchMock = vi.fn<typeof fetch>();
const reply = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValueOnce(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => vi.unstubAllGlobals());

describe('libraryAddress', () => {
  it('turns a library name, bare host or any URL on the broker into its root', () => {
    for (const typed of ['studio', 'studio-broker', ' studio-broker.azurewebsites.net ', `${broker}library/assets?x=1#y`]) {
      expect(libraryAddress(typed).toString()).toBe(broker);
    }
  });

  it('refuses plain HTTP, credentials and non-addresses', () => {
    expect(() => libraryAddress('http://studio-broker.azurewebsites.net')).toThrow(/https/);
    expect(() => libraryAddress('https://me:pw@studio-broker.azurewebsites.net')).toThrow(/library address/);
    expect(() => libraryAddress('two words')).toThrow(/library address/);
  });
});

describe('resolveLibrarySetup', () => {
  it('keeps the full setup code path without any network request, whatever the key order', async () => {
    const reordered = code({ serviceAddress: broker.slice(0, -1), clientId: ids.clientId, version: 1, tenantId: ids.tenantId });
    await expect(resolveLibrarySetup(reordered)).resolves.toEqual({ ...ids, serviceAddress: broker });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('looks a library address up anonymously and signs in only to that address', async () => {
    reply({ clientId: ids.clientId, version: 1, serviceAddress: broker.slice(0, -1), tenantId: ids.tenantId });
    await expect(resolveLibrarySetup('studio')).resolves.toEqual({ ...ids, serviceAddress: broker });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`${broker}${LIBRARY_SETUP_PATH}`);
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'error' });
    expect(new Headers(init?.headers).has('Authorization')).toBe(false);
  });

  it('accepts a reply carrying the setup code itself, or details without an address', async () => {
    reply({ setupCode: code({ version: 1, ...ids, serviceAddress: broker }) });
    await expect(resolveLibrarySetup(broker)).resolves.toEqual({ ...ids, serviceAddress: broker });
    reply(ids);
    await expect(resolveLibrarySetup(broker)).resolves.toEqual({ ...ids, serviceAddress: broker });
  });

  it('points to the full setup code when the broker has no address-only endpoint yet', async () => {
    reply('', 404);
    await expect(resolveLibrarySetup('studio')).rejects.toMatchObject({ code: 'not-found', message: expect.stringMatching(/Copy setup code.*-Update/) });
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    await expect(resolveLibrarySetup('studio')).rejects.toMatchObject({ code: 'network', message: expect.stringContaining('Copy setup code') });
  });

  it('refuses a reply that names another library, a newer version or no valid IDs', async () => {
    reply({ ...ids, serviceAddress: 'https://elsewhere-broker.azurewebsites.net' });
    await expect(resolveLibrarySetup('studio')).rejects.toThrow(/different library/);
    reply({ version: 2, ...ids });
    await expect(resolveLibrarySetup('studio')).rejects.toThrow(/newer setup version/);
    reply({ tenantId: 'nope', clientId: ids.clientId });
    await expect(resolveLibrarySetup('studio')).rejects.toThrow(/valid Directory and App IDs/);
    reply('<html>');
    await expect(resolveLibrarySetup('studio')).rejects.toThrow(/did not return Stream Studio library setup/);
  });
});

it('recognizes only a whole Stream Studio setup code in a scanned QR', () => {
  expect(isLibrarySetupCode(code({ version: 1, ...ids, serviceAddress: broker }))).toBe(true);
  expect(isLibrarySetupCode('https://example.com')).toBe(false);
  expect(isLibrarySetupCode('streamstudio-cloud-v1:broken')).toBe(false);
});
