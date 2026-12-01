# Drag overlay: fresh critique (2026-12-01)

Written by a fresh reviewer (design-critique + interaction-design skills) from 23 real mid-drag screenshots at 1280x800, in this folder. The owner agreed to redesign along Option A, prototype first. Screenshot names below refer to the PNGs here.


Branch `video-formats`, 1280x800, default "Edit" layout (Problems | Preview | Inspector over a full-width Timeline). All screenshots are in this folder and come from real pointer input in the off-screen app. `log.txt` lists, for each one, the pointer position, the lit choice and the overlay's text. The harness's `mode: "hidden"` received no input on this machine, so I used the default off-screen mode, as the harness comment says to.

User goal: "put this panel *there*, as a tab or as a new column/row, at the width I want", done by feel and without reading.

Bottom line: the model underneath is sound. Previews are measured, every drop has a home spot and a cancel, and only the hovered panel gets controls. What fails is the picture. One drag draws three different layouts on top of each other. The result is shown as a coloured rectangle that is the same for every kind of drop. Width ("span") is chosen by distance from a panel's centre, which is not a place you can see. The words exist because the picture cannot tell the outcome alone. Fix the picture and the labels can go.

---

## 1. Screenshot by screenshot: what a first-time user sees and thinks

| # | State | What they see | What they think | Where the visual fails |
|---|---|---|---|---|
| 00 | Resting | Clean layout. A "Compact layout fits" toast sits at bottom right. | n/a | (The toast is a problem later: it stays on top of the drag.) |
| 01 | Just lifted Inspector, pointer over Preview, before the compass | The app goes almost black (85% scrim). White outlines labelled "Problems / Preview / Timeline" appear, but they do not line up with the dimmed panels under them: the Preview outline spans x 340-1276 while the real Preview sits at 257-973, and Inspector's column has gone. | "Where did Inspector go? Why is Preview suddenly huge? Which outline is which panel?" | Two geometries at once: the real one, dimmed, and the "lifted" one, outlined. The panels can only be identified by their text labels because the scrim has erased their content. If they let go here, the drag cancels silently, and nothing showed that it would. |
| 02 | About 110 ms later: compass on Preview, centre lit (stack) | Seven icon buttons, an orange filled box over the right half with "Inspector · Stack with Preview", and a ghost reading "Release to move it here · toward an edge for wider options". The Problems outline has jumped from about 330 to 637 px wide. | "Stack... so why is the orange box only half the screen, and on the right? Why did Problems double?" | This is the third geometry in about a second. A tab drop is drawn as a plain filled box, the same visual as a new column. Nothing looks like a tab. The label is the only thing that says "tab". |
| 02b | Dropped (stack) | Preview and Inspector are tabs in one group that now covers the right half. Problems has grown from 256 to 640 px. | "I only wanted a tab. Why did my left panel get two and a half times wider?" | A side effect on an unrelated panel. The preview did show it, honestly, but the eye was on the orange box and the labels. |
| 03 | Lower middle of Preview, row below lit | Orange box under Preview: "Inspector · New row below". The compass buttons are scattered across both the old and the new Preview area. | Readable, but only through the label. The ↓ button sits in the middle of the orange box, not on the edge it stands for. | The icons sit in "rings" around the centre of the old box, while the result is drawn in the new geometry. Two coordinate systems are on screen. |
| 04 | 30 px lower, still "row below" | Same as 03. The ghost card now covers the dashed "span" button. | "The hint says go toward the edge for wider. I'm at the edge. Nothing changed." | The span zone is an invisible band (the outer 14% of the box). The ghost hides the one icon that marks it. |
| 04b | 60 px lower: span lit | The box jumps to full width: "Full-width row below". | "Oh, a few pixels made it full width." This is the owner's "exact pixel coordinates the app wants" moment. | The width choice depends on distance from the centre of one panel, a ring the user cannot see. Nothing on screen grows or stretches toward the width you are aiming at. |
| 04c | Dropped | Inspector is a full-width row between the top row and Timeline. Problems widened from 256 to 337 px and Preview grew. | It worked, but other panels moved. | Same side-effect problem as 02b. |
| 05 | Right middle of Preview: new column right | Orange box at x 813-1276 (Inspector's original column started at 973). | "That's roughly where it was, just bigger?" | A near-duplicate of the home spot that resizes things. The user cannot tell "put it back" from "put it back but wider". |
| 06 | Right edge of Preview | Exactly the same as 05. The ghost hint still says "toward an edge for wider options" and is clipped by the window edge. | "There's no wider option here? The hint lied." | The span choice was removed as a duplicate without any visual sign. The hint text is generic, so it promises something that isn't there. |
| 07 | Inspector over its own spot (home) | Dashed outline, "Inspector stays here · release to keep", and the ghost hint is cut off at the window edge. | Clear, thanks to the dashed box. The words aren't needed: the dashed box over the original place already says "nothing changes". | It works. Only the copy is redundant. |
| 08 | Moving off home, outlines animating | The Preview outline slides right to fill Inspector's space while the pointer travels. | "Everything is moving under me." | The "lifted" layout is drawn the moment you leave home. This is the content jump the owner dislikes, and it happens before the user has aimed at anything. |
| 08b | Compass on Preview's right side | Same as 05. | n/a | n/a |
| 09 | Dragging Timeline over Preview | The whole layout re-flows: Problems, Preview and Inspector outlines all stretch to full height because Timeline was lifted, and the result box sits where Timeline's old row was. | "Why is everything full height now? Is the Timeline gone?" | The worst case of the lifted layout. Moving the largest panel rewrites the whole map before you aim. |
| 10 | (Setup) Timeline under Preview only | n/a | Starting point for "make Timeline span 2 or 3 columns". | n/a |
| 11 / 11b | Timeline over Inspector's bottom edge / lower middle | The result box is "Timeline · Full-width row below". The lit span button is hidden under the toast at the bottom right. The ↓ button sits inside the result box. | "I wanted it under Preview **and** Inspector. I only get 'Inspector alone' or 'everything'." | There is no way to choose 2 of 3 columns, and nothing shows that limit. The toast stays above the overlay and covers a target. The ghost is clipped off-screen. |
| 12 / 12b | Timeline over Problems' bottom edge: full width; dropped | Same full-width result, aimed from the other corner. The drop restores the default. | "Fine, but I had to know to aim at the bottom 14% of some panel." | Full width is reached from a corner of one panel, not from the dock edge where the result will be. |
| 14 | Compact preset, Timeline over the Problems+Inspector tab group, stack lit | The whole left column is orange, "Timeline · Stack with Problems". The top-span button overlaps the label. The ghost covers the → button. | "Will it replace Problems? Join the tabs? Which tab?" (The group also holds Inspector, but the label names only Problems.) | Stacking into an existing tab group looks exactly like "take over this box". The tab strip, where the result actually appears, shows nothing. |
| 15 | 200 px higher, in the top part of the same column | Jumps to "Full-width row above" across the whole window. The compass for the left column stays drawn in the old geometry underneath. | "I moved toward the tab bar to add a tab and got a full-width row??" | The tab bar is the natural tab target (as in every browser and IDE), but here it is the "outer ring", which means span. This is the strongest mismatch with what users expect. |
| 16 / 16b | Problems dragged to Preview's left edge (x 258) / 5 px further left (x 253) | 258: orange "New column left", spanning x 4-444 over the dimmed Preview content. 253: dashed "Problems stays here". | "Five pixels apart, it either does nothing or rebuilds the left side?" | A hair-trigger boundary between home and a near-identical choice that resizes, with nothing in between. |

---

## 2. Top problems, ranked

Severity is on Nielsen's 0-4 scale (4 means it blocks the task).

**P1. Width ("span") is chosen by distance from a panel's centre, and only "this panel" or "the whole parent" exist. Sev 4 (it blocks the owner's goal).**
Principles: natural mapping (Norman), recognition rather than recall (H6), Fitts's law, visibility of system status (H1).
Evidence: 04 to 04b (a few px flips to full width), 06 (the edge offers nothing, and the hint says otherwise), 10/11/12 (2 of 3 columns is impossible), 15 (the top of a panel means "full-width row", not "tab").
The width the user wants is a length along a boundary. The app asks for it as a ring position inside a box. This is the "exact pixel coordinates" complaint, word for word.

**P2. One drag draws three layouts: the real one (dimmed), the "lifted" one (gap closed) and the planned one. Sev 3.**
Principles: a stable spatial frame for direct manipulation, Prägnanz, the owner's "no content jumping" rule.
Evidence: 01 (outlines don't line up with the content), 08 (outlines slide before you aim), 09 (Timeline lift re-flows everything), 02 (Problems doubles between two frames), 03/15 (the compass is drawn in one geometry and the result in another).
The user aims at things they can see, but the targets are measured on a layout they can't see.

**P3. The outcome is a generic orange rectangle, so words have to say what kind of drop it is. Sev 3.**
Principles: Law of Similarity (different results look the same), H1, H8. The owner's warning applies here: the label hides a visual gap.
Evidence: 02 and 14 (stack looks like "take over this box"; no tab appears), 03/05 (row and column differ only by where the box is), 01 (the 85% scrim erases the panels' content, so every outline needs a name), the ghost hint text in every state.
A tab drop should show a tab. A split should show a slot opening between panels.

**P4. Drops resize panels the user didn't touch. Sev 3.**
Principles: least astonishment, the user stays in control (H3), the peak-end rule (the drop is the "end", and it lands as a surprise).
Evidence: 02 to 02b (Problems goes from 256 to 640 px for a tab drop), 04c, 05 (a "column right" that is wider than the original).
The preview is honest, but nobody reads the grey outlines. The rule itself is what surprises people.

**P5. Overlay clutter and collisions. Sev 2.**
Principles: H8, Von Restorff (only the choice should stand out), Fitts.
Evidence: the ghost covers buttons (04, 14). The ghost is clipped at window edges (06, 07, 11, 12). The toast sits above the scrim and covers targets (11). Up to 7 or 8 icon buttons appear per panel, and the ↓ icon sits in the middle of the box it stands for (03, 11). The compass overlaps the result label (14).

**P6. Hair-trigger boundaries and near no-op choices. Sev 2.**
Principles: error prevention (H5), hysteresis in drag targets.
Evidence: 16/16b (5 px separates "nothing" from "rebuild the column"), 05/06 versus 07 ("column right" is almost the home spot).

**P7. Before the compass, the visual says nothing about what release does. Sev 1-2.**
Evidence: 01. In the first ~110 ms, and over seams and gaps, letting go cancels, but the screen looks like it's aiming. This is minor because the snap-back explains it afterwards.

---

## 3. Redesign direction

The rule for both options: **draw the result where it will be, in the layout the user can see, with a shape that *is* the result (a tab looks like a tab, a split looks like a gap opening). Draw nothing else.** Then the labels can be deleted.

### Option A (recommended): "Tabs in the body, splits on the seams, slide along a seam to make it wider"

There are two kinds of target, both drawn on the **current** layout. Nothing lifts, closes or re-flows while you aim.

**1. Panel body or tab bar → tab.** The pointer is anywhere inside a panel and not near a seam.
- Draw: a tab chip with the dragged panel's name slides into the target's real tab strip, at the slot under the pointer if the pointer is over the strip, otherwise at the end. The target body gets a faint accent wash. No icons, no label.
- This also matches what users already expect from the tab bar (browsers, VS Code), which today does the opposite (15).

```
 ┌Preview┬[Inspector]┐   ← new tab chip, accent, slides in (120 ms)
 │░░░░░░░░░░░░░░░░░░░░│   ← faint wash over the body
 │░░░░░ (content) ░░░░│
 └────────────────────┘
```

**2. Seams → new column or row.** Seams are every boundary between panels plus the dock's outer edges.
- On drag start, all seams show as thin 1 px lines (the only "map" drawn).
- Each seam has a hit band about 24 px wide, capped at 25% of a short panel. When the pointer enters it, the seam segment under the pointer becomes a **thick accent insertion bar**. Behind the bar, a slot of the real planned size is drawn as a translucent accent box. The neighbours' outlines show their after-size, but only on the side that gives up space.
- Real content does not move. Only the slot box and the bar animate (120-150 ms ease-out).

```
 ┌Problems┬──Preview──┬Inspector┐
 │        │           │         │
 │        │           │         │
 ├────────┼━━━━━━━━━━━┼─────────┤   ← bar lit on Preview's segment only
 │         Timeline              │
```

**3. Width: slide along the seam.** The segment where you entered the seam is the anchor. Keep sliding along the same line and the bar **stretches** segment by segment across the column ticks. Slide back and it shrinks, like selecting text. The slot box stretches with it.

```
 enter here ──┐             slide right ──────────┐
 ├────────┼━━━━━━━━━━━┼─────────┤   →   ├────────┼━━━━━━━━━━━╋━━━━━━━━━┤
          tick        tick                       (Timeline will span Preview + Inspector)
```

- A span that the tree can't make simply stops at that tick: the bar butts against it with a 2 px bump. A physical limit replaces an error message.
- Reaching the dock edge means full width or full height. The outer edges of the dock are seams too: sliding up the left dock edge from the Timeline segment to the top segment gives a full-height column. Full width is reached at the place it lands (the dock edge), not from a corner of one panel (12).
- This is what makes "Timeline under 2 of 3 columns" possible (P1).

**4. Home.** The dragged panel's own spot keeps a dashed outline over its real, dimmed content. It is never "lifted" and never closes during the drag. Over home, nothing else is lit, and release means nothing happens. No text.
- Seams that touch home are ignored when the drop would recreate the current layout. This removes the 05/06/16 near-no-ops.
- Add a small hysteresis: about 8 px before leaving home or switching seams.

**5. Ghost.** Just the panel's tab chip, offset from the pointer and clamped inside the window. No hint line. When the pointer is over nothing valid, the ghost goes 50% transparent. That is the "release = cancel" cue for P7.

**6. Scrim.** Light, about 30-40%, so panels stay recognisable by their own content and need no name labels. Hide any toast while dragging.

**7. Drop.** Keep today's slide-into-place animation. Unrelated panels keep their sizes: the space a lifted panel leaves goes to the neighbour that touched it, and a tab drop never resizes anything (P4). If that rule can't hold, show the after-outlines of the resized panels, but the rule is the real fix.

What this removes: the compass icons, the rings, the 110 ms delay (targets are live from the first pixel), the lifted layout, every overlay label and the ghost hint.

What it reuses: `previewChoice` and its measured plan (the slot box *is* `plan.moved`), `dedupeChoices` (drives the "ignore no-op seams" rule), the home rule, Esc/blur/pointercancel cancel, snap-back, the slide on drop, the right-click menu with the same choices. `regions.ts` changes from rings to seam segments. The tree only needs a "span over segments i..j of this line" choice, which generalises today's panel/span `scope`.

### Option B (smaller step): keep the compass, fix the picture

If replacing the targets is too big a step now:

1. Aim on the **current** layout only: drop the lifted view (fixes 01, 08, 09).
2. Draw the stack result as a tab chip in the target's tab strip, not a box. Draw the split result as the slot box plus a thick bar on the edge it opens from.
3. Replace the four outer "span" icons with **rails**: thin bars along the full length of the line they would span (for example a bar across the whole dock bottom), drawn when you're in the outer band. Then the width is visible before you commit.
4. Delete the labels and the ghost hint. Lighten the scrim. Clamp the ghost. Hide toasts.
5. Make the tab bar a stack target.

Option B fixes P2, P3 and P5, softens P1 (span becomes visible but stays limited to "this panel or whole parent"), and leaves P4 and P6 for later.

**Recommendation: Option A.** It is the only option that answers the owner's two specific asks: choosing a span by feel (and spans other than "1" or "all"), and no content jumping. It also draws less than today: lines, one bar, one slot, one tab chip. Build it behind the same `layout` API so the menus and tests carry over. As in the spike, check it with the owner on a quick prototype of 3 or 4 drags before the full build.

---

## 4. What to keep

- **Measured previews from the same function that applies the drop.** The planned box always matched the landing in every drop I made (02b, 04c, 12b). Keep this; Option A's slot is that plan.
- **The home spot as a dashed box.** It's the clearest state in the whole flow (07, 16b). Remove only its words.
- **Only the hovered panel gets controls.** This contextual focus is right. Option A narrows it further to a single seam or tab strip.
- **Cancel everywhere** (Esc, blur, release on nothing) with the ghost flying back.
- **The slide-into-place animation on drop** and the right-click menu equivalents.
- **No-op and duplicate filtering** (`dedupeChoices`). Apply it to seams so near-no-ops never light.
- **Nothing real moves until drop.** Today's lifted-layout outlines break the spirit of this rule. Option A keeps it literally.
