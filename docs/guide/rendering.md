# Rendering and export

How the desktop app turns a project into PNG frames and MP4 files, and how it keeps component code contained.

## The pieces
- **Main process** (`RenderHost` in `apps/desktop/src/main/render-host.ts`): reads the asset files, sends jobs to a hidden window, writes the output file.
- **Host page** (hidden window, `apps/desktop/src/host/`): starts one render worker per job and runs the watchdog.
- **Render worker** (`apps/desktop/src/worker/render-worker.ts`): loads the component code, validates the project, loads fonts and images, draws frames on an OffscreenCanvas and encodes the video.
- **Encoder** (`apps/desktop/src/worker/encoder.ts`): the `VideoEncoderBackend` interface, the swap point for other encoders. Today: `WebCodecsMp4Encoder`, H.264 in MP4 (software OpenH264 in Electron on Linux), high quality, a key frame every second. Video only; audio comes later.

Build the bundles with `npm run build -w @video-app/desktop` (writes `apps/desktop/dist/`).

## What a render returns
- `renderFrame(project, frame)` gives the PNG bytes, the project's problems and the frame's clip errors. The same frame always gives the same bytes.
- `exportMp4(project, out, onProgress, signal)` writes `out` and returns problems and clip errors (one entry per clip and error, at the first frame it happened).
- Problems never stop a render. Only a missing or unparsable project file, or component files that do not build, do: then the call fails with `RenderBlockedError`, which carries the problems.

## Export rules
- The file is written as `<out>.partial` and renamed when complete. On an error or abort the partial file is deleted.
- If the destination folder is missing or not writable, export fails before rendering anything (`cannot write ...`).
- Aborting (the `AbortSignal`) rejects with an `AbortError`.

## Fonts and images
- Each font asset is registered under the family `va-font-<asset id>` and fully loaded before any frame is drawn. `h.font(id)` returns that family name.
- A font or image that fails to load is reported as a problem, and clips that use it get a `missing-asset` clip error and a red placeholder. There is never a fallback font.

## The watchdog
Before each clip the worker tells the host page which clip it is drawing. If that clip's `draw()` does not finish within 3 seconds, the host page terminates the worker, starts a new one, and renders again with that clip drawn as a red placeholder. The clip gets a `draw-threw` clip error: `draw() took longer than 3000 ms and was stopped`. The session log records a warning (not a crash report).

## Containment of component code
Component code is written by people and AI alike, so the render host is the runtime boundary:
- The hidden window is sandboxed, with context isolation and no Node in the page or the worker. Its preload exposes only `hostApi` (receive a job, send a reply, forward a diagnostics event).
- It has its own in-memory session. Pages and the worker are served from the app's own scheme with a strict Content Security Policy (no network at all: `connect-src 'none'`; scripts only from the app or `blob:`). Any request whose scheme is not `file:`, `blob:`, `data:` or the app's scheme is cancelled.
- Inside `draw()`, impure calls (`fetch`, `Date.now`, ...) are also refused by the engine's sandbox ([components guide](components.md)).
- A `fetch` or remote `import()` at module top level fails; a failed component module is a `component-build` problem and its clips get `unknown-component` clip errors.

## Crashes
- Errors in the host page or the worker are forwarded to main and written as crash reports (see [diagnostics](diagnostics.md)).
- If the hidden window's process dies, pending jobs fail with `render host process gone (...)`, a `renderer-gone` crash report is written, and the window is reloaded for the next job.
- On SteamOS, a renderer that crashes (rather than being killed) is held by the system core-dump hook for over a minute before Electron reports it gone; jobs wait that long.

## Tests
The integration tests in `apps/desktop/test/integration/` build the bundles, launch Electron (sandbox on, no extra flags needed on the Wayland session) and drive a real `RenderHost`.
