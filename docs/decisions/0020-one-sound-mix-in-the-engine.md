# 0020: One sound mix, in the engine

Status: accepted (2026-12-21). Issues #434 and #435. The mix is built; the Preview and the export call it in later pull requests.

## Context
Playing a project and exporting it must sound the same: the same clips, on the same sample, at the same level. We compared three ways:
- **The browser's mixer (Web Audio):** the least code, but one graph run by two engines (live and offline). The standard leaves resampling to the browser, the offline engine returns a long project as one large buffer, and nothing can be checked without a window.
- **Mix to a file first, then play it:** the same sound, but every edit waits for a new mix.
- **A mixer of our own:** more code to own (about 300 lines with its comments), exact in plain Node tests, and steady in memory.

## Decision
- **Kinetic mixes sound itself, in one place: `packages/engine/src/sound/`.** `resolveSound(project)` says what sounds and when, `soundNeeds` what to fetch from each file, `mixSound` gives the samples. The Preview passes its solo copy of the project, an export the project itself. Nothing else decides what is heard. Numbers in, numbers out: no files, clock or browser.
- **48,000 samples a second, in stereo.** Frame `f` starts at sample `round(f × 48000 / fps)`, always counted from frame 0 (`sampleAtFrame`), so rounding never adds up and clips that touch share a boundary. No length is ever converted by itself.
- **A sound's own beginning lies at the sample of `from − offset`,** which a split keeps, so both halves give the samples the whole clip gave.
- **A mix started anywhere equals the same stretch of a mix from frame 0,** in blocks of any size. Each output sample is worked out from whole numbers and its own position, never from the sample before it.
- **A loop is counted from the unwrapped frame.** Round `k` of a loop of `n` frames from frame `lo` begins at `sampleAtFrame(lo + k × n)` of what is played and at `sampleAtFrame(lo)` of the mix. It lasts until round `k + 1` begins, so rounds never drift, but one can be a sample longer or shorter than the loop itself. Sample `i` of a round is therefore the mix's sample `min(sampleAtFrame(lo) + i, sampleAtFrame(lo + n) − 1)`: a longer round holds the loop's last sample once more, a shorter one leaves it out, and nothing from past the loop's end is ever heard. Holding it, rather than a sample of silence, keeps a seamless loop free of a tick.
- **Resampling is ours:** a windowed sinc with a table for each exact ratio, so it doesn't depend on the browser. A 48 kHz sound at volume 1 passes through untouched. Noise and false tones stay at about −94 dB or lower, up to 82% of the highest pitch the file and the mix can both hold (18 kHz for a 44.1 kHz file, 9 kHz for a 22.05 kHz one). Above that more can remain. In a low-rate file it can be heard: −35 dB for a 10.7 kHz tone in a 22.05 kHz file. Close to 24 kHz it is practically inaudible: a 25 kHz tone in a 96 kHz file leaves −44 dB at 23 kHz.
- **Sample rates from 8,000 to 192,000 are taken** (`MIN_SOURCE_RATE`, `MAX_SOURCE_RATE`), because the size of the table follows the rate and a damaged file could ask for one that fills the memory. The file reader refuses any other rate with a clear error. If one reaches the mix anyway, it counts as a sound that isn't there.
- **Channels:** mono goes to both sides, quad and 5.1 use Web Audio's down-mix, any other layout uses its first two channels.
- **Everything is added up in double precision, then cut off at full level,** and the samples cut are counted. A sample in a file that isn't a number is silence.
- **A sound that isn't there is silent, and the rest goes on.** Whether to wait, warn or stop is the caller's decision: the Preview and an export differ there.

## Consequences
- What you hear is what you export, and unit tests can prove it to the sample without a window or a sound card.
- The caller fetches first and mixes after: `mixSound` reads exactly the ranges `soundNeeds` names for the same stretch.
- Fades and keyframed volume (#14) belong where `mixSound` applies the volume, the one place that does. Items come in track order, so ducking and loudness can work on a track or on the sum there. Footage at another speed changes a resampling ratio. None of it is built, and no parameter waits for it.
- Mixing costs time in proportion to the clips that sound at once. On an Apple Mac with Node 26 and a load average of 10: one 44.1 kHz stereo clip 270 times real time, eight 37 times, 76 four times. **The Preview work (#434) must measure many clips at once:** in a second run under load, 76 clips mixed at 3 times real time from 44.1 kHz, 1.5 times from 96 kHz and 0.7 times from 192 kHz, which is too slow to play. Eight are fine at every rate.
- The table for an unusual rate is large: 47,999 Hz takes about 50 ms and 9 MB, 191,999 Hz about 200 ms and 37 MB. The common rates need 3 ms or less. At most 64 MB of tables are kept, the ones used last. Unusual rates that need more than that at the same time are worked out again for every block, which is too slow to play and makes an export very slow.
