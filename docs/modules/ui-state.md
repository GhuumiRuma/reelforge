# UI and editor state architecture

This guide covers the production TypeScript under `src/ui`, `src/state`, and
`src/experimental`. It describes how React screens, imperative preview/canvas code,
and Zustand state cooperate; the type and media/engine implementations are outside
this module, but their observable inputs and effects are called out where relevant.

## Runtime hierarchy

`App` selects the hash-routed top-level screen and keeps global feedback mounted:

```text
App
├─ Home | Studio | Editor | Camera | CloudExplorer
├─ ScreenRecorder           (capture and pending recording across routes)
├─ TaskPill                 (useEditor.task)
├─ Toasts                   (useEditor.toasts)
└─ DialogHost               (promise-based global dialogs)

Home
├─ header: ExperimentalButton? + SettingsButton
├─ update, backup-reminder, install, and codec notices
├─ project/clip actions: New project, Clip studio, Cloud files
├─ Projects: ProjectRow + canvas Cover
├─ Clips: ClipsLibrary
├─ BackupSheet?             (update reminder)
├─ home-dock                (the camera button, fixed at the bottom)
└─ SettingsButton > SettingsSheet > StorageAccountSheet | AppearanceSheet | BackupSheet

Studio
├─ source search or local-file selection
├─ YouTubePlayer | FilePlayer
├─ range/crop/background-removal controls
└─ progress, error, and saved-clip feedback

Camera
├─ .cam-stage: .cam-view (the live canvas) + Stage (touch layer, once ready)
├─ .cam-opening | .cam-problem      (opening status, or a problem with its way out)
├─ .cam-ui
│  ├─ header: TakeBar + close + Readout
│  ├─ .cam-rail: RailButton (flip, camera options, speed, timer, flash, mirror)
│  ├─ countdown
│  └─ .cam-bottom: color-pick hint | Tray + tabs + controls (undo, RecordButton, Next)
└─ .cam-busy                        (while the project is created)

CloudExplorer
├─ header: up/back, title, grid/list, refresh, storage account
├─ breadcrumbs, search, kind chips + "Include subfolders"
├─ body: connect | no-List | error | skeleton | empty | sort row + Item list + "Load more files"
├─ .cx-bar: selection actions, or transfer progress with Cancel
└─ CloudFileSheet? + StorageAccountSheet?   (portaled)

Editor
├─ TopBar
├─ Preview
├─ Transport
├─ Timeline
├─ Toolbar
└─ SheetHost
```

Hash routes are parsed as Home, `#/studio`, `#/camera`, `#/cloud`, or `#/p/<id>`.
`openProject` and `openStudio` push a Home entry so `goHome` can use browser
history. `openCamera` and `openCloud` do the same. Sheets and
dialogs register history entries independently through `useBack`: a platform Back
or Escape closes the top surface rather than leaving the route. When a sheet is
busy, its close handler returns `false`; `useBack` re-arms the history entry so a
long operation cannot be abandoned accidentally.

The camera and the cloud explorer exist to make a project, so they start one with
`openProject(id, { replace: true })`: the editor takes over their history entry,
and Back from it lands on Home rather than on a recording or a list that has been
used up. A replace takes whatever entry is on top, so a screen first closes its
sheets and awaits `afterClosing()` from `lib/back.ts`, which resolves once the
closed sheets and dialogs have unmounted and given their entries back.
`SettingsButton` does the same before it calls `openCloud` from the storage
sheet's "Browse files" button.

`ScreenRecorder` stops the capture tracks immediately but waits for
`whenBackStackClear` before handing the file to AssetAndy. This keeps an
active export and its finished-video sheet mounted. `openStudioSource`
passes a file and its origin in memory, once: `screen` starts in video mode,
while only `cloud` displays the temporary cloud source notice.

## Stores and ownership

### `useEditor`

`src/state/store.ts` owns the persistent editor session:

- `project` is the current normalized `Project`; `open` resets editor-local state,
  while `close` flushes saves before clearing it.
- `selectedId` identifies an existing main, overlay, text, or audio item. Every
  apply/undo/redo validates it with `findItem`; invalid selections become `null`.
- `sheet` and `sheetArg` route sheet UI. Root sheets remain open when selection
  changes only if they do not depend on an item; item sheets close.
- `past` and `future` contain at most 100 immutable project snapshots. `apply`
  always runs through Immer and normalization and clears redo for a new edit.
- `merge` coalesces repeated edits with the same key within 1.5 seconds. This is
  used for typing and slider sequences.
- `beginGesture` captures `gestureBase`. Gesture handlers can derive absolute
  values from that immutable start snapshot while the store applies each sample to
  the latest normalized draft. `endGesture` records one undo step only if the final
  project differs from the base. Undo/redo is blocked mid-gesture.
- `zoom` is timeline pixels per second, clamped to 8–800. Its initial value tries
  to fit about 80% of the viewport to project duration.
- `toasts` is a three-entry bounded queue with automatic dismissal. `task` is the
  single global progress operation rendered by `TaskPill`.

Project changes are debounced to IndexedDB for 600 ms. `flushSave`, visibility
changes, page hide, and editor teardown use the newest pending snapshot; failed
writes become error toasts. `useTime` is intentionally separate from `useEditor`
because preview time changes every frame. It stores `time` and `playing`, while
`src/state/runtime.ts` bridges that reactive state to the currently mounted
`PreviewEngine`.

`selectedItem(state)` resolves selection to `{ item, kind, index }`. UI code uses
`useSelected` for a shallow, stable React result and `updateItem` for an undoable
item mutation. Both avoid retaining stale item objects after normalization.

### `useTheme`

`src/state/theme.ts` owns three values: the saved preference (`system`, `light`,
or `dark`), the resolved `theme`, and the validated `look` (`style`, `accent`,
`corners`). Theme/Look storage failures are non-fatal. Initial state is read once,
`initTheme` applies it at startup, and a media-query listener re-resolves System
changes.

DOM application updates `data-theme`, the `rf-look` style element, and browser
metadata. Native Android additionally updates system bars through a lazy native
import. The plain HTML pre-paint path has a serialized CSS/background copy in
storage; `refreshSavedLook` rebuilds it after app updates.

### `useApp`

`useApp` in `src/state/app.ts` intentionally holds only transient shell state:
service-worker refresh readiness, the browser install prompt, and the update
callback. Module-level install listeners preserve an event that occurs before
Home mounts and clear it after installation.

## Editor and project lifecycle

1. `Editor` enters `loading` while `getProject` and referenced media assets load.
   Missing/corrupt storage moves to the `missing` recovery screen.
2. Assets trigger asynchronous thumbnail/peak generation. Playback state is reset,
   the normalized project is opened in `useEditor`, and the screen becomes ready.
3. A Home, camera, explorer, or library action can stage files with
   `setPendingImport`; `startProject` in `ui/actions.ts` saves an empty project,
   stages the files (and a playback speed for each) and opens it. `Editor`
   consumes the entry exactly once and passes the speeds to `importAndInsert`. The
   first import's undo snapshots are pruned so a brand-new project cannot be
   undone to an unusable empty state.
4. Leaving closes the sheet and waits for its back-stack rewind to settle, flushes
   pending persistence, and routes Home. Editor effect cleanup also closes the
   store so no late load can publish into a later project.
5. Top-bar rename is a normal project edit. The resolution chip re-loads export
   preferences when the export sheet closes, and Save opens the export sheet with
   an auto-started run.

The editor's global keyboard hook ignores text fields, dialogs, and sheet controls
where appropriate. It maps Space to play/pause, Ctrl/Cmd-Z/Y to history, Ctrl/Cmd-D
to duplicate, S to split, frame/second seeking to arrows, Home/End to duration
bounds, Delete/Backspace to delete, and Escape to clear selection only when no
modal back entry is active.

## Selection, sheets, and action flow

`Toolbar` is the action dispatcher. With no selection it renders root tools; with a
selection, `useSelected` supplies the item type, track kind, and index used to build
the available command list. Tool buttons expose active sheets with `aria-expanded`
and binary modes such as keyframes/flip/fill with `aria-pressed`.

Root tools that mean "the clip" resolve `targetMain`: an explicitly selected main
clip, otherwise the main clip under the playhead. Root Media, Audio, Captions,
Stickers, Canvas, and Export sheets are track-independent. Type-specific sheets
are accepted only by `FITS` predicates in `SheetHost`. Transition and existing
text-edit sheets identify their item through `sheetArg`; `SheetHost` closes the
sheet if undo/deletion makes the target invalid.

`ui/actions.ts` is the shared command layer used by toolbar, sheets, gestures, and
keyboard shortcuts:

- project/pending imports and main/overlay insertion;
- video/image/audio construction, library clip insertion, and color clips;
- split, delete, duplicate, rotate, flip, fit, keyframe, extract-audio, soundbite,
  replace, and freeze-frame commands;
- pose sampling/writing, where existing keyframes write at local playhead time and
  unkeyframed items update base transform/opacity;
- reusable-clip encoding and persistence;
- progress, cancellation identity, wake locks, and user feedback.

Commands read `useEditor.getState()` at invocation time so asynchronous callbacks
do not capture stale React state. Operations that load a library clip retain the
project ID and do not insert after the route changed. Destructive or storage-heavy
operations surface errors through toasts or the sheet's retry state rather than
throwing into React.

## Preview, timeline, and gesture semantics

### Preview

`Preview` mounts one `PreviewEngine` for the editor route and registers it in
`state/runtime.ts`. The engine receives the latest project imperatively, reports
play time/state, and exposes frame-space visual `quads`. `Preview` converts quads
to CSS-space selection boxes, corner controls, and guides.

Tap hit testing prefers the current selection, then overlays/text, then main
media. Main taps can select/deselect, while a selected text item can open its
editor. Pointer movement:

- waits past drag slop before manipulating a free visual layer;
- captures the original item/pose/playhead-local time;
- translates movement into normalized frame deltas;
- maps pinch/corner motion to scale and rotation;
- snaps near frame-center axes and quarter-turn rotations with haptics;
- writes keyframed poses at the current local time when keyframes already exist;
- commits one `beginGesture`/`endGesture` history entry.

React refs update selection handles outside render. Engine/render/store effects
perform cleanup, remove the global engine registration, disconnect resize
observation, and dispose canvas resources. Focus mode hides manipulation controls
and makes taps toggle playback.

### Timeline

`Timeline` paints ruler, main track, free lanes, thumbnails, waveform peaks,
selection handles, keyframes, transition markers, reorder/drop feedback, and the
fixed center playhead onto one canvas. `timelinePalette` provides appearance-aware
canvas colors, cached by theme/style/accent/corners because CSS properties are not
available to 2-D drawing code.

Project time maps through:

```text
x = canvasWidth / 2 + (time - playheadTime) * zoom
```

Main-item visual spans allocate half of each transition overlap to each neighbor;
storage timing remains normalized and unchanged. Free items are grouped into
vertical lanes. Empty text/audio lanes draw actionable hints.

Gesture modes are mutually exclusive:

- horizontal drag: scrub with velocity-derived inertia;
- vertical drag over free lanes: vertical lane scroll;
- edge/body handle: trim or long-press move;
- main long press: reorder with an insertion bar;
- second pointer: pinch zoom;
- mouse wheel: time movement, zoom with Ctrl/Cmd, or vertical scrolling.

Trim starts from an immutable original item and snaps to nearby edges while
respecting source and lane bounds. It uses engine peek at the moved edge. Moving a
free item also derives a lane from pointer y; main reorder commits only on release.
Edge autoscroll continues the same gesture while the pointer is near a side. Every
continuous trim/move closes its editor gesture on release or unmount, and
cancellation does not lose the accumulated valid state.

The canvas is keyboard-focusable and acts as an ARIA slider: time updates set
`aria-valuetext`, `aria-valuenow`, and `aria-valuemax`. Thumbnail/wave updates,
window resize, editor store changes, and appearance changes all schedule one
coalesced animation-frame redraw. Listening/observer/animation cleanup is
performed on unmount.

## Sheets and heavy operations

`Sheet` centralizes dialog focus, title IDs, scrim behavior, close controls, and
browser-back registration. It focuses its root if focus is still outside, marks
tall sheets as modal, and turns busy close attempts into explanatory toasts.

- **BackupSheet** is a discriminated state machine for estimate, save, check,
  preview, restore, share, saved, restored, and error. One AbortController at a
  time owns a `holdWakeLock` (taken again after a trip to another app) and
  prevents a new job during cleanup. A backup upload shows "Reconnecting" while
  a dropped block waits to be retried. Partial restores are retained and Home is
  refreshed from `finally`.
- **CaptionsSheet** derives source eligibility from audible video/voice/music,
  generates locally with progress/cancel, and atomically adds or replaces
  caption text. Existing placement/style survives regeneration.
- **ExportSheet** probes the chosen dimensions, exports in a run generation,
  revokes finished object URLs, supports direct Save auto-start, and can render
  the current playhead as a still.
- **AudioSheet** serializes music/SFX/library insertion. Voiceover first primes
  microphone permission and a meter context, then records from the playhead,
  optionally plays the muted/unmuted preview, downmixes to WAV, and imports a
  voice item. Cleanup restores audio session, tracks, context, and preview mute.
- **Studio** downloads/probes sources, keeps a range/crop/background-removal
  model, and encodes the selected range into the reusable clip library. Its
  YouTube iframe only accepts messages from the expected YouTube origin and
  matching content window; local players expose the same pause/time/range
  imperative contract.

Progress `null` means indeterminate. Global `task` covers editor import/export-like
work; sheet-local busy state owns controls and copy where the operation is tied to
a modal lifecycle. Wake locks and screen-on instructions protect long runs, and
abort is cooperative so native buffers and IndexedDB work can settle.

## Camera and cloud screens

Both are full-screen routes that exist to start a project. Neither writes to
`useEditor`: their state is local, and a project exists only once `startProject`
has saved it and the route has been replaced.

### Camera

`Camera` makes every decision. The live engine and the child components only
report what happened and render what they are given.

- `LiveState` (look and strength, green screen, backdrop, frame, mirror, and the
  placed stickers and text) lives in `liveReducer` from `engine/live/state.ts`.
  `useLiveSession` hands each new state to the session with `setState`. Where an
  item is drawn stays in a `QuadStore` outside React, so a drag redraws the
  selection box rather than the screen.
- Everything else is local state: the recorded `takes` (mirrored in a ref for async
  callbacks), the saved preferences (`rf-camera`, read with `loadPrefs` and cleaned
  by `cleanPrefs`), speed, the open tray, the selection, the text draft, the
  countdown, color-pick mode, and the `leaving` and `starting` flags.
- `useLiveSession` builds one `LiveSession` per mount and opens the front camera.
  It returns `ready`, `facing`, `canFlip`, `canTorch`, `cutout`, `recording` and
  the quads. A failure to start becomes a `problem` classified by
  `classifyLiveError`, with a way out: Try again when a retry can help, Pick a
  video instead, and Use your takes when some exist. A missing microphone only
  toasts, since a take may be silent. Unmounting calls `dispose`, which stops the
  recorder, the camera and mic tracks, the matte loop and the wake lock.
- Effects live in trays: Looks, MagicMirror, Green screen, Stickers, Text and Frames on the tab
  bar, Speed and Timer from the side rail. The trays read the effect registry
  through `useEffects`, so an effect added with `registerEffect` appears without a
  screen change. `Stage` is only the touch layer: it hit-tests the quads and
  reports select, raise, move, remove, edit, and a tapped color.
- While recording or counting down the screen is `busy`. Speed, Timer and Delete
  last are disabled, but Flip, Flash, Mirror and every effect tray stay live, which
  is how the picture is edited while filming. `MAX_ITEMS` caps stickers and text.
  There is no total duration cap. `cleanPrefs` ignores the old `limit` field
  but keeps the countdown and optional `stopAfter` timer. The readout adds up
  playback time, and each segment of `TakeBar` tracks its share of that total.
- Color picking (the pipette in `GreenTray`) hands the session `pictureOnly(state)`
  in place of the state, so the person taps the cloth in the camera's own picture
  rather than the keyed result. The side rail is hidden so the whole frame can be
  tapped, and the pipette is disabled while filming, because a take records what
  the session draws. A tap calls `sampleColor` and sets the key color, which
  retunes the key's strength and softness (see "Live camera path" in `engine.md`).
- Back undoes the innermost thing first: color picking, the countdown, the
  recording (it stops the take), the open tray, the selected item, then a "Discard
  this recording?" confirmation when any take exists, and only then leaves with
  `goHome`. It is registered with `useBack(!leaving && !starting, back)`. The X
  button (`close`) is the short way out: it ends only a pick, a countdown or a take
  in progress, then goes straight to the same confirmation, or leaves at once when
  no take exists.
- Next calls `finish`: put the trays away, stop the take, then `launch` the take
  files with `takeSpeeds`, so a slow or fast take keeps its speed. `launch` awaits
  `afterClosing()` before `startProject(files, { speeds, replace: true })`, and
  clears `starting` if the project could not be created so the person can try
  again. "Pick a video instead" takes the same path with picked files and no speeds.

### Cloud explorer

`CloudExplorer` is read-only: it lists, previews and downloads, and never writes
to the container.

- The connection comes from `readCloudConnection` and is read again when
  `StorageAccountSheet` closes. On mount, with no connection yet, it also awaits
  `restoreCloudConnection`, because a cold start can open the explorer before
  Android has handed back a kept sign-in. If the account or container changed, the folder,
  scope, selection and search reset. Listing is attempted only when
  `canListCloudFiles` allows it; otherwise a no-List state explains how to make a
  SAS with Read and List.
- One effect lists whenever the connection, `prefix`, scope or a refresh counter
  changes, and aborts the previous request. A listing is one page: a `/`
  delimiter gives the folders and files of one level, "Include subfolders" passes
  `null` for a flat view, and "Load more files" follows `nextMarker` and merges the
  page with `mergeEntries`. Search, the kind chips and the sort order run over
  what has loaded, and the count says "so far" while more remains.
- Opening a folder sets `prefix` and clears selection and search. One `useBack`
  entry stands for "inside a folder", so Back goes up a level before it leaves. In
  grid view the folders are a compact `.cx-folders` strip above the thumbnails, so
  the files keep the screen; in list view they are rows.
- Selection is a set of blob paths. The circle toggles a file. Once anything is
  selected a tap on any file toggles it; with nothing selected it opens
  `CloudFileSheet`. `Item` is memoised so transfer progress does not redraw a long
  listing. `Thumb` loads a real image or first frame only near the screen, and
  only for a SAS connection, because a Microsoft-signed one has no link to hand an
  image tag.
- Transfers run through `cloudTransfer.ts` under one `AbortController`
  (`transferAbort`), which also aborts on unmount. The `.cx-bar` shows the
  selection's count and size with Start project and Download, or, during a
  transfer, the file name, its place in the set, the percentage and Cancel. A
  download that finds files gone from the container says so and refreshes the list.
- Start project accepts only videos and photos (`isVisual`) and confirms above
  1 GiB. It then closes any sheet, awaits `afterClosing()` and calls
  `startProject(files, { replace: true })`.

## Appearance and theming

`appearance.ts` is the pure source of truth for style palettes, corners, accent
names, look validation, contrast adjustment, storage serialization, and override
CSS. `StyleDef` defines light/dark surfaces plus a contrast target. `accentSet`
preserves hue/saturation while moving lightness enough to satisfy text, filled
button, and selection contrast. The high-contrast style requests AAA contrast;
other styles request AA.

`themeTokens` and `sharedTokens` emit overrides only when a value differs from
the stylesheet. `lookCss` has a deliberately small character/literal vocabulary
because its serialized form can be read and applied by the pre-paint HTML path.
`SettingsButton` opens `SettingsSheet` in a body portal and routes its Azure
storage account, Appearance and Back up and restore rows into their sheets.
`StorageAccountSheet` offers Microsoft sign-in on Android and a container SAS
alternative. The Microsoft form asks for the container URL and application
(client) ID; the directory (tenant) ID sits under a disclosure and may stay empty
because `connectMicrosoftStorage` discovers it. Remembered details turn the form
into a one-tap reconnect card with "Use different details". On the full form,
"Stay signed in" both remembers the details and asks Android to keep the sign-in
encrypted. From the reconnect card the details stay remembered and the toggle only
decides whether to keep the sign-in. It starts on only when the remembered details
say the person chose it (`staySignedIn`): details saved by an earlier version,
whose toggle promised no tokens on disk, start it off. Access tokens stay
memory-only. SAS storage is session/device opt-in. The sheet verifies
access, asks `restoreCloudConnection` on mount for a kept sign-in, and uploads
selected files sequentially under `holdWakeLock`. While a dropped block waits to
be retried, its busy text says "Reconnecting". A file that still fails keeps it
and the files after it as `pending`, so one button sends only those; a
`signed-out` failure returns to the sign-in form with the files still pending. Its optional `onBrowse` adds a "Browse
files" button, which `SettingsButton` wires to close the sheet, await
`afterClosing()` and call `openCloud`; the SAS hint asks for List as well as Read,
Create and Write so the explorer can list the container. `BackupSheet` uses
the same connection for explicit backup uploads. The appearance miniature and
style tiles call the same derivation functions as the live page. `CanvasSheet` is
a separate editor canvas/background control and should not be confused with app
appearance.

The camera is dark whatever theme the app is in, because it sits over a live
picture. The `.cam` rule redeclares the dark surface, text, line, scrim and shadow
tokens, so the shared sliders, segments, switches and buttons inside it follow
without changes. It points `--accent` at `--accent-bright` so a chosen accent
color still reads on black. Corner radii of 5px or more inside it are still
written `calc(Npx * var(--rs))`, since `corners.test.ts` checks the whole
stylesheet.

`timelineTheme.ts` converts the same `Look` into canvas-only colors, deriving grip,
surface, transition-marker, and drop colors while caching by all appearance
inputs. Corner scale applies to larger radii in both CSS and canvas.

## Accessibility and cleanup assumptions

- Sliders, segmented controls, toggles, color swatches, progress bars, sheets,
  dialogs, and menus expose roles/pressed/checked/values as applicable.
- Hidden decorative icons use `aria-hidden`; purpose-bearing icon-only buttons
  have explicit labels. Sheet titles are linked with `aria-labelledby`.
- Pointer interactions have keyboard equivalents where selection/content is
  user-editable (slider arrows, crop-box arrows, global editor shortcuts).
- Native `<video>`/`<audio>` controls remain available for finished/source preview.
- The camera names its buttons for what they do now: the record button reads
  Start recording, Cancel countdown or Stop recording. Rail buttons expose
  `aria-pressed` and `aria-expanded`, and a tab points at its open tray with
  `aria-controls`. The take bar is decorative, so one polite live region says
  "Recording", the countdown and the take count. The explorer's folder path is a
  labelled `nav` that marks the current folder with `aria-current`, its select
  circles are pressed-state buttons named for the file, and the listing is
  `aria-busy` while it loads.
- Browser object URLs, resize/media listeners, history entries, wake locks, audio
  tracks/contexts, meters, animation frames, autoplay observers, and preview
  engines are owned by the effect or job that creates them and cleaned up on
  replacement, unmount, or abort. The same holds for the camera session (recorder,
  camera and mic tracks, matte loop) and for an explorer listing or transfer.
- Async effects use live/alive/project-ID/run-ID checks before publishing to
  avoid stale route, file-picker, model, or export responses.

## Experimental gating

`src/experimental` is shape-compatible in both builds:

- Experimental builds resolve `@experimental` to `index.ts`, which exposes
  `ExperimentalButton`.
- Public/non-experimental builds resolve it to `off.ts`, where `HomeButton` is
  `null`.
- The `Experimental` and `ExperimentalFeature` interfaces keep the alias contract
  identical. `FEATURES` is curated in `features.ts` and should list only behavior
  that is ready to try. A feature can name the `Experimental` slot it needs in
  `requires`; `availableFeatures(FEATURES, slots)` drops it when that slot is
  null.
- The YouTube, TikTok and Instagram downloaders come from the private checkout
  through `@experimental-private`, so an experimental build without
  `src/experimental/private` (such as local `dev:experimental`) leaves them out of
  the sheet instead of advertising downloads it can't do. The cloud library
  quick-connect feature needs no slot and is always listed.
- `ExperimentalButton` portals `ExperimentalSheet` to `document.body`, explains
  build/project isolation, lists the available features, and reports the build ID.

## File, component, and action index

### State

| File | Main exports and responsibilities |
| --- | --- |
| `state/app.ts` | `useApp`, install/update shell state, `BeforeInstallPromptEvent` |
| `state/store.ts` | `useEditor`, `useTime`, `SheetId`, project history/selection/sheet/zoom/toast/task actions, `flushSave`, `selectedItem`, imperative `toast` |
| `state/runtime.ts` | `setEngine`, `getEngine`, `duration`, `seek`, `now`, `togglePlay`, `pause` |
| `state/appearance.ts` | `Look`, style/corner definitions, look parsing/merging/serialization, accent contrast, token/CSS generation |
| `state/theme.ts` | `useTheme`, preference resolution, storage, DOM/native appearance commit, `initTheme` |

### Screens, shared UI, and canvas components

| File | Main exports and responsibilities |
| --- | --- |
| `ui/Home.tsx` | `Home`, update/install/backup notices, project rows/covers, new-project handoff, Cloud files tile, bottom camera dock |
| `ui/Editor.tsx` | `Editor`, `leave`, top bar/transport/time, editor keyboard shortcuts |
| `ui/Studio.tsx` | `Studio`, source discovery/download, crop/range/save, YouTube and local players |
| `ui/Camera.tsx` | `Camera`, recording/effect/take state, tray and back handling, finish and project launch |
| `ui/CloudExplorer.tsx` | `CloudExplorer`, paged folder listing, search/filter/sort, selection, cancellable download and start-project transfers |
| `ui/CloudFileSheet.tsx` | `CloudFileSheet`, file details, on-demand preview, download and start-project actions |
| `ui/Preview.tsx` | `Preview`, engine lifecycle, frame hit testing, selection overlay and pose gestures |
| `ui/Timeline.tsx` | `Timeline`, canvas drawing, scrub/zoom/scroll, trim/move/reorder and cleanup |
| `ui/Toolbar.tsx` | `Toolbar`, root/item tool descriptors and shared command dispatch |
| `ui/actions.ts` | import/insert, selection-edit, audio/pose/keyframe, freeze/replace/library/save commands; `startProject`, `setPendingImport`, `takePendingImport` |
| `ui/Clips.tsx` | `ClipsLibrary`, folder/search/filter management, clip preview/share/save/new-project actions |
| `ui/BackupSheet.tsx` | `BackupSheet`, cancellable save/check/share/restore state machine |
| `ui/StorageAccountSheet.tsx` | `StorageAccountSheet`, Azure container connection, optional Browse files entry and explicit file uploads |
| `ui/AppearanceSheet.tsx` | `AppearanceSheet`, style/accent/corner previews and controls |
| `ui/BackgroundRemovalControls.tsx` | controlled color/subject cutout settings and model progress |
| `ui/SettingsButton.tsx` | header settings entry point, storage status, body-portal settings flows, and the hand-off to Cloud files |
| `ui/common.tsx` | `useSelected`, `updateItem`, `Sheet`, `Slider`, segmented/swatch/toggle/progress controls, preference persistence |
| `ui/dialog.tsx` | `confirmDialog`, `promptDialog`, `menuDialog`, `DialogHost` |
| `ui/timelineTheme.ts` | canvas palette and contrast/corner derivation |

### Camera components

| File | Main exports and responsibilities |
| --- | --- |
| `ui/camera/useLiveSession.ts` | `useLiveSession`, `LiveCamera`, `QuadStore`: one `LiveSession` per mount, open/flip/torch/retry, problem classification, disposal |
| `ui/camera/Stage.tsx` | `Stage`: touch layer for drag, pinch, raise, remove, edit and color pick over the live picture |
| `ui/camera/Controls.tsx` | `TakeBar`, `Readout`, `RecordButton`, `RailButton`, `TabButton`, `TRAY_ID` |
| `ui/camera/Tray.tsx` | `Tray`, `Tiles`, `Tile`: the shared tray frame and effect tiles |
| `ui/camera/EffectTrays.tsx` | `useEffects` (registry as external store), `LooksTray`, `FramesTray`, `StickersTray` |
| `ui/camera/GreenTray.tsx` | `GreenTray`: Off, Green screen or Auto cutout, key color with an eyedropper (off while filming), backdrop tiles (and a photo or video of your own), fine-tune sliders |
| `ui/camera/TextTray.tsx` | `TextTray`, `TextDraft`, `EMPTY_DRAFT`: type text, pick a preset from the editor's `TEXT_PRESETS`, change placed text; an unplaced draft survives closing the tray |
| `ui/camera/TimerTray.tsx` | `TimerTray`, `SpeedTray`: countdown, stop-after and per-take speed |
| `ui/camera/preview.ts` | `tileArt`: the swatch or art each effect tile shows |

### Editor sheets

| File | Main exports and responsibilities |
| --- | --- |
| `ui/sheets/index.tsx` | `SheetHost`, target predicates, invalid-target closure and sheet routing |
| `ui/sheets/MediaSheet.tsx` | project/library/fresh media and color insertion for main/overlay |
| `ui/sheets/AudioSheet.tsx` | music, saved/SFX audio, original sound toggle, microphone voiceover |
| `ui/sheets/CanvasSheet.tsx` | project aspect, all-main-clip fit, background blur/color |
| `ui/sheets/CaptionsSheet.tsx` | local transcription, caption options/style/replacement, SRT export/delete |
| `ui/sheets/CropSheet.tsx` | source still loading, color picking, fractional crop geometry/pointer and keyboard edit |
| `ui/sheets/ExportSheet.tsx` | `resolutionLabel`, `shareOrDownload`, `ExportSheet`, capability/progress/export/still states |
| `ui/sheets/SoundbiteSheet.tsx` | source-range validation, audio-track insertion, encoded-file sharing/download |
| `ui/sheets/ClipSheets.tsx` | speed, volume, animation, filter previews, adjust, motion, mask, opacity, background removal, color, transition |
| `ui/sheets/TextSheets.tsx` | `presetStyle`, `PresetTiles`, `TextEditSheet`, `TextStyleSheet`, `StickerSheet` |

### Experimental

| File | Main exports and responsibilities |
| --- | --- |
| `experimental/types.ts` | `ExperimentalFeature` (with its optional `requires` slot) and build-neutral `Experimental` contract |
| `experimental/features.ts` | ordered feature list; `availableFeatures` drops features whose slot is null |
| `experimental/ExperimentalSheet.tsx` | `ExperimentalButton` and portal feature sheet; lists `availableFeatures(FEATURES, privateFeatures)` |
| `experimental/index.ts` | experimental build implementation of the alias; spreads `privateFeatures` from `@experimental-private` |
| `experimental/off.ts` | public/off build implementation of the alias |
| `experimental/privateOff.ts` | all-null stand-in for the private downloaders when `src/experimental/private` isn't cloned |
