# Spike: WebCodecs MP4 export in Electron on SteamOS (2026-11-30)

Machine: Steam Deck, SteamOS, Wayland session (`DISPLAY=:0` set). Electron 45.5.0 (Chromium 156.0.8078.109), Mediabunny 1.66.5, Node 26. Code: `spikes/export-webcodecs/` (throwaway). Encoding runs in a module Worker; the window is hidden (`show: false`, `backgroundThrottling: false`).

## Verdicts

1. **H.264 at 1080x1920: PASS.** `canEncodeVideo('avc', {1080,1920})` is true (OpenH264 software encoder). 60 frames at 30 fps encoded in about 0.5-0.9 s. `ffprobe`: h264 High, 1080x1920, 60 frames, 2.0 s. `ffmpeg -f null` decodes with no errors. Mediabunny reads it back as avc, 1080x1920, 2 s. A frame extract shows the moving rectangle and Inter text.
2. **AAC: FAIL (gate tripped).** `canEncodeAudio('aac')` is false, and `AudioEncoder.isConfigSupported({codec:'mp4a.40.2', 48000, 2ch})` is false. Electron's Chromium build has no AAC encoder on Linux. Stopped per the gate: no workaround was attempted. The plan needs an owner decision before Task 9. Other results: opus encode true (not valid in MP4 container for all players; not tested), mp3/flac/vorbis false. Video: vp8/vp9/av1 true, hevc false.
3. **Font determinism in a worker: PASS, with a trap.** A `FontFace` built from an ArrayBuffer, added to `self.fonts` and awaited with `load()` before the first draw renders real Inter. Repeated draws give identical bytes (3 region hashes `33592837`, and two full-frame `getImageData` buffers byte-identical). Trap: drawing with a family name before it is registered renders the fallback font, and that stays stale after `add()` and `load()` (width 880.32 = fallback, vs 832.91 for Inter; same hash before and after). So fonts must be registered and loaded before the first draw using that family. Use a fresh family name or do it at worker start. Also use `700 120px Inter` style strings consistent with the face descriptors. `self.fonts.check()` returns true even for unregistered families, so it is not a readiness signal.
4. **Sandbox on SteamOS: PASS.** Electron starts and runs with the sandbox ON, no `--no-sandbox` needed (`chrome-sandbox` is not setuid; user namespaces work, `user.max_user_namespaces=59067`). With `--no-sandbox` identical results.

## Hidden window

`show: false` with `backgroundThrottling: false` ran fine; the worker was not throttled. Harmless Wayland color-manager errors print on stderr in the `--no-sandbox` run (`wayland_wp_color_manager.cc`), not affecting output.

## Raw evidence (sandbox on)

    canEncodeVideo(avc,1080x1920)=true canEncodeAudio(aac)=false
    VideoEncoder.isConfigSupported avc1.640032: true
    AudioEncoder.isConfigSupported mp4a.40.2: false
    canEncodeAudio(opus)=true mp3=false flac=false vorbis=false
    canEncodeVideo vp8=true vp9=true av1=true hevc=false
    InterLate: added ... drawHash=f4ee8ec9 width=880.32 ; after load() ... hashNow=f4ee8ec9 widthNow=880.32
    Inter: status=loaded width Inter700=832.91 fallback(sans-serif)=880.32
    loaded font hashes=33592837,33592837,33592837 fullFrameByteIdentical=true
    mp4 size=57930 (video-only) readback {duration:2, videoCodec:avc, 1080x1920}

`out.mp4` is video-only (round 1: no AAC available), kept only as evidence. Round 2 produced `out-aac.mp4` (h264 + AAC), the file to watch/listen to. Both are gitignored.

### Round 2 raw evidence (verbatim, sandbox on)

Spike log:

    [main +589ms] renderer: canEncodeAudio(aac) native, before registration=false
    [main +591ms] renderer: canEncodeAudio(aac) after registerAacEncoder()=true
    [main +592ms] renderer: canEncodeVideo(avc,1080x1920)=true canEncodeAudio(aac)=true
    [main +1639ms] renderer: {"readback":{"duration":2.005333333333333,"videoCodec":"avc","w":1080,"h":1920,"audioCodec":"aac","sr":48000,"ch":2}}
    [main +1642ms] DONE {"ok":true,"hw":"no-preference","avc":true,"aac":true,"fontIdentical":true,"note":""}

`ffprobe -show_entries stream=codec_name,profile,width,height,nb_frames,sample_rate,channels,duration -show_entries format=duration,size out-aac.mp4`:

    [STREAM]
    codec_name=h264
    profile=High
    width=1080
    height=1920
    duration=2.000000
    nb_frames=60
    [/STREAM]
    [STREAM]
    codec_name=aac
    profile=LC
    sample_rate=48000
    channels=2
    duration=2.005333
    nb_frames=95
    [/STREAM]
    [FORMAT]
    duration=2.005333
    size=98177
    [/FORMAT]

`ffmpeg -v error -i out-aac.mp4 -f null -` printed nothing (clean decode).

### Version pinning

Pin `mediabunny` and `@mediabunny/aac-encoder` to the same exact version (both 1.66.5 here, no caret/tilde); the extension plugs into mediabunny's custom coder API and peer-depends on it. The spike's own package.json uses a range for convenience only.

## Licenses

To confirm before public distribution: none of this is legal advice; the points below quote the packages' own statements.

- **`@mediabunny/aac-encoder` 1.66.5:** `"license": "MPL-2.0"` (package.json; the package LICENSE is the Mozilla Public License 2.0). Distributing it needs MPL-2.0 notice and license text, and source availability for any modified MPL files.
- **Embedded FFmpeg (libavcodec AAC encoder, as WASM):** the README ("Provenance") states: "FFmpeg is licensed under the LGPL v2.1 or later; this build enables no GPL, version 3 or nonfree components. Its license files are in `licenses/ffmpeg` (COPYING.LGPLv2.1, LICENSE.md). To use a modified FFmpeg, rebuild using the steps above." Pinned source: FFmpeg commit `60a2818f76dcd1fee3155b1791304af104a0fc1b` (`n9.1-dev-2902-g60a2818f76d`), "unmodified", built with Emscripten 4.0.21 and the package's `src/bridge.c`; WASM SHA-256 `023cd419e4cf6d95ca3342f0d5b5e0ee3678bef3c393bc1bf7a8fa94f2a33b0f`. Shipping it means including the LGPL v2.1 text and FFmpeg notices (the `licenses/ffmpeg` folder from the package), and keeping the user able to replace the LGPL library (the package describes this as rebuilding from the stated commit; the app should keep the encoder as a separable, replaceable file rather than fusing it into one opaque bundle) plus a pointer to the corresponding FFmpeg source (the commit above). How the LGPL relinking/replacement requirement applies to a WASM blob inside an Electron app is **to confirm before public distribution**.
- **Mediabunny 1.66.5:** `"license": "MPL-2.0"`, same notice requirements.
- **Inter Bold font:** SIL Open Font License 1.1 (`spikes/export-webcodecs/Inter-LICENSE.txt` from the rsms/inter 4.1 release). Include the license text when redistributing the font; it must not be sold on its own.
- **Bundled FFmpeg fallback option:** if the owner instead bundles an FFmpeg binary, the same LGPL obligations apply to it (and much more if the build includes GPL parts such as libx264 or nonfree codecs); the license of the specific build must be checked. Not evaluated here.

## Implication

The encoder interface in the plan cannot rely on WebCodecs AAC in Electron here. Options for the owner: bundled FFmpeg for audio (or whole encode) behind the encoder interface, or a non-Chromium AAC encoder (WASM). Resolved in round 2 by the WASM extension; the bundled FFmpeg option carries LGPL caveats (see Licenses).

## Round 2 (2026-11-30): AAC extension and hardware encode

### AAC via `@mediabunny/aac-encoder` 1.66.5: PASS (verdict 2 flips to workable)

- Native `canEncodeAudio('aac')` is false; after `registerAacEncoder()` it is true.
- Output `out-aac.mp4` (gitignored): `ffprobe` shows h264 High 1080x1920, 60 frames, 2.000 s, plus aac LC 48 kHz stereo, 95 packets, 2.005 s (AAC priming/padding adds about 5 ms). `ffmpeg -f null` decodes with no errors. Mediabunny reads it back: avc + aac, 48000 Hz, 2 ch, duration 2.005 s. `volumedetect` peak -10.4 dB, matching 0.3 amplitude, so the 440 Hz tone is present.
- Time: `audio.add()` of 2 s stereo took 84 ms (including encode worker start). Whole video+audio+finalize about 0.6-0.9 s.
- Works inside the Web Worker. The extension spawns its own nested worker with embedded WASM (no separate .wasm file to copy). Setup needed:
  1. Both mediabunny and the extension must be the same module instance. The extension bundle imports the bare specifier `mediabunny`, which a worker cannot resolve without a bundler or import map. The spike's protocol handler rewrites that one import to the mediabunny bundle URL. A real build (esbuild/vite) resolves this natively.
  2. Optional: set `globalThis[Symbol.for('@mediabunny/aac-encoder:workerUrl')]` to a hosted copy of `dist/bundles/mediabunny-aac-encoder.worker.js` to avoid a `blob:` worker (needed under a strict CSP). The spike used the hosted copy under the custom `spike://` scheme. With a CSP, also allow `'wasm-unsafe-eval'` in `script-src`.
  3. No asset copying beyond the worker file.
  The `AudioEncoder.isConfigSupported` check on the browser still says false, which is expected; use mediabunny's `canEncodeAudio`.

### Hardware H.264 probe: NOT USABLE (informational)

Default Electron: `VideoEncoder.isConfigSupported` for avc 1080x1920 `prefer-hardware` = false; `no-preference` and `prefer-software` = true. HEVC is false for all (including prefer-hardware).

With `--enable-features=AcceleratedVideoEncoder,VaapiVideoEncoder --ignore-gpu-blocklist` (Wayland, no ozone override) `prefer-hardware` config probe turns true (HEVC still false). But the real encode fails: Chromium logs `video_encode_accelerator_adapter.cc:317 Unable to create a mappable shared image` and the encoder errors ("Encoding error"). Same with `VaapiIgnoreDriverChecks`, `use-gl=angle --use-angle=gl`, and `disable-gpu-sandbox --disable-features=Vulkan`. Under `--ozone-platform=x11` (with angle=gl, egl, or angle=vulkan) the probe itself returns false and a forced prefer-hardware config is rejected. No combination produced a working hardware encode. Note: `vainfo` is not installed, so VA-API driver state was not inspected directly. No time was spent beyond the probe budget.

Software baseline (OpenH264, hardwareAcceleration no-preference): 60 frames 1080x1920 in 0.60-0.72 s, about 85-100 fps including canvas drawing. That is fast enough; the output format stays H.264 software.

### Round 2 verdict

AAC: use the extension (works in a worker). Hardware encode: does not work here; plan on software OpenH264. Sandbox and font findings from round 1 are unchanged.
