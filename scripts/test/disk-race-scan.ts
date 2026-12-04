/**
 * Finds tests that race real disk work, for the disk-race guard (no-disk-races.test.ts, issue
 * #113). Such a test decides "done" from a proxy (a count of fake ticks, the first matching value
 * in a file) instead of from "every write has finished", so it passes on a fast disk and fails
 * on a slow one (the Windows runner, or `KINETIC_SLOW_IO`). The scan works on the source with
 * comments removed (and, for calls, string contents masked), so a call in a fixture string or a
 * comment is not one. Five rules:
 *
 * 1. **fake-timers-real-fs**: a unit test file (apps/desktop/test/unit, packages/*\/test) that
 *    touches the disk (imports `node:fs`, `node:fs/promises` or one of the app's stores in
 *    src/main) and moves fake time itself (`vi.advanceTimers*`, `vi.runAllTimers*`,
 *    `vi.runOnlyPendingTimers*`), even if it also imports `fakeTimeIo`
 *    (test/unit/helpers/fake-time-io.ts): only that helper's `advance`/`advanceUntil` move fake
 *    time while no file step is in flight. Reported at each such call.
 * 2. **read-without-settled**: in an integration test that drives the app (it imports
 *    app-harness.js or calls `launchApp(`), a file read (`readFile*`/`readJson*`, after the app
 *    started) or an app `kill`/`crash…`/`forceQuit` call (not a child process's `kill`) with no
 *    `whenSettled(` (or clean `quit(`) earlier in the same `it(`/`test(` block and after the
 *    test's last file write before it (the app reacts to that write with writes of its own). A
 *    function in the same file that reads counts as a read where it is called; one that calls
 *    `whenSettled(` (before any read of its own) counts as a settle; one that writes, as a write.
 * 3. **poll-file**: in an integration or unit file, an `expect.poll(` or `vi.waitFor(` whose callback
 *    reads a file, or a `// wait-loop` whose loop reads one. Wait for the app's own signal
 *    (`whenSettled()`, the page's state) and then read once.
 * 4. **tick-poll**: in a unit test file or a unit test helper (test/unit/helpers) that touches
 *    the disk (as in rule 1, or imports `fakeTimeIo`), a loop that awaits a tick
 *    (`setImmediate`, `nextTick`, `queueMicrotask`, `Promise.resolve()`, `setTimeout(r, 0|1)`,
 *    or a function of the file's own that awaits one) while it checks a condition
 *    (`i < 1000 && !ok()`, `while (!ok())`, or an `if (…) break`/`return` in its body): a count
 *    of ticks is no bound on a disk step running on the threadpool. Wait on a signal the step
 *    gives (a promise it resolves), or on `fakeTimeIo`'s `settle`/`advanceUntil`. A fixed count
 *    of turns with no condition (`i < 20`) only lets queued callbacks run, and passes.
 * 5. **wall-clock**: in a unit test file that touches the disk or the io (as in rule 4), an
 *    `expect` of elapsed real time (`Date.now() - t`, `performance.now() - t`, or a const set to
 *    one) compared to a number (`toBeLessThan`, `toBeGreaterThan`, `...OrEqual`). A loaded
 *    runner's disk can take any time; assert the work done instead (the steps counted through
 *    the io, a refusal before any id was checked). A comparison that must stay is marked
 *    `// wall-clock: <reason>` on its line or the line before (a lower bound on a delay the code
 *    itself makes, a loose bound on pure CPU work).
 */
import { maskStrings, matchClose, splitTop, stripComments } from "./sleep-scan.js";

export type DiskRaceRule =
  | "fake-timers-real-fs"
  | "read-without-settled"
  | "poll-file"
  | "tick-poll"
  | "wall-clock";
export interface DiskRace {
  line: number;
  rule: DiskRaceRule;
}
/**
 * A line the guard still allows: the file, the line's code (trimmed, comments removed), why. A
 * generic line (one that ends open, like `await vi.waitFor(`, or appears twice in the file) is
 * listed with the code of the line after it as `next`, so the entry can't cover a new wait.
 */
export interface DiskRaceOptOut {
  file: string;
  line: string;
  next?: string;
  reason: string;
}

/** The app's modules that write files (each goes through the FileIo seam in atomic-file.ts). */
const STORES = [
  "atomic-file",
  "keyed-file",
  "pending-file",
  "settings",
  "settings-migrate",
  "settings-transfer",
  "state",
  "project-write",
  "project-local",
  "crash-marker",
  "output-log",
  "export-partial",
];
const FS_MODULES = new Set(["fs", "node:fs", "fs/promises", "node:fs/promises"]);
const STORE_SPEC = new RegExp(`/src/main/(${STORES.join("|")})(\\.js)?$`);

/** The one helper allowed to move fake time and to watch ticks: it holds time for file steps. */
const FAKE_TIME_IO = "apps/desktop/test/unit/helpers/fake-time-io.ts";
const isUnitTest = (file: string) =>
  /^(apps\/desktop\/test\/unit|packages\/[^/]+\/test)\/.*\.test\.tsx?$/.test(file) ||
  (/^apps\/desktop\/test\/unit\/helpers\/[^/]+\.ts$/.test(file) && file !== FAKE_TIME_IO);
const isIntegration = (file: string) => /^apps\/desktop\/test\/integration\/[^/]+\.ts$/.test(file);

const READ = /\b(readFile\w*|readJson\w*)\s*\(/g;
/** The app's kill, not a child process's (`child.kill(`, `process.kill(`). */
const KILL = /(?<![\w$])(?<!(?:[Cc]hild|process)\.)(kill|forceQuit|crash[A-Z]\w*)\s*\(/g;
/** A file write of the test's own: the app may answer it with writes of its own. */
const WRITE =
  /(?<![\w$])(writeFile\w*|writeJson\w*|appendFile\w*|rename\w*|rm\w*|unlink\w*|mkdir\w*|copyFile\w*|cpSync|cp|utimes\w*)\s*\(/g;
/** Every way a test moves fake time itself. */
const MOVE_TIME = /\bvi\.(advanceTimers\w*|runAllTimers\w*|runOnlyPendingTimers\w*)\s*\(/g;
/** `whenSettled()`, or a clean quit (it waits for every settings write: `flushStores`). */
const SETTLE = /\b(whenSettled|quit)\s*\(/g;
const LAUNCH = /\blaunchApp\s*\(/g;
const BLOCK = /(?<![\w$.])(it|test)(\.\w+)*\s*\(/g;
const POLL = /(?<![\w$])(expect\.poll|vi\.waitFor)\s*\(/g;
const LOOP = /(?<![\w$.])(for|while)\s*\(|(?<![\w$.])do\s*\{/g;
/** An awaited tick: one turn of the event loop or the microtask queue. */
const TICK =
  /\b(setImmediate|nextTick|queueMicrotask)\b|\bPromise\.resolve\(\s*\)|\bsetTimeout\s*\(\s*[\w$]+\s*,\s*[01]\s*\)/;
const IO_HELPER = /(^|\/)helpers\/fake-time-io(\.js)?$/;
/** A loop condition that only counts (`i < 20`), as opposed to one that checks for work done. */
const COUNT_ONLY = /^\s*[\w$]+\s*[<>]=?\s*[\w$.]+\s*$/;

function lineStarts(src: string): number[] {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === "\n") starts.push(i + 1);
  return starts;
}

function lineAt(starts: number[], index: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] as number) <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

/** The module names the file imports (`from "…"`, `import("…")`, `require("…")`). */
function imports(code: string): string[] {
  const specs: string[] = [];
  for (const m of code.matchAll(
    /\bfrom\s*["']([^"']+)["']|\b(?:import|require)\s*\(\s*["']([^"']+)["']/g,
  ))
    specs.push((m[1] ?? m[2]) as string);
  return specs;
}

const indexes = (s: string, re: RegExp, from = 0, to = s.length): number[] =>
  [...s.slice(from, to).matchAll(new RegExp(re.source, "g"))].map((m) => from + (m.index ?? 0));

/** Where the statement starting at `from` ends: a `;` at its own depth, or an unmatched close. */
function statementEnd(s: string, from: number): number {
  let depth = 0;
  for (let i = from; i < s.length; i++) {
    const c = s[i] as string;
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      if (depth === 0) return i;
      depth--;
    } else if (c === ";" && depth === 0) return i;
  }
  return s.length;
}

const nextNonSpace = (s: string, i: number) => {
  while (i < s.length && /\s/.test(s[i] as string)) i++;
  return i;
};

/** The `{` opening a function body that starts at `from`, past a return type (`: Promise<{…}>`). */
function bodyBrace(s: string, from: number): number {
  let i = nextNonSpace(s, from);
  if (s[i] !== ":") return s[i] === "{" ? i : -1;
  i = nextNonSpace(s, i + 1);
  if (s[i] === "{") i = matchClose(s, i) + 1; // an object type
  let angle = 0;
  for (; i < s.length; i++) {
    const c = s[i] as string;
    if (c === "<") angle++;
    else if (c === ">" && s[i - 1] !== "=") angle--;
    else if (c === "(" || c === "[") i = matchClose(s, i);
    else if (c === "{") {
      if (angle === 0) return i;
      i = matchClose(s, i);
    }
  }
  return -1;
}

interface Helper {
  name: string;
  start: number;
  end: number;
}

/** The functions the file defines by name (`function f(`, `const f = (…) =>`), with their bodies. */
function helpersOf(masked: string): Helper[] {
  const out: Helper[] = [];
  for (const m of masked.matchAll(/\bfunction\s*\*?\s*(\w+)\s*(<[^>]*>)?\s*\(/g)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const close = matchClose(masked, open);
    const brace = close < 0 ? -1 : bodyBrace(masked, close + 1);
    if (brace < 0) continue;
    out.push({ name: m[1] as string, start: m.index ?? 0, end: matchClose(masked, brace) });
  }
  const arrow =
    /\b(?:const|let)\s+(\w+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^()]*(?:\([^()]*\)[^()]*)*\)|\w+)\s*(?::[^=;]+)?=>/g;
  for (const m of masked.matchAll(arrow)) {
    const at = nextNonSpace(masked, (m.index ?? 0) + m[0].length);
    const end = masked[at] === "{" ? matchClose(masked, at) : statementEnd(masked, at);
    out.push({ name: m[1] as string, start: m.index ?? 0, end });
  }
  return out;
}

const callsOf = (masked: string, name: string, from: number, to: number) =>
  indexes(masked, new RegExp(`(?<![\\w$.])${name}\\s*\\(`), from, to);

interface Analysis {
  /** Reads that count (not of /proc), by index. */
  reads: number[];
  /** The test's own file writes, by index. */
  writes: number[];
  /** Functions that write a file. */
  writers: Set<string>;
  /** Functions that read a file without settling first. */
  readers: Set<string>;
  /** Functions that settle (before any read of their own). */
  settlers: Set<string>;
  /** Functions that start the app (`launchApp(`, or one that does). */
  launchers: Set<string>;
  helpers: Helper[];
}

function analyse(code: string, masked: string): Analysis {
  const reads = indexes(masked, READ).filter((i) => {
    const open = masked.indexOf("(", i);
    const args = code.slice(open, matchClose(masked, open) + 1);
    return !/\/proc\//.test(args);
  });
  const writes = indexes(masked, WRITE);
  const helpers = helpersOf(masked);
  const a: Analysis = {
    reads,
    writes,
    writers: new Set(
      helpers.filter((h) => writes.some((i) => i > h.start && i < h.end)).map((h) => h.name),
    ),
    readers: new Set(),
    settlers: new Set(),
    launchers: new Set(),
    helpers,
  };
  for (let pass = 0; pass < 3; pass++) {
    for (const h of helpers) {
      const others = (names: Set<string>) =>
        [...names].flatMap((n) => (n === h.name ? [] : callsOf(masked, n, h.start + 1, h.end)));
      if (indexes(masked, LAUNCH, h.start, h.end).length > 0 || others(a.launchers).length > 0)
        a.launchers.add(h.name);
      if (a.readers.has(h.name) || a.settlers.has(h.name)) continue;
      const launched = firstLaunch(a, masked, h.start + 1, h.end);
      const firstRead = Math.min(
        ...reads.filter((i) => i > h.start && i < h.end && i > launched),
        ...others(a.readers).filter((i) => i > launched),
      );
      const firstSettle = Math.min(
        ...indexes(masked, SETTLE, h.start, h.end),
        ...others(a.settlers),
      );
      if (firstSettle < firstRead) a.settlers.add(h.name);
      else if (firstRead < Number.POSITIVE_INFINITY) a.readers.add(h.name);
    }
  }
  return a;
}

/**
 * Where the app is first started between `from` and `to`; before it, nothing of the app's can
 * be writing, so a read there is no race. `from` when nothing in the range starts it (the app
 * was started elsewhere: every read counts).
 */
function firstLaunch(a: Analysis, masked: string, from: number, to: number): number {
  const at = [
    ...indexes(masked, LAUNCH, from, to),
    ...[...a.launchers].flatMap((n) => callsOf(masked, n, from, to)),
  ];
  return at.length > 0 ? Math.min(...at) : from;
}

/**
 * Reads (direct or through a reading function) between `from` and `to`. A read in the body of a
 * named function counts where that function is called, not where it is defined.
 */
function readsIn(a: Analysis, masked: string, from: number, to: number): number[] {
  const inHelper = (i: number) =>
    a.helpers.some((h) => i > h.start && i < h.end && h.start >= from);
  return [
    ...a.reads.filter((i) => i >= from && i < to && !inHelper(i)),
    ...[...a.readers].flatMap((n) => callsOf(masked, n, from, to)),
  ];
}

/** Writes (direct or through a writing function) between `from` and `to`, as `readsIn`. */
function writesIn(a: Analysis, masked: string, from: number, to: number): number[] {
  const inHelper = (i: number) =>
    a.helpers.some((h) => i > h.start && i < h.end && h.start >= from);
  return [
    ...a.writes.filter((i) => i >= from && i < to && !inHelper(i)),
    ...[...a.writers].flatMap((n) => callsOf(masked, n, from, to)),
  ];
}

/** `[start, end]` of each `it(`/`test(` block (for `it.each(table)(…)`, the second call). */
function blocks(masked: string): [number, number][] {
  const out: [number, number][] = [];
  for (const i of indexes(masked, BLOCK)) {
    const open = masked.indexOf("(", i);
    let end = matchClose(masked, open);
    const next = nextNonSpace(masked, end + 1);
    if (/\.each\b/.test(masked.slice(i, open)) && masked[next] === "(")
      end = matchClose(masked, next);
    if (end > 0) out.push([i, end]);
  }
  return out;
}

/** The innermost loop (`for`, `while`, `do`) whose header or body holds `at`, as `[start, end]`. */
function loopAround(masked: string, at: number): [number, number] | undefined {
  let best: [number, number] | undefined;
  for (const i of indexes(masked, LOOP, 0, at)) {
    let bodyAt: number;
    if (masked.startsWith("do", i)) bodyAt = masked.indexOf("{", i);
    else bodyAt = nextNonSpace(masked, matchClose(masked, masked.indexOf("(", i)) + 1);
    const end = masked[bodyAt] === "{" ? matchClose(masked, bodyAt) : statementEnd(masked, bodyAt);
    if (end >= at && (!best || i > best[0])) best = [i, end];
  }
  return best;
}

const NOW_DIFF = /\b(?:Date|performance)\.now\(\s*\)\s*-/;
const COMPARE = /^\s*\.\s*toBe(?:LessThan|GreaterThan)(?:OrEqual)?\s*\(/;
const WALL_CLOCK_MARK = /\/\/\s*wall-clock:\s*\S.{2,}/;

/** `expect`s of elapsed real time compared to a number (rule 5), by their start. */
function wallClocks(masked: string): number[] {
  const elapsed = new Set<string>();
  for (const m of masked.matchAll(/\b(?:const|let)\s+(\w+)\s*=\s*([^;\n]*)/g))
    if (NOW_DIFF.test(m[2] as string)) elapsed.add(m[1] as string);
  const out: number[] = [];
  for (const m of masked.matchAll(/(?<![\w$.])expect\s*\(/g)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const close = matchClose(masked, open);
    if (close < 0) continue;
    const arg = masked.slice(open + 1, close);
    if (!NOW_DIFF.test(arg) && !elapsed.has(arg.trim())) continue;
    if (COMPARE.test(masked.slice(close + 1))) out.push(m.index ?? 0);
  }
  return out;
}

/** The file's own functions that await a tick (directly or through another such function). */
function tickHelpers(masked: string): Set<string> {
  const helpers = helpersOf(masked);
  const names = new Set<string>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const h of helpers) {
      if (names.has(h.name)) continue;
      const text = masked.slice(h.start, h.end + 1);
      const viaOther = [...names].some((n) => callsOf(masked, n, h.start + 1, h.end).length > 0);
      if (TICK.test(text) || viaOther) {
        names.add(h.name);
        grew = true;
      }
    }
  }
  return names;
}

/** An `if (…) break` or `if (…) return` in a loop's body: the loop's real condition. */
function breaksOnCondition(body: string): boolean {
  for (const m of body.matchAll(/(?<![\w$.])if\s*\(/g)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const close = matchClose(body, open);
    if (close < 0) continue;
    const after = body
      .slice(close + 1)
      .trimStart()
      .replace(/^\{\s*/, "");
    if (/^(break|return)\b/.test(after)) return true;
  }
  return false;
}

/** Loops that await a tick while they check a condition (rule 4), by their start. */
function tickPolls(masked: string): number[] {
  const helpers = [...tickHelpers(masked)];
  const awaitsTick = (text: string) =>
    /\bawait\b/.test(text) &&
    (TICK.test(text) || helpers.some((n) => new RegExp(`(?<![\\w$.])${n}\\s*\\(`).test(text)));
  const out: number[] = [];
  for (const i of indexes(masked, LOOP)) {
    const isDo = masked.startsWith("do", i);
    let cond: string;
    let body: [number, number];
    if (isDo) {
      const open = masked.indexOf("{", i);
      const close = matchClose(masked, open);
      body = [open, close];
      const w = nextNonSpace(masked, close + 1);
      if (!masked.startsWith("while", w)) continue;
      const p = masked.indexOf("(", w);
      cond = masked.slice(p + 1, matchClose(masked, p));
    } else {
      const p = masked.indexOf("(", i);
      const close = matchClose(masked, p);
      const header = masked.slice(p + 1, close);
      cond = masked.startsWith("for", i) ? (splitTop(header, ";")[1] ?? "") : header;
      const bodyAt = nextNonSpace(masked, close + 1);
      body = [
        bodyAt,
        masked[bodyAt] === "{" ? matchClose(masked, bodyAt) : statementEnd(masked, bodyAt),
      ];
    }
    const text = masked.slice(body[0], body[1] + 1);
    const checks = (cond.trim() !== "" && !COUNT_ONLY.test(cond)) || breaksOnCondition(text);
    if (checks && awaitsTick(text)) out.push(i);
  }
  return out;
}

export function scanDiskRaces(src: string, file: string): DiskRace[] {
  const code = stripComments(src);
  const masked = maskStrings(src);
  const starts = lineStarts(src);
  const found: DiskRace[] = [];
  const add = (index: number, rule: DiskRaceRule) =>
    found.push({ line: lineAt(starts, index), rule });

  if (isUnitTest(file)) {
    const specs = imports(code);
    const disk = specs.some((s) => FS_MODULES.has(s) || STORE_SPEC.test(s));
    if (disk) for (const i of indexes(masked, MOVE_TIME)) add(i, "fake-timers-real-fs");
    if (disk || specs.some((s) => IO_HELPER.test(s))) {
      for (const i of tickPolls(masked)) add(i, "tick-poll");
      const lines = src.split("\n");
      for (const i of wallClocks(masked)) {
        const n = lineAt(starts, i);
        const marked = [lines[n - 1], lines[n - 2]].some((l) => WALL_CLOCK_MARK.test(l ?? ""));
        if (!marked) add(i, "wall-clock");
      }
    }
  }

  if (isUnitTest(file)) {
    // rule 3 in a unit test: a poll whose callback reads a file
    const a = analyse(code, masked);
    for (const i of indexes(masked, POLL)) {
      const open = masked.indexOf("(", i);
      const first = splitTop(masked.slice(open + 1, matchClose(masked, open)), ",")[0] ?? "";
      if (readsIn(a, masked, open + 1, open + 1 + first.length).length > 0) add(i, "poll-file");
    }
  }

  if (isIntegration(file)) {
    const a = analyse(code, masked);
    const drivesApp =
      file.endsWith(".test.ts") &&
      (imports(code).some((s) => /(^|\/)app-harness(\.js)?$/.test(s)) ||
        /\blaunchApp\s*\(/.test(masked));
    // a read in a poll's callback is reported once, as the poll
    const polls: [number, number][] = [];
    for (const i of indexes(masked, POLL)) {
      const open = masked.indexOf("(", i);
      const close = matchClose(masked, open);
      const first = splitTop(masked.slice(open + 1, close), ",")[0] ?? "";
      const from = open + 1;
      if (readsIn(a, masked, from, from + first.length).length > 0) {
        add(i, "poll-file");
        polls.push([from, from + first.length]);
      }
    }
    const inPoll = (e: number) => polls.some(([f, t]) => e >= f && e < t);
    if (drivesApp) {
      for (const [from, to] of blocks(masked)) {
        const settles = [
          ...indexes(masked, SETTLE, from, to),
          ...[...a.settlers].flatMap((n) => callsOf(masked, n, from, to)),
        ];
        const launched = firstLaunch(a, masked, from, to);
        const events = [
          ...readsIn(a, masked, from, to).filter((e) => e > launched && !inPoll(e)),
          ...indexes(masked, KILL, from, to),
        ];
        const writes = writesIn(a, masked, from, to);
        // a settle covers what comes after it, up to the test's next write
        const covered = (e: number) =>
          settles.some((s) => s < e && !writes.some((w) => w > s && w < e));
        for (const e of events) if (!covered(e)) add(e, "read-without-settled");
      }
    }
    src.split("\n").forEach((text, n) => {
      const marker = text.search(/\/\/\s*wait-loop\b/);
      if (marker < 0) return;
      const at = (starts[n] as number) + marker;
      const loop = loopAround(masked, at);
      if (loop && readsIn(a, masked, loop[0], loop[1]).length > 0) add(at, "poll-file");
    });
  }

  const seen = new Set<string>();
  return found
    .filter((f) => {
      const key = `${f.line}:${f.rule}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((x, y) => x.line - y.line);
}

/**
 * Compares each file's findings with the opt-out list, by the line's code (trimmed, comments
 * removed; a line found twice is listed twice). `over`: a finding not listed; `stale`: a listed
 * line the file no longer has (the list only shrinks); `noReason`: an entry without a reason.
 */
export function checkDiskRaces(
  files: Record<string, string>,
  optOuts: readonly DiskRaceOptOut[],
): { over: string[]; stale: string[]; noReason: string[] } {
  const over: string[] = [];
  const stale: string[] = [];
  const all = new Set([...Object.keys(files), ...optOuts.map((o) => o.file)]);
  for (const file of all) {
    const src = files[file] ?? "";
    const lines = stripComments(src)
      .split("\n")
      .map((l) => l.trim());
    const generic = (text: string) =>
      /[([{,]$/.test(text) || lines.filter((l) => l === text).length > 1;
    const left = optOuts
      .filter((o) => o.file === file)
      .map((o) => (o.next === undefined ? o.line : `${o.line} ⏎ ${o.next}`));
    for (const f of scanDiskRaces(src, file)) {
      const own = lines[f.line - 1] ?? "";
      const text = generic(own) ? `${own} ⏎ ${lines[f.line] ?? ""}` : own;
      const i = left.indexOf(text);
      if (i >= 0) left.splice(i, 1);
      else over.push(`${file}:${f.line}: ${f.rule} not listed: ${text}`);
    }
    for (const s of left) stale.push(`${file}: lists a line it no longer has: ${s}`);
  }
  const noReason = optOuts.filter((o) => !o.reason.trim()).map((o) => `${o.file}: ${o.line}`);
  return { over, stale, noReason };
}
