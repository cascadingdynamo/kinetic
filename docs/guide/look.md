# The look: tokens, kit and guards

The look is three things under `apps/desktop/src/ui/look/`: the design **tokens** (`apps/desktop/src/ui/look/tokens.css`), the small component **kit** (`apps/desktop/src/ui/look/kit/`, styled by `apps/desktop/src/ui/look/kit.css`) and the **icons** (`apps/desktop/src/ui/look/icons.tsx`). Panels and extensions use them and add nothing of their own that sets a colour, size, layer, shadow or type size.

## Tokens
`apps/desktop/src/ui/look/tokens.css` is the only place with raw values. Everything else says `var(--k-*)`.
- Colours: a small base block (the only colour literals) and a derived block built with `color-mix()`. To retheme, change only the base block.
- Spacing, type sizes, radii, control heights, icon sizes and the sizes of particular components.
- Units: line widths (`--k-line-w`, `-mid`, `-strong`, `--k-sr-size`), layers (`--k-z-*`, one ordered list), shadows (`--k-shadow*`), and sizes such as `--k-dock-sash` (Dockview's fixed sash width).
- Motion durations and the easing curve.

### How to add a token
1. Add it to `apps/desktop/src/ui/look/tokens.css`: a colour literal only in the base block; a derived colour or shadow in the derived block; a size, line, layer or radius in the scales block. Give it a one-line comment saying what uses it.
2. Name it by role (`--k-toast-min-w`), not by value. A value that equals an existing token's value is still its own token when it means something else.
3. Use `var(--k-name)` where the literal was. The rendered value must not change.
4. Run `npm test` (the guards below) and, for anything visible, `npm run test:integration -- app-look`.

## Guards and opt-outs
Unit tests under `apps/desktop/test/unit/` read the sources and fail on drift. They share one scanner, `apps/desktop/test/unit/look-scan.ts`: `uiFiles`, `rel`, `inKit`, `stripComments`, `cssDeclarations`, `classSelectors`, `finding` and `checkOptOuts`.

| Guard | Checks |
|---|---|
| `apps/desktop/test/unit/look-tokens.test.ts` | no colour literal outside `apps/desktop/src/ui/look/tokens.css`, and only the base block holds literals |
| `apps/desktop/test/unit/look-units.test.ts` | no raw px outside `apps/desktop/src/ui/look/tokens.css`; `z-index`, `box-shadow`, `*radius` and `font-size` are tokens |
| `apps/desktop/test/unit/look-motion.test.ts` | motion times and easings are tokens; duration tokens are `0ms` under reduced motion; TS motion goes through `apps/desktop/src/ui/look/motion.ts`; timer constants are listed |
| `apps/desktop/test/unit/look-kit.test.ts` | no live region (`role` status, alert, log, timer, marquee; `aria-live`; `<output>`) and no status tone or notice styling outside `apps/desktop/src/ui/look/` |
| `apps/desktop/test/unit/look-icons.test.ts` | SVG is drawn only by `apps/desktop/src/ui/look/icons.tsx`; no CSS outside `apps/desktop/src/ui/look/` restyles `.k-icon`; every icon takes a `size` prop |

**Finding format.** Every guard reports `` `<path relative to src/ui, with />: <trimmed source line>` ``, for example `panels/preview/preview.css: @container (max-width: 460px) {` (a declaration over several lines is keyed by its whole normalised text, `prop: value;`), the same on Windows and Linux.

**Opt-outs.** A rule that cannot be met lists the finding in the guard's own `OPT_OUTS` (at the top of its test file) as `"<finding>": "<reason>"`. The reason is required. An entry covers exactly one occurrence of its line (use `{ reason, count }` for several identical ones), so one more identical violation fails. An entry that matches nothing is stale and fails the test, like an unlisted violation, so an opt-out is deleted when its line is.

### Units
- A raw non-zero `px`, `rem` or `em` length (negative and upper-case included, `var(--x, 4px)` fallbacks included) in a CSS declaration outside `apps/desktop/src/ui/look/tokens.css` fails, `--dv-*` properties included. `calc(var(--k-space-1) - var(--k-line-w))` passes. Other units (`vh`, `vw`, `ch`, `fr`, `%`) are not guarded.
- `z-index` (and any `--*-z-index`) is one `var(--k-z-*)`; `box-shadow` is `none` or one `var(--k-shadow*)`; radius is `0` or one `var(--k-radius*)` (for different corners use the per-corner properties, one token each); `font-size` is `inherit` or one `var(--k-text-*)`. Property names are case-insensitive and `!important` after a token is fine.
- In `.ts` and `.tsx`: a px, rem or em length in a string or template (`${n}px` too), and a JSX `style={{ ... }}` that sets a length property (`left`, `width`, `zIndex`, ...) to a number or expression. Measured geometry (drag boxes, Dockview element boxes) is listed as an opt-out with its reason.
- Opt-outs today: the preview's `@container (max-width: 460px)` (a container query condition cannot read a custom property) and the measured-geometry sites in the layout code and the preview.

### Motion
- CSS: every time in a `transition*` or `animation*` declaration outside `apps/desktop/src/ui/look/tokens.css` is `var(--k-dur)`, `var(--k-dur-fast)` or `var(--k-dur-snap)`, and every easing is `var(--k-ease)` or `var(--k-ease-in)`. A literal time (`200ms`) or an easing keyword or function (`ease`, `linear`, `cubic-bezier(...)`, `steps(...)`) fails. A new duration is a new `--k-dur*` token and must also be `0ms` in the `prefers-reduced-motion` block of `apps/desktop/src/ui/look/tokens.css` (the guard compares the two lists and reads the token names from that file, so the guard needs no edit). Raw `--dv-*` or other custom properties that hold a time or easing are checked the same way.
- TS: `apps/desktop/src/ui/look/motion.ts` is the only place that asks about reduced motion or reads a duration. Use `motionMs("--k-dur-snap")` (milliseconds, 0 under reduced motion) and `reducedMotion()`. Outside `apps/desktop/src/ui/look/`, `prefers-reduced-motion`, `animate(`, any `.style.transition*` / `.style.animation*` write (also `style["transition"]`, `setProperty("transition"...)`, `cssText` and a `transition:` / `animation:` key in a style object) fail. `motionMs` throws for a token that is missing or not a time.
- Timers are not motion. A delay that waits for something (a hover, a save, a toast) is a named `*_MS` constant listed with a one-line reason in `TIMERS` at the top of `apps/desktop/test/unit/look-motion.test.ts`; a `*_MS` constant that is not listed fails, and so does a `setTimeout` or `setInterval` delay with a raw number in it (`400`, `1e3`, `motionMs(...) + 10`) or a local numeric constant; a delay is `0`, `motionMs("--k-dur*")`, or listed timers combined with them.

### Icons
- Every icon lives in `apps/desktop/src/ui/look/icons.tsx` and takes `size` (`"sm"` 14px, `"md"` 16px, the default, `"lg"` 20px; the `--k-icon-sm`, `--k-icon` and `--k-icon-lg` tokens). Size is a prop: `<CloseIcon size="sm" />`. Never size an icon in CSS (`.k-icon` outside `apps/desktop/src/ui/look/` fails). `KineticMark` draws in the accent itself; every other icon takes the text colour (`currentColor`).
- `IconButton` takes `size="sm" | "md" | "lg"`. `"lg"` is the play button (`--k-play-btn` square) and gives its icon `"lg"`. Badge and StatusItem give their icons `"sm"`, EmptyState `"lg"`. They do it through a size context (`IconSizeProvider`), never CSS, so an icon's own `size` prop always wins.
- To add an icon: draw it on a 16x16 grid with 1.5 strokes, round caps, and `currentColor` (no fixed colours), export `function NameIcon({ size }: IconProps)` that returns `<Svg size={size}>...</Svg>`, and use it. A shape that needs a parameter takes it next to `size` (`DockSideIcon({ side, span, size })`).
- The guard rejects SVG drawn any other way outside `apps/desktop/src/ui/look/icons.tsx`: JSX `<svg`, markup in a string, `createElementNS`, `innerHTML` / `outerHTML` set from anything but a plain string literal, `dangerouslySetInnerHTML`, `insertAdjacentHTML`, `DOMParser`, `.svg` imports, and an SVG data URI in CSS or TS.
- Also guarded: exactly one `<svg` in `apps/desktop/src/ui/look/icons.tsx` (inside `Svg`), every exported icon component (arrow functions too) takes `size`, `.js`/`.mts` files are scanned, no selector other than the `.k-icon*` size classes themselves styles an icon (kit included), and `--k-icon*` is not redefined outside the look. Known limits: unicode glyphs, icon packages and CSS-only shapes are not detected.
- Opt-outs today: the safe-area overlay in the preview (a drawing in video pixels, not an icon) and the Dockview tab close button (`CLOSE_SVG` in `apps/desktop/src/ui/layout/dockview-adapter.ts`; tabs are plain DOM, and the drag-and-dock PR rebuilds tabs and must remove this opt-out).

### Badges and status colours
- Counts and states are badges: `BadgeGroup` (`apps/desktop/src/ui/look/kit/BadgeGroup.tsx`) is the one way to show them. It draws a fixed row of badge slots (`null` is an empty slot, so the width never depends on the counts), with the words as the tooltip, the button's accessible label and a polite live region (`Announce`, `apps/desktop/src/ui/look/kit/VisuallyHidden.tsx`). `place="status"` is a status bar item, `"inline"` sits in a panel; `onClick` makes it a button.
- Outside `apps/desktop/src/ui/look/`, nothing names a kit badge or status item (`.k-badge*`, `[data-badge]`, `[class*="badge"]`, `:is()`, a class string built with `+`, template parts, `.concat()`, `.join()` or `\x62`-style escapes, CSS escapes like `.k-b\61 dge` too), and no CSS or TS reads or defines `--k-ok`, `--k-warn`, `--k-bad` or their `-fill` (fallbacks, `color-mix`, aliases, shorthands and `@property` included). The guard is `apps/desktop/test/unit/look-badges.test.ts`. It has no opt-outs: Live Checks severity and Output levels are kit badges plus a visually hidden word. Known limits: a name built from a variable or a computed import, and files that are not `.css`, `.ts` or `.tsx` under `apps/desktop/src/ui` (the HTML page, `.js`).
- `Announce` (the live region) changes its text at most once a second, the last text always arriving. Show one live region per count: the Live Checks summary passes `announce={false}` because the status bar count already speaks. A status item that throws on its very first render has no recorded width and keeps an empty slot of zero width.

### Notices and live regions
- A status in words is `Notice` (`apps/desktop/src/ui/look/kit/Notice.tsx`): one line in a tone (`info`, `warn`, `bad`), `role="status"`, or `role="alert"` when `urgent`. `live={false}` drops the role for text that is announced elsewhere (one voice per fact: a failed recent row on the start screen is a `Notice live={false}` inside the row button and one `Announce urgent` after the list). `truncate` keeps one line; `className` is for placement only. `EmptyState tone="bad"` is a crashed panel's icon.
- `Announce` and `VisuallyHidden` (`apps/desktop/src/ui/look/kit/VisuallyHidden.tsx`) are the hidden live region (always on the page, text changes at most once a second) and hidden words; `ToastStack` (`apps/desktop/src/ui/look/kit/Toast.tsx`) is the polite container for toasts.
- Guard: `apps/desktop/test/unit/look-kit.test.ts`. Outside `apps/desktop/src/ui/look/` no `role` of status, alert, log, timer or marquee, no `aria-live` (or `ariaLive`), no `<output>`; read through JSX, objects, `setAttribute`, HTML in strings, split or joined words, JS escapes and HTML entities. No CSS reads a status tone token or styles `.k-notice*`, `[role=alert]` or `[aria-live]`. Lines that hold code are scanned whole (a trailing comment included; only comment-only lines are skipped), so a URL in JSX text hides nothing. A hand-written `k-notice` class and a `<Notice>` that is neither `urgent` nor `live={false}` fail too: a polite region must be on the page before its text (its one opt-out is the Output note). Known limit: a role held in a variable. `ErrorIcon` (an octagon with `!`) is the error severity only.
