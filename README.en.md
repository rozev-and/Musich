<div align="center">

<h1><img src="docs/media/MUSICH-header-static.svg" alt="MUSICH by rozev" width="100%"></h1>

**No one should decide what you listen to.**

MUSICH is a player for your music files and a home server for your collection.<br>
Build a playlist on your PC, save it on your phone and listen even in airplane mode.

<p><a href="https://github.com/rozev-and/Musich/releases/latest"><img src="https://img.shields.io/github/v/release/rozev-and/Musich?style=flat-square&amp;color=d71921" alt="Release" height="20"></a> <a href="https://github.com/rozev-and/Musich/releases"><img src="https://img.shields.io/github/downloads/rozev-and/Musich/total?style=flat-square&amp;color=333" alt="Downloads" height="20"></a> <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm_NC-333?style=flat-square" alt="License PolyForm NC" height="20"></a> <a href="#what-the-musich-player-can-do"><img src="https://img.shields.io/badge/8_languages-333?style=flat-square" alt="8 languages" height="20"></a></p>

[Русский](README.md) · **English**

[**Download**](#download) · [What's new](CHANGELOG.en.md) · [Integrations](#integrations-and-listening-stats) · [Gestures](#gestures) · [Get started](#get-started)

</div>

## Download

<div align="center">
<table>
<tr>
<td align="center">
<img src="docs/media/downloads/android.svg" align="middle" alt="">&nbsp;<strong>Android</strong><br>
<a href="https://github.com/rozev-and/Musich/releases/latest/download/MUSICH.apk"><img src="docs/media/downloads/apk-en.svg" alt="Download APK"></a>
</td>
<td align="center">
<img src="docs/media/downloads/windows.svg" align="middle" alt="">&nbsp;<strong>Windows&nbsp;App</strong><br>
<a href="https://github.com/rozev-and/Musich/releases/latest/download/MUSICH-PC-Setup.exe"><img src="docs/media/downloads/exe-en.svg" alt="Download Windows app"></a>
</td>
<td align="center">
<img src="docs/media/downloads/windows.svg" align="middle" alt="">&nbsp;<strong>Windows&nbsp;Server</strong><br>
<a href="https://github.com/rozev-and/Musich/releases/latest/download/MUSICH-Setup.exe"><img src="docs/media/downloads/exe-en.svg" alt="Download Windows server"></a>
</td>
<td align="center">
<img src="docs/media/downloads/docker.svg" align="middle" alt="">&nbsp;<strong>Docker&nbsp;Server</strong><br>
<a href="https://hub.docker.com/r/rozev/musich"><img src="docs/media/downloads/hub.svg" alt="Docker Hub"></a>
</td>
<td align="center">
<img src="docs/media/downloads/linux.svg" align="middle" alt="">&nbsp;<strong>Linux&nbsp;App</strong><br>
<img src="docs/media/downloads/soon-en.svg" alt="Coming soon">
</td>
<td align="center">
<img src="docs/media/downloads/linux.svg" align="middle" alt="">&nbsp;<strong>Linux&nbsp;Server</strong><br>
<img src="docs/media/downloads/soon-en.svg" alt="Coming soon">
</td>
</tr>
</table>
</div>

## What the MUSICH player can do

- **Library**
  - Add folders of music, import `.m3u` playlists and export your collection as a ZIP archive.
  - Edit titles, artists, albums, years, genres and artwork. Keep your changes in MUSICH or write them to the files.
  - Share a track from the player. Read the lyrics or sing along as the player highlights each line of a timed lyric file.
- **History**
  - See your most played artists, revisit recent tracks and share your listening stats.
  - Connect Last.fm or ListenBrainz to send them your listening history.
- **[Integrations](#integrations-and-listening-stats)**
  - Compare Spotify, YouTube Music, Yandex Music and VK playlists with your collection. MUSICH matches titles and artists and shows which tracks you have and which are missing.
  - Import audio files from your own Telegram profile separately.
- **Appearance**
  - Choose a theme, change fonts, adjust transparency and round the corners. Customise the menus, album and artist views, and mobile player controls.
- **[Library health](#library-health)**
  - Find duplicate tracks, file issues, missing tags and unusual moments in a recording. Listen before you make a change.
- **[MUSICH Mesh](#musich-mesh)**
  - Bring your phone, PC and server into one library. Your phone and PC can exchange changes directly on your home network.
  - Give your server a domain and configure HTTPS to sync devices across different networks.
  - Choose which songs to keep offline on each device.

## Looks the way YOU want

<img src="docs/media/MUSICH-themes-paired.gif" width="100%" alt="19 MUSICH themes on desktop and mobile, dark and light modes and four cover shapes in the full player">

Pick a theme from Monochrome to Neon, or start with your own photo or gradient. Try square artwork, rounded corners, a circle or a spinning record in the full player.

## Integrations and listening stats

Connect to your server and open **Account → Integrations and stats**. Compare your **Spotify, YouTube Music, Yandex Music and VK** playlists with your library. MUSICH matches titles and artists so you can play the tracks you already own and copy a list of the ones you’re missing. You can also import audio files from your **Telegram** profile.

<img src="docs/media/MUSICH-services-en.gif" width="100%" alt="Five MUSICH integrations. Compare playlists with your library and import audio files from your Telegram profile.">

**Last.fm and ListenBrainz** bring together your listening history across devices. Connect either site or both to see your top artists and how your taste changes over time. Your server sends details of new plays from the moment you connect. Your audio files stay with you.

<img src="docs/media/MUSICH-stats-en.gif" width="100%" alt="Connect Last.fm and ListenBrainz and see how your MUSICH server sends listening history to both sites.">

<details>
<summary><strong>How to connect each service</strong></summary>

- **Spotify** — add the redirect address shown in MUSICH to your Spotify app settings. Paste the `Client ID` into MUSICH and sign in with Spotify.
- **YouTube Music** — enable the YouTube Data API in your Google project. Enter the `Client ID` and `Client secret` in MUSICH, then confirm the code with Google.
- **Yandex Music** — paste a public profile or playlist link, or a list of tracks. Signing in with a token is unofficial and may stop working.
- **VK Music** — install the browser extension from MUSICH and open VK. The extension sends your track list to your server.
- **Telegram** — enter your `api_id`, `api_hash`, phone number and Telegram code, then start the import. Your server keeps a session that appears as a separate device in Telegram.
- **Last.fm** — enter your `API key` and `Shared secret`, approve access on Last.fm and finish connecting in MUSICH.
- **ListenBrainz** — copy your `User token` from your profile settings into MUSICH and select **Connect**.

</details>

## MUSICH Mesh

<img src="docs/media/MUSICH-mesh-en.gif" width="100%" alt="Phone, PC and server work independently, in pairs and together. Offline devices are marked in red. Ten devices sync their libraries and form a mesh.">

**Pair devices.** On your home network, open **Mesh → ＋** on one device and show the QR code. Scan it on the other device or enter the pairing code manually. To connect over the internet, enter your server’s HTTPS address on each device.

**Sync changes.** Devices share track edits, artwork, playlists, favourites and history. If the server is offline, your phone can pass edits to your PC. The PC can forward them when the server reconnects. Choose **Sync** to start a manual exchange. Open **In Mesh** to see which devices are online and how many tracks they store.

**Files.** In Tracks, select **All** for the Mesh catalogue or **Local** for downloaded songs. To play a song you haven't downloaded, you need a reachable device with a copy.

| Storage mode | What stays on this device |
| --- | --- |
| Manual | Tracks you choose to download |
| Favourites and selected | Your favourites and the collections you mark |
| Entire library | All your music, subject to available space |

You can also turn on **Download while listening**. Moving a track changes its position in the database. To carry that order over to another player, choose **Write order to files**. Back up your music before editing tags in bulk.

**Deletion.** Removing a local copy frees space on one device. Deleting a track everywhere moves it to the shared trash. The server keeps it for 30 days by default. When you empty the trash, connected nodes receive the request to remove that copy. Choose “Add as new” to import the same file separately.

[More about sync and offline use (RU)](docs/SYNC.md)

## Library health

<img src="docs/media/MUSICH-health-en.gif" width="100%" alt="Eight library checks covering audio dropouts, duplicates, artwork, tags, unusual characters, file issues, missing lyrics and unchecked tracks.">

Open **Mesh → Library health**. **Scan** reuses results for unchanged tracks. **Rescan** starts a full check.

1. **Possible censorship.** Listen at the yellow marker. A dropout or beep can be part of the original recording. Choose **Confirm** or **No censorship**.
2. **Possible duplicates.** Compare similar recordings, choose one to keep and move extra copies to the trash.
3. **Missing artwork.** Upload an image or look up a cover using the track details. Preview it before saving.
4. **Missing tags.** Fill in the title, artist, album, year or genre manually or choose a suggested match.
5. **Unusual characters.** Review garbled names and titles and correct them in the editor.
6. **File issues.** Check the path and size of missing, empty or changed files.
7. **Missing lyrics.** Load a `.txt` or `.lrc` file, look up lyrics online or hide an instrumental track.
8. **Not checked.** Connect to a device with the required files and run the check again.

When you look up artwork, tags or lyrics online, MUSICH may send the track title, artist and album to an external service.

## Gestures

<img src="docs/media/MUSICH-gestures-en.gif" width="100%" alt="MUSICH mini player, full player and queue gestures">

Swipe up on the mini player to expand it or down to stop playback. Swipe right from the full player to open the queue and left to return. Swipe right on an upcoming track to remove it from the queue.

Hold Shuffle to choose a mode. To copy the title, artist and album, hold the track title on Android or click it on your PC.

## Get started

<details>
<summary><img src="docs/media/downloads/android.svg" alt=""> <strong>Android</strong></summary>

Install `MUSICH.apk`. Choose **No server** and add music from your phone. If you already have a server, enter its address and sign in.

</details>

<details>
<summary><img src="docs/media/downloads/windows.svg" alt=""> <strong>Windows App</strong></summary>

Run `MUSICH-PC-Setup.exe`. Connect to your server or start with a local collection. Download the tracks you want to hear offline.

</details>

<details>
<summary><img src="docs/media/downloads/windows.svg" alt=""> <strong>Windows Server</strong></summary>

Install `MUSICH-Setup.exe` on the PC that holds your music. Before you allow other devices to connect, open [localhost:2290](http://localhost:2290), create the owner account and select your music folder. On your home network, enter the PC’s address on your phone, for example `http://192.168.1.20:2290`.

Server audio checks require FFmpeg. The Windows installer does not include it. [Installation notes](deploy/windows/README.md)

</details>

<details>
<summary><img src="docs/media/downloads/docker.svg" alt=""> <strong>Docker Server</strong></summary>

Choose a working directory in a Linux terminal. For an existing library, replace `$PWD/music` with its absolute path. Give the container user access to both directories.

```bash
mkdir -p music data
docker run -d --name musich --restart unless-stopped \
  -p 127.0.0.1:2290:2290 \
  -v "$PWD/music:/music" \
  -v "$PWD/data:/data" \
  rozev/musich:latest
```

On the server, open [localhost:2290](http://localhost:2290) and create the owner account. For a headless server, run `ssh -L 2290:127.0.0.1:2290 user@server` from your computer and use the same link.

The port is initially available only on the server. For remote access, configure an HTTPS reverse proxy on the same host. Keep both directories when moving your installation. `music` holds the tracks and `data` holds the database, settings and artwork.

[Docker Hub](https://hub.docker.com/r/rozev/musich) · [Docker Compose](docker-compose.yml)

</details>

<details>
<summary><img src="docs/media/downloads/linux.svg" alt=""> <strong>Linux App</strong></summary>

While the Linux app is in development planning, open your MUSICH server address in a browser and sign in.

</details>

<details>
<summary><img src="docs/media/downloads/linux.svg" alt=""> <strong>Linux Server</strong></summary>

Use the **Docker Server** instructions above to run MUSICH on Linux. A standalone package is planned.

</details>

<div align="center">

[Guide (RU)](docs/GUIDE.md) · [Windows Server](deploy/windows/README.md) · [Accounts](docs/USERS.md) · [API](docs/API.md) · [Changelog](CHANGELOG.en.md)

<sub>By <a href="https://github.com/rozev-and">rozev-and</a> · <a href="https://t.me/andropov_ai">Telegram</a> · <a href="LICENSE">PolyForm Noncommercial 1.0.0</a> · <a href="PRIVACY.md">Privacy</a></sub>

</div>

## a couple of confessions ...

I built MUSICH for myself. I wanted to press Play and hear the exact recording I’d saved years ago. Now my collection lives at home and my favourite songs travel with me, even when I lose the signal.

**What about recommendations and downloading new songs?**

For now I add new songs myself. Integrations lets me compare my library with old playlists and see what I’m missing. I’m still looking for a way to make discovery easier while respecting the rights of the people who make the music.

**Thank you for supporting this project.** I never expected so many people to find a use for this little player. And the best part? Finding out I’m not the only weirdo obsessed with self-hosting ❤️

<a href="https://github.com/rozev-and/Musich"><img src="docs/media/MUSICH-star-en.gif" width="100%" alt="Like MUSICH? Give it a star on GitHub"></a>
