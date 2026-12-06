#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
};
const baseline = option('baseline');
const candidate = option('candidate');
const packageName = option('package') ?? 'io.github.monicariverawork.reelforge.experimental';
if (!/^[A-Za-z0-9_.]+$/.test(packageName)) throw new Error(`The Android package name is invalid: ${packageName}`);
const recoveryPath = `ReelForge/Library/${packageName}`;
const expectedVersionCode = option('candidate-version-code');
if (!baseline || !candidate) {
  console.error(
    'Usage: node scripts/android-upgrade-e2e.mjs --baseline path.apk --candidate path.apk [--package app.id] [--candidate-version-code number]',
  );
  process.exit(2);
}

const adb = (...argv) => execFileSync('adb', argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const adbQuiet = (...argv) => {
  try {
    return { ok: true, output: adb(...argv) };
  } catch (error) {
    return { ok: false, output: `${error.stdout ?? ''}${error.stderr ?? ''}`.trim() };
  }
};
const retry = async (label, operation, timeoutMs = 60_000) => {
  const end = Date.now() + timeoutMs;
  let last;
  while (Date.now() < end) {
    try {
      const result = await operation();
      if (result !== false && result !== null) return result;
    } catch (error) {
      last = error;
    }
    await sleep(500);
  }
  throw new Error(`${label} did not become ready.${last ? ` ${last.message ?? last}` : ''}`);
};

class DevTools {
  #socket;
  #opened;
  #id = 0;
  #pending = new Map();
  #logs = [];

  static async connect() {
    const end = Date.now() + 60_000;
    while (Date.now() < end) {
      const pid = adbQuiet('shell', 'pidof', packageName);
      if (pid.ok && pid.output) {
        const processId = pid.output.split(/\s+/)[0];
        adbQuiet('forward', '--remove', 'tcp:9222');
        const forward = adbQuiet('forward', 'tcp:9222', `localabstract:webview_devtools_remote_${processId}`);
        if (forward.ok) {
          try {
            const response = await fetch('http://127.0.0.1:9222/json/list');
            if (response.ok) {
              const targets = await response.json();
              const page = targets.find((target) => target.type === 'page' && /^https:\/\/localhost/.test(target.url));
              if (page?.webSocketDebuggerUrl) return new DevTools(page.webSocketDebuggerUrl);
            }
          } catch {
            // The WebView is still starting its inspector socket.
          }
        }
      }
      await sleep(500);
    }
    throw new Error('The ReelForge WebView DevTools target was not available.');
  }

  constructor(url) {
    this.#socket = new WebSocket(url);
    this.#opened = once(this.#socket, 'open');
    this.#socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      if (message.method === 'Runtime.consoleAPICalled') {
        this.#logs.push(message.params.args.map((arg) => arg.value ?? arg.description ?? arg.type).join(' '));
        return;
      }
      const pending = this.#pending.get(message.id);
      if (!pending) return;
      this.#pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
    });
  }

  async ready() {
    await this.#opened;
    await this.send('Runtime.enable');
    await this.send('Page.enable');
    return this;
  }

  send(method, params = {}) {
    const id = ++this.#id;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const response = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (response.exceptionDetails) {
      throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text ?? 'WebView evaluation failed.');
    }
    return response.result.value;
  }

  close() {
    this.#socket.close();
  }

  logs() {
    return this.#logs.slice(-40);
  }
}

async function start() {
  const launched = adbQuiet('shell', 'monkey', '-p', packageName, '-c', 'android.intent.category.LAUNCHER', '1');
  if (!launched.ok || launched.output.includes('No activities found')) {
    throw new Error(`Could not launch ${packageName}: ${launched.output}`);
  }
  const devtools = await retry('WebView', async () => {
    const devtools = await DevTools.connect();
    return devtools.ready();
  });
  await retry('Home screen', () => devtools.evaluate(`document.readyState === 'complete' && !!document.querySelector('.home')`));
  return devtools;
}

async function readState(devtools) {
  return devtools.evaluate(`(async () => {
    const known = (await indexedDB.databases()).find((database) => database.name === 'reelforge');
    if (!known || !known.version) return { project: null, media: null, mediaName: null };
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('reelforge', known.version);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (!db.objectStoreNames.contains('projects') || !db.objectStoreNames.contains('media')) {
      db.close();
      return { project: null, media: null, mediaName: null };
    }
    const tx = db.transaction(['projects', 'media']);
    const projectRequest = tx.objectStore('projects').get('upgrade-e2e-project');
    const mediaRequest = tx.objectStore('media').get('upgrade-e2e-media');
    const done = new Promise((resolve) => {
      tx.oncomplete = resolve;
      tx.onerror = () => resolve();
    });
    const project = await new Promise((resolve, reject) => {
      const request = projectRequest;
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => reject(request.error);
    });
    const media = await new Promise((resolve, reject) => {
      const request = mediaRequest;
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => reject(request.error);
    });
    const result = { project: project?.name ?? null, media: media?.blob?.size ?? null, mediaName: media?.asset?.name ?? null };
    await done;
    db.close();
    return result;
  })()`);
}

async function seedLegacyState(devtools) {
  await devtools.evaluate(`(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('reelforge', 2);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains('projects')) database.createObjectStore('projects', { keyPath: 'id' });
        if (!database.objectStoreNames.contains('media')) database.createObjectStore('media');
        if (!database.objectStoreNames.contains('thumbs')) database.createObjectStore('thumbs', { keyPath: 'id' });
        if (!database.objectStoreNames.contains('peaks')) database.createObjectStore('peaks', { keyPath: 'id' });
        if (!database.objectStoreNames.contains('clips')) database.createObjectStore('clips', { keyPath: 'meta.id' });
        if (!database.objectStoreNames.contains('folders')) database.createObjectStore('folders', { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction(['projects', 'media'], 'readwrite');
    tx.objectStore('projects').put({
      id: 'upgrade-e2e-project',
      name: 'Android upgrade project',
      createdAt: 1,
      updatedAt: 2,
      version: 1,
      aspect: '9:16',
      fps: 30,
      background: { mode: 'blur', color: '#000000', blur: 0.6 },
      main: [],
      overlays: [],
      texts: [],
      audios: []
    });
    tx.objectStore('media').put({
      asset: {
        id: 'upgrade-e2e-media',
        name: 'upgrade.png',
        kind: 'image',
        mime: 'image/png',
        size: 3,
        duration: 0,
        width: 1,
        height: 1,
        hasAudio: false,
        canDecodeVideo: false,
        canDecodeAudio: false,
        createdAt: 1
      },
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })
    }, 'upgrade-e2e-media');
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    return true;
  })()`);
}

async function requireState(devtools, label) {
  try {
    return await retry(label, async () => {
      const state = await readState(devtools);
      return state.project === 'Android upgrade project' && state.media === 3 && state.mediaName === 'upgrade.png' ? state : false;
    });
  } catch (error) {
    const deviceState = await readState(devtools).catch((readError) => ({ readError: String(readError) }));
    const page = await devtools
      .evaluate(`(async () => {
        let recovery = null;
        try {
          const result = await Capacitor.Plugins.Filesystem.readFile({
            path: '${recoveryPath}/manifest.json',
            directory: 'DOCUMENTS',
            encoding: 'utf8'
          });
          recovery = { ok: true, size: result.data.length, preview: result.data.slice(0, 120) };
        } catch (error) {
          recovery = { ok: false, error: String(error?.message ?? error) };
        }
        return {
          recovery,
          text: document.body.innerText.slice(0, 1000),
          databases: await indexedDB.databases(),
          revision: localStorage.getItem('rf-library-mirror-revision-v2'),
          imported: localStorage.getItem('rf-library-imported-snapshot-v2')
        };
      })()`)
      .catch((pageError) => ({ pageError: String(pageError) }));
    const logcat = adbQuiet('logcat', '-d', '-t', '3000');
    const appLogs = logcat.output
      .split(/\r?\n/)
      .filter((line) => /reelforge|capacitor|chromium|filesystem/i.test(line))
      .slice(-120);
    console.error(JSON.stringify({ label, deviceState, page, console: devtools.logs(), logcat: appLogs }, null, 2));
    throw error;
  }
}

async function verifyRecoveryFiles() {
  return retry('package-owned recovery snapshot', () => {
    const manifest = adbQuiet('shell', 'test', '-f', `/sdcard/Documents/${recoveryPath}/manifest.json`);
    const chunks = adbQuiet(
      'shell',
      'sh',
      '-c',
      `find /sdcard/Documents/${recoveryPath}/chunks -type f -name '*.bin' 2>/dev/null | head -n 1`,
    );
    return manifest.ok && chunks.ok && chunks.output ? true : false;
  }, 90_000);
}

console.log(`Installing legacy baseline: ${baseline}`);
adbQuiet('uninstall', packageName);
const installBaseline = adbQuiet('install', '-r', baseline);
if (!installBaseline.ok) throw new Error(`Legacy APK install failed: ${installBaseline.output}`);

let devtools = await start();
await seedLegacyState(devtools);
await requireState(devtools, 'legacy IndexedDB seed');
devtools.close();
adb('shell', 'am', 'force-stop', packageName);

console.log(`Installing candidate update: ${candidate}`);
const installCandidate = adbQuiet('install', '-r', candidate);
if (!installCandidate.ok) throw new Error(`Candidate APK did not install as an update: ${installCandidate.output}`);
devtools = await start();
const retained = await requireState(devtools, 'IndexedDB after APK update');
await verifyRecoveryFiles();

const origin = 'https://localhost';
await devtools.send('Storage.clearDataForOrigin', { origin, storageTypes: 'indexeddb,local_storage' });
devtools.close();
await sleep(500);
adb('shell', 'am', 'force-stop', packageName);
await sleep(2500);

devtools = await start();
const recovered = await requireState(devtools, 'recovery after clearing WebView data');
devtools.close();
adb('shell', 'am', 'force-stop', packageName);

const packageInfo = adb('shell', 'dumpsys', 'package', packageName);
const installedVersion = packageInfo.match(/versionName=(\S+)/)?.[1] ?? 'unknown';
const installedVersionCode = packageInfo.match(/versionCode=(\d+)/)?.[1] ?? 'unknown';
if (expectedVersionCode && installedVersionCode !== expectedVersionCode) {
  throw new Error(`The installed APK has version code ${installedVersionCode}, expected ${expectedVersionCode}.`);
}
console.log(
  JSON.stringify({ package: packageName, installedVersion, installedVersionCode, retained, recovered, recoveryPath }),
);
