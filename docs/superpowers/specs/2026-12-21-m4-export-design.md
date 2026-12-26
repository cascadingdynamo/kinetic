# M4: export from the app

**Status** (approved 2026-12-21, see [Decisions](#decisions-owner-2026-12-21)). Tasks 2 to 7 are built. [Task 1](#task-1-measure-long-exports-441) remains open. The latest 30-minute export exceeded the memory limit by 24 MiB. Covers #440, #441, #442, #65, #308 and #47. #64 waits for a signed Mac app.

## In short

A first-time user of 0.61.0 made a moving 10-second video and could not get it out of the app. File, Output and a palette search for "export", "render" and "video" offered only Export Settings and Agent Exports.

After this:

- **Export Video…** is in the File menu, in the palette (also under "render", "movie", "mp4" and "save video"), on `Ctrl+E` (`Cmd+E` on a Mac), and as an Export button in the Preview's controls, which every system shows.
- The dialog opens filled in. For a first video, pressing Export is enough.
- The dialog closes and the export runs in the background. A fixed place in the status bar shows its progress; clicking it offers Cancel Export.
- Editing goes on. The video is the project as it was when Export was pressed.
- When it is done, one click shows the file in its folder or plays it. When it fails, the app says what happened and what to do.
- A half-written video never has the final name, and an existing file is replaced only after a clear yes.

**Long exports (#441)** have streamed to disk since v0.48.0 (PR #600). On one Mac the [10- and 30-minute tests](#task-1-measure-long-exports-441) found every frame, both beats in place and editing within the limits. With the production renderer, two of five 30-minute runs exceeded the 1,536 MiB peak. The off-screen test uses its own main program. Memory use in an installed app remains unknown.

## What exists

As it was on 2026-12-21, before tasks 2 to 7. How it works now: [Rendering](../../guide/rendering.md) and [the app](../../guide/app-shell.md).

| Part | Where | State |
|---|---|---|
| Export of a whole project | `apps/desktop/src/main/render-host.ts:1182` `exportMp4` | Used by the CLI and MCP only. Always from frame 0 to the last |
| Encoder | `apps/desktop/src/host/encoder.ts` | H.264, 4 MiB pieces, index at the front with its room reserved. Asks whether H.264 is supported; doesn't try it |
| Copy at the start | `apps/desktop/src/main/load-payload.ts:43` | Project, compiled components, images and fonts are read into memory, so later edits can't reach a running export |
| Safe partial file | `apps/desktop/src/main/export-partial.ts` | `<name>.partial`, marked with its process; renamed only after the check; a stranger's file is never touched |
| Check of the finished file | `apps/desktop/src/main/mp4-check.ts:180` | Structure and exact length always. Every frame is decoded only up to 4,096 frames (2 min 16 s at 30 fps). **Refuses a file with a sound track** |
| Files never to write | `apps/desktop/src/main/output-guard.ts` | Anything the project uses, its code and `.kinetic` |
| Range marks | `apps/desktop/src/ui/panels/play-range.ts` | `I`, `O` and `Alt+X`; both ends included; saved for the project. Playback only today |
| Cancel | `exportMp4`'s signal | Stops the encoder and worker, removes the partial file |
| Stopping work when the app ends | `apps/desktop/src/main/window-app.ts:693` | The step exists in the one ending and does nothing yet |
| Job list | [Import design](2026-12-21-m4-import-design.md#progress), its Task 3 | Not built. Name, progress, Cancel, and a status bar place with held room |

## The design

### The dialog

From top to bottom:

1. **Name.** The project's name, `.mp4` shown and fixed. Focus starts here.
2. **Folder**, with Choose… opening the system's folder dialog. The first export suggests the project's folder; later ones the last folder used for that project.
3. **Part:** Whole Video or Marked Range. Without marks, Marked Range is greyed and its tooltip gives the keys. Whole Video is chosen each time the dialog opens, so forgotten marks never cut a video short.
4. One line of facts: "Frames 120–239, 4 s, 1080 × 1920 px, 30 fps".
5. One line of held room for a warning: "Solo is ignored: the export includes every track that isn't hidden or muted." (#308), or that space may run short.
6. Cancel and Export, with held room beside them for a reason it can't start.

There are no quality, size or format choices: the output is the project's size and frame rate, as MP4.

**Remembered** for each project on this computer: folder and name. Nothing goes into `project.json`.

**An existing file:** Export asks "Replace teaser.mp4?" with Replace and Cancel. Without that yes, the final rename makes a new file only. If someone creates the name while the export runs, the finished video is saved beside it as `teaser 2.mp4` and the app says so. A file the project uses is refused, with no Replace.

**While one export runs**, Export Video… is unavailable with the reason "An export is running". There is no queue (#66).

### While it runs

| State | Status bar place, always the same width | Clicking it |
|---|---|---|
| Running | Icon, bar, percent | Name, time left, Cancel Export |
| Done | Check mark | Name, length, size, Show in Folder, Play Video |
| Failed | Warning mark | Reason, fix, Export Again… |
| Cancelled | Empty | Nothing; a toast says "Export cancelled" |

Done and failed stay until read (opened for a second, or one of its buttons pressed) or until the next export. A toast says the same once, and a failure also goes to Output. Progress is announced to screen readers at the start and the end, not at every percent. Time left appears after a few seconds of measured speed. The last step reads "Checking" because a long file takes a moment to verify.

The place in the status bar keeps its fixed size, but the popup it opens has no fixed height. It grows upward from the status bar with its text, and its buttons always stay inside.

An import uses the same place, through the same job list. While both run, the place shows the import, which is short and was asked for last, then the export again; the popup lists both, each with its own Cancel. Main sends them apart (`imports:jobs`, `exports:state`), so Task 6 only picks.

### Editing, closing and quitting

- **Start.** The app waits for pending saves, then loads from disk as the CLI does. If the project can't be saved, Export refuses and says so, since the file on disk would be older than the screen.
- **Edits, Undo, opening another project:** no effect on the running export. Sounds are the one thing read from disk during it, so a sound file whose bytes change meanwhile stops the export.
- **Quitting** asks first while an export runs: "Stop the export and quit?" with Keep Exporting and Stop and Quit. Imports are stopped without a question. Jobs stop inside the existing ending's `stopAgents` step, which removes the partial file. If the person then turns the ending back, the app says the export was stopped.
- **Restart Now** (after a changed setting) doesn't restart while an export runs, and says so.
- **System shutdown** is never held up. The export stops as well as time allows.
- **Sleep:** the app asks the system not to suspend it during an export (Electron's `powerSaveBlocker`, `prevent-app-suspension`); the screen may still turn off.

The app gets a **separate render host for exports**, started when needed and closed afterwards. One host can serve several jobs, but a crash of its process fails all of them, so sharing the Preview's or thumbnails' host would join their fates. The cost is a second copy of the project's images in memory during an export; with large photos that is a lot ([measured](2026-12-21-m4-import-design.md#memory-with-large-photos)).

### What stays on disk

| What happens | Result |
|---|---|
| Cancel, a drawing or encoder failure | Partial file removed; an existing video is untouched |
| Disk fills | Export stops, partial file removed, the message names the disk |
| Drive pulled | Export stops, and the message says the drive or folder is missing. The partial file is still on the drive when it returns. The next export to that name removes it if its mark can be read, and else names it, leaves it and stops |
| The video that is there can't be replaced: open in another program, or locked | Export stops at the very end and says that this may be why. That video is untouched, and the new one is removed |
| Crash or power loss | `<name>.partial` stays; the next export to that name removes it. After a power loss as after a pulled drive: only if its mark can be read |

New here: the app remembers the path of its running export, and on its next start removes that one file if it still carries Kinetic's mark and its process is gone. It never searches folders.

### Checks before it starts (#442)

**Space.** The size can't be known beforehand: the encoder aims at a quality, not a bitrate. The estimate uses mediabunny's own fallback bitrate: 6.1 Mbit/s for 1080 × 1920, about 46 MB a minute (720p 21, 4K 171).

- Under 500 MB free, the reserve the update download already uses: refused, `export.noSpace`.
- Under estimate plus reserve: a warning, not a refusal, since a simple video may be far smaller.
- While writing, free space is read every 64 MB and the export stops at the reserve. A read took under 1 ms.

**Encoder.** Pressing Export first encodes a few frames at the real size and settings, in the export's own host, and reads the result back. It has 10 seconds. If it fails, it tries once with software encoding and uses that for the export. If that fails too: `export.noEncoder`, before any file is made.

### The range, for people and agents

`exportMp4` takes `first` and `last`, both included. The page draws `first + n` and encodes it as frame `n`, so the file starts at 0.

- CLI: `kinetic export <dir> --out <file> --from <frame> --to <frame>`.
- MCP `export`: `from_frame` and `to_frame`, the names `check` already uses. One alone means from the start or to the end. The range is part of what Ask First shows and approves. `compare_frames` stays in project frames.
- An agent's export never follows the marks in the app; it says its range.

### Sound

The [sound design](2026-12-21-m4-sound-design.md) is separate. The two meet here:

- The encoder's `start` takes a list of tracks, and both need their packet count up front, as the reserved index requires: about `ceil(seconds × 48000 / 1024)` plus a few for AAC.
- Sound must be **fed alongside the pictures**, at most about a second ahead. The sound design adds each frame's samples right after its picture. Fed at the end, everything waits in memory (measured below).
- `checkMp4` learns a second track in the sound design's Task 4. In the agent's answer, `sound` replaces `sound_track` (its Task 6).
- The popup for a finished export also says when a sound broke partway or the mix was cut off at full level.
- The range cuts the sound at the same frames, and the one encoder check tries sound too. Without a working sound encoder the add-on is used; `export.noEncoder` is about the picture.

### What agents get

The same export with a range, `export.noSpace` and `export.noEncoder` as ordinary refusals with a fix, and the space warning in `warnings`. An agent's export runs in its own process and doesn't appear in the app's status bar.

## Approaches compared

**Where the export runs**

| | For | Against |
|---|---|---|
| **A. Own render host in the app (chosen)** | Reuses the tested path; a crash stays inside; progress and cancel exist | Images in memory twice |
| B. Share an existing host | Less memory | One crash fails both; thumbnails and export compete |
| C. Start `kinetic export` as a second app | Strongest separation | A second app to start, watch and end on three systems |

**File layout**

| | For | Against |
|---|---|---|
| **A. Index at the front, room reserved (today, chosen)** | Plays while downloading; low memory; one pass | Needs packet counts first; 0.1% of the size |
| B. Fragmented | No counts; more survives a crash | mediabunny's guide warns of weaker support and seeking |
| C. Index at the end | Simplest | Slow to start on the web |

**Proving the encoder**

| | For | Against |
|---|---|---|
| A. Ask the browser (today) | Instant | A yes is no promise that encoding works |
| **B. Encode a few frames at Export (chosen)** | Real answer before a file exists; can fall back | A short wait, not yet measured |
| C. Encode when the dialog opens | Answer already there | Starts a hidden window for people who only look |

## Tests run

Plain Node 26, macOS on an Apple Mac, load average 7.5 rising to 11.2. These use the real stream target, partial file and check, with **made-up packets instead of an encoder**, so they say nothing about drawing or encoding speed. Memory is the peak of the whole Node process, from a base of about 32 MB.

| 30 fps video | Size | Time to write | Peak memory | Final check |
|---|---|---|---|---|
| 1 min, 8 Mbit/s | 60 MB | 0.1 s | 154 MB | 0.1 s |
| 10 min, 8 Mbit/s | 601 MB | 0.8 s | 256 MB | 0.2 s |
| 30 min, 8 Mbit/s | 1,802 MB | 2.1 s | 311 MB | 0.4 s |
| 30 min, 40 Mbit/s | 9,002 MB | 8.0 s | 362 MB | 0.3 s |
| 10 min with sound, side by side | 616 MB | 0.8 s | 276 MB | Refused: "duplicate box" |
| 30 min with sound, side by side | 1,849 MB | 2.3 s | 334 MB | Refused: "duplicate box" |
| 10 min, sound first | 616 MB | 1.4 s | 364 MB | Refused: "duplicate box" |
| 10 min, sound last | 616 MB | 1.2 s | **1,080 MB** | Refused: "duplicate box" |

So the file isn't held in memory, the reserved index costs little, and the order of sound matters. Each row ran once.

On 100 MB test disks, APFS and exFAT gave the same results:

- **Full:** `ENOSPC` after 100.7 MB; the partial file was removed.
- **Pulled while writing:** `EIO`; after reconnecting, the 21 MB partial file was there, was recognized as left over, and was removed.
- **Process killed:** the same leftover, recognized and removed.
- **Name taken during the export:** the first save refused (`EEXIST`) and left the other file alone; saving the same video under a second name worked.

**The messages, in the real app (2026-12-24, one Mac):** test disks (APFS, 2 GB and 620 MB) that were detached by force or filled up in the middle of an export, from the app in a hidden window, from the command line and by an agent. Each time the reason was the right one. In the app the video already there and the project file were the same bytes afterwards, with the project on another disk and on the one pulled; the command line and the agent weren't checked for that. After the disk was back, the next export from the app removed the unfinished file. A write on a detached disk gave `EIO`; its folder was missing at once, or, where the disk was mounted on a folder of its own, empty and on another device.

**What a drive that is really pulled leaves, simulated (2026-12-24, one Mac):** the export's own writes, 4 MiB a second for 45 seconds, onto 300 MB test disks. Each disk's image was copied right after a chunk, four times, as a drive pulled then would hold it. The next export knew the leftover as Kinetic's in 0 of 3 copies on APFS (the fourth had no file yet), 0 of 4 on exFAT and 1 of 4 on Mac OS Extended. In another run, with copies at other moments, it knew all of them on exFAT. The file's size on the disk was older than its bytes, so the next chunk already stood where the mark was. The next export then names that file and stops, and nothing is lost. The leftover on a disk detached by force was known each time.

## Not tested

- **Long exports of a real project,** of a heavy one, and on a second computer. [Task 1](#task-1-measure-long-exports-441) measured a light, made-up project on one fast Mac.
- **What the pictures of a long export show.** Its frames were counted, not compared with drawn ones.
- **The encoder check's fallback with a real encoder.** The check itself runs with the computer's encoder in every real export the tests make, on all three systems, and took 0.22 to 0.31 s at 1080 × 1920 on one Mac (9 command line exports, no sound). That a first try which refuses, breaks or hangs leads to one without the graphics hardware, and that the export then encodes that way, is tested with stand-in encoders only (`apps/desktop/test/unit/encoder-check.test.ts`).
- **A drive really pulled out by hand,** on any system: a disk detached by force stood in for it, and copies of a disk for what is left on it. On Windows and Linux neither was tried. The message there doesn't depend on the error's code alone, but on whether the folder is still there.
- **A video open in a player on Windows:** a test opens it without sharing (`apps/desktop/test/unit/app-export.test.ts`) and runs only on Windows. On a Mac the same message was tried with a locked file.
- Videos over 4,096 frames get the structural check only. This design doesn't change that.

## Tasks

Each is one PR. The job list comes from the import design's Task 3, which is built first. Changes to `encoder.ts` here and in the sound design's Task 6 take turns.

### Task 1: measure long exports (#441)
Measure exports of 10 and 30 minutes and fix what misses. Writing to disk is already built, so this is what is left of #441. Depends on nothing. The sound design's Task 9 repeats it with a real project.
**Risk:** Medium. It may change the stream or time limits that every export uses.

Pass: memory grows under 100 MB between the first and last quarter and peaks under 1.5 GB; the editor window's slow frames (95th percentile) stay within 20 ms or 1.5 times those without an export; at most one frame over 100 ms a minute; main process lag under 50 ms (99th percentile); every frame present, and the beats of the sound in place.

The 1.5 GB was set for something smaller than the app. The harness it was written for, never run, had a stand-in window that only painted a canvas, not the editor. It added up the resident memory of that window, the main process, the GPU process and the render host, and allowed 1,500 MB of 10^6 bytes. The measurement below reads the physical footprint of the real editor, in MB of 2^20 bytes, and holds it to 1,536 of them (the harness's 1,500 are 1,431). The limit stays until the owner decides whether it is the right one for the real editor.

**Earlier result (2026-12-25). [The build that ships](#in-the-build-that-ships-measured-on-c073fcaf) held every limit in all four new runs, one of 10 minutes and three of 30.** At 30 minutes the highest total was 16 to 43 MB under its limit. With the one run made before these, it held the limit on the highest total in three of four runs of 30 minutes, and the limit on growth in all four. All were measured in the test's off-screen window, with the test's own main program. An installed app's total wasn't measured, and [the difference could be more than what was left](#in-the-build-that-ships-measured-on-c073fcaf).

The older runs are of the test's build, which has React's development code. There the app's memory held both of its limits at 10 minutes; at 30 it was over the highest total in both runs, and over the growth in one. That was with [less work at each edit](#with-less-work-at-each-edit-measured-on-36af2844) and, before it, the [Preview's fix](#with-the-previews-fix-measured-on-feff0ca8) (#211). Before both, memory was over both limits at both lengths.

#### Long exports on e047d377 (2026-12-26)

Each length ran once in a fresh app on a 15-core Mac, with the same generated project and limits as [the previous runs](#in-the-build-that-ships-measured-on-c073fcaf). Both used the production renderer, its workers and render host with the test's main program. The window was off-screen at 60 Hz, with no audio device. The project was 1080 × 1920 at 30 fps, with moving shapes and a stereo beat every second.

| Measure | 10 min | 30 min |
|---|---|---|
| File size in decimal MB (space estimate) | 20.1 (472.7) | 60.5 (1,418.0) |
| Seconds from Export to saved (including final check) | 75.3 (1.6 checking) | 223.1 (5.1 checking) |
| Frames decoded at distinct times | 18,000 of 18,000 | 54,000 of 54,000 |
| Picture and sound duration (s) | 600.000 and 600.020 | 1,800.000 and 1,800.020 |
| First and last beat offsets, both channels (samples) | 0 and 0 | 0 and 0 |
| App memory just before Export → highest (MiB) | 952 → 1,395 | 1,061 → **1,560** |
| First → last quarter median (MiB) | 1,287 → 1,323 (+36) | 1,372 → 1,470 (+98) |
| Playing, p95 ms (limit) | 17.9 (26.4) | 18.0 (26.7) |
| Scrubbing, p95 ms (limit) | 17.5 (26.3) | 17.8 (26.4) |
| Dragging, p95 ms (limit) | 17.8 (26.7) | 18.4 (26.6) |
| Typing, p95 ms (limit) | 17.5 (26.3) | 17.8 (26.4) |
| Frames over 100 ms during editing | 0 in 1.2 min | 0 in 3.6 min |
| Main process lag, worst p99 (ms) | 8.7 | 9.3 |
| Load during export, median (range) | 3.5 (3.0 to 5.1) | 4.1 (3.2 to 5.4) |

The editing rows use the highest p95 across the start, drawing, file check and whole export. Only playback fit into the 10-minute file's final check. The 30-minute check also included scrubbing and dragging. Neither run lost a clip or reported a difference from the mix. The sound's extra 20 ms in both files falls within the two-packet allowance. Frame contents were not compared.

Memory in MiB. Each row has its own peak. The last column shows the change since the reading just before Export, at the moment the **whole app** peaked. Each quarter has its own median, rounded after calculating the change. Shared memory counts once in the total.

| Process | 10 min, first → last | 10 min peak | 30 min, first → last (change) | 30 min peak | Added at app peak, 10 / 30 min |
|---|---|---|---|---|---|
| Main | 151 → 131 | 166 | 140 → 137 (−3) | 171 | 29 / 20 |
| Page and worker | 451 → 475 | 484 | 518 → 598 (+80) | 622 | 39 / 72 |
| Render host | 240 → 243 | 296 | 242 → 270 (+27) | 332 | 283 / 309 |
| GPU | 342 → 348 | 395 | 349 → 351 (+2) | 404 | 96 / 101 |
| Other | 124 → 122 | 126 | 122 → 122 (0) | 125 | 0 / 1 |
| Total without the page | 841 → 849 | 916 | 855 → 879 (+24) | 946 | 404 / 427 |
| Whole app | 1,287 → 1,323 | 1,395 | 1,372 → 1,470 (+98) | **1,560** | 443 / 499 |

**Only the 30-minute peak missed.** It was 24 MiB over the limit. The printed report gives no time for that peak. All five 30-minute runs with the production renderer stayed under 100 MiB of growth. Three stayed under 1,536 MiB at peak. The [open decision and real-project check](2026-12-16-m4-scope.md#what-needs-a-person) remain.

#### In the build that ships (measured on c073fcaf)

`npm run measure:export-long` now measures the build that `npm run package` makes, and its output says so, except that the main process runs the test's own program (see the point on the main process below). The limits, the lengths and the editing are the same, on the same Mac. Each column is one run, and none was left out. "Earlier" is the one extra run of [the section below](#with-less-work-at-each-edit-measured-on-36af2844), made in the same kind of build on 36af2844, before the starter fonts and a few other changes to the app.

| Measure | Limit | 10 min | 30 min | 30 min | 30 min | 30 min, earlier |
|---|---|---|---|---|---|---|
| Memory, last quarter against the first (MB) | under 100 more | 38 | 70 | −5 | 83 | −52 |
| Memory, highest (MB) | under 1,536 | 1,380 | 1,514 | 1,493 | 1,520 | **1,572** |
| Slow frames, playing (ms; limit) | 20 or 1.5 times | 18.6 (27.6) | 18.5 (27.6) | 18.6 (27.9) | 18.6 (27.8) | 18.5 (28.1) |
| Slow frames, scrubbing (ms; limit) | 20 or 1.5 times | 18.4 (27.6) | 18.6 (27.6) | 18.4 (27.6) | 18.6 (27.6) | 19.3 (27.8) |
| Slow frames, dragging a clip (ms; limit) | 20 or 1.5 times | 18.9 (28.2) | 18.9 (28.2) | 19.0 (28.5) | 20.0 (28.2) | 21.5 (29.8) |
| Slow frames, typing (ms; limit) | 20 or 1.5 times | 18.4 (27.4) | 18.4 (27.6) | 18.4 (27.6) | 18.4 (27.4) | 18.5 (27.3) |
| Frames over 100 ms, all editing | one a minute | 0 in 1.2 min | 0 in 3.6 min | 0 in 3.6 min | 0 in 3.6 min | 0 in 3.8 min |
| Main process lag (ms) | under 50 | 9.9 | 10.2 | 11.2 | 12.1 | 14.6 |
| Frames in the file | all | 18,000 | 54,000 | 54,000 | 54,000 | 54,000 |
| First and last beat | 1 sample off | 0 | 0 | 0 | 0 | 0 |
| From Export to the saved file (s) | none | 75 | 226 | 224 | 225 | 237 |
| Load during the export, median (range) | | 5.2 (4.5 to 5.7) | 6.6 (5.2 to 9.1) | 4.5 (3.9 to 5.7) | 5.8 (4.9 to 6.4) | 12.1 (9.9 to 23.5) |

| Memory (MB) | 10 min | 30 min | 30 min | 30 min | 30 min, earlier |
|---|---|---|---|---|---|
| Whole app, editing before Export, highest | 1,024 | 1,128 | 1,204 | 1,173 | 1,178 |
| Whole app, just before Export → highest | 909 → 1,380 | 1,036 → 1,514 | 1,096 → 1,493 | 1,080 → 1,520 | 1,104 → 1,572 |
| More by then | 471 | 478 | 397 | 441 | 468 |
| of that, render host | 278 | 310 | 302 | 306 | 295 |
| GPU | 90 | 78 | 81 | 101 | 85 |
| Main | 51 | 13 | 36 | 11 | 30 |
| Other | 2 | 1 | −2 | 3 | 0 |
| Page with its workers | 53 | 79 | −10 | 23 | 61 |
| Page with its workers, first quarter → last | 427 → 469 | 527 → 576 | 541 → 528 | 519 → 573 | 582 → 490 |
| Page with its workers, highest | 482 | 596 | 589 | 593 | 656 |
| Highest total without the page | 918 | 931 | 958 | 946 | 948 |

- **The highest total at 30 minutes holds, but only just.** The three new runs had 22, 43 and 16 MB left. Memory is looked at about once a second, so a shorter peak can be missed. The earlier run was over by 36 MB, in 3 of its 196 looks.
- **These runs had a quieter Mac.** Their median load was 4.5 to 6.6, the earlier run's 12.1. Everything but the page took about as much in all four, so most of the 52 to 79 MB between them and the earlier run is the page's. Whether the load or the changes to the app made that difference isn't known, and no run in this build at a higher load followed.
- **The page goes up and comes down again.** In each run of 30 minutes, once or twice, it fell by 131 to 212 MB from one look to the next, to 400 to 450 MB, and then rose again. So about that much of it was probably only waiting to be collected. The run of 10 minutes had no such fall.
- **How much of the page's highest is in use can't be read** without changing the run. The footprint doesn't tell the two apart, and the browser engine's own count of its heap includes what it hasn't collected yet.
- **The main process isn't the one that ships.** The page, its workers and the render host run the files that ship, with the test's own handles turned on. The main process runs the test's program, which is built from the same sources but differs in memory:
  - It draws the window off-screen, so main receives every painted frame as an image, and it collects garbage after every 128 MB of them ([why](../../guide/app-shell.md#tests)). The app that ships does neither.
  - It leaves out the MCP server and the command line, which the app that ships loads.

  This holds for every run of this measurement, old and new, so they compare with each other. How far the total differs from an installed app's, and in which direction, wasn't measured. It could be more than the 16 to 43 MB that were left: during these exports main took between 113 and 174 MB, at times 30 to 49 MB more or less from one look to the next.
- **What else this doesn't show.** The app ran from the repository, not installed. The rest is as [before](#before-the-fix-measured-on-fac149d7): one fast Mac and one light project.

#### With less work at each edit (measured on 36af2844)

Two runs of each length in the test's build, with the test unchanged, on the same Mac. "Before" are the runs with the Preview's fix.

| Measure | Limit | 10 min, before | 10 min | 10 min | 30 min, before | 30 min | 30 min |
|---|---|---|---|---|---|---|---|
| Memory, last quarter against the first (MB) | under 100 more | 15 and 52 | 15 | −3 | 75 and 112 | 58 | **223** |
| Memory, highest (MB) | under 1,536 | 1,392 and 1,465 | 1,448 | 1,439 | 1,874 and 1,899 | **1,620** | **1,820** |
| Slow frames, playing (ms; limit) | 20 or 1.5 times | 19.7 and 19.7 | 20.0 (29.7) | 20.6 (30.3) | 19.8 and 20.0 | 19.6 (28.9) | 20.0 (29.2) |
| Slow frames, scrubbing (ms; limit) | 20 or 1.5 times | 18.5 and 18.6 | 20.2 (28.2) | 20.2 (28.8) | 19.0 and 18.6 | 19.3 (26.8) | 18.8 (27.4) |
| Slow frames, dragging a clip (ms; limit) | 20 or 1.5 times | 22.6 and 22.8 | 25.0 (33.5) | 26.4 (34.6) | 25.5 and 25.0 | 22.5 (30.4) | 25.2 (30.0) |
| Slow frames, typing (ms; limit) | 20 or 1.5 times | 18.6 and 18.7 | 22.3 (27.4) | 19.3 (27.6) | 20.3 and 20.4 | 18.9 (26.4) | 21.4 (26.6) |
| Frames over 100 ms, all editing | one a minute | 0 | 0 in 1.2 min | 0 in 1.3 min | 0 | 0 in 3.7 min | 0 in 3.7 min |
| Main process lag (ms) | under 50 | 12.4 and 10.1 | 11.9 | 13.3 | 10.8 and 9.7 | 13.0 | 13.0 |
| Frames in the file | all | 18,000 | 18,000 | 18,000 | 54,000 | 54,000 | 54,000 |
| First and last beat | 1 sample off | 0 | 0 | 0 | 0 | 0 | 0 |
| From Export to the saved file (s) | none | 76 and 75 | 78 | 79 | 228 and 226 | 233 | 236 |
| Load during the export, median (range) | | 6.8 and 9.1 | 10.7 (9.7 to 12.0) | 11.1 (10.6 to 16.5) | 9.9 and 7.6 | 13.4 (10.3 to 16.4) | 12.1 (10.2 to 13.4) |
| Page with its workers, first quarter → last (MB) | | 483 → 479 and 518 → 555 | 507 → 536 | 524 → 510 | 833 → 875 and 820 → 909 | 630 → 656 | 595 → 810 |
| Page with its workers, highest (MB) | | 518 and 611 | 563 | 550 | 977 and 987 | 696 | 942 |
| Highest total without the page (MB) | | 892 and 891 | 912 | 904 | 933 and 953 | 968 | 945 |

- **What an edit did for nothing.** Three causes, each at its owner. The Preview's worker described every component again at each step, and the page checked that, built two tables of it and drew the Timeline, the Inspector, Assets and History a second time. The Timeline drew every clip and track on screen again when one clip moved. And looking up the selected clips listed all of them first, several times a step.
- **What the page makes now**, in MB of its own heap (medians of 3 rounds; "users' build" is the build that ships, with React's production code):

| | Light project, users' build | 500 clips, users' build | Light project, test's build | 500 clips, test's build |
|---|---|---|---|---|
| A step of a drag | 2.4 → 1.1 | 7.2 → 3.3 | 4.4 → 2.3 | 7.2 → 4.5 |
| A key typed | 1.6 → 0.8 | 5.5 → 2.2 | 3.7 → 2.0 | 9.7 → 3.4 |
| A step of scrubbing | 0.17 → 0.18 | 0.24 → 0.23 | 0.53 → 0.53 | 0.66 → 0.67 |
| A frame of playing | 0.18 → 0.19 | | 0.36 → 0.37 | |

  The first drag after a light project was opened makes more than the median, 3.7 MB a step in the users' build (4.6 before). Why wasn't looked into.
- **Why 30 minutes still misses.** In the first run the page stayed under 700 MB. In the second it did so for three of the four minutes and then rose to 942. So the page's peak doesn't simply follow what it makes: at 10 minutes it is as high as before, with half the garbage. When the browser engine collects is its own choice, and why it waited there isn't known. Everything but the page takes 945 to 968 MB at most, which leaves the page 570 to 590.
- **The test ran React's development build here,** which checks more and makes two to three times as much in a light project. One extra run of 30 minutes in the users' build: highest **1,572** MB, the last quarter 52 MB lower than the first, the page at most 656 MB, at a load of 9.9 to 23.5. So the app that ships was closer, and still over by 36 MB in that run; [three more](#in-the-build-that-ships-measured-on-c073fcaf) were under.
- **A drag step on 500 clips (#211) fits a frame now, but not every frame is on time.** Measured the same evening, before and after, 6 and 12 drags in each build at a load of 8.5 to 10:

| Medians (95th percentile), ms | Test's build, before | Test's build | Users' build, before | Users' build |
|---|---|---|---|---|
| From the changed project to its picture | 22 to 27 (30 to 43) | 10 to 11 (12 to 14) | 13 to 14 (16 to 25) | 6 (6 to 8) |
| From one frame to the next | 22 to 27 (27 to 35) | 16.5 to 16.8 (18 to 25) | 16.5 to 16.7 (22 to 24) | 16.6 to 16.7 (19 to 22) |

  A frame at 60 a second is 16.7 ms, the screen's own pace. So the step itself is within it, and one frame in twenty or more is still late; why wasn't looked into. No frame took over 50 ms. In the test's build 78 to 97 of a drag's 125 steps got a picture of their own before, 120 to 125 after.
- **What is left, by share of what a drag step makes** (users' build, found by sampling what each function allocates: 1.2 MB in the light project, 3.8 MB on 500 clips). On 500 clips: checking the whole project again when the worker answers (37%), trying the change on the page, checking it and showing it (24%, a quarter of which is the copy of the project that extensions read), making the Timeline's scene and comparing it (16%). In the light project nothing is large any more: tooltips (13%), trying the change (11%), checking the project (10%), the Timeline (5%), the Assets panel (5%).

#### With the Preview's fix (measured on feff0ca8)

Two runs of each length in the test's build, with the test unchanged. Two things below were measured shortly before that commit: the Preview's own part of a drag step, and the first of the two runs of whole drag steps. That the worker lets go the files' bytes came after these runs, whose project has no pictures or fonts. The ranges before the fix are from the [runs further down](#before-the-fix-measured-on-fac149d7), four of 10 minutes and two of 30.

| Measure | Limit | 10 min, before | 10 min | 10 min | 30 min, before | 30 min | 30 min |
|---|---|---|---|---|---|---|---|
| Memory, last quarter against the first (MB) | under 100 more | 102 to 140 | 15 | 52 | 284 and 384 | 75 | **112** |
| Memory, highest (MB) | under 1,536 | 1,676 to 1,894 | 1,392 | 1,465 | 2,350 and 2,466 | **1,874** | **1,899** |
| Slow frames, playing (ms; limit) | 20 or 1.5 times | 19.3 to 19.9 | 19.7 (29.4) | 19.7 (29.4) | 20.0 and 20.1 | 19.8 (29.9) | 20.0 (29.7) |
| Slow frames, scrubbing (ms; limit) | 20 or 1.5 times | 18.0 to 18.8 | 18.5 (27.9) | 18.6 (27.9) | 19.3 and 19.6 | 19.0 (28.2) | 18.6 (28.1) |
| Slow frames, dragging a clip (ms; limit) | 20 or 1.5 times | 22.6 to 25.9 | 22.6 (33.9) | 22.8 (33.4) | 26.0 and 27.4 | 25.5 (36.8) | 25.0 (35.6) |
| Slow frames, typing (ms; limit) | 20 or 1.5 times | 17.7 to 19.6 | 18.6 (28.0) | 18.7 (27.8) | 18.7 and 18.7 | 20.3 (28.2) | 20.4 (27.9) |
| Frames over 100 ms, all editing | one a minute | 0 | 0 in 1.2 min | 0 in 1.2 min | 0 | 0 in 3.6 min | 0 in 3.6 min |
| Main process lag (ms) | under 50 | 9.4 to 13.7 | 12.4 | 10.1 | 11.4 and 12.7 | 10.8 | 9.7 |
| Frames in the file | all | 18,000 | 18,000 | 18,000 | 54,000 | 54,000 | 54,000 |
| First and last beat | 1 sample off | 0 | 0 | 0 | 0 | 0 | 0 |
| From Export to the saved file (s) | none | 76 to 78 | 76 | 75 | 242 and 229 | 228 | 226 |
| Load during the export, median (range) | | 6.9 to 10.5 | 6.8 (6.2 to 7.6) | 9.1 (8.4 to 9.7) | 9.6 and 9.1 | 9.9 (5.9 to 11.3) | 7.6 (6.2 to 14.1) |

| Memory (MB) | 10 min, before | 10 min | 10 min | 30 min, before | 30 min | 30 min |
|---|---|---|---|---|---|---|
| Whole app, just before Export → highest | 1,219 to 1,417 → 1,676 to 1,894 | 1,039 → 1,392 | 1,018 → 1,465 | 1,530 → 2,350 and 1,499 → 2,466 | 1,297 → 1,874 | 1,360 → 1,899 |
| More by then | 427 to 542 | 352 | 447 | 820 and 967 | 577 | 539 |
| of that, render host | 271 to 277 | 281 | 269 | 284 and 322 | 288 | 273 |
| GPU | 70 to 118 | 79 | 98 | 101 and 82 | 75 | 142 |
| Main | −10 to 47 | −13 | 20 | 11 and 35 | 23 | 39 |
| Other | 0 to 5 | 2 | 1 | −1 and 4 | 3 | 2 |
| Page with its workers | 71 to 144 | 6 | 63 | 428 and 527 | 193 | 86 |
| Page with its workers, first quarter → last | 95 to 126 more | 483 → 479 | 518 → 555 | 231 and 357 more | 833 → 875 | 820 → 909 |
| Page with its workers, highest | 800 to 981 | 518 | 611 | 1,452 and 1,519 | 977 | 987 |
| **Highest total without the page** | 902 to 950 | 892 | 891 | 971 and 964 | 933 | 953 |

- **What the fix does.** Every step of a drag and every typed value sent the Preview's worker the components' code and every picture and font again. The worker imported the code anew, which it never gives back, and registered each font once more. Now an edit sends the project alone ([rendering guide](../../guide/rendering.md)).
- **What is left at 30 minutes is mostly the page,** with 0.8 to 1 GB, and most of that seems to be memory that is no longer used but not collected yet. The page was at 784 and 860 MB before Export was pressed, and rose by 42 and 89 MB from the first quarter to the last. In one extra run each, without an export, a forced collection after eight rounds of editing left the page at 324 MB (10 minutes) and 345 MB (30 minutes). Before that collection it was at 405 and 470 MB, less than in the measured runs; why isn't known.
- **Dragging makes most of it.** In the same two runs the page's own heap, without its workers, was given 4 to 5 MB at each step of a drag, about 240 to 300 MB a second. Typing made 3 to 5 MB a key, scrubbing 0.5 to 0.6 MB a step, playing 20 to 25 MB a second. Which code makes it was found later ([above](#with-less-work-at-each-edit-measured-on-36af2844)); the workers' part wasn't measured.
- **The export adds 350 to 450 MB in the app's other processes,** about as before the fix, most of it the render host. Without the page the app takes 890 to 950 MB at most, so the limit leaves the editor about 600 MB beside an export. At 10 minutes that is enough; at 30 the app is 340 and 360 MB over.
- **Fewer painted frames while playing no longer point to the export.** Playing was over the tool's limit for frames really painted in 9 of 50 rounds beside the two exports, and in 7 of 24 without. Before the fix it was 13 of 52 and 2 of 24. At 10 minutes it was none of 18 beside and none of 24 without. All medians are within the limit. The cause wasn't looked into.
- **A project with a font of its own** (420 KB): after 4, 8 and 12 seconds of dragging and a forced collection, the page was at 460, 679 and 815 MB before the fix, with 245, 489 and 726 fonts registered. With it, it was at 319, 334 and 330 MB, always with one.
- **A drag step on 500 clips (#211).** The Preview's own part, from the changed project to its picture, went from 3.5 to 2.4 ms (medians; 95th percentile 4.4 to 2.8 ms). With 27 MB of pictures and a font it went from 11.7 to 2.6 ms (14.4 to 3.2). The whole step hardly changed: 21 to 25 ms before (6 drags) and 21 to 24 ms after (12 drags; 95th percentile 29 to 37 and 25 to 33 ms; load 6.6 to 6.9 and 8.9 to 9.8). No frame was over 50 ms. So the Preview's part fits a frame at 60 a second many times over, and the whole step doesn't fit one: the rest is the page's own work on a drag. The Timeline's frame ceilings cover playing and panning, not dragging.
- **The files themselves cost nothing extra.** The worker that is kept doesn't keep their bytes. Measured with 16 pictures of 12 MB each that decode to 8 × 8 pixels: after 20 edits and a forced collection the page was at 365 MB, as before the fix (366). While the worker still kept the bytes, it was at 582 MB. In an export of 9,000 frames the render host's median over the second half was 474 and 473 MB in two runs, 473 before the fix and 688 with the bytes kept (one run each).

#### Before the fix (measured on fac149d7)

`npm run measure:export-long`, then in the test's build: 1080 × 1920 at 30 fps, moving shapes, a sound over the whole length, on an Apple M5 Pro with 15 cores. The app was edited from the first second of the export to the saved file; just before the check at the end it waited for up to 3 seconds, so that editing falls into the check too, though that stretch partly runs on after the file is saved. Each column is one run; the slow frames are the highest of the export's first seconds, its drawing, the check at its end and all of it.

| Measure | Limit | 10 min | 10 min | 10 min | 30 min | 30 min |
|---|---|---|---|---|---|---|
| Memory, last quarter against the first (MB) | under 100 more | **111** | **125** | **140** | **284** | **384** |
| Memory, highest (MB) | under 1,536 | **1,877** | **1,894** | **1,761** | **2,350** | **2,466** |
| Slow frames, playing (ms; limit) | 20 or 1.5 times | 19.4 (28.6) | 19.3 (28.6) | 19.9 (29.4) | 20.1 (30.1) | 20.0 (29.9) |
| Slow frames, scrubbing (ms; limit) | 20 or 1.5 times | 18.4 (26.7) | 18.0 (26.7) | 18.8 (27.8) | 19.6 (28.6) | 19.3 (28.2) |
| Slow frames, dragging a clip (ms; limit) | 20 or 1.5 times | 25.9 (32.4) | 22.6 (33.6) | 25.6 (34.5) | 26.0 (38.7) | 27.4 (36.4) |
| Slow frames, typing (ms; limit) | 20 or 1.5 times | 17.7 (26.7) | 18.4 (26.6) | 19.6 (27.6) | 18.7 (28.5) | 18.7 (27.9) |
| Frames over 100 ms, all editing | one a minute | 0 in 1.2 min | 0 in 1.2 min | 0 in 1.2 min | 0 in 3.9 min | 0 in 3.6 min |
| Main process lag (ms) | under 50 | 10.0 | 10.1 | 13.7 | 11.4 | 12.7 |
| Frames in the file | all | 18,000 | 18,000 | 18,000 | 54,000 | 54,000 |
| First and last beat | 1 sample off | 0 | 0 | 0 | 0 | 0 |
| From Export to the saved file (s) | none | 77 | 78 | 78 | 242 | 229 |
| of that, the check at the end (s) | none | 1.7 | 1.8 | 2.2 | 5.4 | 5.2 |
| Size, and what the app reckons with (MB) | none | 20 (473) | 20 (473) | 20 (473) | 60 (1,418) | 60 (1,418) |
| Load during the export, median (range) | | 10.5 (9.9 to 11.2) | 7.9 (6.9 to 8.7) | 8.1 (7.7 to 12.0) | 9.6 (6.6 to 12.3) | 9.1 (6.9 to 10.8) |

| Memory (MB), first quarter → last | 10 min | 10 min | 10 min | 30 min | 30 min |
|---|---|---|---|---|---|
| Page with its workers | 834 → 929 | 849 → 944 | 709 → 835 | 1,073 → 1,304 | 1,058 → 1,414 |
| Render host (draws the video) | 238 → 246 | 231 → 238 | 243 → 239 | 247 → 268 | 241 → 269 |
| GPU | 353 → 345 | 347 → 371 | 355 → 349 | 348 → 365 | 350 → 355 |
| Main (writes the file) | 141 → 141 | 147 → 139 | 143 → 142 | 141 → 145 | 144 → 149 |
| Other | 125 → 123 | 123 → 123 | 122 → 122 | 122 → 123 | 121 → 123 |

A fourth run of 10 minutes, after the last change to the test, was closer: 102 MB more and 1,676 MB at most. Everything else in it held.

What the export adds, from the last look before Export to the look with the highest total (the fourth run of 10 minutes is in it too). The kinds don't quite add up, as the total counts shared memory once.

| Memory (MB) | 10 min | 10 min | 10 min | 10 min | 30 min | 30 min |
|---|---|---|---|---|---|---|
| Whole app, before → highest | 1,397 → 1,877 | 1,417 → 1,894 | 1,219 → 1,761 | 1,248 → 1,676 | 1,530 → 2,350 | 1,499 → 2,466 |
| More by then | 480 | 477 | 542 | 427 | 820 | 967 |
| of that, render host | 275 | 275 | 277 | 271 | 284 | 322 |
| GPU | 80 | 118 | 77 | 70 | 101 | 82 |
| Main | 34 | −10 | 47 | 16 | 11 | 35 |
| Other | 5 | 4 | 0 | 3 | −1 | 4 |
| Page with its workers | 89 | 95 | 144 | 71 | 428 | 527 |
| **Highest total without the page** | 906 | 926 | 950 | 902 | 971 | 964 |

And the same editing with no export, from the ninth round on, for as many rounds as fit beside one (9 rounds in 83 seconds and 26 in 238; two runs each, made for this comparison and not part of the command):

| Memory (MB) | Beside 10 min | As long without | Beside 30 min | As long without |
|---|---|---|---|---|
| Page, highest against just before | 73 to 147 more | 215 and 360 more | 434 and 543 more | 497 and 530 more |
| Page, last quarter against the first | 95 to 126 more | 103 and 288 more | 231 and 357 more | 222 and 309 more |
| Whole app, last quarter against the first | 102 to 140 more | 119 and 280 more | 284 and 384 more | 226 and 318 more |
| Whole app, highest | 1,676 to 1,894 | 1,632 and 1,635 | 2,350 and 2,466 | 1,977 and 2,105 |

- **The peak is the editor and the export together.** The app was at 1.2 to 1.5 GB before Export was pressed, after about 75 seconds of editing. Apart from the page, 356 to 440 MB came on top, most of it the render host. At 10 minutes that is most of the rise; at 30 the page's own growth is the larger part. In one extra run nobody edited during a 10 minute export: 1,178 MB at most, and less in the last quarter than in the first.
- **The growth was the Preview's, not the export's.** Without the page, the app took at most 52 MB more in the last quarter, at both lengths. With no export at all the page grew as much, at 10 minutes even more, and the whole app went over both limits too. So no change to the export alone could have brought the app within them.
- **At 10 minutes the growth was only just over.** The first quarter starts when Export is pressed, while the render host is still starting. Without its first 5 seconds, the four runs have 93, 121, 132 and 94 MB more, so two are under 100. At 30 minutes it makes no difference (277 and 378), and the highest total is clearly over at both.
- **Fewer frames were painted at times while playing beside a 30 minute export,** and since the fix as often without one. The limit on the frames really painted, which isn't one of this design's three (see Task 7), was passed in 13 of 52 rounds beside the two 30 minute exports (up to 42.9 ms, limits 35.6 and 34.9) and in 2 of 24 without. The medians are within it (25.1 and 24.4 ms beside an export, 23.8 and 23.2 without), so the tool's verdict is "unclear" in both runs. At 10 minutes it was 1 of 38 beside and 2 of 48 without. The cause wasn't looked into.
- **The Preview kept memory for good,** with and without an export. Every step of a drag and every typed value handed its worker the whole project, and the worker imported the components' code again ([#211](https://github.com/cascadingdynamo/kinetic/issues/211)). A worker never gives back a module it has imported. About 990 such steps (eight drags, 18 seconds) left about 140 MB that a forced collection didn't free, with 52 KB of code; when the worker used the module it had, they left nothing.
- **A project with a font lost more:** each step added the font once more and kept it. With one font of 420 KB, two drags (4 seconds) left about 135 MB. The project measured above has no font.
- **Dragging passes only by the "1.5 times",** as in Task 7: it is over 20 ms without an export too.
- **What this doesn't show:** one fast Mac, one light project without pictures or fonts, whose video is far smaller than the app reckons with. A heavy project draws about 20 frames a second (Task 7), so 30 minutes of it would take 45. The window was off-screen, at 60 Hz, the sound went to an output without a device, and every drag ended with Escape. In the check at the end of a 10 minute export there is only time for playing. What the pictures in the file show was not compared with anything: its frames were counted by their times, and the app's own check compares none in a video this long either.
- **Not part of the stress tests:** a run takes 4 to 7 minutes, and memory is read only on a Mac.

### Task 2: export a range from the CLI and MCP
`first` and `last` through `exportMp4`, the options, the approval text and the generated docs. Depends on nothing.
**Risk:** Medium. An off-by-one gives a wrong video, and the range must match what the user approved.

### Task 3: space and encoder checks (#442)
Both checks, the watch while writing, the two refusal codes. Depends on nothing; easier after Task 2.
**Risk:** Medium. A false refusal blocks a good export on hardware we don't have.

### Task 4: the export job in the app (#440, #65)
Own render host, saved copy, one job, cancel, replace or new name, ending, sleep, leftover cleanup, with failures injected in tests from the first commit. In its own IPC file. Depends on 2, 3 and the job list.
**Risk:** High. It writes and replaces the user's files and takes part in quitting.

### Task 5: the dialog and ways in (#440, #308)
Dialog, command, shortcut, Preview button, palette search words, solo line. Depends on 4.
**Risk:** Medium. New UI that a first-time user must find; the palette change touches every command.

### Task 6: progress, done and failed
The status bar place, its popup, toasts and Output lines, and a progress bar in the kit. The popup is tested with the longest failure message, a long file name and larger text: it grows upward and its buttons stay inside. Depends on 4; ships with 5.
**Risk:** Medium. Several states share one fixed place, and Show in Folder and Play Video open paths.

### Task 7: prove editing stays smooth (#65)
The harness's measurements in the real editor while playing and dragging. Depends on 5 and 6.
**Risk:** Medium. If it misses, exports must yield to the editor, which changes the render loop.

**Result (2026-12-23, measured on a3ff890e): within the limits, on one Mac.** `npm run measure:export-smooth`, six rounds with and without an export, 1080 × 1920, Apple M5 Pro with 15 cores. The light project has moving shapes; the heavy one adds a slow component and three 24 MP pictures; both have sound, which goes to an output without a device. Each number is the median of the rounds, with the highest round in brackets.

| Measure (ms) | Light, without | Light, with | Heavy, without | Heavy, with |
|---|---|---|---|---|
| Frame p95, playing | 19.1 (19.5) | 19.0 (19.6) | 18.5 (18.8) | 18.8 (19.0) |
| Frame p95, dragging a clip | 18.5 (24.2) | 21.0 (24.3) | 19.7 (21.5) | 19.2 (21.2) |
| Input p95, dragging a clip | 25.8 (35.0) | 29.7 (37.2) | 21.7 (22.5) | 22.7 (23.2) |
| Input p95, typing | 21.7 (31.6) | 23.1 (25.0) | 18.0 (19.2) | 17.3 (18.3) |
| Preview picture p95, playing | 34.0 (34.2) | 33.9 (34.1) | 51.8 (66.7) | 52.5 (66.7) |
| Main process lag p99, scrubbing | 7.7 (11.7) | 9.1 (9.9) | 6.8 (7.0) | 6.7 (8.6) |
| Frames over 100 ms, all editing | 0 in 2.2 min | 0 in 2.3 min | 0 in 2.3 min | 0 in 2.4 min |
| Load, median (range) | 14.0 (4.8 to 18.2) | 14.6 (4.6 to 24.6) | 4.7 (2.9 to 8.1) | 4.2 (2.9 to 8.0) |

- **This design's three limits hold.** Slow frames and main process lag (at most 13.7 ms beside an export) hold in every round of every kind of editing. The only median over 20 ms is dragging in the light project (21.0), which passes only by the "1.5 times": three of six rounds were over 20 ms beside an export, one without. "One frame over 100 ms a minute" is checked over all editing together: a kind of editing lasts about half a minute in all, too short for a rate. No such frame came, in any kind.
- **The export kept drawing meanwhile,** in every stretch: 229 to 246 frames a second in the light project, 18 to 20 in the heavy one.
- **Sound:** no block came late or after a gap, with or without an export.
- **Limits chosen for this measurement,** as the design names none: input p95 50 ms and Preview picture p95 66.7 ms, or 1.5 times. They hold in every round; a few heavy ones, with and without an export, are just over 66.7 ms (up to 66.9) and pass by the "1.5 times". The frame limit was also put on the frames really painted, only for playing, as nothing is painted without a change: one light round is over (37.6 ms, limit 32.8).
- **"Input" is the time to the end of the page's next frame,** not until the change is visible. How soon a typed value or a dragged clip shows in the Preview isn't measured.
- **Not free:** dragging answered later beside an export in all six rounds, by 3.4 ms in the light project and 0.8 ms in the heavy one (medians of the differences).
- **Longest wait for a new Preview picture** while playing or scrubbing: 219 ms with an export and 218 ms without, both while the heavy project played. Two waits of about half a second in every scrub are left out here, as the test made them: the ruler shows a quarter more than the project, the test scrubbed past the project's end, and the playhead rested on the last frame. All 48 of them took 451 to 519 ms, with and without an export; no other wait while scrubbing was over 68 ms. Without them, the picture p95 while scrubbing the heavy project is 51.2 ms without and 51.8 ms with an export. The first measurement (2026-12-22, before the Preview had sound) had one wait of 1.1 s, in a light scrubbing round beside an export. About half a second of it was such a rest; the remainder is unexplained, and it didn't come again.
- **Changed since:** the test now scrubs inside the project only, and in one round run to try it no scrubbing wait was over 36 ms. The numbers here are from before that change.
- **How much was measured:** about 2.3 minutes of editing beside exports in each project, on one fast Mac. Every drag ended with Escape, so dropping a clip and saving it beside an export wasn't exercised.
- **Other load:** the light project ran on a busy Mac (see the table), which can hide a small cost and raises the "1.5 times" limits. The window was off-screen at 60 Hz.

**Not tried by a person yet:** what is left to try is marked #441 in [the list for M4](2026-12-16-m4-scope.md#what-needs-a-person).

### Task 8, later: progress on the Dock and taskbar, and a notice (#64)
Not in M4: it waits until there is a signed Mac app (decision 3). Electron shows it on macOS and Windows, not on Linux. Depends on 4.
**Risk:** Low. Display only.

### Task 9: save a frame (#47)
Reuses the frame rendering the CLI has. Depends on nothing. **Built** as Save Frame as Picture… and Copy Frame as Picture ([how they work](../../guide/app-shell.md#saving-or-copying-a-frame)).
**Risk:** Low. One small file through the existing output guard.

## Decisions (owner, 2026-12-21)

The design is approved, with the recommended choices. The options stay here for the record.

1. **Which folder does the first export suggest?**
   - (a) The project's folder. It keeps the video with its project and always exists. A project under version control gains a large file.
   - (b) The system's Movies or Videos folder. Familiar, but apart from the project.
   - **Decided: (a).** After the first time, the last folder used for that project is suggested.
2. **What does quitting do during an export?**
   - (a) Ask: "Stop the export and quit?" with Keep Exporting and Stop and Quit. Only while an export runs, because a long export can't be resumed.
   - (b) Stop it without asking.
   - **Decided: (a).**
3. **Do the optional parts join M4?**
   - (a) Task 9 (save a frame) yes, Task 8 (Dock, taskbar and notices) later. Saving a frame is common and small. System notices need a signed Mac app.
   - (b) Both. (c) Neither.
   - **Decided: (a).** Task 9 is part of M4. Task 8 waits until there is a signed Mac app, so that #64 is done whole.
