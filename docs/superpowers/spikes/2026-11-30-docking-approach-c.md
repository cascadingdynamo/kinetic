# Spike: docking approach C (Dockview for layout, our own drag) (2026-11-30)

Throwaway code: `~/Desktop/Claude/video-app-mockups/dock-spike/index.html` (outside the repo; opens in a browser, uses the prototype's bundled Dockview 8.11.0). Driven by an Electron 45 script with real mouse input (`webContents.sendInputEvent`) at 1400×900, 1280×800 and 2259×1271.

## Approach C, as agreed with the owner
Dockview does layout only: splits, tabs, resizing, maximise, `toJSON`/`fromJSON`. Its drag and drop is off (`disableDnd: true`). Every panel drag is ours: pointer events from our own tab component (`createTabComponent`), our own ghost, drop preview, snap-back and Esc. A drop calls only public API: `panel.api.moveTo`, `api.addGroup`, `group.api.setSize`. The "Move to…" tab menu calls the same function as a drop.

## Why not A (Dockview's drag, restyled)
A read of Dockview 8.11 found:
- Foreign drags never showed Dockview overlays in the prototype: `onUnhandledDragOver` is refused unless accepted.
- The owner's complaint came from native browser drag feedback, the `themeAbyssSpaced` sliding overlay, 4px line previews on small panels, and a faint overlay colour.
- Under A, snap-back and Esc in pointer mode would need private internals (a synthetic `pointercancel`).
- Dockview reworks its drag internals almost weekly (8.8 → 8.11 in about five weeks).
- Keyboard docking is a paid module.

## Results (16 automated checks, all pass at all three sizes)
- **Split halves, window edges and add-as-tab all land within 0px of the preview.**
- **Release outside a zone:** nothing changes and the ghost snaps back.
- **Esc:** cancels, and nothing changes.
- **Text selection and a timeline clip drag inside panels:** no drop zone ever appears and nothing changes. With `disableDnd`, Dockview has no drag handlers at all, so rule 1 holds by construction.
- **Dropping a lone panel onto its own group:** no highlight, so no drop is offered.
- **Layout:** saved on `onDidLayoutChange` and restored after a reload, with a validation step before `fromJSON` and a fallback to the default layout.
- **Non-drag "Move to → whole left side":** works through the same `perform` function.
- **No console errors.**

## Findings
1. **The preview must be predicted, not computed from current geometry.**
   - The problem: when the dragged panel is alone in its group, removing it reflows the rest of the layout. A "half of the target as it is now" preview was 428px off.
   - The fix is a **shadow layout**: a hidden second Dockview instance of the same size. For each new target, it `fromJSON`s a snapshot taken at drag start, replays the same move and measures the result. Results are cached per target, and the preview then matches exactly.
   - Open UX question for the owner: the exact preview can cover the dragged panel's own current spot, because that spot is about to disappear. The alternative is "lift": the layout closes the gap as soon as a lone panel is picked up, and a cancel restores the snapshot.
2. **Window-edge zones stole top-row tab strips.** The 28px top edge overlapped every top-row header. Tab strips now take priority over window edges. As a result, "whole top side" is reached by the menu, not by dragging (bottom, left and right edges still drag).
3. **Window edges use a fixed 25% size,** set after the move with `group.api.setSize`, so the preview and the result agree.
4. **Testing trap: frames don't run in automation windows.** On this machine (KWin, 4K at 1.7 scale), a shown Electron window driven by a script produced **zero** animation frames, even with the occlusion and backgrounding switches. Pointer moves are frame-aligned, so they never arrived and every drag looked broken. A hidden window behaves the same. `webPreferences.offscreen: true` fixes it (about 60 fps). The M2 end-to-end tests (Playwright on Electron) must account for this.
5. **Group ids survive `toJSON`/`fromJSON`,** so the shadow layout can address the real layout's groups by id.

## Not tested yet
- Touch and Deck trackpad by hand, and 4K feel. The owner tries it next.
- Popout windows and floating groups (not wanted for M2).
- Tab overflow with many tabs, and very small groups.
- Shadow-layout cost with many panels (one `fromJSON` per new target, cached).
