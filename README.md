# Crimson Editor

A free, offline video editor for Windows, built for content creation: gameplay highlights, shorts, stream clips, machinima and more. Part of the Crimson family alongside Crimson Vault.

## What works now

- **Media:** import video, audio and images by drag and drop, with thumbnails, hover scrubbing, filmstrips and waveforms
- **Timeline:** stacked video and audio tracks, drag to move between tracks, trim, split, razor tool, ripple delete, close gaps, snapping, markers, zoom, lock, hide, mute and solo
- **Ripple trim:** dragging a clip edge pushes later clips instead of covering them (R to toggle, Alt flips it for one drag)
- **Linked audio:** video and its sound move, trim, split and delete together (Ctrl+L to unlink)
- **Dead space removal:** scans for quiet sections, highlights them for review, then removes them. Nothing is deleted from your files: drag any clip edge to bring removed footage back
- **Waveforms:** quiet sections shaded so dead space is visible before cutting
- **Horizontal to vertical:** one click Full vertical (crop) or Blur fill for the whole project, or per clip
- **Clip settings:** fit, fill or blur fill, scale, position, rotation, mirror, opacity, volume, fades
- **Fast seek:** long recordings get a light preview copy in the background so clicking anywhere shows the frame almost instantly (exports always use the originals)
- **Preview:** live playback with J/K/L shuttle, frame stepping, preview quality, and a safe area overlay for TikTok, Shorts and Reels
- **Export:** YouTube 1080p/1440p/4K, Shorts/TikTok/Reels and custom sizes, H.264 or H.265, NVIDIA GPU encoding with automatic CPU fallback, in/out range, audio only
- **Projects:** save and open `.crimson` files, autosave and crash recovery, full undo and redo
- **Shortcuts:** every command has a key, and every key can be changed (Ctrl+/)

The full plan is in the Crimson Editor Plan doc. Progress toward it is tracked in [PROGRESS.md](PROGRESS.md).

## Getting it

Download the installer or portable exe from **Releases**. Installed copies update automatically: each new version pushed to GitHub is built and published on its own, the same way as Crimson Vault.

Windows shows a SmartScreen warning the first time because the exe is not code signed: click **More info**, then **Run anyway**.

## Developing

```bash
npm install
npm start            # build the UI and open the app
npm run dev          # UI dev server, then in another terminal:
npm run dev:app      # open the app against the dev server
npm test             # model and export tests (export test needs ffmpeg on PATH)
npm run e2e          # drives the real app under xvfb (Linux)
npm run dist         # build the Windows installer and portable exe into dist/
```

Layout:

- `electron/` main process: window, media protocol, FFmpeg jobs (`media.js`), export (`export.js`, `exportGraph.js`)
- `src/model/` project data model and every timeline edit (`ops.ts`)
- `src/lib/` preview playback, compositing, shortcuts
- `src/components/` the interface

## License

GPL 3.0 or later. Crimson Editor bundles FFmpeg, which is licensed under the GPL; the source for this app is this repository.
