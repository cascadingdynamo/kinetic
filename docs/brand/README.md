# Kinetic brand assets

The approved Kinetic artwork. Use it as it is: don't redraw, recolour or respace the symbol.

| File | What it is for |
| --- | --- |
| `kinetic-horizontal-dark-transparent.svg` / `.png` | Wordmark for dark backgrounds (the repository README in GitHub's dark theme). |
| `kinetic-horizontal-light-transparent.svg` / `.png` | Wordmark for light backgrounds (the repository README in GitHub's light theme). |
| `kinetic-stacked-dark-transparent.svg`, `kinetic-stacked-light-transparent.svg` | Stacked wordmark, for square or narrow spaces. |
| `kinetic-symbol-transparent.svg` | The symbol alone. |
| `kinetic-companion-mark.svg` | The symbol redrawn on a 16 × 16 grid for very small sizes. Not used in the app today. |

The app icon is not here: its source is `apps/desktop/assets/icon.svg` (the symbol on a rounded warm-charcoal tile). `npm run package:icons` renders it to `icon.png`, and electron-builder makes the Windows `.ico` and the Linux sizes from that PNG, so no exported sizes are kept in the repository.

The SVG wordmarks set their words in DejaVu Sans, so they look right only where that font is installed. Anywhere else, use the PNG exports (1920 × 640). The README uses them for that reason.

## Colours

| Colour | Hex | Where |
| --- | --- | --- |
| Coral | `#FF6A4D` | The symbol, on every background. The app's accent. |
| Warm charcoal | `#100F0E` | Dark background; the app icon's tile. |
| Light text | `#E8E9EC` | Wordmark on dark backgrounds. |
| Warm grey | `#A39D94` | Tagline on dark backgrounds. |
| Off-white | `#FAF9F7` | Light background. |
| Dark text | `#23211E` | Wordmark on light backgrounds. |
| Dark warm grey | `#625C54` | Tagline on light backgrounds. |

The light colours are for places outside the app, such as GitHub's light theme and documents. They are not app colour tokens. The future bundled Light theme ([#42](https://github.com/cascadingdynamo/kinetic/issues/42)) may start from them, but it gets its tokens and contrast checks through the theme work.

## The companion mark in the app

The app shows the brand through its window icon, and the Kinetic menu is text alone, so the app draws no mark today. If the companion mark is needed later, add it to `apps/desktop/src/ui/look/icons.tsx` like any other icon. Keep the `size` prop and the shared `Svg` wrapper, and use filled paths with no stroke ([look.md](../guide/look.md)). Icons take the text colour today; drawing it in the coral accent needs a colour option added to the wrapper then.
