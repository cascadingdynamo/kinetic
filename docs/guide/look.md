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

**Finding format.** Every guard reports `` `<path relative to src/ui, with />: <trimmed source line>` ``, for example `look/kit.css: z-index: 1000;`, the same on Windows and Linux.

**Opt-outs.** A rule that cannot be met lists the finding in the guard's own `OPT_OUTS` (at the top of its test file) as `"<finding>": "<reason>"`. The reason is required. An entry that matches nothing is stale and fails the test, like an unlisted violation, so an opt-out is deleted when its line is.

### Units
- A raw `\d+px` (other than `0px`) in a CSS declaration value outside `apps/desktop/src/ui/look/tokens.css` fails, `--dv-*` properties included. `var(...)` is removed first, so `calc(var(--k-space-1) - var(--k-line-w))` passes. Also any px inside a string in `.ts` or `.tsx`.
- `z-index` and `--dv-overlay-z-index` are one `var(--k-z-*)`; `box-shadow` is `none` or one `var(--k-shadow*)`; radius is `0` or one `var(--k-radius*)`; `font-size` is `inherit` or one `var(--k-text-*)`.
- Opt-out today: the preview's `@container (max-width: 460px)`, because a container query condition cannot read a custom property.
