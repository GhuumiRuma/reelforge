# Build and operations

## Build modes

`vite.config.ts` produces two deployment shapes and two feature sets.

| Command | Web base | Feature adapter | Destination |
| --- | --- | --- | --- |
| `npm run dev` / `npm run build` | `/reelforge/` | `src/experimental/off.ts` | local Vite or GitHub Pages |
| `npm run dev:experimental` | `/reelforge/` | `src/experimental/index.ts` | local testing |
| `npm run build:android` | `/` | `src/experimental/off.ts` | Capacitor `dist` -> Android |
| `npm run build:android:experimental` | `/` | `src/experimental/index.ts` | Capacitor `dist` -> experimental Android build |

The `@experimental` alias is the only stable application entry into unreleased
code. For ordinary production builds the `rf-experimental-only` plugin fails if
any other file from `src/experimental/` reaches Vite's module graph. This prevents
an indirect import from bypassing the empty adapter.

`rf-legal-files` emits the repository's license and third-party notices into every
bundle. The PWA's navigation fallback explicitly excludes those files, so they open
as plain legal documents instead of being rewritten to `index.html`.

## PWA

`vite-plugin-pwa` generates the manifest and Workbox service worker:

- the app shell, CSS, JavaScript and a bounded set of font files are precached;
- captions/background workers and large WebAssembly/model payloads are excluded
  from the eager cache;
- workers and fonts gain runtime `CacheFirst` entries when used;
- `registerType: 'prompt'` keeps a waiting update under user control; and
- browser builds poll an installed worker registration hourly.

Capacitor builds intentionally skip service-worker registration. Their web files
are packaged into the APK and updated with the APK itself.

## TypeScript

`tsconfig.json` uses strict TypeScript with `noEmit`. It targets ES2022 and checks
both `src` and the Vite configuration. The path mapping for `@experimental` points
at the full typed API during type-checking; Vite swaps the runtime implementation
to `off.ts` for stable builds. The compile-time contract therefore stays identical
for both adapters.

## Capacitor and Android

`capacitor.config.ts` fixes the Android WebView origin at
`https://localhost`. IndexedDB storage is origin-scoped, so this value is a
backward-compatibility guarantee rather than a cosmetic URL choice.

The Capacitor sync step copies `dist` into Android assets and updates generated
plugin configuration. `android/app/src/main/.../MainActivity.java` is a thin
`BridgeActivity`; React remains the only UI implementation.

`android/app/build.gradle` creates:

- `release`: the public ReelForge package; and
- `experimental`: the same native shell with an
  `.experimental` application ID suffix, name override and version suffix.

The package IDs stay fixed at their original release identities so Android updates
replace the matching install. Both build types start from one WebView and signing
setup; their `.experimental` suffix keeps the two active IndexedDB data spaces
independent. On Android, `Documents/ReelForge/Library` remains only the common
parent directory. Each build writes below its full
Android package ID, so Stable and Experimental own separate recovery snapshots.
That is required on Android 11+, where Capacitor `Directory.Documents` exposes
only files owned by the calling package; older Android versions also benefit
because concurrent packages cannot replace the same manifest or chunk.
`manifest.json` is published atomically, `heads/*.json` is one versioned view
per WebView actor, and `chunks/*.bin` holds content-addressed blobs of at most
3 MiB. Every head and chunk is integrity checked. IndexedDB stores a logical
version per project/media/clip/folder plus deletion tombstones, so an old head
cannot resurrect deleted work. A normal same-package update keeps access to its
snapshot; Stable/Experimental transfers require an explicit backup restore.
Capacitor's native byte-range API migrates the earlier
`ReelForge-library.rfbackup` without loading the whole backup into the WebView.
Mirror updates reuse version-matched chunks after integrity checking them once
and preflight shared storage with a 64 MiB reserve before writing new chunks.
Projects whose referenced media is unavailable still restore as incomplete
documents instead of stopping the rest of the library.

Permissions are constrained to Internet, voice recording/audio configuration and
legacy storage access through Android 10. Android 7–10 checks those permissions
without prompting at launch; Home offers an explicit action to enable the
Documents recovery copy. FileProvider grants temporary access to files selected
for native sharing; it is not publicly exported.

## Stable Android workflow

`.github/workflows/android.yml` runs for pushes and manual dispatches:

1. install Node 24, Java 21 and npm dependencies;
2. run the tests and Android web build;
3. assemble the release APK;
4. inspect the finished APK's signer with `apksigner`;
5. upload the APK as a workflow artifact; and
6. on `main`, replace the `android-latest` release.

APK version code/name come from the Actions run number. Public releases require the
permanent signing key because Android's package updater accepts only the same
certificate. A fingerprint check reads the final package instead of trusting the
input keystore. Forks can create a one-off key for testing, but that APK cannot
update an installed ReelForge copy.

Every Android workflow run also runs `upgrade-e2e` on a real emulator. It builds
the current candidate and the legacy commit
`b91cbc4827c4312674438d2bc19157e4de6a3867` with one temporary test key, installs
the legacy Experimental APK, seeds IndexedDB with a project and source asset,
installs the candidate with `adb install -r`, and verifies the retained records.
It then clears only the WebView origin storage and verifies that the chunked
recovery directory restores the same project and asset.

When `android-latest` is replaced, the workflow carries its previous counted
downloads into an invisible `rf-banked-downloads` release-note marker. That marker
and the live asset count together preserve the cumulative statistic.

## Experimental Android workflow

`.github/workflows/experimental.yml` is private-by-construction around release
distribution:

- the source and build workflow are public, but the APK is not an artifact or
  GitHub release;
- signing, package ID and certificate are checked before upload;
- the APK and its metadata are retained under versioned names in a private
  Azure Blob container, then uploaded again under the fixed names used as latest
  aliases; and
- its JSON metadata is written only after the APK upload.

If signing or Azure settings are absent, the workflow deliberately reports a
warning and skips the corresponding stage. The original `.experimental` package
prevents experimental APKs from replacing stable ReelForge while allowing each
Experimental build to update the Experimental install already on the phone.

## GitHub Pages workflow

`.github/workflows/deploy.yml` runs the tests and normal production build on
`main`, uploads `dist` as a Pages artifact, then deploys that artifact through the
`github-pages` environment. Build and deploy are separate jobs so the deployment
environment receives only a validated package.

## Download statistics

`scripts/download-stats.mjs` is a dependency-free command-line module used by
`.github/workflows/download-stats.yml` and by `npm run downloads`.

The ledger on the separate `download-stats` branch stores:

- raw and adjusted running totals;
- UTC snapshot timestamps;
- release-replacement adjustments; and
- a monotonically non-decreasing series.

Each daily workflow snapshots GitHub's release assets. A drop can occur while a
release is being replaced, so `recordSnapshot` adds the lost count to an offset and
records the adjustment. Daily and weekly reports derive from interpolation between
those snapshots, while the Android workflow's release-note marker prevents normal
replacement drops from occurring.

The workflow serializes access with one concurrency group, writes a separate stats
worktree, and posts only the first missing weekly issue. Keeping data on another
branch prevents generated reports from triggering the application build.

## Icon generation

`node scripts/icons.mjs` generates PWA PNGs, the SVG favicon and Android launcher
icons from one signed-distance shape renderer. It writes binary PNG chunks directly
with Node's zlib module, so no image design dependency is required.

## Operational invariants

Do not change these independently:

- Android application ID, package signing certificate and release fingerprint;
- Capacitor WebView origin and existing on-device storage;
- stable/experimental build aliases and the experimental-only load guard;
- PWA base, manifest scope/start URL and deployed Pages path;
- `rf-banked-downloads` format and the stats ledger schema;
- license/notices emission and service-worker denylist.

Changes to one member of an invariant require explicit migration or coordinated
workflow, signing and deployment updates.
