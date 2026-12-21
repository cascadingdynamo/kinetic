# What the "try to break it" review found, and what it says about the risk tiers

Research record, 2026-12-21. It completes [#78](https://github.com/cascadingdynamo/kinetic/issues/78). The review ran on 2026-12-17, in six parts: project files, settings and state files, the bridge, the agent tools, rendering and export, and the window (keyboard, docking, accessibility).

**My verdict: keep the risk tiers and independent review as they are.** Review sent High changes back far more often than the others, so the effort goes where it finds something. That doesn't prove that a change which passed is correct.

**There was no second full pass**, neither over the fixes nor over what was built since. This page lists faults that are fixed and results that can be checked. It isn't a full log of the review.

## What was tried and found

All fixes below are in v0.55.0. "Tried" comes from the reviewers' notes. Probes that found nothing were mostly not kept, so those results can't be repeated from the repository.

| Area | Tried | Found and fixed |
|---|---|---|
| Project files and operations | Random edits with Undo and Redo, batches, damaged files, several writers at once, failed writes | Undo of an agent's change could redo a trim or an order the user had already taken back. Undoing two removals out of order changed the layers. A file whose format version the reader refuses was still written ([#658](https://github.com/cascadingdynamo/kinetic/pull/658)) |
| Settings and state files | Random damage to each file and its backup, two writers, writers killed midway, a full disk | A full disk or a profile that can't be written stopped the start. A folder in the place of a crash note brought the crash dialog back at every start. A pipe or device in a file's place could hang the start. The upgrade from v0.7 set a damaged file aside without saying so. A read-only file was replaced on macOS and Linux ([#570](https://github.com/cascadingdynamo/kinetic/pull/570)) |
| Bridge between page and main process | Random hostile values on its channels | A small value that repeats itself inside could freeze the app or fill the log. Windows prepared but never opened were never forgotten. Closing the bridge left some handlers behind ([#570](https://github.com/cascadingdynamo/kinetic/pull/570)) |
| Agent tools | Random and malformed arguments, project text that poses as advice, many edits at once, two servers on one project | Text from a project could stand in Kinetic's own sentences and read as its advice ([#568](https://github.com/cascadingdynamo/kinetic/pull/568)) |
| Rendering and export | Canceling at random frames, two exports to one file, a full disk, quitting midway, ending the GPU process, components that hang or use up memory | An export held the whole video in memory; it now goes to disk as it is made, and the finished file is checked ([#600](https://github.com/cascadingdynamo/kinetic/pull/600)). A component that crashed the renderer did so again after each reload. Kinetic now names the clip where it can, remembers the crash and lets you retry ([#612](https://github.com/cascadingdynamo/kinetic/pull/612), [#618](https://github.com/cascadingdynamo/kinetic/pull/618), [#634](https://github.com/cascadingdynamo/kinetic/pull/634)) |
| Keyboard and focus | Tab through the editor, random actions from random places | Focus Mode and Full Screen Preview dropped the keyboard focus ([#655](https://github.com/cascadingdynamo/kinetic/pull/655)) |
| Docking and window size | Random drops, closes, divider drags and window sizes, with a reload after each round | A small window cut off panels with no way to reach them. The main window now has a minimum size ([#655](https://github.com/cascadingdynamo/kinetic/pull/655)) |
| Accessibility | Names, contrast as drawn and reduced motion in the editor | Nothing beyond the lost focus above |

One more fix belongs to this work: a save could stop with an error while another program was still creating its lock ([#595](https://github.com/cascadingdynamo/kinetic/pull/595)).

## Seeded tests that stay

They repeat a failure from its seed. All but the last run in `npm run check:fast`, with a small count by default.

| Test | Guards | Longer run |
|---|---|---|
| [undo-reach-fuzz](../../packages/project/test/undo-reach-fuzz.test.ts), [undo-order-fuzz](../../packages/project/test/undo-order-fuzz.test.ts), [undo-not-worse](../../packages/project/test/undo-not-worse.test.ts) | Undo and Redo keep later work and the order of items | `KINETIC_FUZZ_SEEDS=<n>` |
| [settings-stores-fuzz](../../apps/desktop/test/unit/settings-stores-fuzz.test.ts) | Damaged settings and state files: nothing lost, nothing silent | `KINETIC_FUZZ=large` |
| [mcp-project-text](../../apps/desktop/test/unit/mcp-project-text.test.ts) | Project text stays quoted in what an agent reads | `KINETIC_QUOTE_RUNS=<n>` |
| [json-bytes](../../packages/engine/test/json-bytes.test.ts) | A value's size is measured without writing it out | `KINETIC_FUZZ=large` |
| [app-focus-rebuild](../../apps/desktop/test/integration/app-focus-rebuild.test.ts) | The keyboard focus survives a rebuilt layout. It needs a window, so it runs with the integration tests | `KINETIC_FOCUS_RUNS=<n>` |

Fixed cases stay too, without random input by default: [bridge-limits](../../apps/desktop/test/unit/bridge-limits.test.ts), [start-unwritable](../../apps/desktop/test/unit/start-unwritable.test.ts) (random combinations with `KINETIC_FUZZ=large`), the refused format versions in [project-write](../../apps/desktop/test/unit/project-write.test.ts), [render-failures](../../apps/desktop/test/unit/render-failures.test.ts), [export-stream](../../apps/desktop/test/integration/export-stream.test.ts) and [app-window-min](../../apps/desktop/test/integration/app-window-min.test.ts).

## What was not covered, or only in part

- **Windows:** the review ran on a Mac. File locks and the refusal to write a read-only settings file were only reasoned from the code there. The seeded settings test leaves its read-only and pipe cases out on Windows.
- **Extension API:** read, not attacked with random values.
- **Settings:** its controls weren't walked by keyboard. Import, export and the safe-zone library were read, not attacked with random input.
- **Focus after closing a separate window:** not tried in the review. [#655](https://github.com/cascadingdynamo/kinetic/pull/655) later added a test for the Settings window.
- **Export:** canceled at random frames, not at every frame. Slow disks weren't timed.
- **Friction reports from agents:** read only.
- **Docking:** the random test that also resized the window and reloaded isn't in the repository. [app-drag](../../apps/desktop/test/integration/app-drag.test.ts) keeps seeded drops and moves.
- **Accessibility:** the contrast and reduced-motion probes aren't in the repository. No screen reader was used.
- **Newer than the review:** agent drafts, the comparison of an export with its drawn frames, and the safe-zone editor.

These are statements about the review, not planned work.

## The risk tiers

I compared [33 merges](https://github.com/cascadingdynamo/kinetic/compare/635e0ca2...d3327685) and the [next 29](https://github.com/cascadingdynamo/kinetic/compare/d3327685...bafb928f). Each had passed an independent review on the commit that merged. The counts come from local review records and are explained in [#78](https://github.com/cascadingdynamo/kinetic/issues/78).

| Tier | Merged | Sent back at least once |
|---|---:|---:|
| High | 33 | 20 |
| Medium | 21 | 2 |
| Low | 8 | 0 |

**What this supports.** The tiers are useful for deciding where to spend review. High changes were sent back in 20 of 33 cases, Medium in 2 of 21.

**What it doesn't prove.** The tiers don't guarantee that a change is correct:

- High changes started out riskier and often got more review, so more was bound to be found.
- Nobody knows what review missed. The table counts what it caught.
- Faults did get through. [#613](https://github.com/cascadingdynamo/kinetic/pull/613) had several rounds of High review. A run on a slow disk then showed that Settings applied a correction too early while preparing to restart. [#621](https://github.com/cascadingdynamo/kinetic/pull/621) fixed it.
- None of 8 Low changes was sent back. That is a very small sample and doesn't show that Low changes are safe. Even if one in four needed a correction, eight in a row without one would happen about one time in ten.

The review itself also found faults in code that had long been merged. Some of it, such as the crash marker and Full Screen Preview, was written on 2026-12-01, the day before the tiers were agreed.

### The questions taken over from [#76](https://github.com/cascadingdynamo/kinetic/issues/76)

| Question | Answer |
|---|---|
| Faults found after merge, by tier | Not counted. The Settings fault above is one example, from a High change |
| Accessibility problems found after merge | At least the two focus faults fixed in #655. There is no full count, and none by tier |
| Review rounds | Median recorded reviews in the first and second group: High 3 and 3, Medium 3 and 2, Low 1.5 and no Low changes. Repeated reviews after an update from main count too |
| Time to release | Median from opening a PR to merging it: High 2 h 7 min and 1 h 4 min, Medium 59 and 52 min, Low 1 h 29 min in the first group. To the first release: about 4 h 53 min across the first group; High 2 h 8 min and Medium 2 h 9 min in the second. Waiting for CI is included, work before the PR isn't |
| Did showing a design first make rework rarer? | No data |
| Did quality drop with the faster process? | Can't be said. There are no matching numbers from before |
| Keep, adjust or revert? | Keep |
