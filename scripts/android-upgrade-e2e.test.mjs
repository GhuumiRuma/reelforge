import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { DevTools, retry } from './android-upgrade-e2e.mjs';

// Stands in for the WebView's DevTools endpoint: it refuses the WebSocket handshake, or accepts it and never answers.
async function endpoint({ refuse = false } = {}) {
  const sockets = new Set();
  const server = createServer((_, response) => response.writeHead(404).end());
  server.on('upgrade', (request, socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    if (refuse) {
      socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const drop = () => sockets.forEach((socket) => socket.destroy());
  return {
    url: `ws://127.0.0.1:${server.address().port}/devtools/page/test`,
    drop,
    close: () => new Promise((resolve) => {
      drop();
      server.close(resolve);
    }),
  };
}

// A wait that never settles once nothing else keeps Node busy ends the run with exit code 13 instead of a retry.
describe('the upgrade test’s WebView DevTools connection', () => {
  const cleanup = [];
  afterEach(async () => {
    for (const step of cleanup.splice(0).reverse()) await step();
  });

  it('fails at once when the WebView closes the socket before it opens', async () => {
    const server = await endpoint({ refuse: true });
    cleanup.push(server.close);

    await expect(DevTools.open(server.url, { timeoutMs: 60_000 })).rejects.toThrow('socket closed');
  });

  it('fails a command still waiting when the socket drops', async () => {
    const server = await endpoint();
    cleanup.push(server.close);
    const devtools = await DevTools.open(server.url);
    cleanup.push(() => devtools.close());

    const answer = devtools.send('Runtime.evaluate', { expression: '1' }, 60_000);
    server.drop();

    await expect(answer).rejects.toThrow('socket closed');
    expect(devtools.connected).toBe(false);
    await expect(devtools.send('Runtime.evaluate', { expression: '1' })).rejects.toThrow('socket closed');
  });

  it('gives up on a command that is never answered and drops its socket so the next attempt reconnects', async () => {
    const server = await endpoint();
    cleanup.push(server.close);
    const devtools = await DevTools.open(server.url);
    cleanup.push(() => devtools.close());

    await expect(devtools.send('Runtime.evaluate', { expression: '1' }, 50)).rejects.toThrow('no answer within 50 ms');
    expect(devtools.connected).toBe(false);
  });

  it('stops retrying at its deadline even when an attempt never settles', async () => {
    await expect(retry('WebView', () => new Promise(() => undefined), 100)).rejects.toThrow('WebView did not become ready');
  });
});
