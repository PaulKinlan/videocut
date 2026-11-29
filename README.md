# videocut

A browser-based video trimmer that runs entirely on your device. Choose, drop, or paste a video, set the in and out points, and save a trimmed **MP4** or **WebM** copy — usually in well under a second. No files are uploaded to any server.

Live: [paulkinlan.github.io/videocut](https://paulkinlan.github.io/videocut/) (GitHub Pages) · also deployable to Cloudflare Workers Static Assets.

## Features

- **Fast, private trimming with WebCodecs**: [Mediabunny](https://mediabunny.dev/) (`mediabunny@1.65.2`) demuxes and muxes the file in the page.
  - **Fast cut** (default) copies the encoded packets for the selection straight into the new file, expanding to the surrounding key frames — no decode or re-encode. If the source codec can’t go in the chosen container (for example H.264 into WebM), that track is transcoded with WebCodecs.
  - **Precise cut** re-encodes every frame with the hardware encoder (`prefer-hardware`) for frame-accurate in/out points.
  - **Formats**: MP4 (default) or WebM output; MP4, M4V, MOV, MKV and WebM input.
- **Automatic fallback**: when `VideoEncoder`/`VideoDecoder` are unavailable, or Mediabunny can’t read the file, VideoCut records the selection in real time with `MediaRecorder` as WebM (the original engine).
- **UX**: progress bar with cancel, output duration / size / format / time-taken readout, drag and drop anywhere on the page, clipboard paste (<kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>V</kbd>), installed-PWA “Open with” file handling, light and dark themes (`color-scheme: light dark` + `light-dark()`).
- **Keyboard-accessible scrubbers**: arrow keys nudge a handle by 0.1 s (<kbd>Shift</kbd> for 1 s), <kbd>Page Up</kbd>/<kbd>Page Down</kbd> by 5 s, <kbd>Home</kbd>/<kbd>End</kbd> to the ends; <kbd>I</kbd>/<kbd>O</kbd> set start/end at the playhead. Handles announce their time via `aria-valuetext`.
- **Offline**: the build generates `dist/sw.js` with a precache list derived from every file in `dist/` (including the lazily loaded Mediabunny chunk) and a content-hashed cache name, so each deploy installs a complete offline copy.

## Development

```sh
npm ci
npm run dev        # Vite dev server (service worker disabled in dev)
npm test           # Vitest: range clamping, trim validation, engine fallback, precache list
npm run build      # -> dist/ (relative base, works at / and /videocut/)
npm run preview
```

### Project layout

| Path | Purpose |
| --- | --- |
| `index.html`, `css/main.css` | Page and styles |
| `scripts/app.js` | UI wiring (file input, drop, paste, scrubbers, progress, result) |
| `scripts/trim-core.js` | Pure helpers: range clamping, validation, engine selection, formatting, precache list |
| `scripts/webcodecs-trim.js` | Mediabunny + WebCodecs engine (lazy-loaded) |
| `scripts/recorder-trim.js` | `MediaRecorder` fallback engine |
| `sw-template.js` | Service worker template; `vite.config.js` fills in the asset list at build time |
| `public/` | Manifest, icons, favicon (copied as-is) |

## Deployment

- **GitHub Pages**: `.github/workflows/pages.yml` builds and deploys `dist/` on every push to `master` (Pages source: GitHub Actions).
- **Cloudflare Workers Static Assets**: `wrangler.jsonc` serves `./dist` (`workers_dev`, observability logs + traces enabled).

  ```sh
  npm run deploy:dry   # build + wrangler deploy --dry-run
  npm run deploy       # build + wrangler deploy
  ```

CI (`.github/workflows/ci.yml`) runs the tests, the build, a check that every built asset is precached, and `wrangler deploy --dry-run` on every pull request.

## License

Apache-2.0. Mediabunny is MPL-2.0.
