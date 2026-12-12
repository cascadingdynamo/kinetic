/**
 * How an outside text is shown in a code view: as the changes that turn the shown text into it,
 * line by line (Myers' diff), each trimmed to the characters that differ. Everything the same
 * stays, so the cursor, the selection and the scroll keep their place unless their own text
 * changed (a whole-document replacement would send the cursor to 0: spike report). Past
 * `MAX_EDITS` differing lines it falls back to one span (the start and end that are the same
 * still kept). Never splits a surrogate pair.
 */

export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

/** The most differing lines the line diff looks for before it gives one span instead: its cost
    grows with the lines times this. */
const MAX_EDITS = 500;

/** The changes turning `from` into `to`, in order, none overlapping (empty when the same). */
export function textChanges(from: string, to: string): TextChange[] {
  const out: TextChange[] = [];
  for (const h of lineChanges(from, to)) {
    const c = minimalChange(from.slice(h.from, h.to), h.insert);
    if (c) out.push({ from: h.from + c.from, to: h.from + c.to, insert: c.insert });
  }
  return out;
}

/**
 * Combine typing and an outside save against the same last-read text (Task 26A).
 * A null result means a conflict: leave the file alone and keep the typing for Undo.
 * Compare whole lines before cursor trimming, so changes at opposite ends of one line
 * still conflict. Both diffs use offsets in the base, even where a side added lines.
 */
export function mergeCode(base: string, typed: string, disk: string): string | null {
  if (typed === disk || typed === base) return disk;
  if (disk === base) return typed;
  const addsLines = (change: TextChange) =>
    linesOf(change.insert).length > linesOf(base.slice(change.from, change.to)).length;
  const changes = [...lineChanges(base, typed), ...lineChanges(base, disk)];
  // At a boundary, insert first, then replace the line starting there.
  changes.sort((a, b) => a.from - b.from || a.to - b.to);
  const parts: string[] = [];
  let previous: TextChange | undefined;
  for (const change of changes) {
    if (previous && previous.from === change.from && previous.to === change.to) {
      if (previous.insert !== change.insert) return null;
      continue;
    }
    const end = previous?.to ?? 0;
    if (change.from < end) return null;
    // A replacement with extra lines can hide an insertion at either edge.
    // Combining an insertion at that same gap could duplicate a declaration
    // or interleave competing lines. Keep both versions for the user instead.
    if (previous && change.from === end && previous.insert && change.insert) {
      if (addsLines(previous) && addsLines(change)) return null;
      // A deletion can mask the inserted line in the net line count. Check
      // both sides of the shared gap even when a replacement became shorter.
      const left = linesOf(previous.insert);
      const right = linesOf(change.insert);
      if (
        (addsLines(previous) || addsLines(change)) &&
        (left.includes(right[0] as string) || right.includes(left.at(-1) as string))
      )
        return null;
    }
    // One side removed the final line break, the other appended a line at that gap.
    // Combining them would silently join two lines of code.
    if (previous?.insert && change.from === end && !/[\r\n]$/.test(previous.insert)) return null;
    parts.push(base.slice(end, change.from), change.insert);
    previous = change;
  }
  parts.push(base.slice(previous?.to ?? 0));
  return parts.join("");
}

/** Whole changed lines. Beyond the diff budget treat the entire differing span as touched. */
function lineChanges(from: string, to: string): TextChange[] {
  if (from === to) return [];
  const a = linesOf(from);
  const b = linesOf(to);
  // the lines the same at both ends are never looked at again
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const offsets = [0];
  for (const line of a) offsets.push((offsets.at(-1) as number) + line.length);
  const at = (i: number) => offsets[i] as number;
  const hunks = diffLines(a.slice(start, endA), b.slice(start, endB));
  const spans = hunks ?? [{ a: 0, aEnd: endA - start, b: 0, bEnd: endB - start }];
  return spans.map((h) => ({
    from: at(start + h.a),
    to: at(start + h.aEnd),
    insert: b.slice(start + h.b, start + h.bEnd).join(""),
  }));
}

/** Lines with their line ends kept, so joining them gives the text back. */
function linesOf(text: string): string[] {
  return text === "" ? [] : text.split(/(?<=\n)|(?<=\r)(?!\n)/);
}

/** A run of lines that differ: `a[a..aEnd)` became `b[b..bEnd)`. */
interface Hunk {
  a: number;
  aEnd: number;
  b: number;
  bEnd: number;
}

/** The differing runs between `a` and `b` (Myers' O(ND) diff), or null past `MAX_EDITS`. */
function diffLines(a: readonly string[], b: readonly string[]): Hunk[] | null {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, MAX_EDITS);
  const off = max + 1;
  let v: Int32Array<ArrayBufferLike> = new Int32Array(2 * max + 3);
  const trace: Int32Array<ArrayBufferLike>[] = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && (v[off + k - 1] as number) < (v[off + k + 1] as number))
          ? (v[off + k + 1] as number)
          : (v[off + k - 1] as number) + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
  }
  if (found < 0) return null;
  // walk back: each step is a deleted line of a or an inserted line of b
  const removed = new Uint8Array(n);
  const added = new Uint8Array(m);
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    v = trace[d] as Int32Array<ArrayBufferLike>;
    const k = x - y;
    const down = k === -d || (k !== d && (v[off + k - 1] as number) < (v[off + k + 1] as number));
    const prevK = down ? k + 1 : k - 1;
    const prevX = v[off + prevK] as number;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x--;
      y--;
    }
    if (down) added[prevY] = 1;
    else removed[prevX] = 1;
    x = prevX;
    y = prevY;
  }
  // group into runs, walking both sides together
  const hunks: Hunk[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && !removed[i] && !added[j]) {
      i++;
      j++;
      continue;
    }
    const h: Hunk = { a: i, aEnd: i, b: j, bEnd: j };
    while (i < n && removed[i]) i++;
    while (j < m && added[j]) j++;
    // a run may alternate (removed, added, removed...): take it whole
    while ((i < n && removed[i]) || (j < m && added[j])) {
      while (i < n && removed[i]) i++;
      while (j < m && added[j]) j++;
    }
    h.aEnd = i;
    h.bEnd = j;
    hunks.push(h);
  }
  return hunks;
}

/**
 * The smallest single change turning `from` into `to`: the common start and end are kept. Null
 * when they are the same.
 */
export function minimalChange(from: string, to: string): TextChange | null {
  if (from === to) return null;
  const max = Math.min(from.length, to.length);
  let start = 0;
  while (start < max && from.charCodeAt(start) === to.charCodeAt(start)) start++;
  // never between the halves of a pair
  if (start > 0 && isHigh(from.charCodeAt(start - 1))) start--;
  let endA = from.length;
  let endB = to.length;
  while (endA > start && endB > start && from.charCodeAt(endA - 1) === to.charCodeAt(endB - 1)) {
    endA--;
    endB--;
  }
  if (endA < from.length && isLow(from.charCodeAt(endA))) {
    endA++;
    endB++;
  }
  return { from: start, to: endA, insert: to.slice(start, endB) };
}

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;
