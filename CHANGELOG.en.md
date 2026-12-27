# What's new in MUSICH

[Home](README.en.md) · [Русский](CHANGELOG.md) · [Published releases](https://github.com/rozev-and/Musich/releases)

## 0.2.4 · Planned

These are development goals. The release date and final feature list are still open.

- **Linux App.** Build a desktop player with a local library, offline playback and Mesh support. We plan to offer DEB and AppImage packages.
- **Linux Server.** Run the server without a graphical desktop or Docker and manage it in a browser. We plan to keep supporting the Docker image.
- **On-device AI for audio checks.** Test whether a local model can detect missing vocals while the backing track continues. Compare its accuracy with the current detector and measure model size, battery use and scan time on phones and PCs. Listeners will still decide how to classify each passage.
- **Distributed checks over Mesh.** Start a scan from any device. Available devices with local copies would divide the work and send results back to the device that started it. If a device disconnects, completed results should survive. Tracks that no device can access would stay under “Not checked”.
- **Simpler service connections.** Reduce sign-in steps and remove manual key entry where providers allow it. Explore importing user-supplied playlist files for other services. The goal is to compare collections by track title and artist.

## 0.2.3 · December 27, 2026

**Your phone and PC can now exchange edits directly.** Rearrange a playlist on the way home and pass those changes to your computer over Wi-Fi, even while the server is off.

[Mesh](#musich-mesh) · [Track order](#track-order) · [Filters](#library-and-filters) · [Library health](#library-health) · [Integrations](#integrations) · [Player](#player) · [Storage](#storage) · [Appearance](#appearance)

### MUSICH Mesh

- Pair Android and Windows App on your home network from **Mesh → ＋**. Show a QR code, scan one or type the pairing code.
- Paired devices share likes, playlist edits, listening history, track edits and library order. Another device can pass your changes to the server when it comes back online.
- Connect a second server. If the primary server is unavailable, the app can try the backup server for playback.
- **In Mesh** separates installed apps and servers from browser sessions. See which devices are online and how much music each one stores.
- The log shows where changes came from. If two devices edit the same track differently, you can choose which version to keep in the conflicts view.

### Track order

**Dragging a track no longer rewrites your music files.** MUSICH stores the order in its database. Numbers update immediately in the list. Other devices only need the new position.

- A new track goes to the top with the highest number. If you have 100 songs, the next one gets #101. The bottom track keeps #1.
- Drag a track or use the edit dialog to move it to the top or bottom. The phone view hides track numbers. On larger screens the numbers refer to the full library.
- Fixed reversed numbering in older libraries. The upgrade takes manual moves into account.

To use those numbers in another player, open **Settings → Library → Write order to files**. Confirming this action replaces the track numbers in your file tags. Back up your music before a bulk write.

### Library and filters

- In Tracks, switch between the entire Mesh library and local copies. Select one or more genres. Each genre shows how many tracks match the other filters.
- Open separate controls for sort order, file status and year. Scroll the year wheel to select a year. The Show button displays the result count.
- Use the editor to update artwork, tags and lyrics, or move a track to the start or end of the library.

### Library health

- Eight checks cover possible duplicates, missing tags, artwork and lyrics, unusual characters, file issues, possible censorship and tracks that still need checking.
- Scan reuses previous results. Rescan runs a full check. Preview a track directly in the results.
- In Possible censorship, yellow markers flag passages for review. Choose Confirm or No censorship. The latter moves the track to the Uncensored tab. Use the info button to open track details.
- Audio checks in 0.2.3 run without AI. Online artwork, tag and lyric searches start only on request.

### Integrations

All five cards are visible from the start. Connected services have colour icons and the others appear in grey. Change the order or switch between grid, list and table views. Select a card to connect a service or open its actions and available playlists.

### Player

Hold the shuffle button in the full player or open **Settings → Playback → Shuffle mode**.

| Mode | What plays first |
| --- | --- |
| **Classic** | Random tracks without repeats within the queue |
| **Long time no listen** | Songs you last played the longest time ago |
| **Similar** | Songs that share the current track’s genre, artists, album or era |
| **Discover** | Songs with the fewest plays |

The full player shows where the queue came from. Tap the heart on the cover to save a favourite. Hold the title on Android or click it on a PC to copy the title, artist and album.

Choose the artwork shape and the quick actions at the bottom of the mobile player. The More button stays available.

On a phone, swipe down on the full player to minimise it. Swipe down on the mini player to stop playback. You can hide the random track button next to search in Settings. Swipe right from the full player to open the queue and left to return. Swipe right on an upcoming track to remove it from the queue.

Favourites now sit alongside your own playlists. Tap **＋** to create a playlist or import an `.m3u` file.

### Storage

- **Download while listening.** Enable this in Storage to start saving a song when playback starts. Wi-Fi and storage limits still apply.
- **Deletion.** “Remove from this device” frees space once another copy is confirmed. “Delete from all devices” moves the track to the shared trash. Offline devices receive the change the next time they sync.
- **Export music.** Backup and export shows progress as the server checks files, prepares the ZIP and transfers it. The apps can resume an interrupted download. On the web, your browser manages the download.

### Appearance

- Dialogs open in the centre on large screens and slide up from the bottom on phones. Swipe down to dismiss a bottom sheet.
- Toggle Liquid Glass independently of transparency. Cards retain the selected theme’s tint in dark mode.
- The font preview now shows headings, text and numbers. You can keep the dot font for headings and numbers.
- The New Year theme adds falling snow. You can turn it off in Appearance.
- The registration switch identifies the server it affects.

### Before upgrading from 0.2.2

Back up the database and copy your music folders separately. Update the server and your apps so all devices use the new ordering rules. Check a few familiar tracks after sync. You can leave “Write order to files” untouched during the upgrade.

[Sync and offline behaviour (RU)](docs/SYNC.md)
