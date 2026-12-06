/**
 * The CardPicker's grid, as numbers: how many columns it has, where a key moves the focus, and how
 * many rows its scrolling box shows. `CARD_COLUMNS` is the one source of the column count: the
 * CardPicker hands it to the CSS as `--k-cardpicker-cols` and to `nextIndex` and `viewportRows`.
 */

/** Columns of cards, at any count: a new card fills the next free cell, never resizes the others. */
export const CARD_COLUMNS = 3;

/** The most rows the box shows; the half row says there is more below. */
export const MAX_VIEWPORT_ROWS = 2.5;

export type GridKey = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown" | "Home" | "End";

/** Whether `key` is one the grid moves on. */
export function isGridKey(key: string): key is GridKey {
  return (
    key === "ArrowLeft" ||
    key === "ArrowRight" ||
    key === "ArrowUp" ||
    key === "ArrowDown" ||
    key === "Home" ||
    key === "End"
  );
}

/**
 * Where `key` moves from card `index` of `count` in `cols` columns: Left and Right one card,
 * wrapping at the ends; Up and Down one row, staying put when there is no card there; Home the
 * first card, End the last.
 */
export function nextIndex(key: GridKey, index: number, count: number, cols: number): number {
  if (count <= 0) return index;
  switch (key) {
    case "ArrowRight":
      return (index + 1) % count;
    case "ArrowLeft":
      return (index - 1 + count) % count;
    case "ArrowDown":
      return index + cols < count ? index + cols : index;
    case "ArrowUp":
      return index - cols >= 0 ? index - cols : index;
    case "Home":
      return 0;
    case "End":
      return count - 1;
  }
}

/** The rows the box is tall for `count` cards: the rows they need, at most `maxRows`, at least one. */
export function viewportRows(count: number, cols: number, maxRows = MAX_VIEWPORT_ROWS): number {
  return Math.max(1, Math.min(Math.ceil(count / cols), maxRows));
}

/** The gaps between the rows the box shows: one above each row after the first, a half row's too. */
export function viewportGaps(rows: number): number {
  return Math.ceil(rows) - 1;
}

/**
 * The box's `scrollTop` that shows a card whole, moving as little as it can (none when the card is
 * already in view). `box` and `card` are their rects on screen (`top`, `height`), and `box` its
 * scroll offset; only the box scrolls, never what holds it.
 */
export function scrollToShow(
  box: { top: number; height: number; scrollTop: number },
  card: { top: number; height: number },
): number {
  const top = card.top - box.top + box.scrollTop;
  if (top < box.scrollTop) return top;
  if (top + card.height > box.scrollTop + box.height) return top + card.height - box.height;
  return box.scrollTop;
}
