# ReelForge

A full video editor for content creators that runs on your phone. Edit, caption and export without an account, automatic uploads, an app-added watermark or subscription. Creators can optionally add their own image watermark to a project. Everything, including speech-to-text and video encoding, happens on the device.

**Open it:** https://ghuumiruma.github.io/reelforge/

## Install it on your phone

- **Android app (Samsung and other Android phones):** on the phone, open the [Latest Android app release](https://github.com/GhuumiRuma/reelforge/releases/tag/android-latest) and tap **ReelForge.apk**. Open the downloaded file and tap **Install**. The first time, Android asks you to allow installs from your browser (on Samsung: **Settings → Apps → Special access → Install unknown apps**). New versions install right over the old one and keep your projects and clips, so don't uninstall first (see [Updating the Android app](#updating-the-android-app)). Only the Android app, and a desktop app that hosts ReelForge with its own networking (see [Hosting ReelForge in another app](#hosting-reelforge-in-another-app)), can search YouTube. Downloading from YouTube, TikTok and Instagram is only in [ReelForge Experimental](#experimental-features).
- **iPhone:** open the link in Safari, tap **Share**, then **Add to Home Screen**.
- **Android, desktop or any browser:** open the link in Chrome, tap the **⋮** menu, then **Install app** (or **Add to Home screen**).

After the first visit it works offline. Auto-captions download a speech model (about 65 MB) the first time you use them.

## Updating the Android app

Install the new **ReelForge.apk** right over the app you already have. Android shows **Update**, and your projects, clips and settings stay. **Don't uninstall first**: that deletes everything the app has stored. After an update, the app offers to [back up your work](#back-up-and-restore).

**One-time package exception:** a short-lived public-alias build used `io.github.ghuumiruma.reelforge` (and its `.experimental` variant). ReelForge restores the established `io.github.monicariverawork.reelforge` package so later APKs update it in place. If you installed the public-alias copy, make a backup there, restore it in this app, check that everything is there, and then remove the duplicate. Stable and Experimental require the same explicit transfer between their separate packages.

If Android says **App not installed** because the app **conflicts with an existing package**, your copy of ReelForge comes from one of the first builds. Each of those was signed with a different key, so Android can't see the new app as an update of it, and they have no backup button. Save your finished videos to your camera roll, uninstall once (that deletes the projects stored in the app), then install the new version. Every build from here on installs over the one before it.

## What you can do

- **Clips:** import videos, photos and audio, then trim, split, duplicate, reorder, replace, rotate, flip, freeze a frame, extract the audio and make soundbites. Save any piece of a clip to **My clips** and reuse it in this or any other project.
- **Camera:** film vertical takes inside the app with live looks, a green screen or automatic cutout over a backdrop, stickers, text and frames, then start a project from them. See [Record with the camera](#record-with-the-camera).
- **Cloud files:** browse the folders in your connected Azure container, preview a file and download what you pick. See [Browse your cloud files](#browse-your-cloud-files).
- **Speed:** 0.1× to 10×, with pitch that follows the speed.
- **Canvas:** 9:16, 16:9, 1:1, 4:5, 3:4, 4:3 and 21:9; fit or fill; a blurred or solid color background.
- **Text and stickers:** styled text presets, 12 fonts, outline, shadow, background, emoji stickers, and in and out animations.
- **Auto-captions:** word-timed captions with karaoke-style highlighting, generated on the device, with SRT export.
- **Audio:** music, voiceover recording, built-in sound effects, volume, fades and mute.
- **Look:** 20 filters, 12 adjustments (brightness, contrast, saturation, warmth and more), crop, masks, blend modes, opacity, green screen and automatic on-device subject cutouts.
- **Motion:** 17 transitions, Ken Burns zoom and pan, and keyframes for position, scale, rotation and opacity.
- **Layers:** picture-in-picture overlays, text and audio tracks.
- **Export:** MP4 at up to 4K and 60 fps with a size estimate, then share straight to TikTok, Instagram or YouTube. You can also save a single frame as a thumbnail.
- **Safety net:** unlimited undo and redo, and autosave of every project to the device.
- **Make it yours:** the app follows your phone's light or dark setting and uses a pink accent until you change it. Tap **Settings** at the top of the home screen, then **Appearance** to choose:
  - **Mode:** System default, Light or Dark.
  - **Style:** Standard (the original look), Pure (true black and neutral grays), Warm (soft, paper-like tones), Slate (cool blue-gray) or High contrast (the strongest text and clear borders).
  - **Accent color:** one of 15 swatches (Pink, Red, Orange, Amber, Lime, Green, Mint, Teal, Sky, Blue, Indigo, Violet, Magenta, Copper or Graphite), or any color of your own with the color picker. Where a color would make text hard to read, it is adjusted a little for you.
  - **Corners:** Sharp, Standard or Round.

  A live preview at the top of the sheet shows each change, and **Reset to default** brings back the original look. Your choices are saved on the device, apply everywhere (including the timeline) and are used again the next time you open the app. If you never change anything, nothing is saved. A [backup](#back-up-and-restore) includes these choices, and restoring it on a new install brings them back.

## Start a project

Tap **New project** to select one or more saved clips, images, or GIFs. **Add from device** lets you mix in files from your phone or computer. Selections go on the timeline in the order you pick them. GIFs use the editor's existing still-image import. To start from a single library item, use its menu and tap **Edit in a new project**.

## MagicMirror

Open **MagicMirror** on Home to save named looks with foundation, blush, contour, highlight, brows, eye, lash, and lip makeup. In the camera, open **MagicMirror** and apply a look before or during a take; the recorded video includes the effect. To add makeup to footage you already have, select a video or image on the timeline, tap **MagicMirror**, and apply a look. Editor makeup is non-destructive and included in preview and export. The tracker processes one face entirely on your device and leaves frames without a detected face unchanged.

## AssetAndy

Tap **AssetAndy** on the home screen to find and clip assets. This is ReelForge's existing clip studio, not an integration with the separate AssetAndy project, which is still planned.

The globe opens a DuckDuckGo-powered browser inside the Android app. Tap **Use link** to bring the current page address back to the search box, then submit it; supported video and direct media links can be collected as described below. Other websites may not provide a usable media link. In the web version the globe opens DuckDuckGo in a separate tab; copy and paste a link back into ReelForge.

The screen button starts screen sharing and recording in browsers that support it. Choose the tab, window or screen in the system prompt; audio depends on the browser and selected source. The floating **Stop and use** button stops recording immediately, even on another screen. If a sheet or dialog is open, the recording waits in memory until you close it. You can finish an export and download or share it before AssetAndy opens the recording as a video clip.

Android's embedded app does not currently support this recorder or an overlay outside ReelForge: use the phone's screen recorder and import its file instead. Screen recordings may contain sensitive information; only record content you have permission to use.

To record a snippet, tap the video-camera button and allow camera and microphone access. Switch on **Auto cutout** before or during recording to preview the person against a plain background. Tap **Stop and use video** to trim and save the take. The cutout setting applies to the whole clip and stays editable; the original picture and sound are preserved. For footage you already recorded, open the file and choose **Remove background → Auto**.

1. **Find a video.** In the Android app (or a desktop app that hosts ReelForge), type in the search box to search YouTube, or paste a YouTube link. Paste a YouTube link to watch it, paste a direct link to a video or audio file, or tap the folder button to open a file from your device. In [ReelForge Experimental](#experimental-features) you can also paste a TikTok or Instagram link, and the video downloads straight away (public posts only; for an Instagram carousel, the link's `img_index` picks the item, otherwise its first video).
2. **Mark the clip.** Play the video and tap **Now** to set the start and end, or type the times. Tap **Play the clip** to check it.
3. **Choose video or audio,** and pick a crop shape (9:16, 1:1, 4:5, 16:9 or free). Drag the box to move it; drag its corner to resize it.
4. **YouTube videos** download first, but only in [ReelForge Experimental](#experimental-features) (Android app and host apps): pick 360p, 720p or 1080p and tap **Download to crop and clip**. Android keeps the download running when ReelForge is in the background or closed; reopen Clip studio when the download-ready notification appears. In a host app, keep Clip studio open until the download finishes. Your start and end stay marked. ReelForge, the website and the public APK play YouTube links but don't download them; open a file from your device to clip it.
5. **Choose Remove background** if needed: **Color** keys out green, blue or any picked color; **Auto** works best with a clearly separated person in portrait view. The automatic model downloads once, and the source file is never uploaded or changed.
6. **Name it, pick a folder and tap Save.** Video clips are saved as MP4 and audio clips as .m4a (or .wav). Background-removal choices are restored when that clip is added to a ReelForge project.

Saved clips appear under **Clips** on the home screen. There you can make folders, filter by video or audio, search, play, share, save to the device (Documents/ReelForge in the Android app), rename, move, delete, or open a clip in a new editing project. While you edit, the same clips are in **My clips** (see below).

Only download and clip videos you own or have permission to use, and follow the Terms of Service of YouTube, TikTok and Instagram. These sites change how they serve videos from time to time, so searches or downloads may stop working until the app is updated.

## Record with the camera

Tap the camera button at the bottom of the home screen to film a vertical video the way you would in TikTok or Instagram Reels, then start a project from it. Allow camera and microphone access when asked. Browsers only offer the camera on a secure page, so use the installed app or the HTTPS site. If the microphone is unavailable the camera still records, without sound.

- **Record:** tap the red button to start a take and tap it again to stop. Each take is a segment in the bar across the top, and the counter shows the length of the finished video against **Longest video** (15 seconds, 1 minute or 3 minutes). The undo button beside the record button deletes the last take.
- **Edit while you film:** the tabs under the picture change what is recorded, and they keep working during a take.
  - **Looks:** the 20 filters at the strength you choose.
  - **Green screen:** choose **Green screen** to remove a green or blue screen, or any color you tap on the picture with the eyedropper, or **Auto green screen** to find your outline without a screen. Auto green screen starts with a green transparency checker, then lets you replace it with a solid color, a gradient, an animated scene, a blurred copy of your own room or a photo/video from your device.
  - **Stickers** and **Text:** add emoji, badges and styled text, then drag, pinch and twist them on the picture. Tap one to select it, then delete it or, for text, change what it says.
  - **Frames:** vignette, film, neon, camcorder, polaroid and cinema bars.
- **Side buttons:** flip between cameras; open **Options** for full-view framing, zoom and every focus/exposure/lens control the device reports; set the speed the next take plays at (0.3× to 3×; you still film in real time); set a 3 or 10 second countdown; stop each take after 5 to 30 seconds of finished video; switch the flash on (when the camera has one); and mirror the picture. Pinch an empty part of the picture to change zoom. Speed and the timer are locked while a take is running.
- **Next:** tap **Next** to open a new project with every take as a clip, in the order you filmed them. The speed you picked for a take is the speed of its clip. The effects are baked into each take, so what you saw is what you get, and each clip stays an ordinary clip you can trim, split, caption and restyle. If the camera can't open (access refused, no camera, or a page that isn't secure), the screen says why and **Pick a video instead** starts a project from a file.

Nothing is uploaded. Auto cutout runs the on-device model that Clip studio uses and downloads it once the first time. Going back with takes recorded asks before it discards them.

New effects are one `registerEffect` call in `src/engine/live/effects.ts`; see [the engine notes](docs/modules/engine.md#live-camera-path).

## Browse your cloud files

Once a storage account is connected (see [Back up and restore](#back-up-and-restore)), tap **Cloud files** on the home screen to look inside the container the way you would in a file explorer.

- **Look around:** open folders, move up with the breadcrumb or the back arrow, switch between a grid of thumbnails and a list, sort by name, newest or largest, and filter to videos, photos or audio. The search box filters the folder you are in; turn on **Include subfolders** to list and search every file below it in one view.
- **On this date:** beside Sort, pick a day and tap **Apply** to show only files from that date, or choose **Date range** for several days. Combine it with **Videos** to see only videos filmed that day. Video dates come from timestamped names such as `Clip-2026-12-10-223120.mp4` (also `Recording-` and `Video-`), not upload dates; videos without an identifiable filming date are excluded. Other files use their cloud date. Clear the date filter to show all dates again. Filters apply to loaded files; use **Load more files** if offered.
- **Pick files:** tap the circle on a file to select it, and once anything is selected, tapping any file adds or removes it. With nothing selected, tapping a file opens its details, with a preview of photos, video and audio that loads only when you ask for it.
- **Download:** **Download** saves the selection to the device: to `Documents/ReelForge/Cloud` in the Android app, never replacing a file that is already there, and as ordinary browser downloads in a browser. Keep ReelForge open while it runs; progress and **Cancel** stay on screen.
- **Start project:** with videos or photos selected, **Start project** fetches them and opens a new project with each as a clip.
- **Extract in Clip studio:** open one cloud file as a temporary source without creating a project or saving the original to your device. Mark a range, crop if needed, and save just the extract to your ReelForge library. Leaving Clip studio discards the temporary source.
- **Local history:** files show **Downloaded** and **Project created** after those actions succeed on this device. These independent markers survive restarts, are not uploaded or shared between devices, and do not infer past actions. They describe completed actions, not whether a download or project still exists. In a browser, Downloaded means the file was handed to the browser's download manager. Clearing app/site data clears this history.

Browsing needs a connection that is allowed to list files. A Microsoft sign-in with **Storage Blob Data Reader** or **Contributor** can. A container SAS must include **List** as well as Read, Create and Write; if it does not, the screen tells you and shows how to make a new one.

## Make a soundbite

1. Tap a video clip on the timeline, then tap **Soundbite**.
2. Type where the soundbite starts and ends, counted from the beginning of the clip's original video. `42.5` is 42.5 seconds and `102.5` is 1:02.5, so you don't need a colon (`1:02.5` works too).
3. Tap **Add to audio track** to place it at the playhead, or **Save audio file** to share or download it as an .m4a file (or .wav if the device can't make .m4a files).

The clip keeps its own sound, so move the soundbite or mute the clip if you hear both at once.

## Chop up clips and reuse the pieces

1. **Split.** Move the playhead to where you want the cut and tap **Split** (the scissors), or press `S`. With nothing selected it cuts the main-track clip under the playhead; select an overlay or audio clip first to cut that one. Drag a clip's edges to trim it. Touch and hold a clip for a moment, then drag it to move or reorder it.
2. **Save a piece.** Select a video or audio clip and tap **Save clip**. Name it and tap **Save**. It is saved between the clip's edges, so split and trim first to get just the bit you want.
3. **Reuse it.** Tap **Media** or **Overlay** for video bits, or **Audio** for audio bits, then pick one under **My clips**. On the main track a video bit goes in at the clip edge nearest the playhead; as an overlay it goes in at the playhead. Audio bits go on the audio track at the playhead.

Saved pieces are the same clips as under **Clips** on the home screen, so you can use them in any project. A saved piece is the original footage between the clip's edges. Its background-removal choice is kept, but speed, filters, volume and other changes are not included; the toast tells you when speed was left out.

## Back up and restore

Tap **Settings** at the top of the home screen, then **Back up and restore**.

- **Connect Azure Blob Storage:** in the Android app, open **Settings → Cloud storage**, choose **Microsoft sign-in**, and enter the container URL (without a SAS) and your app registration's application (client) ID. ReelForge finds the directory (tenant) ID from the storage account; enter it under **Directory (tenant) ID** only if that fails. Your browser handles sign-in. With **Stay signed in** on, ReelForge remembers those details (never a password or SAS) and Android keeps the sign-in encrypted on the phone, so ReelForge reconnects by itself when it opens; if that sign-in ever ends, signing in again is one tap. With it off, the sign-in lasts until ReelForge closes. Details you remembered in an earlier version still sign in with one tap; turn on **Stay signed in** once to stop signing in every time. See [Microsoft storage setup](#microsoft-storage-setup) below.
- **Container SAS alternative:** the browser and Android app also accept a container SAS generated in Azure with Read, Create and Write permissions, plus List if you want to [browse your cloud files](#browse-your-cloud-files). Use a short-lived URL for one container, never an account key. Session/device persistence is opt-in; the SAS is excluded from backups. **Disconnect** removes the Microsoft sign-in from ReelForge, including one kept on the phone, or the saved SAS, without signing your browser out of Microsoft.
- **Save a backup** (**Download a backup** in a browser) writes one `.rfbackup` file with your projects and folders, the videos, photos and audio they use, your saved clips and your settings. The sheet shows how big it will be first, and with all your footage in it, it can be large. Turn off **Include videos, photos and clips** for a small file that has only your project layouts and settings.
- **Upload a backup** writes that file directly to the connected Azure container in bounded pieces and shows progress. You can also choose **Upload files** in **Storage account** to send other finished files. Nothing uploads until you choose the upload action. The screen stays on while an upload runs. If the connection drops, for example when the phone changes networks, the upload waits until ReelForge is back on screen and online, then continues from the piece that failed. If a file still can't be sent, **Storage account** offers to upload just the files that didn't finish.
- In the Android app the file is saved to `Documents/ReelForge`. Tap **Share a copy** to send it to Google Drive, email or anywhere else, and keep a copy off the phone: a backup that lives only on the phone is lost along with it. Sharing makes a temporary copy first, so it needs that much free space again, and the app deletes old temporary copies the next time you share.
- The Android app refreshes a package-owned recovery directory below `Documents/ReelForge/Library` after project, clip or media changes. Stable and Experimental use separate package paths, so Android scoped storage and concurrent writers cannot make the builds replace each other's snapshot. The same package reads its own directory after an in-place APK update. Versioned deletions prevent an old snapshot from resurrecting removed work, and the previous single `ReelForge-library.rfbackup` is migrated automatically. Use an explicit saved or shared backup to move a library between Stable and Experimental. Keep a separate off-device backup too: uninstalling or losing the phone can remove Documents.
- **Restore from a backup** shows what is in the file before it changes anything. A restore only adds: nothing already in the app is deleted, a project is replaced only when the backup's copy is newer, and a setting is filled in only when it is missing. Restoring the same file again changes nothing.
- After an update, the Android app asks **Back up now** if it holds projects or clips and you haven't made a backup in the last 7 days.

A backup isn't encrypted, so anyone who can open a downloaded or uploaded copy can open your projects. Use a private Azure container and keep the SAS URL protected.

### Microsoft storage setup

Use an existing Microsoft Entra app registration in your storage account's tenant:

1. Under **Authentication → Add a platform → Mobile and desktop applications**, add `io.github.monicariverawork.reelforge://oauth2redirect` for ReelForge and `io.github.monicariverawork.reelforge.experimental://oauth2redirect` for Experimental. These are native public-client redirects, not Web or SPA redirects; no client secret is needed.
2. Under **API permissions**, add **Azure Storage → Delegated permissions → user_impersonation**. Grant consent if tenant policy requires it. Sign-in uses authorization code with S256 PKCE through Android's browser, via AppAuth; tokens never cross into the WebView. A refresh token is written to disk only with **Stay signed in**, encrypted with an AES key that the Android Keystore holds, in app-private storage that device backups skip.
3. Assign **Storage Blob Data Contributor** to the signed-in user or their group at the container or account scope. Ordinary **Contributor** and roles assigned only to the service principal do not authorize delegated user access. New role assignments can take time to propagate.
4. Enter the registration's application (client) ID and an existing `https://account.blob.core.windows.net/container` URL in ReelForge. ReelForge reads the directory (tenant) ID from the storage account, which names it when asked without credentials; enter it under **Directory (tenant) ID** only if that fails. The app verifies access before connecting. Uploads and backup uploads remain explicit actions and use the same connection.

If Azure refuses the connection, ReelForge shows Azure's reason, such as a missing role, a storage firewall that blocks your network, a container that doesn't exist, or an account with Shared Key access turned off, which refuses SAS URLs signed with an account key.

Microsoft sign-in currently supports the Android app and Azure public cloud. Browser users can still use the SAS option with Azure Blob service CORS configured. Disconnecting clears ReelForge's Microsoft tokens, including a kept sign-in, but not the browser's Microsoft cookies; the next sign-in offers account selection. Remembered connection details are not credentials and are excluded from backups, as are all cloud credentials.

## Privacy

Projects, clips and media start in this browser's or app's local storage. Android also keeps the package-owned recovery copy described above below `Documents/ReelForge/Library`. Saving or downloading creates another local copy; files are sent to an external service only when you explicitly share one or upload through a connected Azure container. The camera records and applies its effects on the device, and your cloud files are listed or downloaded only while you have Cloud files open and choose to. The automatic cutout and caption models may download their weights, but neither processing feature receives or sends your media. Clearing site data, uninstalling the app or losing the phone can delete local data, so save finished videos to your camera roll and [make a backup](#back-up-and-restore) outside the device.

## Browser support

ReelForge needs WebCodecs and WebGL2: iOS 17 or later (Safari), or a recent Chrome on Android. Desktop Chrome, Edge and Safari work too.

## Download stats

ReelForge counts how often the Android app is downloaded from the [Latest Android app release](https://github.com/GhuumiRuma/reelforge/releases/tag/android-latest).

- **Total and daily:** the **Download stats** workflow (`.github/workflows/download-stats.yml`) runs every day just after midnight UTC, or whenever you start it from the Actions tab. It saves the running numbers on the [`download-stats` branch](https://github.com/GhuumiRuma/reelforge/tree/download-stats), whose README shows the total, yesterday, the last 7 and 30 days, a table of each day and a week-by-week history.
- **Weekly report:** every Monday it opens a **Weekly downloads** issue for the week that just ended (Monday to Sunday): the week's total, each day's downloads, the best day, the average, the all-time total, and how the week compares with the one before. The issue is labeled `download-report` and assigned to the repository owner. Close it once you've read it, because deleting it makes the workflow post it again.
- **On your computer:** `npm run downloads` prints the same numbers in the terminal and ends with the last finished week. Add `-- --days 30` for a longer daily list (1 to 90 days).

Good to know:

- Counting starts once this is merged to `main`, because GitHub runs scheduled workflows only from the default branch. Downloads of builds that were already replaced can't be recovered, so the total starts from what the current release has, and the first weekly report covers part of a week.
- GitHub counts each release file, and `android.yml` replaces the release on every build, which would reset that count. So before it replaces the release, the workflow writes the running total into the new release's notes as a hidden `rf-banked-downloads` comment. Leave that comment in place if you edit the notes.
- Days run from midnight to midnight UTC. The numbers come from GitHub's own download counter, so they count downloads, not people, and your own downloads are included. The counter can run several minutes behind, so a download near midnight may show up in the next day, and GitHub may not count every repeat download from the same device. A download that finishes in the few seconds while a release is being replaced may be missed.
- GitHub pauses scheduled workflows in a public repository after 60 days without activity. If the daily numbers stop, enable the workflow again from the Actions tab.

## Experimental features

Features that are still being tried live in the **Experimental features** section, [`src/experimental`](src/experimental). Only a separate Android app, **ReelForge Experimental**, contains them. The website and the public `ReelForge.apk` don't: their builds stop if any experimental code would end up in them. This repository is public, so the code itself can still be read here. Downloading from YouTube, TikTok and Instagram is the exception: that code is in the private `reelforge-private` repository, and the Experimental build clones it into `src/experimental/private` (see the README there). The public app keeps YouTube search, details and playback.

- **Get the app:** sign in to your website's admin section and tap **Download** under **ReelForge experimental**. It installs next to ReelForge with its own active IndexedDB and package-owned recovery directory. Transfer projects between the apps with a saved, shared or cloud backup; Android does not grant their `Directory.Documents` snapshots automatic cross-package access. Each new build keeps the established Experimental package so it installs over the one before it.
- **See what's in it:** tap the flask at the top of its home screen.
- **Try it on your computer:** run `npm run dev:experimental`.
- **Add a feature:** see [`src/experimental/README.md`](src/experimental/README.md).

`.github/workflows/experimental.yml` builds the app on every push to `main`. It's signed with the same permanent key as ReelForge, and the workflow checks that its package stays at `io.github.monicariverawork.reelforge.experimental`, the identity used by existing Experimental installs. New builds therefore update over them instead of creating another copy. The APK never goes into a release or a workflow artifact, because both would be public here. Instead the workflow uploads it to a private Azure Storage container, which your website's deployment creates. Each run keeps versioned APK and JSON blobs named after the app version (for example, `ReelForge-Experimental-1.42-experimental.apk`) and also refreshes the fixed `ReelForge-Experimental.apk` and `ReelForge-Experimental.json` names used as the website's latest aliases. It signs in to Azure with a federated credential: GitHub vouches for the run, so no password or key is stored here. Azure accepts it only from jobs in this repository's `experimental` environment, and it can write to that one container and nothing else. The run clones the private downloaders for the build, keeps their test and build output out of this public log, and records their commit, as well as this one, in each build's details.

To set it up, once:

1. Deploy your website. Its deployment run summary lists three values under **ReelForge Experimental uploader settings**.
2. Here, in **Settings → Environments**, create an environment named `experimental`. Under **Deployment branches and tags**, allow only `main`. Add the three values as environment secrets named `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` and `AZURE_STORAGE_ACCOUNT`.
3. Run **Experimental Android app** from the Actions tab, or push to `main`.

Until step 2 is done, the workflow builds and checks the app but doesn't upload it.

## Development

For the internal data flow, media pipeline, method contracts and build/release
architecture, see the [technical documentation](docs/README.md).

```sh
npm install
npm run dev      # dev server, reachable from your phone on the same Wi-Fi
npm run dev:experimental # the same, with the Experimental features section (see Experimental features)
npm test         # unit tests
npm run build    # type-check and production build into dist/
npm run downloads        # download numbers for the Android app (see Download stats)
node scripts/icons.mjs   # regenerate the app icons in public/
```

Pushing to `main` deploys to GitHub Pages through `.github/workflows/deploy.yml`.

### Android app

The Android app wraps the same web app with [Capacitor](https://capacitorjs.com). Native networking lets it reach YouTube, which browsers block, and Android's system downloader keeps resolved video/audio transfers running when the WebView is closed.

```sh
npm run build:android    # build the web app for the app and copy it into android/
npm run build:android:experimental   # the same for ReelForge Experimental (then build its APK with ./gradlew assembleExperimental)
npx cap open android     # open in Android Studio to run it on a phone or emulator
```

`.github/workflows/android.yml` builds `ReelForge.apk` on every push and uploads it as a workflow artifact. On `main` it also replaces the **android-latest** release.

Android installs a new APK over an installed app only when both are signed with the same certificate. Otherwise it reports a package conflict, and the only way forward is to uninstall, which deletes the app's data. So every build is signed with one permanent key:

- The repository secrets `ANDROID_KEYSTORE_BASE64` (a base64-encoded keystore), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD` hold it, and `main` won't build a release without them.
- `EXPECTED_CERT_SHA256` in `android.yml` is the fingerprint of the certificate that phones already have. The **Check the signature** step reads the certificate back out of the finished APK, lists it in the run summary, and fails the build if the secrets give a different one.
- Keep a copy of the keystore and its passwords somewhere private, outside the repository (`.gitignore` already skips `*.jks`, `*.keystore` and `*.p12`). If the key is lost, the app can't be updated in place again.
- To move to a new key on purpose, change the secrets and `EXPECTED_CERT_SHA256` together. Everyone who has the app will then have to uninstall once, so tell them to make a backup first.
- A fork has no secrets, so its builds use a one-off key. That APK installs on a phone that has no ReelForge, but it can't update an installed copy.
- `capacitor.config.ts` pins the app's origin to `https://localhost`. The browser engine files a page's storage under its origin, so a different one would hide everyone's projects after an update. The manifest sets `hasFragileUserData`, so Android 10 and later asks whether to keep the app's data when someone uninstalls it.

### Hosting ReelForge in another app

A desktop app that shows ReelForge in a web view can give it the same reach as the Android app. Before ReelForge starts, the host calls `registerHostNetwork()` from `src/lib/hostNetwork.ts` with an object whose `request()` makes an HTTP request for the page, skipping browser CORS rules and sending headers like User-Agent and Referer, and returns the status, headers and a stream of the body. Search YouTube then switches on, as it does in the Android app (downloading from YouTube, TikTok and Instagram only in the Experimental build). The host keeps cookies between requests, and decides which addresses a page may reach. Without a host, nothing changes. Stream Studio's editor window does this.

Built with React, TypeScript, Vite, [Mediabunny](https://mediabunny.dev) (WebCodecs), WebGL2 and [Transformers.js](https://huggingface.co/docs/transformers.js) (Whisper).

## License

ReelForge is **source-available**, not open source. The [ReelForge License](LICENSE) lets you use, copy, modify and share it, with these limits:

- **Don't sell it.** You can't sell ReelForge, or a product or service built on it, including hosting or support for a fee. Making and publishing videos with it is fine, even if you earn money from them.
- **Don't use it to promote, encourage or carry out discrimination, harassment or violence** against people because of a protected characteristic, including gender identity and being transgender or nonbinary. Reporting on or criticizing discrimination is fine.
- **Pass it on.** If you share ReelForge, keep the license and its notices with it, so the same terms reach everyone who gets a copy.
- **Names.** The license doesn't cover the ReelForge name, logo or icons, except to say where the software came from.

If this summary and the [LICENSE](LICENSE) differ, the LICENSE wins. The fonts, speech models and code libraries ReelForge uses keep their own licenses, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
