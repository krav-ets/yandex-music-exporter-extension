# Yandex Music Playlist Exporter

Chrome extension for exporting tracks from Yandex Music playlists to CSV.

The exported CSV can be used for further processing or importing into music transfer tools such as Soundiiz.

## What It Does

- Extracts tracks from Yandex Music playlists.
- Shows the extracted tracks in a side panel on the Yandex Music website.
- Lets you select or deselect tracks before export.
- Exports selected tracks to CSV.
- Can also download the collected raw response data as a JSON file for backup or debugging.

All track data is collected locally in your browser. It is not sent anywhere. Collected data is removed when you close the extension panel.

## Modes

### All at once

Use this mode for exporting one regular playlist.

How to use:

1. Open the extension panel on Yandex Music.
2. If you are already inside a playlist page, go back to the playlist list.
3. Open the playlist you want to export again.
4. Wait until the extension shows the playlist name and extracted track count.
5. Click `Open track list`.
6. Select or deselect tracks.
7. Click `Export tracks`.

### Accumulation

Use this mode when tracks are loaded gradually as you scroll.

This mode can also be used to collect tracks from more than one playlist: open a playlist, scroll through it, then move to another playlist and continue collecting.

How to use:

1. Open the extension panel on Yandex Music.
2. Switch to `Accumulation`.
3. Scroll through the track list.
4. Watch `Tracks extracted` update as tracks are collected.
5. Repeat with other playlists if needed.
6. Click `Open track list`.
7. Select or deselect tracks.
8. Click `Export tracks`.

## CSV Format

`Export tracks` downloads a CSV file with semicolon separators:

```csv
title;artist;album
```

Only selected tracks are included.

## Local Installation

Build the extension:

```bash
npm install
npm run build
```

Then install it locally in Chrome:

1. Open `chrome://extensions`.
2. Enable `Developer mode`.
3. Click `Load unpacked`.
4. Select the project `build` folder.

After that, open Yandex Music and click the extension icon.
