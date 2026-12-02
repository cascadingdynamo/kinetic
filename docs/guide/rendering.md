# Rendering and export

How the desktop app turns a project into PNG frames and MP4 files, and how it keeps component code contained.

## The pieces
- **Main process** (`RenderHost` in `apps/desktop/src/main/render-host.ts`): reads the asset files, sends jobs to a hidden window, writes the output file.
- **Host page** (hidden window, `apps/desktop/src/host/`): starts one render worker per job and runs the watchdog.
- **Render worker** (`apps/desktop/src/worker/render-worker.ts`): loads the component code, validates the project, loads fonts and images, draws frames on an OffscreenCanvas and encodes the video.
- **Preview worker** (`PreviewWorker` in `apps/desktop/src/ui/preview/worker-client.ts`): the app window runs its own instance of the same render worker module. It draws each frame with the same code as export and hands it over as an `ImageBitmap` of the worker canvas (`transferToImageBitmap`), so the preview shows the pixels export writes. It has the same watchdog as the host page (default 3 seconds; a skipped clip stays skipped until the component code changes) and the same 30-second stall limit for loading and handing frames over. Loading new component code replaces a worker that is still busy, so fixing frozen code brings the preview back. Only one frame request is in flight: a newer request replaces one still waiting.
- **Preview playback** (`apps/desktop/src/ui/panels/preview/playback.ts`): one engine for the app, outside the panel, so a layout change never stops it. A `requestAnimationFrame` loop moves the frame with the clock (`apps/desktop/src/ui/panels/preview/clock.ts`, integer frames); the engine asks the preview worker for the current frame only when no request is in flight, draws the answer on the panel's `bitmaprenderer` canvas, and shows "Dropping frames" when the drawn frame falls more than one frame behind the clock.
- **Encoder** (`apps/desktop/src/worker/encoder.ts`): the `VideoEncoderBackend` interface, the swap point for other encoders. Today: `WebCodecsMp4Encoder`, H.264 in MP4 (software OpenH264 in Electron on Linux), high quality, a key frame every second. Video only; audio comes later.

Build the bundles with `npm run build -w @kinetic/desktop` (writes the gitignored `dist` folder in `apps/desktop`).

## What a render returns
- `inspect(project)` loads the project in the worker without drawing: the full validation (props against the components' schemas, fonts and images) plus every component's props as plain data. The CLI's `validate` and `inspect` use it.
- `renderFrame(project, frame)` gives the PNG bytes, the project's problems and the frame's clip errors. The same frame always gives the same bytes.
- `exportMp4(project, out, onProgress, signal)` writes `out` and returns problems and clip errors (one entry per clip and error, at the first frame it happened).
- Problems never stop a render, with three exceptions, where the call fails with `RenderBlockedError` (it carries the problems): the project file is missing or unparsable, it fails schema validation (wrong shape, bad settings), or the component files do not build.
- A component module that builds but fails when it is loaded (for example a top-level `import()` that is refused) does not block: it is a `component-build` problem and its clips draw placeholders with `unknown-component` clip errors.

## Export rules
- The file is written as `<out>.partial` and renamed when complete. On an error or abort the partial file is deleted.
- If the destination folder is missing or not writable, export fails before rendering anything (`cannot write ...`).
- Aborting (the `AbortSignal`) rejects with an `AbortError`.

## Fonts and images
- Each font asset is registered under the family `kinetic-font-<hex of the asset id>` (so two ids never share a family) and fully loaded before any frame is drawn. `h.font(id)` returns that family name.
- A font or image that fails to load is reported as a problem, and clips that use it get a `missing-asset` clip error and a red placeholder. There is never a fallback font.

## The watchdog
Before each clip the worker tells the host page which clip it is drawing, and when the frame's clips are done. If a clip's `draw()` does not finish within 3 seconds, the host page terminates the worker, starts a new one, and renders again with that clip drawn as a red placeholder. The clip gets a `timed-out` clip error: `draw() took longer than 3000 ms and was stopped` (and while it stays disabled, a `timed-out` error saying so). The session log records a warning (not a crash report).

The clip then stays disabled, across renders and exports within one render host (one CLI command, or one app session), until the component code changes (the render host remembers it per project folder with a hash of the built components). A new render host starts with no memory of it. Each frame with a disabled clip reports `draw() was disabled after taking longer than 3000 ms; it runs again when its code changes`, without waiting.

## Stalls and a frozen host page
- Every other phase (loading the project, encoding a PNG or video frame, finishing the file) fails the job if it makes no progress for 30 seconds: `rendering made no progress for 30000 ms while <phase>`.
- The host page sends a heartbeat every second from its own main thread. If main hears nothing for 5 seconds (30 seconds until the render host has drawn its first frame), it fails the pending jobs (`render host stopped responding ...`), kills the page's process, writes one `renderer-gone` crash report with `details.reason: "unresponsive"`, and opens a fresh window. It does not wait for Electron to notice the process is gone.
- Why 30 seconds at first: until the GPU process has started, Chromium holds the host page's main thread when the first frame is drawn. From a cold disk that took 5 to 9 seconds on GitHub's Ubuntu 24.04 machines (the GPU process waiting on disk reads), so a 5 second limit killed a healthy page and the export failed (v0.6.0's release smoke test). The 30 seconds are a deadline counted from when the render host's first page opened, not a first-page allowance: a page opened before then that has not drawn a frame yet (a start retry after the first page crashed or was lost quickly) gets what is left of the 30 seconds, never less than 5. Every page after that deadline, or after any frame has been drawn, gets the 5 second limit. So a page that never becomes ready still gives up in under a minute.
- Silence is measured on a monotonic clock. When the main process itself was not running (the device slept, the process was stalled), or the system reports a resume, the count starts afresh instead of blaming the page.
- A fresh window that never becomes ready (it freezes or its process dies before saying ready) is retried after 1, 2 and 4 seconds, one window at a time. After that the render host gives up: it logs one error and every job fails with `render host failed to start: ...` until the render host is recreated (the next CLI command, or the next app session). A page that keeps freezing before it is ready reaches that error after about 52 seconds: 30 for the first page, 5 for each of the three retries, and 7 of backoff.

## Containment of component code
Component code is written by people and AI alike, so the render host is the runtime boundary:
- The hidden window is sandboxed, with context isolation and no Node in the page or the worker. Its preload exposes only `hostApi` (receive a job, send a reply, forward a diagnostics event).
- It has its own in-memory session. Pages and the worker are served from the app's own scheme with a strict Content Security Policy (no network at all: `connect-src 'none'`; scripts only from the app or `blob:`). Any request whose scheme is not `blob:`, `data:` or the app's scheme is cancelled, `file:` included (nothing in the page loads from disk).
- Inside `draw()`, impure calls (`fetch`, `Date.now`, ...) are also refused by the engine's sandbox ([components guide](components.md)).
- A `fetch` or remote `import()` at module top level fails; a failed component module is a `component-build` problem and its clips get `unknown-component` clip errors.

## Crashes
- Errors in the host page or the worker are forwarded to main and written as crash reports (see [diagnostics](diagnostics.md)). These events come from untrusted code, so main checks their shape, ignores malformed ones, and per job writes one report per distinct error (at most 5); repeats are counted in one warning when the job ends. Events from the host page itself are tagged with the running job; events with no running job get the same limits per rolling minute.
- If the hidden window's process dies, pending jobs fail with `render host process gone (...)`, a `renderer-gone` crash report is written, and a fresh window is opened for the next job.
- On SteamOS, a renderer that crashes (rather than being killed) is held by the system core-dump hook for over a minute before Electron reports it gone. The heartbeat check above catches a page that is frozen that way after 5 seconds; a crash that leaves the page responsive but the worker dead is caught by the worker's error event or the stall limit.

## Tests
The integration tests in `apps/desktop/test/integration/` build the bundles, launch Electron (sandbox on, no extra flags needed on the Wayland session) and drive a real `RenderHost`. `npm run test:integration` first runs `npm run ensure:electron`, which downloads Electron's binary if npm skipped its install script. CI runs them in the `integration` job of `.github/workflows/ci.yml` (Ubuntu 24.04, the script's Xvfb display, Electron's sandbox on). Golden frames there are compared against a `linux-ci` folder next to `apps/desktop/test/golden/linux/`; until that folder exists the comparisons are skipped and logged, because the references in `apps/desktop/test/golden/linux/` were made on the owner's machine and font rendering differs on CI runners. The kit showcase has its own screenshots with the same rules: see the kit snapshots section of [the look guide](look.md).

`npm run test:integration` runs through `scripts/test-integration.mjs`, which starts a private invisible compositor (`kwin_wayland --virtual`, else `xvfb-run`) so test windows never appear on your screen; with none installed, on Windows, in CI, or with `KINETIC_VDISPLAY=0`, it runs vitest directly. `KINETIC_VDISPLAY=xvfb` asks for `xvfb-run` even in CI (the `integration` job sets it) and fails with exit code 1 if `xvfb-run` is missing or Xvfb cannot start. Both displays are 2600x1700, larger than the biggest test windows (2259x1271 and 1280x1600). Xvfb runs with `-noreset` (`XVFB_SERVER_ARGS` in the script): without it the X server resets whenever its last client disconnects, which drops an Electron that is connecting at that moment, and Electron exits with "Missing X server or $DISPLAY / The platform failed to initialize". If that error comes back, the harness adds the `DISPLAY` and `WAYLAND_DISPLAY` it used. If the compositor does not start, the run stops with exit code 1 and runs no tests (windows would flash otherwise); `KINETIC_VDISPLAY=fallback` runs on the real display in that case instead. kwin mode needs `XDG_RUNTIME_DIR` to be your own folder with mode `0700`, since the leftover-run cleanup trusts the records it finds there.

The preview test (`apps/desktop/test/integration/app-preview-render.test.ts`) compares the preview worker's frame with `render-frame` output, pixel for pixel. It runs the app window hidden rather than off-screen: in Electron's off-screen mode the worker canvas anti-aliases text differently, so frames would not match.
