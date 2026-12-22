/**
 * An ask for the keyboard in one clip's text value, for a clip just added: its row in the
 * Inspector takes it once drawn (`TextRow`), with the words selected, so typing replaces them.
 * One ask at a time, taken once.
 */
interface Ask {
  clip: string;
  path: string;
  back: () => boolean;
  until: number;
}
let ask: Ask | null = null;

/** Long enough for a slow draw; a row drawn later (its section unfolded) takes no focus. */
const ROW_FOCUS_WAIT_MS = 2000;
const key = (path: readonly string[]) => JSON.stringify(path);

/** Asks for `path` of `clip`. `back`: what Esc does there while nothing is typed; true when it
    moved the focus. */
export function askTextFocus(clip: string, path: readonly string[], back: () => boolean): void {
  ask = { clip, path: key(path), back, until: performance.now() + ROW_FOCUS_WAIT_MS };
}

/** The ask's `back` when the row of these clips' `path` is the one asked for, else undefined. */
export function takeTextFocus(
  ids: readonly string[],
  path: readonly string[],
): (() => boolean) | undefined {
  if (!ask || ids.length !== 1 || ids[0] !== ask.clip || key(path) !== ask.path) return undefined;
  const { back, until } = ask;
  ask = null;
  return performance.now() < until ? back : undefined;
}
