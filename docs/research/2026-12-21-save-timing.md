# How long does saving a project take, and is it worth making faster?

Research record, 2026-12-21. Part of [#550](https://github.com/cascadingdynamo/kinetic/issues/550). It approves nothing, and no product code changed.

**Recommendation, drafted by the model and not a decision I have made: don't speed up saving now.** On this Mac's own disk a save took 13 ms for the example project. Slow disks only matter when many edits follow each other quickly, when Undo has to wait for them, or when an agent edits. A small safe change exists, but it cuts about a fifth where every file step is slow and nothing on a normal disk. It wouldn't turn a slow save into a fast one.

| Kind of statement | Where it comes from |
|---|---|
| **Measured** | The real save code, run in Node without a window, on one Mac (M5 Pro, macOS 27.2) |
| **Simulated** | The same code with a wait added to each file step or each flush |
| **Estimated** | Which real disk a simulated wait stands for |

**No USB stick, network folder or synced folder was tested.** Windows and Linux weren't either.

## One save

**Measured** at `3b1aa6d8`, 200 saves each. An edit changed one clip's name.

| Project | Clips | File size | Median | 95th percentile | Slowest | Of it, working out the change |
|---|---:|---:|---:|---:|---:|---:|
| Small: one clip of the example | 1 | 1 kB | 11.3 ms | 13.0 ms | 13.9 ms | 0.3 ms |
| Typical: the [example](../../examples/hello-short/project.json) | 9 | 14 kB | 13.1 ms | 17.5 ms | 23.0 ms | 0.7 ms |
| Large: its tracks 16 times | 144 | 217 kB | 17.8 ms | 19.8 ms | 20.2 ms | 6.3 ms |
| Very large: its tracks 160 times | 1,440 | 2.2 MB | 74.2 ms | 77.3 ms | 85.9 ms | 55.7 ms |

"Typical" is an assumption: nobody has counted the clips in people's projects.

- **Three flushes to the disk take most of the time** in the first three projects, about 3 to 4 ms each: the lock's file, the new project file, and the folder after the rename.
- **In the very large project it's the computing**, not the disk. Fewer file steps wouldn't help there.

### The file steps

A save from the app makes **36 file calls in 23 rounds**. The calls of one round run side by side. The rounds run one after another. The folder flush comes on top: it doesn't go through the replaceable file steps, so the added waits don't slow it.

| Rounds | What happens |
|---|---|
| 1–4 | Find the real path of project.json, look at `.kinetic`, try to create its `.gitignore` |
| 5–10 | Take the write lock: make its folder, check, write its file and flush, check, rename, check |
| 11–13 | Read project.json, look for notes from agents |
| 14 | Check that the file and folder can be written |
| 15–16 | Write the new file beside the old one and flush, set its permissions |
| 17–18 | Read project.json once more for someone else's change, rename the new file over it |
| 19–23 | Check that the lock is still ours and remove it |

The change is in place after round 18 and the folder flush. The last five rounds only delay the answer.

## Slow disks

**Every step slow (simulated).** This resembles a network folder, where even a look at a file is a trip to the server. The last column is the trial described [below](#what-could-be-faster).

| Added to each step | Saves | Median | Slowest | With four changes |
|---:|---:|---:|---:|---:|
| 1 ms | 40 | 42 ms | 90 ms | 37 ms |
| 5 ms | 40 | 158 ms | 213 ms | 127 ms |
| 20 ms | 30 | 523 ms | 533 ms | 413 ms |
| 100 ms | 15 | 2.4 s | 2.4 s | 1.9 s |
| 400 ms | 8 | 9.3 s | 9.3 s | 7.6 s |

At 20 ms the size hardly mattered: 519 ms with one clip and 601 ms with 1,440. The slowest saves at 1 and 5 ms include a pause of 50 ms that Kinetic makes about once a second while saves follow each other, so that another process gets a turn.

**Only the flushes slow (simulated).** This resembles a USB stick or hard disk, where the computer answers most looks from memory.

| Added to each flush | Saves | Median | Slowest | With four changes |
|---:|---:|---:|---:|---:|
| 10 ms | 40 | 49 ms | 102 ms | 50 ms |
| 66 ms | 20 | 221 ms | 273 ms | 221 ms |
| 256 ms | 10 | 795 ms | 844 ms | 792 ms |

### Which real disk is that?

| Disk | What a source says | A save, estimated |
|---|---|---|
| SSD | 0.5 to 10 ms a flush on most consumer models ([Percona, 2018](https://www.percona.com/blog/fsync-performance-storage-devices/)) | under 50 ms |
| Hard disk | 17 to 66 ms a flush, the slowest a portable USB disk (same source) | 60 to 220 ms |
| USB stick | 256 and 270 ms for one random write of 32 kB on two sticks ([uFLIP, 2009](https://arxiv.org/abs/0909.1780), Table 3) | about 0.8 s if a flush costs one such write. More if it costs several, less on a newer stick |
| Network folder | 2 to 3 ms a request in an example for a cloud share, with several requests for each new file ([Microsoft](https://learn.microsoft.com/en-us/azure/storage/files/understand-performance)) | 0.1 to 0.5 s nearby. Seconds over a slow connection |
| Synced folder | No source found | Like the disk it is on, if the sync app uploads afterwards. Unknown if it holds the file or has to download it first |

100 and 400 ms for every step stand for no disk I found a source for. 400 ms is what the slow-disk tests use.

## How often it saves

**Read from the code:** there is no delay that collects edits. Each edit is one save, and saves run one at a time in the order asked.

| Action | Saves |
|---|---|
| A drag, a scrub or a colour drag | One, at its end. None if cancelled |
| Several changes sent as one batch | One |
| A held nudge key | One for each repeat, even though History shows a single entry |
| Typing a value | One when it is confirmed |
| Undo or Redo | One |

**The edit shows at once.** The page doesn't wait for the disk. These do wait:

- **Undo and Redo** wait for every save before them.
- **Closing a project** waits up to 15 s, then says it is still saving and stays open.
- **An agent** waits for its whole edit.

**Quick edits**, asked at a fixed pace, with the reload that follows a save running as in the app. One run each:

| Edits | Added to each step | Until the last was saved | With four changes |
|---|---:|---:|---:|
| 20, every 100 ms | none | 17 ms | 15 ms |
| 30, every 33 ms (a held key) | none | 69 ms | 66 ms |
| 20, every 100 ms | 5 ms | 1.4 s | 0.8 s |
| 20, every 100 ms | 20 ms | 9.6 s | 7.1 s |
| 30, every 33 ms | 20 ms | 16.4 s | 12.6 s |
| 10, every 100 ms | 100 ms | 26 s | 19 s |

On this disk saves keep up. Once a save takes longer than the gap between edits, they pile up. An Undo pressed at the end of the 20 ms run would wait almost 10 s.

**An agent's edit costs over four times as much.** Through `kinetic apply`, whose code the MCP server shares, one edit of the example made about 115 calls in 102 rounds: 58 ms here, 2.3 s with 20 ms a step and 10.5 s with 100 ms. **Half of the rounds (51) are the snapshot taken first**, which reads and copies files one at a time ([#284](https://github.com/cascadingdynamo/kinetic/issues/284)).

## What could be faster

**These four changes looked safe.** I tried them together in a separate copy of the code. They bring 23 rounds down to 18. The copy wasn't run against the unit tests.

| Change | Rounds saved | Why it weakens nothing |
|---|---:|---|
| Don't try to create `.gitignore` again once this process has seen it | 1 | It isn't part of the lock. It must be tried again whenever `.kinetic` had to be made anew, which the trial left out |
| Look at `.kinetic` and the agent notes side by side | 1 | Both only read. The answer still counts only if `.kinetic` is a real folder |
| Set the new file's permissions while project.json is read the last time | 1 | They touch different files, and the rename waits for both |
| Run the three checks before removing the lock side by side | 2 | They only read, and the removal waits for all three |

Checking write access while the notes are read, and looking at `.kinetic` during the first path lookup, might save two more. I didn't try either.

**These have to stay:**

| Step | What would break |
|---|---|
| Flush of the lock's file | After a power cut an empty lock file could remain. Kinetic can't tell it from an older version's and asks the user to move it away by hand |
| Checks before and after the lock is renamed | A late cleanup by another process could leave two writers |
| Flush of the new project file | After a power cut the project could be empty or cut off |
| Last read just before the rename | Another program's save would be overwritten |
| Folder flush after the rename | A save already reported as done could be gone after a power cut |

**Combining waiting saves** would help quick edits most, but it changes what Undo, conflicts and a crash mean for each edit. That is a design question, not a small speed-up.

## Is it worth doing?

The answers here are part of the recommendation. The decision is open in #550.

| For whom | Now | Worth it? |
|---|---|---|
| Projects on the computer's own SSD | 11 to 18 ms, at most about 50 ms on a slow one | **No.** Nobody notices it, and the four changes made no difference |
| Very large projects | 74 ms, mostly computing | **Not here.** It would be a different change |
| USB sticks and hard disks | 0.06 to 0.8 s, estimated | **No.** The time is in the flushes, which must stay |
| Network folders | 0.1 to 0.5 s nearby, estimated | **Only if someone reports it.** The four changes save about 20% |
| Agents on slow disks | 2.3 s with 20 ms a step | **Best target**, through #284 and not through the save itself |

**The smallest useful change** is the four above: about 0.1 s of a 0.5 s save, estimated for a network folder. The recommendation is to make it only if a report from a slow disk comes in, or together with other work on the write lock. It touches code that protects people's projects, for a gain most of them can't notice.

**What would change this:** a real report, or a save measured at over a second on a real disk.

## Not known

- How long a save takes on a real USB stick, network folder or synced folder, and on Windows, where a virus scanner can hold the new file. Kinetic then tries the rename again for about 2 s.
- How large people's projects are, and how fast they really edit.
- What the window and its messages to the main process add. They weren't measured.
- How much faster #284 would make an agent's edit. The snapshot's half is the upper limit.

## How to repeat it

1. Bundle `applyProjectBatch`, `ProjectSession` and `applyCalls` from `apps/desktop/src/main` for Node, with Electron replaced by an empty module.
2. Copy the example project to a temporary folder. For the larger ones repeat its tracks with new ids. Save twice first, so the older format is already upgraded.
3. Open a `ProjectSession` and pass its `writeWatch()` to each save, as the app does. Turn its reload off, except for the quick edits.
4. Slow each file step with `slowIo`, which the slow-disk tests use too. For the second table, wait before each `sync()` in [atomic-file.ts](../../apps/desktop/src/main/atomic-file.ts) instead.
5. Count rounds with 100 ms a step: calls that start within 50 ms of each other are one round.

The load average was between 1.3 and 3.6 on a machine that other work was using. The measuring script isn't in the repository, which has no place for one-off scripts.
