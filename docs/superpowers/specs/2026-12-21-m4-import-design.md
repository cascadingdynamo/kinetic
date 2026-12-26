# M4 group 2: bring files in and place them

**Status:** approved (owner, 2026-12-21), with the conditions under [Decisions](#decisions-owner-2026-12-21). Tasks 1 to 7 are built and released, except the checks that are [still open](#required-before-import-is-called-complete); 8 (a missing file) and 10 (the rest of the Assets panel) are being built, and 9 (more starter fonts, and `starter_fonts` for agents) is built. Covers #436, #437, #438, #439 and #62 of the [approved scope](2026-12-16-m4-scope.md). Code facts were read at `e2caffc1`, before any of it was built.

## In short

A new project can't be started by hand today. In a first-time test of 0.61.0, a person with a Blank project tried a right-click and a double-click on the empty Timeline, the Edit menu, and "text" and "add" in the command palette. All found nothing.

After this group:
- **An empty Timeline has two buttons: Add Text and Import Files….** All four things that person tried lead somewhere, too: the two clicks open the Add menu, a menu named Add sits beside Edit, and the palette finds "text" and "add".
- **Add Text gives text at once.** A clip appears at the playhead, selected, with its words ready to type over. The font comes with Kinetic.
- **Files come in by button, menu, key or drop.** Kinetic copies them into the project, so the project still opens on another computer. Several files are one Undo step.
- **iPhone photos (HEIC) work on a Mac.** On Windows and Linux Kinetic says why not (decision 1).
- **An Assets panel** shows what the project has and how many clips use it.
- **A missing file can be pointed to again**, and others that moved with it are found.
- **Agents get the same import** as a command and a tool.

## What exists

| Part | Today | Where |
|---|---|---|
| Add or remove an asset | `addAsset`, `removeAsset`. Undo works, and the file is never touched | `packages/project/src/operations/add-asset.ts:22`, `remove-asset.ts:55` |
| Which clips use an asset | Only the first one, inside `removeAsset`'s refusal | `remove-asset.ts:24` |
| Add a clip or track | `addClip`, `addTrack`. A new id for whatever has none; an overlap is refused and the nearest free start named | `add-clip.ts:37`, `add-track.ts:23` |
| Nearest free place | One rule, shared by drags and refusals | `packages/project/src/placement.ts` (`nearestFreeStart`) |
| Asset paths | Relative, "/" only, never up or outside | `packages/project/src/asset-path.ts:10`, `operations/rules.ts:55` |
| Dropping on the window | One folder opens as a project. Every file is refused | `apps/desktop/src/ui/shell/FileDropOverlay.tsx:25`, `:76` |
| Missing and unreadable files | Live Checks names them. No fix is offered | `apps/desktop/src/main/project-folder.ts:182`, `:235` |
| Loading | Every image and font is read whole on each load; sounds are left out | `apps/desktop/src/main/load-payload.ts:43` |
| Decoding | All pictures are decoded and kept. A failure becomes a check | `apps/desktop/src/worker/render-worker.ts:129` |
| Watching | A listed asset that changes reloads the project | `apps/desktop/src/main/project-session.ts:353` |
| Safe writing | `FileIo`, the replaceable disk steps, and a staged write that never overwrites. Both hold the whole file in memory | `apps/desktop/src/main/atomic-file.ts:41`, `staged-file.ts:113` |
| Agent access | Agent Edits, Agent Exports, Files Outside the Project (Ask First). The last one only speaks of saving | `apps/desktop/src/shared/agent-access.ts:14` |
| Empty Timeline | "No tracks", with no action | `apps/desktop/src/ui/panels/timeline/TimelinePanel.tsx:572` |
| Text and Caption | Both need a font asset; a Blank project has none | `packages/engine/src/builtins/text.ts`, `caption.ts` |

## The first element

### Approaches compared

| | A. One Add menu, plus two buttons while empty | B. A Components panel to drag from | C. Large tiles in the empty Timeline |
|---|---|---|---|
| First text | One click | Find the panel, then drag | One click |
| After the first clip | Same menu, same place | Same panel | Gone: a second way must be learned |
| Keyboard | Built in | Needs its own | Needs its own |
| Room | None | A panel that is always open | None |
| New parts | None: the kit's filtered `Menu`, as Add Modifier uses | A panel and drag source | Tiles |

**Chosen: A.** It needs no new kit part and looks the same on day one and day one hundred. The Assets panel later covers what B is good at, dragging things you can see.

### What it looks like

- **A + button** in the Timeline's corner, always there. Its tooltip is "Add (A)".
- **The Add menu** has a filter field, as Add Modifier has: Text, Caption, Rectangle, Gradient, then the project's own components; Import Files…; Visual Track, Audio Track. Image isn't listed by itself, because a picture starts with a file.
- **The same menu** opens from +, from `A`, from a right-click or double-click on empty Timeline, and from Shift+F10 or the Menu key when no keyframe is chosen. A right-click on a keyframe keeps its own menu.
- **Add in the menu bar**, after Edit: Add Text (`T`), Add Caption, Add Component…, Import Files… (`Ctrl+I`, Cmd on a Mac), Add Visual Track, Add Audio Track. The palette lists these and each component by name. `T`, `A` and `Ctrl+I` have no command today.
- **The empty state** is titled "No clips", with the buttons Add Text and Import Files…. It lies over the lanes, as today, so nothing moves when it goes. It shows while the project has no clips, also when it has empty tracks; those lanes still take clicks and drops.

### Where a new clip lands

One pure function in the Timeline's model decides, for every way in:

1. **Time:** the playhead. From a right-click, double-click or drop: the frame under the pointer.
2. **Track, without a pointer:** the focused track, if it is the right kind, unlocked, shown and free for the clip's whole length. Else the top visual track (for a sound: the first audio track with room) by the same test. Else a new track, on top for a visual one. So text never lands under a picture by surprise.
3. **Track, with a pointer:** the lane under it, at the nearest free start (`nearestFreeStart`), with the outline that drags show. A lane that can't take it shows the refused tint. Below the lanes: a new track.
4. **Nothing else ever moves**, is trimmed or is replaced.

**Length:** 5 seconds in whole frames for anything drawn; a sound its own length, rounded up to a whole frame. There is no setting for it: a trim is one drag.

**Starting values** are written into the clip, so an old project never changes when a default does:
- Text: a size of 1/12 of the video's shorter side, and lines that wrap at 80% of its width. The component's own 64 px without wrapping is small in a 1080 × 1920 video, and long text runs off it.
- Caption: the same size rule, placed in the lower third.
- Picture: its own proportions, made smaller to fit the video but never larger. The Image component's 400 × 400 box would crop it.
- Font: the project's first font, else the starter font.

**Afterwards:** the new clip is the selection and the playhead stays. If the Inspector is on screen, its Text field takes the focus with the words selected, so you type straight away; Esc goes back to the clip. A closed Inspector stays closed. A component without text leaves the focus on the clip.

**Undo** takes back the clip, and the track and font that came with it, in one step.

### Access

Every pointer way has a key and a menu twin (WCAG 2.1.1, 2.5.7). Targets are at least 24 px. A new clip is announced with its name and track. The + is a real button with `aria-haspopup="menu"` and `aria-expanded`; Esc returns the focus to it.

## One import

`importFiles` in a new main-process file does the work for the button, the drop, the command and the tool. Its handlers get their own file, not `ipc.ts`.

### What happens to a file

1. **Look.** Open it, follow a link to its target, and require a plain file. Read its header, not its name, to learn what it is.
2. **Already in the project?** A file inside the project folder isn't copied; it only becomes an asset. The same bytes as an existing asset give that asset back. Only assets of the same size are compared, so there is normally nothing to read.
3. **Room?** Ask the disk for its free space and refuse before starting if the files don't fit. Another program can still fill the disk, so the copy handles that too.
4. **Copy** to a marked temporary file in `assets/images`, `assets/audio` or `assets/fonts`, in 1 MB pieces, flushed. If the source's size or time changed meanwhile, refuse: something is still writing it.
5. **Publish** under its final name without ever replacing a file.
6. **Add** all assets, and their clips if they were dropped on the Timeline, as one batch: one Undo step.

`FileIo` gains the streaming steps this needs, so tests can fail any of them. The final link and rename steps already exist there.

**Names.** The file keeps its name. Characters and device names Windows refuses are replaced, a name ending in `.asar` is changed, and one that is too long is cut. A taken name gives `photo-2.jpg`; names are compared without case, so the project also works on Windows and a Mac. If the taken name holds the same bytes, it is used again.

**Undo** removes the asset and leaves the copied file, as the scope says. Redo therefore works, and importing the same file again reuses it. Kinetic never deletes it: a file in your folder is yours.

**A sound longer than the waveform limit** (200 MB or 20 minutes) still comes in, without a waveform, as today.

### What can come in

| Kind | Accepted | Refused, with the reason |
|---|---|---|
| Picture | PNG, JPEG, WebP, GIF and AVIF; HEIC on a Mac | SVG, TIFF, camera raw. GIF and moving WebP show their first frame, and Kinetic says so |
| Sound | What the sound group's one list of readable sounds holds (WAV, MP3 and M4A at least) | AIFF, CAF |
| Font | TTF, OTF, WOFF, WOFF2 | Collections (TTC) |
| Other | | Video, until group 4. Folders. Anything else |

A picture's answer has its width and height as shown (a phone's rotation counted), and whether the file has a transparency channel. That doesn't prove any pixel is see-through; only decoding would. A sound's answer has its length. None of this is stored in project.json: a stored fact goes stale when the file changes.

A header can be fine and the rest damaged. The existing decode finds that and Live Checks names it.

### When something goes wrong

| Case | Result |
|---|---|
| One of several files can't be read | The others come in. One message names the file and the reason |
| Disk full, or the project's drive is pulled out | Stop, add nothing, remove this import's own copies where the disk still answers |
| The source's drive is pulled out, or a file is in use | That file is skipped, as the first row |
| Cancel | Add nothing, remove this import's copies |
| The edit is refused after copying | The same |
| Kinetic is killed during a copy | Only the marked temporary file is left. The next import removes it once its process is gone, as `export-partial.ts` does |
| Killed between copy and edit | A whole file stays in `assets`, listed nowhere. Harmless, and reused by the next import |

Kinetic removes a file only if it is still the very one it made.

**Messages** follow [copy.md](../../guide/copy.md), for example: "Couldn't import photo.heic. This computer can't read HEIC photos. Save it as JPEG, then import that." and "Couldn't import 3 files. The disk is full. Free 1.2 GB, then import again."

### Progress

Import needs the small job list before Export does, so it is built here: a job has a name, a done and a total, and Cancel. The status bar shows a job once it has run for half a second, in a slot whose room is always held. Quitting cancels imports inside the one ending sequence. #440 then adds Export to the same list.

### Dropping and pasting

- One dropped folder still opens as a project. Files are imported if a project is open; without one they are refused, as today.
- Dropped on the Timeline, files also become clips: pictures one after another from the pointer, on one track; each sound on its own track. Dropped anywhere else, they are only imported. A font is never a clip.
- While a drag is in flight the page can't tell a folder from a file of unknown type, which HEIC can be. For one such item the overlay names no action, and the drop decides.
- **Paste is left out.** A copied file has a path, but a copied screenshot has only pixels and needs a second way in. It can follow when someone misses it.

### HEIC

Compared:

| | Mac | Windows | Linux | Cost |
|---|---|---|---|---|
| **The system's converter** | `sips`, part of macOS. Tested, works | Needs [an extension from the Microsoft Store](https://learn.microsoft.com/en-us/windows/win32/wic/heif-codec), perhaps HEVC too, and native code | No common one | None on a Mac |
| **Ship `libheif` as WebAssembly** | Works by its documentation | Same | Same | `libheif-js` 1.23.7 is [LGPL-3.0](https://github.com/strukturag/libheif), 9 MB unpacked, with [`libde265`](https://github.com/strukturag/libde265), also LGPL. HEIC holds HEVC, whose patents are a question licences don't answer. Not run |
| **Refuse everywhere** | | | | The usual iPhone photo never opens |

**Decided: `sips` on a Mac, a clear refusal elsewhere** (decision 1). The photo becomes a JPEG at quality 90, or a PNG when it has transparency, since JPEG drops that. It counts as a machine fact, so no UI code asks which system it is on. Its exit code can't be trusted (see Tests run), so the result's header, size and end are checked before it is published. A copied or converted photo keeps its details, which can include where it was taken.

## Assets panel

**Smallest first version:** a list with a picture of each asset, its file name and a badge with the number of clips using it. Pictures are thumbnails, sounds their waveform, fonts "Ag" in their own letters. No badge means unused; the tooltip says so in words. It has a search field, an Import button, and an empty state with the same Import Files… button. Enter, double-click or a drag puts an asset on the Timeline by the rules above. Remove Asset is offered only while nothing uses it.

**Second version:** sort by name, kind or newest; show unused only; select an asset's clips; Replace File…; play a sound, which needs the sound group.

Search is in the first version because the kit has the field. The panel plugs into the panel registry, on the left behind Live Checks, so no saved layout changes.

One function in `packages/project/src/asset-uses.ts` tells which clips use an asset. The panel, `find` and `removeAsset` all ask it.

Thumbnails are made small once per file identity, and only for rows on screen, so a folder of phone photos isn't decoded again at full size.

## Starter fonts

Six files of about 1.5 MB together (decision 3):

| Font | For | File size |
|---|---|---|
| Inter Bold | The default. Already in the repo | 420 KB |
| Inter Regular | Plain text | 412 KB |
| Anton | Loud headlines | 171 KB |
| DM Serif Display | Elegant titles | 77 KB |
| Pacifico | Handwriting | 329 KB |
| Space Mono Regular | Code and numbers | 99 KB |

Sizes are from the [Google Fonts repository](https://github.com/google/fonts). Fonts that exist there only as variable fonts, such as Playfair Display and Caveat, are left out: Kinetic can't set their weight yet (#221). None of the six covers Chinese, Japanese, Korean or Arabic.

A font's list in the Inspector shows the project's fonts, then the starter fonts in their own letters. Choosing one copies it in the same Undo step.

**What the [Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/) asks:**
- Bundling with software is allowed, also when sold, if each copy has the copyright notice and the licence. So each font ships with its text, and the text is copied into the project beside the font: a shared project is a copy too.
- The fonts may not be sold by themselves, and stay under this licence.
- A changed font may not use a reserved name. Kinetic ships the files unchanged; [subsetting counts as a change](https://openfontlicense.org/ofl-faq/).
- Videos made with a font are not bound by it.

`THIRD_PARTY_NOTICES.md` and the package check list every font.

## Missing files

**One new operation, `setAssetPath { asset, path }`.** It changes where an asset's file is, and nothing else, so every clip follows. Its undo puts the old path back, also a hand-written one that today's rule refuses, the way `restoreAsset` does.

**Find File…** is the action on Live Checks' missing-file row and in the Assets panel:
1. Pick the file. It must be the same kind of thing: a picture for a picture.
2. Outside the project, it is imported. Inside, only the path changes.
3. Kinetic looks for the other missing files at the same places relative to the one you picked, by name and kind. It looks nowhere else.
4. All found files are one Undo step, and a message gives the count: "4 files found".

The project keeps no fingerprint of a missing file, so a different file of the same name and kind would be accepted. That is why the message appears and Undo takes everything back.

**Replace File…** is the same operation on a file that isn't missing. The clips keep their size, trim and effects.

## What agents get

- **`kinetic import <dir> <file>…`** and an MCP tool **`import`**: `files`, or `starter_fonts` by name. The answer lists each asset with its id, path and kind, and width, height and transparency or seconds. It says which were already there and which were refused, each with a code and what would work. If nothing came in, the whole call is a refusal.
- **Access:** Agent Edits, and also Files Outside the Project when any file is outside. As with exports, nobody looks at an outside path before the yes, and the question shows the full path. When this arrives, an existing Allowed goes back to Ask First once, and the app explains why (decision 2).
- With drafts on, the files are copied and the edit is staged like any other.
- **`edit`** gets `setAssetPath`. An agent relinks by importing, then setting the path.
- **`find`** in v0.80.0 counts the clips that use each asset and lists up to five of their IDs. A count of zero identifies unused assets. Reporting picture dimensions and sound duration here remains part of #436.
- Placing needs nothing new: `addTrack` and `addClip` in one call. `learn` gains one worked example, from a file to a clip.
- An agent's import runs in its own process, so it isn't in the app's job list. It reports progress and can be cancelled.

## Tests run

On an Apple silicon Mac with macOS 27.2.1 and an internal SSD, in Node 26.15.0 without a window. The load average was 4 to 5, because other work was running. All files were generated for the test. Each number is a range of three runs unless noted.

**HEIC with `sips`:**

| Test | Result |
|---|---|
| 12 MP (4032 × 3024) to JPEG | 0.10 to 0.12 s |
| 48 MP (8064 × 6048) to JPEG | 0.21 s, full size kept |
| 12 MP to PNG, one run | 0.60 s |
| 20 photos one after another, one run | 2.0 s |
| Memory of the `sips` process | 25 MB for 12 MP, 57 MB for 48 MP. System helpers it may use aren't counted |
| Transparency | Kept as PNG, lost as JPEG |
| A phone's rotation mark | Kept |
| A file that isn't HEIC | Exit code 13 |
| **A HEIC cut off halfway** | **Exit code 0 and a useless 192-byte JPEG** |
| **A missing file** | **Exit code 0** |

**Copying in plain Node:**

| Way | 0.5 GB | 4.3 GB | Peak memory |
|---|---|---|---|
| Stream, 1 MB pieces | 0.23 to 0.35 s | 1.0 to 1.9 s (six runs) | 18 MB |
| Stream and hash | 0.29 to 0.36 s | 2.1 to 2.5 s | 18 MB |
| Node's `copyFile` | 0.20 to 0.43 s | 2.0 to 2.4 s | 16 MB |
| `copyFile`, asking for a clone | 0.18 to 0.31 s | 1.8 to 2.2 s | 16 MB |

So a stream costs nothing over `copyFile`, which gives neither progress nor cancel, and asking for a clone brought no gain here. The source was probably in the system's file cache, so a first read will be slower. On this disk the job list will rarely show; it is for USB and network drives.

**Reading:** `mediabunny` 1.66.5, already installed, gave the length and codec of a 10-minute WAV and M4A in 2 and 4 ms in plain Node, and refused AIFF, CAF and HEIC. Reading 40 JPEGs (156 MB), as each project load does, took 26 to 72 ms.

## Required before import is called complete

The owner set these requirements on 2026-12-21. The following status was checked on 2026-12-26.

- **Large pictures.** The [measurements](#memory-with-large-photos) cover import, idle editing, Preview and both kinds of export for 10, 20 and 40 photos of 12 MP. At 48 MP the in-app export still needs a measurement for 10 and 20 photos, and all phases need one for 40. Estimates leave these cases open. The [M4 checklist](2026-12-16-m4-scope.md#what-needs-a-person) separates the decision on memory use from approval for larger tests.
- **Photos from a real iPhone,** with their HDR layer and wide color. **Open:** it needs a person with such photos ([the list for M4](2026-12-16-m4-scope.md#what-needs-a-person)).
- **Windows and Linux:** import run there, and the HEIC explanation seen there. **Met by the window tests:** on every pull request that changes the app they run it on Windows and Linux, bring files in with the menu and by dropping them, and read the explanation for a dropped HEIC photo from the window. Not covered: the system's own file dialog and a drag from its file manager, as the tests stand in for both. They are on [the list for M4](2026-12-16-m4-scope.md#what-needs-a-person).

### Memory with large photos

The table shows peak physical footprint in MiB for the whole app, then for `kinetic export` with the app closed. Each column uses the median of the completed runs for that phase. Both exports draw one second per photo. On one Mac with 24 GB, `npm run measure:import-memory` generated grainy JPEGs of 2.6 MiB each at 12 MP and 10.4 MiB each at 48 MP.

| Photos | Import | Idle editing | Preview | Export from the app | Export, app closed | Runs |
|---|---|---|---|---|---|---|
| 10 of 12 MP | 1,174 | 1,235 | 1,481 | 2,214 | 1,292 | 3 |
| 20 of 12 MP | 1,753 | 1,837 | 2,214 | 3,384 | 2,000 | 3 |
| 40 of 12 MP | 2,897 | 3,064 | 3,397 | 5,535 | 3,144 | 1, and 1 stopped in the export from the app |
| 5 of 48 MP | 1,778 | 1,782 | 1,911 | 3,205 | 1,858 | 3 |
| 10 of 48 MP | 2,867 | 3,152 | 3,225 | stopped; estimate: 5,450 | not reached | 1 |
| 20 of 48 MP, older code | 5,126 | 5,956 | 5,421 | not run; estimate: 10,000 | 5,601 | 1 |

All columns are from the same runs, on 2026-12-24 at `41d3aff1`, which has the Preview's memory fix ([#788](https://github.com/cascadingdynamo/kinetic/pull/788)). Only the last row is from before that fix: a run of the same day whose commit wasn't recorded (`main` was at `67400a03` then). Other runs from before the fix had come within 8% of the numbers here: 10, 20 and 40 of 12 MP on 2026-12-22, and 10 of 48 MP on 2026-12-24, where three exports with the app closed took 3,102.

- **An export from the app needs about 1.8 times what editing needs** in the sizes measured, and 1.5 to 1.7 times what the Preview needs. It draws in a process of its own, which holds every photo a second time ([export design](2026-12-21-m4-export-design.md)): 750 MB for 10 photos of 12 MP and 1,580 MB for 5 of 48 MP. That memory is given back once the file is saved.
- **Two runs stopped during export from the app.** The first run with 40 photos of 12 MP completed. The second stopped at 6.1 GB, and the first with 10 photos of 48 MP stopped at 6.2 GB. The test job's 6 GB (6,144 MiB) limit counts resident memory across all its processes, including the test and shared pages counted more than once. The table measures the app's physical footprint with shared pages counted once. Neither stopped run gave an in-app export peak.
- **The estimates** for an export from the app with photos of 48 MP add up what the open app holds after the Preview and the most that the export's own process took with the app closed: 2,787 + 2,659 MB for 10 photos, 5,195 + 4,817 for 20 (all but the first from before the fix). For the sizes in the table this gives from 8% less to 2% more than was measured; for 2 photos of 12 MP it gives 15 to 19% less. Going on from 5 photos with four times what one of 12 MP adds comes within 2% of both. Going on from 10 and 20, 40 photos of 48 MP would need about 19 GB, and 9.5 to 11.5 GB without an export from the app. That export with 20 of them, and anything with 40, wasn't run: the owner is asked first.
- **What was needed at once for editing is in** ([#764](https://github.com/cascadingdynamo/kinetic/pull/764)): before it, each edit decoded every picture again.
- **Memory grows with each photo,** as every picture is decoded at its full size and stays decoded: by 57 to 64 MB for 12 MP and 218 to 280 MB for 48 MP. In an export from the app it is about 110 MB for 12 MP, and by the estimates about 450 MB for 48 MP.
- **Open, for the owner: whether less memory in an export from the app can wait for M6.** By the estimates a computer can edit projects whose export takes more than all its memory: with 8 GB from about 16 photos of 48 MP or 64 of 12 MP on, with 16 GB from about 34 of 48 MP on. Editing those would take about 5 GB and about 10 GB. The system and other programs need room too, so it gets tight earlier. Whether such an export only becomes slow or fails wasn't tried, nor was a computer with 8 or 16 GB. With the app closed, `kinetic export` needs about as much as editing. Decoding at the size that is needed touches exact rendering.

## Not tested

- HEIC from a real iPhone (required, see above). Only generated files were used.
- `libheif-js`, and slow, network or nearly full drives.
- Which picture formats really open in the app's worker. The table follows the [HTML standard](https://html.spec.whatwg.org/multipage/imagebitmap-and-animations.html) and [MDN](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Formats/Image_types).
- Dragging, focus and screen readers: this design was made without opening a window. The mockup wasn't rendered either.
- Whether the design works for a new person. After task 2, repeat the first-time test with someone who hasn't seen it.

## Tasks

Each is one PR. Test-first, and disk failures are tested from the first commit of any file work: a full disk halfway, a drive that vanishes, a file in use, a source that changes, a failed clean-up.

**Task 1: Add Text.** The landing function, `T`, the + button, the empty state's Add Text, and the palette and menu entries. Inter Bold and its licence ship as a resource and are copied with the existing staged write. Undo takes all of it back.
**Risk:** High. It writes a file and an edit together, and is the first thing a new person does.

**Task 2: the whole Add menu.** Caption, Rectangle, Gradient, project components, both kinds of track, the filter, right-click, double-click and the keyboard ways. Includes the check from #438: place a component, then change its values as a person would, and look whether the intended result still shows.
**Risk:** Medium. Many ways in, but one landing function and existing operations.

**Task 3: the import engine.** Reading headers, names, same-file check, copying, clean-up and the job list, with no UI.
**Risk:** High. It writes and removes files in the user's project.

**Task 4: import in the app.** Import Files…, dropping, progress, messages, clips on the Timeline, and the memory measurements [required](#required-before-import-is-called-complete) above, reported separately for import, idle editing, Preview and export.
**Risk:** High. It changes what a drop does and brings large files into the renderer.

**Task 5: HEIC on a Mac,** the clear explanation on Windows and Linux, and the check with real iPhone photos.
**Risk:** Medium. An outside program whose exit code can't be trusted, behind one check.

**Task 6: `kinetic import` and the MCP tool,** with the settings text, `find`, `learn`, the guides and an eval task. An existing Allowed for Files Outside the Project goes back to Ask First once; Blocked stays. The app explains that the permission now also covers reading, and why it asks again.
**Risk:** High. An agent reads files outside the project; permission is the point.

**Task 7: Assets panel, first version.**
**Risk:** Medium. A new panel over existing data, with thumbnails to keep cheap.

**Task 8: `setAssetPath`, Find File… and Replace File….**
**Risk:** High. A new public operation that must follow Undo, conflicts and drafts.

**Task 9: the other starter fonts,** each with its licence and notices, and choosing them in the Inspector.
**Risk:** Low. Task 1's way of copying, with more files.

**Task 10: Assets panel, second version.**
**Risk:** Low. Views over data the panel already has, and the sound group's player.

**Order.** Tasks 1 and 3 go first, in parallel (owner, 2026-12-21). Then:

| Task | Needs |
|---|---|
| 2 | 1 |
| 4 | 2 and 3 |
| 5, 6 | 3; side by side |
| 7 | 4 |
| 8 | 3; its buttons in the panel need 7 |
| 9 | 1 |
| 10 | 7 and 8 |

**The sound group:** only playing a sound in task 10 needs it. Tasks 3 and 4 need its list of readable sounds; if that isn't settled, they start with WAV, MP3 and M4A.

## Decisions (owner, 2026-12-21)

The design is approved, with all three recommended choices. The options stay here for the record.

1. **iPhone photos (HEIC) on Windows and Linux.**
   (a) A Mac converts them; the others say why not. (b) Ship a converter for all three: about 9 MB, LGPL duties, and an open question about HEVC patents. (c) Refuse them everywhere.
   **Decided: (a).** Native conversion on macOS, and a clear explanation where it isn't supported. (b) can be added later behind the same step.
2. **Files Outside the Project, for someone who already set it to Allowed.** Today it only covers saving. With import it also covers reading, so an old yes would grant more than was asked.
   (a) Let the old yes cover both, and say so in the release notes. (b) One setting for both, but an old Allowed goes back to Ask First once. Blocked stays. (c) A separate setting for reading.
   **Decided: (b).** It happens once, when reading outside the project is introduced. The app must clearly explain what the permission now covers and why it asks for consent again (task 6).
3. **Which starter fonts.**
   (a) Inter only. (b) The six above. (c) A larger set.
   **Decided: (b),** with the notices their licences require for redistribution (tasks 1 and 9).

**Also decided:**
- Add Text (task 1) and the import engine (task 3) are built in parallel.
- Import isn't complete before the measurements and checks in [Required before import is called complete](#required-before-import-is-called-complete).
