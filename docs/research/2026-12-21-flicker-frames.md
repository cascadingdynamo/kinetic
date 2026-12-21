# Can Kinetic name the frames that flicker?

Research record, 2026-12-21. Part of [#491](https://github.com/cascadingdynamo/kinetic/issues/491). It records what a prototype showed and proposes a design. It approves nothing.

**A prototype found 6 of 11 planted faults in scenes it wasn't tuned on, and gave too many hints that were no fault.** On the bundled example, which was among the scenes for tuning and has no fault that I know of, it gave 29 hints at 9 moments in 15 seconds. With three faults planted there afterwards it found all three, among 28 other hints.

**Recommendation, drafted by the model and not a decision I have made: don't build it now.** The faults it finds are real and a grid of stills can miss them. But it is weakest where things move, and an agent would mostly be sent to look at ordinary movement.

## How this differs from the earlier trials

- The [bar strip](https://github.com/cascadingdynamo/kinetic/issues/498#issuecomment-7808327530) gave one number per frame and left the finding to the reader. Camera and background movement hid a small fault in that number, and I decided not to build it. This prototype compares small regions and names a frame and a place.
- The [first trial for #491](https://github.com/cascadingdynamo/kinetic/issues/491#issuecomment-7815407191) missed flicker that returns every 8 frames or less, and its limits were tuned on the scenes it was scored on.
- The [fast flicker trial](2026-12-18-flicker.md) changed squares in copies of rendered frames. Here the faults are in the components' own code, and half of the scenes were kept back until the rule was fixed.

## What was tried

Kinetic's hidden render page drew every frame as `check` does, with no window. A changed copy of the render worker also shrank each frame to a quarter of its width and height (270×480 here) and read it back. A script outside Kinetic then looked for changes in those pictures:

1. A pixel counts when it differs by at least 40 levels in one color channel from the frame before, for one to three frames, and the frame after is within 12 levels of the frame before.
2. Counted pixels are grouped by 10×10 tiles. A group needs 14 pixels, about 15×15 in the full picture.
3. A group is dropped when the same colors lie on opposite sides in the frames before and after: something passed through.
4. A group is dropped when it isn't at least twice as large as what usually comes and goes around it in the 8 frames on either side, unless the same picture keeps returning there. That exception is for fast flicker.
5. A group is dropped when it starts and ends exactly at clip edges, `hold` keys or keys one frame apart: the project asks for that change.
6. Groups in one place, at most 12 frames apart, are one hint. Hints at about the same time are one **moment**, whatever their place.

All 29 drawn scenes and the two made of clips and keys were written before the rule. The rule was tuned on 14 of them and the bundled example, then fixed. The other 17 were drawn and scored once. The three faults in a copy of the example were planted after the rule was fixed. Each faulty scene has a twin without the fault, and the difference between the two says where the fault is. Scenes are 1080×1920, 30 fps and 120 frames; the example has 450.

## Results

| Scenes | Faults found | Other hints |
|---|---:|---:|
| Tuned on, with faults (7) | 11 of 12 | 5 |
| Tuned on, without (7) | – | 19 at 7 moments |
| Kept back, with faults (8) | 6 of 11 | 14 |
| Kept back, without (9) | – | 58 at 28 moments |
| Example, as it is | – | 29 at 9 moments |
| Example, three faults planted | 3 of 3 | 28 at 8 moments |

**Faults in the scenes that were kept back**

| Fault | Result |
|---|---|
| Boxes drawn in the wrong order, 1 frame, twice | both found |
| Label jumps about 36 px during a zoom, 1 frame | found |
| Icon in the wrong color among particles, 1 frame | found |
| Thin line missing, 1 frame | found |
| Part missing every third frame on a moving square | found, as one hint |
| Arm missing on a walking figure, 2 frames | **missed** |
| Eye missing on the same figure, 1 frame | **missed** |
| Hole while the camera pans fast, 1 frame | **missed** |
| Part missing for 4 and for 6 frames | **both missed**: the rule stops at 3 |
| Example: row missing, row 14 px too low, label in the wrong color, 1 frame each | all found |

In the scenes used for tuning, it also found parts that swapped order at random in about half of 60 frames, the case #491 came from. It missed a slight change of color (22 levels).

**What it took for flicker in the 9 kept-back scenes without a fault**

| Scene | Hints | Moments |
|---|---:|---:|
| Lightning, glitch, camera shake, blinking light: they do change and change back, on purpose | 16 | 6 |
| Film grain, a scratch and a slow zoom | 25 | 11 |
| Whip pan | 7 | 1 |
| Typed text with a cursor | 5 | 5 |
| Figure and ball that move every third frame | 5 | 5 |
| Spinning wheels | 0 | 0 |

Confetti and grain without a zoom gave none. Cuts, first frames of clips, clips of 1 to 3 frames and `hold` keys that went there and back gave none either. Without step 5 the short clips and the keys were flagged.

I had the model look at two of the example's 9 moments: the title landing and the title leaving. Both are ordinary movement. Gaps between large letters pass over a place in one to three frames, and the background comes back behind them. The other seven weren't looked at.

## Time

Apple M5 Pro, three runs each, twice. Other work was running (load average 11 to 13).

| | Frames | `check` today | Also reading small pictures |
|---|---:|---:|---:|
| Example | 450 | 0.10 to 0.12 s | 0.37 to 0.41 s |
| Boxes | 120 | 0.04 to 0.05 s | 0.10 s |
| Grain | 120 | 0.26 to 0.27 s | 0.60 to 0.66 s |

`check` reads no pixels today, so part of the added time is painting it never waited for. Comparing came on top, in a separate script that wasn't made fast: 1 to 4 ms per frame in most scenes and 10 to 22 ms with many particles or rain. For the example that is about another second. The two were never timed together. Time isn't what speaks against this.

## The smallest useful design, if it is built

- **Where:** in `check`, only when asked (`flicker: true` with a range). It draws every frame already. `look` shows at most 16 frames and needs no change: it can show the frames and the crop that a hint names. Its `at: "changes"` (`--changes` on the command line) stays about cuts and keys, which come from the project and not from pixels.
- **What an agent is told:** at most five moments, the largest first, and how many more there are. For example: "Frame 150, x 96, y 1228, 888 by 150: changes and changes back. It may be meant, such as a blink or fast movement. Look at frames 148 to 152 with that crop." Never an error, and `ok` doesn't change. No clip is named unless only one is there. Finding nothing isn't a clean result, and the answer says so.
- **A flash on purpose:** left out when clip edges or keys make it. One made in a component's code can't be told from a fault, so the hint stays and the agent decides. No setting to mute it until someone needs one.
- **What it doesn't find:** faults on or near things that move, under a fast camera, held for more than 3 frames, smaller than about 15×15 pixels, or slight in color. Also anything wrong that doesn't change back.

## Why not now

- About one hint in ten was a fault in the example with planted faults (3 of 31). Five moments at most would shorten the answer and could push out the fault.
- The strip trials saw readers check about twice as much when nothing was wrong. The same could happen here. No agent used these hints, so that isn't known.
- Characters and cameras that move are where agents need help most, and there it missed 3 of the 4 faults kept back (the label in the zoom was found).

**What would change this:** a few finished projects with faults someone really met, where at least half of the moments named are worth a look, and an agent that finds more with the hints than with `look` alone. Until then, neighbouring frames in one crop, which `look` can show today, are the way to check a suspicious moment.

## Limits

- The same model wrote the scenes, the faults and the rule. Keeping scenes back prevents tuning on them. It doesn't make them like real projects.
- The repository has one example. No real fault was available, so nothing here says how often real ones would be found.
- One size and frame rate, on one computer. The scenes and scripts aren't in the repository.
