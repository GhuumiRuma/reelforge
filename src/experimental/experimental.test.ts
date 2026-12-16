import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build, type Alias } from 'vite';
import { describe, expect, it } from 'vitest';
import config, { experimentalOnly, privateFeaturesPath } from '../../vite.config';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (path: string) => readFileSync(new URL(path, new URL('../../', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

/** Bundles one file of this section on its own, the way `vite build --mode <mode>` would. */
const bundle = (file: string, mode: string) =>
  build({
    root,
    mode,
    configFile: false,
    logLevel: 'silent',
    plugins: [experimentalOnly()],
    build: { write: false, emptyOutDir: false, rollupOptions: { input: fileURLToPath(new URL(file, import.meta.url)) } },
  });

describe('the Experimental features section', () => {
  it('stops every build but the experimental one that would include it', async () => {
    await expect(bundle('./features.ts', 'production')).rejects.toThrow(/only the experimental build/);
    await expect(bundle('./privateOff.ts', 'production')).rejects.toThrow(/only the experimental build/);
    await expect(bundle('./off.ts', 'production')).resolves.toBeTruthy();
    await expect(bundle('./features.ts', 'experimental')).resolves.toBeTruthy();
  });

  it('gives the public builds the empty stub for @experimental', () => {
    const target = (mode: string) => {
      const alias = config({ command: 'build', mode }).resolve?.alias as readonly Alias[];
      return alias[0].replacement.replaceAll('\\', '/');
    };
    expect(target('production')).toMatch(/\/src\/experimental\/off\.ts$/);
    expect(target('experimental')).toMatch(/\/src\/experimental\/index\.ts$/);
  });
});

describe('the private downloaders', () => {
  const unix = (path: string) => path.replaceAll('\\', '/');

  it('reach only an experimental build of a checkout that has them', () => {
    expect(unix(privateFeaturesPath('experimental', () => true))).toMatch(/\/src\/experimental\/private\/index\.ts$/);
    expect(unix(privateFeaturesPath('experimental', () => false))).toMatch(/\/src\/experimental\/privateOff\.ts$/);
    expect(unix(privateFeaturesPath('production', () => true))).toMatch(/\/src\/experimental\/privateOff\.ts$/);
    expect(unix(privateFeaturesPath('test', () => true))).toMatch(/\/src\/experimental\/privateOff\.ts$/);
  });

  it('are not in this repository, and Git ignores the folder they are cloned into', () => {
    for (const file of ['youtubeDownload.ts', 'socialDownload.ts']) {
      expect(existsSync(new URL(`./${file}`, import.meta.url))).toBe(false);
    }
    expect(read('.gitignore')).toMatch(/^src\/experimental\/private\/$/m);
  });

  it('are fetched with a read-only key, and tested, before the experimental APK is built', () => {
    const workflow = read('.github/workflows/experimental.yml');
    expect(workflow).toContain('secrets.PRIVATE_OVERLAY_KEY');
    expect(workflow).toContain('git@github.com:GhuumiRuma/reelforge-private.git src/experimental/private');
    expect(workflow).toContain('rm -f "$key"');
    const test = workflow.indexOf('npx vitest run src/experimental/private');
    expect(test).toBeGreaterThan(workflow.indexOf('Fetch the private Experimental code'));
    expect(test).toBeLessThan(workflow.indexOf('npm run build:android:experimental'));
  });
});

describe('the Experimental release', () => {
  it('is never published from this public repository', () => {
    const workflow = read('.github/workflows/experimental.yml');
    // An artifact or a release here would be public: the APK goes only to private storage.
    expect(workflow).not.toMatch(/upload-artifact|gh release|action-gh-release/);
    // Azure takes uploads only from this environment's jobs; its federated credential names it.
    expect(workflow).toMatch(/^ {4}environment: experimental$/m);
  });

  it('retains each private upload under its app version', () => {
    const workflow = read('.github/workflows/experimental.yml');
    expect(workflow).toContain('version_name="1.$BUILD_NUMBER-experimental"');
    expect(workflow).toContain('versioned_apk="ReelForge-Experimental-$version_name.apk"');
    expect(workflow).toContain('versioned_details="ReelForge-Experimental-$version_name.json"');
    expect(workflow).toContain('--arg fileName "$versioned_apk"');
    expect(workflow).toContain('upload "$apk" "$versioned_apk"');
    expect(workflow).toContain('upload "$details" "$versioned_details"');
    expect(workflow).toContain('upload "$apk" "$apk"');
    expect(workflow).toContain('upload "$details" "$details"');
    expect(workflow.indexOf('upload "$apk" "$versioned_apk"')).toBeLessThan(
      workflow.indexOf('upload "$details" "$versioned_details"'),
    );
  });
});
