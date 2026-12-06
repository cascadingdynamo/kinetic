/**
 * The lines the own-window guard (scripts/test/no-main-document.test.ts, rules in
 * scripts/test/main-document-scan.ts, ADR 0016) still allows: each listed by its file and the
 * code on its line (trimmed, comments left out), with the reason. A line found twice is listed
 * twice. The guard fails on a hit that is not listed and on a listed line the file no longer has,
 * so the list only shrinks.
 *
 * Instead of an entry: ask the element's own window with `hostWindow(el)` / `hostDocument(el)`,
 * or `useHostWindow()` in a component (apps/desktop/src/ui/look/kit/host-window.ts).
 */
/** One allowed line: the shape of main-document-scan.ts's MainDocumentOptOut. */
type MainDocumentOptOut = { file: string; line: string; reason: string };

const UI = "apps/desktop/src/ui";

const DOCK =
  "the layout module's dock (its focus moves, drags, modal checks and sizes) acts in the main " +
  "window, where Dockview draws; a popped-out panel leaves the dock, and plan Task 8 moves " +
  "what still applies to it.";
const DOCKVIEW =
  "Dockview draws only in the main window (ADR 0016: a pop-out moves a panel's content, never " +
  "Dockview's strips or sashes), so its elements, styles and frames are the main window's.";
const SHOWCASE = "the kit showcase is a dev page of the main window only.";
const APP_WIDE =
  "app-wide: the design tokens on <html> (copied to every window) and the reduced-motion " +
  "preference read the same in every window.";
const START_SCREEN =
  "the New Project dialog is the main window's (its start screen); dialogs in the window that " +
  "asked come with plan Task 5.";
const PALETTE =
  "the palette is the main window's until plan Task 11 (the palette in every window).";
const PREVIEW =
  "the Preview panel in another window (its full screen, pixels and focus) is plan Task 10 " +
  "(every panel works in a pop-out).";
const PLAYBACK =
  "the playback loop runs on the main window's frames until plan Task 10 moves the clock onto " +
  "a window that is drawing (ADR 0016, answer 5).";
const SETTINGS = "Settings moves into its own window in plan Task 6; its dialog goes then.";
const SHELL =
  "the main window's own shell (the dock's compact hint and preset field, the file drop over " +
  "it, its status bar): drawn only in the main window.";
const TOASTS = "toasts are raised in the window that is current from plan Task 5 on.";
const MAIN_TIMERS =
  "a timer, not a window fact: main-realm timers keep time in every window " +
  "(backgroundThrottling off, ADR 0016).";

export const MAIN_DOCUMENT_OPT_OUTS: MainDocumentOptOut[] = [
  {
    file: `${UI}/layout/api.ts`,
    line: 'const v = Number.parseFloat(getComputedStyle(d.el).getPropertyValue("--k-dock-edge-hit"));',
    reason: DOCK,
  },
  {
    file: `${UI}/layout/api.ts`,
    line: 'const modal = () => document.querySelector("dialog:modal");',
    reason: DOCK,
  },
  {
    file: `${UI}/layout/api.ts`,
    line: "let from: Element | null = modal() ? null : document.activeElement;",
    reason: DOCK,
  },
  {
    file: `${UI}/layout/api.ts`,
    line: "if (!document.hasFocus() || isTextEntry(from)) return;",
    reason: DOCK,
  },
  {
    file: `${UI}/layout/api.ts`,
    line: "if (from === null && !modal()) from = document.activeElement;",
    reason: DOCK,
  },
  { file: `${UI}/layout/api.ts`, line: "const now = document.activeElement;", reason: DOCK },
  { file: `${UI}/layout/api.ts`, line: "now !== document.body &&", reason: DOCK },
  {
    file: `${UI}/layout/api.ts`,
    line: "if (tries > 0) requestAnimationFrame(() => attempt(tries - 1));",
    reason: DOCK,
  },
  { file: `${UI}/layout/api.ts`, line: "return document.activeElement === target;", reason: DOCK },
  {
    file: `${UI}/layout/api.ts`,
    line: 'const m = document.querySelector("dialog:modal");',
    reason: DOCK,
  },
  { file: `${UI}/layout/api.ts`, line: "const a = document.activeElement;", reason: DOCK },
  { file: `${UI}/layout/api.ts`, line: 'document.body.classList.add("k-dragging");', reason: DOCK },
  {
    file: `${UI}/layout/api.ts`,
    line: 'document.body.toggleAttribute("data-dragging", true);',
    reason: DOCK,
  },
  {
    file: `${UI}/layout/api.ts`,
    line: "viewport: { w: innerWidth, h: innerHeight },",
    reason: DOCK,
  },
  {
    file: `${UI}/layout/api.ts`,
    line: 'document.body.classList.remove("k-dragging");',
    reason: DOCK,
  },
  {
    file: `${UI}/layout/api.ts`,
    line: 'document.body.toggleAttribute("data-dragging", false);',
    reason: DOCK,
  },
  {
    file: `${UI}/layout/api.ts`,
    line: "viewport: { w: innerWidth, h: innerHeight },",
    reason: DOCK,
  },
  {
    file: `${UI}/layout/api.ts`,
    line: "if (retry) requestAnimationFrame(() => focusTab(el, panelId, false));",
    reason: DOCK,
  },
  {
    file: `${UI}/layout/api.ts`,
    line: 'const host = document.createElement("div");',
    reason: DOCK,
  },
  { file: `${UI}/layout/api.ts`, line: "document.body.append(host);", reason: DOCK },
  {
    file: `${UI}/layout/api.ts`,
    line: 'if (document.querySelector("dialog:modal") && tries > 0) {',
    reason: DOCK,
  },
  {
    file: `${UI}/layout/api.ts`,
    line: "requestAnimationFrame(() => go(tries - 1));",
    reason: DOCK,
  },
  { file: `${UI}/layout/api.ts`, line: "const focused = document.activeElement", reason: DOCK },
  {
    file: `${UI}/layout/api.ts`,
    line: 'if (document.querySelector("dialog:modal")) {',
    reason: DOCK,
  },
  {
    file: `${UI}/layout/api.ts`,
    line: "if (tries > 0) requestAnimationFrame(() => go(tries - 1));",
    reason: DOCK,
  },
  { file: `${UI}/layout/api.ts`, line: "const a = document.activeElement;", reason: DOCK },
  {
    file: `${UI}/layout/dockview-adapter.ts`,
    line: 'const v = Number.parseFloat(getComputedStyle(el).getPropertyValue("--k-dock-gap"));',
    reason: DOCKVIEW,
  },
  {
    file: `${UI}/layout/dockview-adapter.ts`,
    line: "const s = getComputedStyle(el);",
    reason: DOCKVIEW,
  },
  {
    file: `${UI}/layout/dockview-adapter.ts`,
    line: 'readonly element = document.createElement("div");',
    reason: DOCKVIEW,
  },
  {
    file: `${UI}/layout/dockview-adapter.ts`,
    line: 'const element = document.createElement("div");',
    reason: DOCKVIEW,
  },
  {
    file: `${UI}/layout/dockview-adapter.ts`,
    line: "requestAnimationFrame(() => {",
    reason: DOCKVIEW,
  },
  {
    file: `${UI}/layout/dockview-adapter.ts`,
    line: "const a = document.activeElement;",
    reason: DOCKVIEW,
  },
  {
    file: `${UI}/layout/dockview-adapter.ts`,
    line: "if ((!a || a === document.body) && g.activePanel)",
    reason: DOCKVIEW,
  },
  {
    file: `${UI}/layout/dockview-adapter.ts`,
    line: "else if (retry) requestAnimationFrame(() => this.focusShownTab(panelId, false));",
    reason: DOCKVIEW,
  },
  {
    file: `${UI}/layout/dockview-adapter.ts`,
    line: ": rect.x + (Number.parseFloat(getComputedStyle(head).paddingLeft) || 0);",
    reason: DOCKVIEW,
  },
  {
    file: `${UI}/layout/dockview-adapter.ts`,
    line: "requestAnimationFrame(() =>",
    reason: DOCKVIEW,
  },
  {
    file: `${UI}/layout/dockview-adapter.ts`,
    line: "requestAnimationFrame(() => {",
    reason: DOCKVIEW,
  },
  {
    file: `${UI}/look/KitShowcase.tsx`,
    line: 'getComputedStyle(document.documentElement).getPropertyValue("--k-space-1"),',
    reason: SHOWCASE,
  },
  {
    file: `${UI}/look/motion.ts`,
    line: "const value = getComputedStyle(document.documentElement).getPropertyValue(token);",
    reason: APP_WIDE,
  },
  {
    file: `${UI}/look/motion.ts`,
    line: 'return matchMedia("(prefers-reduced-motion: reduce)").matches;',
    reason: APP_WIDE,
  },
  {
    file: `${UI}/new-project/NewProjectDialog.tsx`,
    line: 'document.querySelector<HTMLElement>("[data-np-create]")?.focus();',
    reason: START_SCREEN,
  },
  {
    file: `${UI}/palette/Palette.tsx`,
    line: 'const input = document.querySelector<HTMLInputElement>("[data-palette] input");',
    reason: PALETTE,
  },
  {
    file: `${UI}/panels/preview/PreviewPanel.tsx`,
    line: "{createPortal(body, document.body)}",
    reason: PREVIEW,
  },
  {
    file: `${UI}/panels/preview/PreviewPanel.tsx`,
    line: "const dpr = window.devicePixelRatio || 1;",
    reason: PREVIEW,
  },
  {
    file: `${UI}/panels/preview/Transport.tsx`,
    line: "if (el?.contains(document.activeElement)) queueMicrotask(() => giveFocusBack(null));",
    reason: PREVIEW,
  },
  {
    file: `${UI}/panels/preview/Transport.tsx`,
    line: "const dpr = window.devicePixelRatio || 1;",
    reason: PREVIEW,
  },
  {
    file: `${UI}/panels/preview/commands.ts`,
    line: 'when: () => getPreviewUi().full && document.querySelector("dialog[open]") === null,',
    reason: PREVIEW,
  },
  {
    file: `${UI}/panels/preview/playback.ts`,
    line: "cancelAnimationFrame(raf);",
    reason: PLAYBACK,
  },
  {
    file: `${UI}/panels/preview/playback.ts`,
    line: "if (p.playing && raf === 0) raf = requestAnimationFrame(tick);",
    reason: PLAYBACK,
  },
  {
    file: `${UI}/panels/preview/playback.ts`,
    line: "cancelAnimationFrame(raf);",
    reason: PLAYBACK,
  },
  {
    file: `${UI}/panels/preview/playback.ts`,
    line: "raf = requestAnimationFrame(tick);",
    reason: PLAYBACK,
  },
  {
    file: `${UI}/settings/SettingRow.tsx`,
    line: "const at = document.activeElement;",
    reason: SETTINGS,
  },
  {
    file: `${UI}/shell/Dock.tsx`,
    line: "if (asked || useStore.getState().project === null || window.innerWidth >= COMPACT_BELOW) return;",
    reason: SHELL,
  },
  {
    file: `${UI}/shell/Dock.tsx`,
    line: 'window.removeEventListener("resize", check);',
    reason: SHELL,
  },
  {
    file: `${UI}/shell/Dock.tsx`,
    line: 'window.addEventListener("resize", check);',
    reason: SHELL,
  },
  {
    file: `${UI}/shell/Dock.tsx`,
    line: 'window.removeEventListener("resize", check);',
    reason: SHELL,
  },
  { file: `${UI}/shell/Dock.tsx`, line: "requestAnimationFrame(() =>", reason: SHELL },
  {
    file: `${UI}/shell/Dock.tsx`,
    line: 'document.querySelector<HTMLInputElement>("[data-save-preset] input")?.focus(),',
    reason: SHELL,
  },
  {
    file: `${UI}/shell/FileDropOverlay.tsx`,
    line: 'window.addEventListener("dragenter", onEnter);',
    reason: SHELL,
  },
  {
    file: `${UI}/shell/FileDropOverlay.tsx`,
    line: 'window.addEventListener("dragover", onOver);',
    reason: SHELL,
  },
  {
    file: `${UI}/shell/FileDropOverlay.tsx`,
    line: 'window.addEventListener("dragleave", onLeave);',
    reason: SHELL,
  },
  {
    file: `${UI}/shell/FileDropOverlay.tsx`,
    line: 'window.addEventListener("drop", onDrop);',
    reason: SHELL,
  },
  {
    file: `${UI}/shell/FileDropOverlay.tsx`,
    line: 'window.addEventListener("dragend", hide);',
    reason: SHELL,
  },
  {
    file: `${UI}/shell/FileDropOverlay.tsx`,
    line: 'window.removeEventListener("dragenter", onEnter);',
    reason: SHELL,
  },
  {
    file: `${UI}/shell/FileDropOverlay.tsx`,
    line: 'window.removeEventListener("dragover", onOver);',
    reason: SHELL,
  },
  {
    file: `${UI}/shell/FileDropOverlay.tsx`,
    line: 'window.removeEventListener("dragleave", onLeave);',
    reason: SHELL,
  },
  {
    file: `${UI}/shell/FileDropOverlay.tsx`,
    line: 'window.removeEventListener("drop", onDrop);',
    reason: SHELL,
  },
  {
    file: `${UI}/shell/FileDropOverlay.tsx`,
    line: 'window.removeEventListener("dragend", hide);',
    reason: SHELL,
  },
  {
    file: `${UI}/shell/SettingsDialog.tsx`,
    line: 'window.addEventListener("keydown", onKey, true);',
    reason: SETTINGS,
  },
  {
    file: `${UI}/shell/SettingsDialog.tsx`,
    line: 'return () => window.removeEventListener("keydown", onKey, true);',
    reason: SETTINGS,
  },
  {
    file: `${UI}/shell/SettingsDialog.tsx`,
    line: "const control = document.querySelector<HTMLElement>(",
    reason: SETTINGS,
  },
  {
    file: `${UI}/shell/StatusBar.tsx`,
    line: "this.watch = new ResizeObserver(() => {",
    reason: SHELL,
  },
  {
    file: `${UI}/shell/Toasts.tsx`,
    line: "setTimeout: (fn, ms) => window.setTimeout(fn, ms),",
    reason: MAIN_TIMERS,
  },
  {
    file: `${UI}/shell/Toasts.tsx`,
    line: "clearTimeout: (h) => window.clearTimeout(h as number),",
    reason: MAIN_TIMERS,
  },
  {
    file: `${UI}/shell/Toasts.tsx`,
    line: 'const [on, setOn] = useState(() => document.body.hasAttribute("data-dragging"));',
    reason: TOASTS,
  },
  {
    file: `${UI}/shell/Toasts.tsx`,
    line: 'const read = () => setOn(document.body.hasAttribute("data-dragging"));',
    reason: TOASTS,
  },
  {
    file: `${UI}/shell/Toasts.tsx`,
    line: 'watch.observe(document.body, { attributes: true, attributeFilter: ["data-dragging"] });',
    reason: TOASTS,
  },
];
