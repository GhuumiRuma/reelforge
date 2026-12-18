import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseLibrarySetup } from '../../lib/cloud/storage/cloudLibrary';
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
  it('takes a trimmed HTTPS address and nothing after the name', () => {
    expect(libraryAddress(` ${broker.slice(0, -1)} `).toString()).toBe(broker);
    expect(() => libraryAddress('http://studio-broker.azurewebsites.net')).toThrow(/https:\/\//);
    expect(() => libraryAddress(`${broker}?x=1`)).toThrow(/nothing after the name/);
    expect(() => libraryAddress('https://me:pw@studio-broker.azurewebsites.net')).toThrow(/nothing after the name/);
    expect(() => libraryAddress('studio-broker.azurewebsites.net')).toThrow(/library address/);
  });
});

describe('resolveLibrarySetup', () => {
  it('keeps the full setup code path without any network request, whatever the key order', async () => {
    const reordered = code({ serviceAddress: broker.slice(0, -1), clientId: ids.clientId, version: 1, tenantId: ids.tenantId });
    await expect(resolveLibrarySetup(reordered)).resolves.toEqual({ ...ids, serviceAddress: broker });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks the library anonymously and gives the same settings as its setup code', async () => {
    reply({ clientId: ids.clientId, extra: 'later field', version: 1, tenantId: ids.tenantId });
    const typed = ` ${broker.slice(0, -1)} `;
    await expect(resolveLibrarySetup(typed)).resolves.toEqual(parseLibrarySetup(code({ version: 1, ...ids, serviceAddress: broker.slice(0, -1) })));
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`${broker}${LIBRARY_SETUP_PATH}`);
    expect(LIBRARY_SETUP_PATH).toBe('library/connection');
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'error' });
    expect(new Headers(init?.headers).has('Authorization')).toBe(false);
  });

  it('asks for the update or the whole code when the library has no address-only endpoint yet', async () => {
    reply('', 404);
    await expect(resolveLibrarySetup(broker)).rejects.toMatchObject({ code: 'not-found', message: expect.stringMatching(/latest update.*-Update.*whole setup code/) });
    reply({ version: 2, ...ids });
    await expect(resolveLibrarySetup(broker)).rejects.toThrow(/latest update/);
  });

  it("explains a library it couldn't reach", async () => {
    reply('', 500);
    await expect(resolveLibrarySetup(broker)).rejects.toThrow(/Couldn't reach the library/);
    reply('', 302);
    await expect(resolveLibrarySetup(broker)).rejects.toThrow(/Couldn't reach the library/);
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    await expect(resolveLibrarySetup(broker)).rejects.toMatchObject({ code: 'network', message: expect.stringContaining("Couldn't reach the library") });
  });

  it("refuses a reply that doesn't answer like a library", async () => {
    for (const body of [{ version: 1, tenantId: 'nope', clientId: ids.clientId }, { version: 1, tenantId: ids.tenantId }, '<html>',
      JSON.stringify({ version: 1, ...ids, padding: 'x'.repeat(4096) })]) {
      reply(body);
      await expect(resolveLibrarySetup(broker)).rejects.toThrow(/didn't answer like a library/);
    }
  });

  it('cancels a browser response whose declared size exceeds the limit', async () => {
    const cancel = vi.fn(async () => undefined);
    fetchMock.mockResolvedValueOnce(new Response(new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode('x')); },
      cancel,
    }), { headers: { 'content-length': '4097' } }));
    await expect(resolveLibrarySetup(broker)).rejects.toThrow(/didn't answer like a library/);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('cancels a streamed browser response as soon as it crosses the limit', async () => {
    const cancel = vi.fn(async () => undefined);
    fetchMock.mockResolvedValueOnce(new Response(new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode('x'.repeat(4097))); },
      cancel,
    })));
    await expect(resolveLibrarySetup(broker)).rejects.toThrow(/didn't answer like a library/);
    expect(cancel).toHaveBeenCalledOnce();
  });
});

it('recognizes only a whole Stream Studio setup code in a scanned QR', () => {
  expect(isLibrarySetupCode(code({ version: 1, ...ids, serviceAddress: broker }))).toBe(true);
  expect(isLibrarySetupCode('https://example.com')).toBe(false);
  expect(isLibrarySetupCode('streamstudio-cloud-v1:broken')).toBe(false);
});
