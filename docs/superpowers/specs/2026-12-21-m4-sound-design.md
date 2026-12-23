# M4 sound: hear it in the Preview, get it in the video

**Status:** approved (owner, 2026-12-21), with the conditions under [Decisions](#decisions-owner-2026-12-21). Built: the Preview (#434) and the export (#435). Covers group 1 of the [M4 scope](2026-12-16-m4-scope.md): #434 (Preview) and #435 (export). Code references are to `e2caffc1`.

## In short
- Kinetic gets **one mixer of its own**, in the engine. The Preview and the export both call it, so what you hear is what you export.
- While sound plays, **the sound is the clock and the picture follows it**. A slow component makes the picture skip, as today. The sound goes on.
- The export writes the sound beside the picture as AAC, with the computer's own encoder, or with a small add-on where there is none (Steam Deck).
- Tested outside the app: the first and last beat of a 30-minute file land on the exact sample. In a hidden window on a Mac, Apple's own encoder kept the beats exact, and 10 minutes of silence through the real output drifted 3.6 ms. Not tested yet: Windows' own encoder, Linux in a window, Bluetooth, and the real editor.
- Two choices were the owner's; they are recorded [at the end](#decisions-owner-2026-12-21).

## What you will notice
- Press Play and you hear the project: volume, trim, mute and solo as the Timeline shows them. The status bar's "dropping frames" badge still means the picture only.
- Change a volume, move a clip or press Undo while it plays, and you hear it within about half a second.
- Loops and the play range repeat without a gap. Scrubbing, playing backwards and 2× or 4× are silent (decided in the scope).
- With Bluetooth headphones the picture waits for the sound, so they stay together.
- Unplug the headphones or have no sound output at all, and the picture still plays.
- Exported videos have the sound. Solo is ignored, as for the picture. A project with nothing to hear gives a video without a sound track, as now.
- A mix that is too loud is cut off at full level, the same in both places. Kinetic never turns it down by itself. The export says that it happened.

## How it works today
| Part | Now | Where |
|---|---|---|
| Which clips sound | `audibleAudioClips` leaves out muted tracks and disabled clips. It is the required start of any mix | `packages/engine/src/resolve.ts:69` |
| Clip data | `from`, `duration`, `offset` in frames; `volume` 0 to 2, a plain number. No keyframes on it | `packages/project/src/schema.ts:91` |
| Solo | The Preview gets a copy of the project with silenced tracks muted. An export reads the project itself | `apps/desktop/src/shared/solo.ts:44`, `playback.ts:132` |
| Preview clock | `performance.now()` since an anchor, in whole frames. A `requestAnimationFrame` loop moves the frame, and one frame at a time is asked of the worker, so late frames are skipped | `apps/desktop/src/ui/panels/preview/clock.ts:29`, `playback.ts:317`, `playback.ts:426` |
| End of playback | Playback stops as the last frame *arrives*, so that frame's own sound would be lost | `clock.ts:37` |
| Assets | Only images and fonts are sent to be drawn | `apps/desktop/src/main/load-payload.ts:52` |
| Waveforms | The page gets the whole file from main (up to 200 MB) and decodes all of it (up to 20 minutes) | `apps/desktop/src/main/waveform-files.ts:102`, `waveforms.ts:27` and `:42` |
| Export | The host page encodes each picture and sends pieces of up to 4 MiB to main, which writes them | `apps/desktop/src/host/encoder.ts:41`, `render-host.ts:661` |
| Check of the file | Accepts exactly one track that fills the whole file | `apps/desktop/src/main/mp4-check.ts:211` and `:134` |

Two things differ from the scope and the issues. **Exports already go to disk as they are made** (since `32294b14`), so of #441 only the measuring is left. #442 keeps its space and encoder checks. And because of the last row, **an export with sound would be refused today**: running `checkMp4` on one gives "duplicate box".

## The main choice
| | A. Kinetic's own mixer (**chosen**) | B. The browser's mixer (Web Audio) | C. Mix to a file first, then play it |
|---|---|---|---|
| Same sound in both | By construction: one function | One graph, run by two engines (live and offline). Resampling is left to the browser: the standard lets it be done ["arbitrarily"](https://webaudio.github.io/web-audio-api/#playback-AudioBufferSourceNode) | Yes |
| Long projects | Steady memory | The offline version returns its result as one buffer: about 690 MB for 30 minutes of stereo | A file as large as that |
| Edits while playing | Next block | Rebuild the graph | Mix again, then wait |
| Tests | Plain Node, exact numbers | Needs a window | Plain Node |
| Fades, ducking, loudness, speed, reverse | Numbers per sample, all in our hands | Fades easy, reverse and ducking awkward | As A |
| Cost | About 150 lines to own, resampler included | Least code | Slow to react |

B is less code now, but nothing about it can be checked without a window, and "the same" would rest on two engines agreeing. Web Audio is still what plays A's finished blocks.

## The design

### One mix, in the engine
`packages/engine/src/sound/`: numbers in, numbers out, with no files, clock or browser. That keeps it inside the engine's rule. The first task records it as an ADR.

- **What sounds:** `resolveSound(project)` turns `audibleAudioClips` into a list of items: asset, start, end, content start, volume. Preview passes its solo copy, export the project.
- **The mix:** `mixSound(items, readers, start, length)` gives 48,000 samples a second in stereo. It says which part of each sound it needs first, so the caller can fetch it.
- **Frames to samples:** frame `f` starts at sample `round(f × 48000 / fps)`, always counted from 0, so rounding never adds up. Clips that touch share the same number: no gap and no overlap.
- **Inside a clip:** the content's zero is `from − offset`, which a split doesn't change. A clip cut in two therefore gives exactly the same samples as before the cut.
- **Resampling:** ours (a windowed sinc with a table for each exact ratio), so it is the same on every computer. A 48 kHz sound at volume 1 passes through untouched.
- **Channels:** mono goes to both sides; quad and 5.1 use [the Web Audio formulas](https://webaudio.github.io/web-audio-api/#down-mix); any other layout uses its first two channels.
- **Too loud:** add everything, then cut at ±1, and count the samples that were cut.
- **After the end of a sound:** silence.

**Room for later, not built now.** Advanced audio processing and mixing interfaces are outside the initial scope (owner, 2026-12-21). Volume is applied per sample at one place in the mix, so fades and keyframes become a curve there (#14). Ducking and loudness work on the sum of a track or of everything, so the mix adds up track by track. Footage brings items with a rate: 2 for double speed, negative for reverse. The resampler already works with exact ratios, so pitch follows speed. A freeze has no sound.

### Reading sound files
- One reader for both pages, on [Mediabunny](https://mediabunny.dev/guide/media-sinks), which is already used. It keeps only a short stretch around the playhead decoded. Each open file is opened and decoded in a worker of its own, with a limit on its computing for each answer, because a crafted file can keep Mediabunny busy for many seconds. The mix still runs in the page.
- Main hands out **pieces** of a file, never a path. The page asks with the token that waveforms use (`waveform-files.ts:34`); an export asks by job and asset id. Main checks both, the piece's size, and that the file is still the same one. It also says which kind of sound and which track to play, so import and playing can't differ. The existing `audioBytes` stays for waveforms, and their 200 MB and 20-minute limits don't apply to playing.
- Mediabunny's `network` read-ahead is needed: it cut the reads of an hour-long file from 77,524 to 751.
- Decoding from the middle of an MP3 or AAC file needs the packets before it. Mediabunny 1.66.5 fetches them (`getPreRollDuration`). That worked for M4A and MP3 in a hidden window on a Mac.

### Playing it in the Preview
- The app page mixes blocks of 0.1 s about 0.5 s ahead, on a timer, and hands them to an `AudioContext` at 48 kHz. The browser [must convert](https://webaudio.github.io/web-audio-api/#dom-audiocontextoptions-samplerate) to the device's rate. If the measurements show gaps, the output becomes an audio worklet behind the same small interface, and the mix stays.
- **The clock:** `clock.ts` stays. Its `nowMs` comes from what is being *heard* ([`getOutputTimestamp`](https://webaudio.github.io/web-audio-api/#dom-audiocontext-getoutputtimestamp)) while a project with sound plays at 1×, and from `performance.now()` otherwise. It never goes backwards.
- **Frames dropped:** the picture skips to the frame of the sound. A sound that isn't ready in time is silent for that block and joins when it is. It never holds the picture back, except for up to 0.25 s at Play.
- **Seek, play range, loop, speed:** each is a new anchor already (`playback.ts:263`). Waiting blocks are dropped with a 5 ms fade against clicks, and mixing starts at the new place. A block that crosses the loop's end is cut there, to the sample, counted from the unwrapped frame.
- **The end:** the last frame's sound plays out after the frame counter stops.
- **Edits:** blocks not yet playing are dropped and mixed again from the new project.
- **Output lost or changed:** if the sound clock stands still for 0.25 s, playback goes on with `performance.now()`, and the sound is started again on the current default output.
- **Security rules:** no new permission and no change to the pages' content policy. Component code still never gets sound: the mix runs in the page, not in the drawing worker.

### Exporting it
- For each frame the host page encodes the picture, then mixes and adds that frame's samples. An export of a range starts the mix at the range's first frame. Both wait for the encoder and the disk, so memory stays flat. Unlike the Preview, the export always waits for a sound.
- **Settings:** AAC-LC, 48 kHz, stereo, 192 kbit/s. That is the most [Windows' encoder](https://learn.microsoft.com/en-us/windows/win32/medfound/aac-encoder) takes for stereo.
- **Which encoder:** ask for exactly these settings, then really encode and decode a moment of sound before the first frame. This is part of the one encoder check in the [export design](2026-12-21-m4-export-design.md#checks-before-it-starts-442). If either fails, use [the add-on](https://mediabunny.dev/guide/extensions/aac-encoder). Asking alone only means that [the configuration is accepted](https://www.w3.org/TR/webcodecs/#dom-audioencoder-isconfigsupported). It doesn't prove that sound comes out, or that it starts at the right place.
- **Start and end:** AAC encoders put some silence first, and browsers don't report how much. Mediabunny measures it with a test click and writes it into the file, so players skip it. AAC comes in packets of 1,024 samples, so the sound may end up to 21 ms after the last picture. That tail is silence.
- **Check of the file:** `checkMp4` accepts one picture track and at most one sound track, each complete, together filling the file. The sound must cover the video and end at most two packets after it. The limit on the index grows with the sound's packets, or a long video at 1 fps would be refused.
- **A sound that can't be opened** stops the export before the first frame and is named, as a broken picture or font does now. A missing file does that already. **A sound that breaks partway** is silent for the rest of that clip. The video is saved, and the result names the clip and the frame, as it does for a clip that fails to draw. A sound file that changes during the export stops it.
- **Cancel, crash, full disk:** nothing new. The sound goes through the same partial file, so it is removed or kept by the rules in `export-partial.ts`.
- **Same input, same sound:** the mix is identical every time. The add-on gave identical packets in two runs. The systems' own encoders may differ from each other, so tests compare what is decoded, never bytes.

### The add-on's licence
`@mediabunny/aac-encoder` 1.66.5 is MPL-2.0 and contains FFmpeg's AAC encoder, which is LGPL 2.1 or later, unmodified, from commit `60a2818f76dcd1fee3155b1791304af104a0fc1b`. This isn't legal advice.

What the sources say:
- Kinetic is GPL-3.0-or-later. The FSF's table allows LGPL-2.1-or-later code in [a GPL-3.0-or-later program](https://www.gnu.org/licenses/gpl-faq.html#AllCompatibility).
- Whoever ships a binary [must offer its source too](https://www.gnu.org/licenses/gpl-faq.html#UnchangedJustBinary), also when it was only downloaded.
- [LGPL 2.1, section 6](https://www.gnu.org/licenses/old-licenses/lgpl-2.1.en.html): a clear notice, the licence text, the library's full source, and a way to put in a changed library. With a download, the source is offered "from the same place". GPL 3, section 6(d) ([our licence](../../../LICENSE)) also allows another server, but whoever ships stays responsible for it being there.
- [MPL 2.0](https://www.mozilla.org/en-US/MPL/2.0/FAQ/): say where its source is.

So replacing the library is no obstacle, because all of Kinetic's source is public. Whether a link to FFmpeg's and Mediabunny's own repositories would be enough "source from the same place" no longer matters: the release carries the source itself (decision 1). Every release that contains the add-on needs:
1. FFmpeg's and the add-on's licence texts and a notice in `THIRD_PARTY_NOTICES.md`.
2. An archive with the exact source: FFmpeg at that commit, the add-on with its `bridge.c`, and the build steps.
3. The encoder as a file of its own beside the app's code (`mediabunny-aac-encoder.worker.js`, about 0.9 MB), so it can be replaced.
4. A release check that the source corresponds to the distributed binary (task 6).

Built so: the archive is 21 MB and leaves out only what no build uses: Mediabunny's tests (code and media), development pages and website media. How each point is checked: [packaging](../../guide/packaging.md#the-sound-encoders-source).

Patents are a separate matter: [FFmpeg says](https://ffmpeg.org/legal.html) it can't tell whether any apply.

## What agents and the command line get
No new option. `kinetic export --json` and the MCP `export` answer with the same facts, and the plain text says them in one line:

| Fact | Meaning |
|---|---|
| `sound` | `null` when the project has nothing to hear, so the file has no sound track. Replaces today's `sound_track: false` |
| `sound.clips` | How many audio clips went into it |
| `sound.silent` | From decoding the saved file: true when nothing in it is louder than −60 dBFS; `null` if it couldn't be checked |
| `sound.cut_samples` | How many samples were too loud and cut off |
| `sound.unlike_mix` | The project's frames, as stretches, where the file's sound isn't the mix's, as `frames_unlike_drawn` does for pictures; `null` if it couldn't be checked ([the rule](../../guide/rendering.md#the-sound-is-read-back)) |
| `warnings` | Names each sound that broke partway: clip, asset, frame |

A sound that can't be opened is a refusal with its problem, as above. The #480 warning goes completely: `packages/engine/src/export-sound.ts` is deleted, the compiler then names every text that used it, and `export-sound.test.ts` is replaced. Loudness, silent ranges and per-clip levels stay in #233 and #14.

## What was tested
**In plain Node:** on an Apple Mac with Node 26.15 and Mediabunny 1.66.5, in throwaway prototypes, without a window or audible sound. Load average 3 to 8, so speeds are rough.

| Question | Result |
|---|---|
| Does rounding add up? | No. At most 0.49 of a sample, for every rate from 1 to 240 fps, up to 3 hours |
| Does block size or a split change the mix? | No: 30 of 30 cases identical (6 frame rates; 22, 44.1, 48 and 96 kHz sounds) |
| Resampling 44.1 to 48 kHz | Noise and distortion −100 dB or lower up to 18 kHz (−89 dB at 20 kHz, 1.3 dB quieter); no shift in time. 96 kHz: a tone too high for the result falls to −101 dB |
| Mixing speed, unoptimized | 1 clip 260× real time, 8 at once 34×, 76 at once 4×. Eight take 3 ms for a 0.1 s block |
| An hour-long WAV (635 MB) | Read and mixed at about 200× real time, 182 MB of memory in all. A jump to 45:00 takes 1.5 ms and reads 0.5 MB |
| Add-on, 10 and 30 minutes, with a stand-in picture track | Written in 4 s and 13 s. Memory peaked at 186 and 236 MB for files of 196 and 589 MB |
| First, second and last beat after decoding (Apple's decoder) | 0 samples off, at 3 s, 1 minute (7 fps), 10 and 30 minutes |
| Sound past the last picture | 0 to 576 samples (12 ms) in those files |
| Loop of 10 frames at 7 fps, 1,000 times | A fixed length would drift 571 samples; counting from the unwrapped frame can't |
| Clock, calculated with the app's `clock.ts` | With a sound card 200 ppm off, today's clock is up to 153 ms from the sound after 10 minutes; led by the sound, 37 ms (about one frame). With a drawing time of 120 ms it is 270 ms at worst and doesn't grow |

The last line is arithmetic, not a measurement. It also shows the limit of the design: a picture that takes 120 ms to draw is always late by that much. It just never falls further behind.

**In a hidden window, with silence only.** The harness ran twice on an Apple silicon Mac in Electron, 10 minutes each time, at a load average of 10 to 18 because other work was running. Both runs passed:

| Check | Limit | Without a device | Through the Mac's real output |
|---|---|---|---|
| Blocks played one after another equal the mix | 0.000001 | 7.3e-12 | 1.5e-11 |
| Apple's own AAC encoder, 10-minute file: second and last beat | 1 sample | 0 samples off | 0 samples off |
| Sound past the last picture | 2 packets | 960 samples, under one packet | The same |
| Time to encode it | none | 1.7 s | 1.2 s |
| Decoding from the middle of M4A, 16-bit and 24-bit WAV | 0.0001 | Identical | Identical |
| Gaps, with the page blocked 120 ms at a time | 0 | 0 | 0 |
| The clock goes back | never | never | never |
| Drift over 10 minutes | none set | 0.03 ms | 3.61 ms (6 ppm) |

The real output reported a latency of 49 ms.

**Not covered:** MP3 (there is no fixture yet; task 3 brings one), Bluetooth, switching outputs, Windows, Linux, and the real editor with a real project.

Also open: Windows' own encoder, Bluetooth delay and changing the output while playing (all [required](#required-before-sound-is-called-complete)), sleep and wake, and a whole export of a real project at 10 and 30 minutes.

## Required before sound is called complete
These are requirements, not optional follow-ups (owner, 2026-12-21):
- **Windows' own encoder:** an export with sound on a real Windows PC, with the first and last beat in place.
- **Bluetooth:** the picture stays with the sound that is heard.
- **Switching the output while playing,** unplugging included: the picture goes on, and the sound returns on the new output, in step.

## Staying in step
Preview and exported audio must agree in timing and mixing. The only exceptions are intentional monitoring preferences: the Preview's mute button, and solo, which exports ignore. One integration test each, to be written with the task named:

| Where | The test that proves it | Task |
|---|---|---|
| Playback | "playback stays in step": 20 seconds in CI with a slow component. The blocks handed to the output equal the mix without a gap, and the clock never goes back or drifts. By hand, 10 minutes | 5 |
| Seeking | "a seek starts at the exact sample": after jumps while playing, also into the middle of an MP3 and an M4A, the first block equals the mix from that frame | 5 |
| Looping | "a loop keeps its length": after many rounds of a short range at 7 fps, each round starts on the exact sample, without a gap | 5 |
| Export | "an export sounds like the Preview": the same project, without mute or solo. The mix given to the encoder equals the Preview's blocks, and the decoded file has its beats within 1 sample and its levels as mixed. Also for a range | 6 |

## How it will be tested
- **Unit, in Node:** frames to samples, neighbours without a gap, split and block-size identity, channels, mute, solo and disabled clips, cutting off, loop, the clock (stands still, device lost, never backwards), scheduling with a fake output, reads outside the limits, and `checkMp4` with damaged sound tables.
- **Golden sound:** a small project with four sounds, compared with a stored 16-bit WAV within one step. For AAC: beat positions and levels after decoding.
- **Integration, silent:** test apps open their sound output as [`{ type: "none" }`](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/setSinkId), which processes sound without a device. A test hook gives the blocks that would have been heard, to compare with the export of the same project. Export, cancel halfway, a broken sound, a full disk.
- **Drift:** the harness's 10 minutes, by hand before the release on each system we have. A 20-second version runs in CI.

| CI | Proves | Can't prove |
|---|---|---|
| Linux | Mix, files, the add-on, the whole export | A real sound card |
| macOS | The above with Apple's encoder, if the runner offers it | Drift, Bluetooth, what you hear |
| Windows | Mix, files, and whichever encoder the runner has | What a home Windows PC has. An edition without Media Foundation should fall to the add-on |

## Tasks
Each is one pull request. **Side by side:** 1, 2, 3 and 4. Then 5 and 6. Then 7 and 8. Task 9 is last. Task 6 changes `encoder.ts`, and so may tasks 1 to 3 of the [export design](2026-12-21-m4-export-design.md#tasks): they take turns there, in any order. Measuring long exports without sound (its task 1) doesn't wait.

### Task 1: Run the sound harness
It has passed on a Mac ([results](#what-was-tested)). Left: commit it under `spikes/`, run it on Linux and Windows, and add MP3 to its WAV and M4A fixtures when Task 3 brings one. Record the numbers here. If it fails there, 5 or 6 changes before it starts.
**Risk:** Low. Throwaway code, but its result can change Tasks 5 and 6.

### Task 2: The mix in the engine
`resolveSound`, `mixSound`, the resampler, golden sound, and the ADR.
**Risk:** High. Everything you hear and export goes through it, and errors here are easy to miss.

### Task 3: Read sound in pieces
Test fixtures include MP3. Main's checked reads for the page and for an export job, and the shared reader with its limits. Tests for files that change, vanish or lie about their size.
**Risk:** High. It crosses the process boundary and reads project files on request of a page.

### Task 4: The file check accepts sound
`checkMp4` takes one optional sound track. Exports don't change yet.
**Risk:** Medium. A check that is too loose would let a broken video through; pure code with good tests.

### Task 5: Sound in the Preview
Output, scheduling, the clock, solo, edits, loop, range, end, lost output. Unreadable sounds appear in Live Checks. Includes the tests for playback, seeking and looping under [Staying in step](#staying-in-step). Closes #434. Needs 1, 2, 3.
**Risk:** High. It changes the clock that all playback uses.

### Task 6: Sound in the export
Encoder choice, the add-on as its own file with notices and source, mixing per frame, unreadable sounds, and `sound` in both answers from what was mixed. Removes the #480 warning in the same pull request, because it would be false from then on. Includes the export test under [Staying in step](#staying-in-step). Needs 1, 2, 3 and 4.

The licence duty ships in the same pull request, automated in the existing release workflow: every release that contains the add-on carries the source archive and the licensing materials. A release check refuses to publish if either is missing, if the packaged encoder isn't byte for byte the one from the pinned add-on version, or if the archive isn't the source that version was built from (FFmpeg at its recorded commit, `bridge.c`, the build steps). Whether building that source again gives the same bytes hasn't been tried, as it needs Emscripten; the check compares checksums instead.
**Risk:** High. It changes the encoder and the finished file, and brings a licence duty.

### Task 7: Read the sound back
The export decodes its own sound once: `silent` and `unlike_mix` come from the file. Within the read limits exports already have, or for a long sound twice the file's size and four reads a second: its packets lie all over the file. Closes #435. Needs 6.
Built without `sound.tracks` and `sound.seconds`: `checkMp4` already refuses a file without exactly one sound track that covers the video.
**Risk:** Medium. It only reports, but agents will rely on it.

### Task 8: The speaker button
One mute button beside the playback controls, remembered on this computer. It silences the output after the mix, so the clock goes on as before. A test turns it on and proves that the project file and an export's mix don't change. No volume slider. Needs 5.
**Risk:** Medium. Visible UI with keyboard and accessibility rules.

### Task 9: Prove it on each system
10 and 30 minutes of a real project: drift, first and last beat, memory, file size, editing meanwhile. Includes everything [required before sound is called complete](#required-before-sound-is-called-complete). Then the guides, `learn` and the handoff.
**Risk:** Low. Measuring and docs, after the behaviour is reviewed.

## Decisions (owner, 2026-12-21)
The design is approved, with both recommended choices. The options stay here for the record.

1. **The source code we must offer with the AAC add-on.**
   - (a) Each Kinetic release carries an archive with that exact FFmpeg and add-on source.
   - (b) Link to their own repositories.
   - (c) No add-on: Linux exports stay silent, and so does any computer without its own encoder.
   - **Decided: (a),** for every release that contains the add-on, together with the required licensing materials. The existing release infrastructure does it automatically, and a check verifies that the source corresponds to the distributed binary (task 6).
2. **A speaker button in the Preview.** Playing has been silent until now. The scope doesn't mention a way to turn the sound off.
   - (a) One mute button beside the playback controls, remembered on this computer, never in the project or the export.
   - (b) The same with a volume slider.
   - (c) Nothing: use the computer's own volume.
   - **Decided: (a).** It affects monitoring only, never project audio or exported output (task 8).

**Also decided:**
- MP3 is among the test fixtures (tasks 1 and 3).
- Playback, seeking, looping and export get particular attention for [synchronization](#staying-in-step).
- The Windows encoder, Bluetooth and switching the output stay [required](#required-before-sound-is-called-complete).
- Advanced audio processing and mixing interfaces are not in the initial scope.
- Unsupported codecs are clearly reported, never turned into incomplete or silent audio without a word.
- FLAC, Ogg Vorbis and Ogg Opus are a [follow-up](#follow-up-flac-ogg-vorbis-and-ogg-opus).

## Follow-up: FLAC, Ogg Vorbis and Ogg Opus
Approved (owner, 2026-12-21), once WAV, MP3 and M4A work reliably. The audio correctness work, tasks 1 to 9, comes first. The conditions:
- Import, a sound's length, waveforms, the Preview and the export agree on the supported formats.
- The decoding and validation that exist are used again where practical.
- Valid and damaged files are tested on every platform.
- Unsupported codecs are clearly reported.
- New dependencies, licence duties or real architectural complexity are reported to the owner before going ahead.
