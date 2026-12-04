/**
 * The lines the disk-race guard (scripts/test/no-disk-races.test.ts, rules in
 * scripts/test/disk-race-scan.ts, issue #113) still allows: each listed by its file and the code
 * on its line (trimmed, comments removed), with the reason; a generic line (one that ends open,
 * like `await vi.waitFor(`, or appears twice in the file) also by the line after it (`next`). A
 * line found twice is listed twice.
 * The guard fails on a finding that is not listed and on a listed line the file no longer has,
 * so the list only shrinks.
 *
 * Instead of an entry: in a unit test, move fake time with `fakeTimeIo`
 * (test/unit/helpers/fake-time-io.ts); in an integration test, `await app.whenSettled()` before
 * reading the profile's or the project's files or killing the app, then read once.
 */
/** One allowed line: the shape of disk-race-scan.ts's DiskRaceOptOut. */
type DiskRaceOptOut = { file: string; line: string; next?: string; reason: string };

const UNIT = "apps/desktop/test/unit";
const IT = "apps/desktop/test/integration";

const OTHER_TESTS_FS =
  "not a race: the fake-time test touches no file; node:fs (or the store) is for other tests " +
  "in the file.";
const PROJECT_WATCH =
  "debt: ProjectSession's real work (fs.watch events, the existence check, the reload's reads " +
  "and esbuild bundle) does not go through FileIo, so fakeTimeIo cannot count it. `until()` " +
  "waits on the effect, bounded in real time; the fixed advances only check that nothing " +
  "happens (no 'gone', nothing after close), which a slow disk cannot make fail. " +
  "Issue #129 (a watch and io seam for ProjectSession) removes these.";
const CRASH_REPORTS =
  "debt: main writes a crash report from the page's error event or the renderer's death, " +
  "which whenSettled does not count (and after a renderer crash the page cannot answer it); " +
  "no signal says a report is written, so the test polls the diagnostics folder. A test hook " +
  "naming written reports would remove these: issue #128.";
const DIAG_LOG =
  "debt: main logs a panel's badge crash to the diagnostics log without a signal the test can " +
  "wait on; the poll reads the log until the line is there. Issue #128.";
const EDITOR_LOG =
  "the file is written by a stand-in editor, a separate process the app starts and does not " +
  "wait for; no app signal says it finished, so the test polls its log, then reads it once.";
const RENDER_HOST_LOGS =
  "waitForLog and waitForReports: the session log and crash reports of a render-host process, " +
  "which has no event for them (also listed as wait-loops in sleep-opt-outs.ts).";

export const DISK_RACE_OPT_OUTS: DiskRaceOptOut[] = [
  {
    file: `${UNIT}/layout-overlay.test.ts`,
    line: "vi.advanceTimersByTime(200);",
    reason: `${OTHER_TESTS_FS} (readFileSync reads the CSS sources)`,
  },
  {
    file: `${UNIT}/locales.test.ts`,
    line: "await vi.advanceTimersByTimeAsync(2000);",
    reason: OTHER_TESTS_FS,
  },
  {
    file: `${UNIT}/locales.test.ts`,
    line: "await vi.advanceTimersByTimeAsync(1000);",
    reason: OTHER_TESTS_FS,
  },
  {
    file: `${UNIT}/smoke-hook.test.ts`,
    line: "vi.advanceTimersByTime(120_000);",
    next: "expect(lines).toEqual([]);",
    reason: OTHER_TESTS_FS,
  },
  {
    file: `${UNIT}/smoke-hook.test.ts`,
    line: "vi.advanceTimersByTime(120_000);",
    next: "expect(exits).toEqual([0]);",
    reason: OTHER_TESTS_FS,
  },
  {
    file: `${UNIT}/smoke-hook.test.ts`,
    line: "vi.advanceTimersByTime(59_999);",
    reason: OTHER_TESTS_FS,
  },
  {
    file: `${UNIT}/smoke-hook.test.ts`,
    line: "vi.advanceTimersByTime(1);",
    reason: OTHER_TESTS_FS,
  },
  {
    file: `${UNIT}/project-session.test.ts`,
    line: "await vi.advanceTimersByTimeAsync(stepMs);",
    reason: PROJECT_WATCH,
  },
  {
    file: `${UNIT}/project-session.test.ts`,
    line: "await vi.advanceTimersByTimeAsync(1000);",
    next: 'expect(got.some((p) => p.reason === "gone")).toBe(false);',
    reason: PROJECT_WATCH,
  },
  {
    file: `${UNIT}/project-session.test.ts`,
    line: "await vi.advanceTimersByTimeAsync(1000);",
    next: "expect(s.isWatching).toBe(false);",
    reason: PROJECT_WATCH,
  },
  {
    file: `${IT}/app-checks.test.ts`,
    line: "await vi.waitFor(",
    next: '() => expect(readFileSync(log, "utf8").split("\\n").length).toBeGreaterThan(2),',
    reason: EDITOR_LOG,
  },
  {
    file: `${IT}/app-checks.test.ts`,
    line: 'const [flag, line, file] = readFileSync(log, "utf8").trim().split("\\n");',
    reason: EDITOR_LOG,
  },
  {
    file: `${IT}/app-crash.test.ts`,
    line: 'await vi.waitFor(() => expect(reportProcs(diagnosticsDir)).toEqual(["ui"]), {',
    next: "timeout: INPUT_WAIT_MS,",
    reason: CRASH_REPORTS,
  },
  {
    file: `${IT}/app-crash.test.ts`,
    line: 'await vi.waitFor(() => expect(reportProcs(diagnosticsDir)).toEqual(["ui"]), {',
    next: "timeout: INPUT_WAIT_MS,",
    reason: CRASH_REPORTS,
  },
  {
    file: `${IT}/app-crash.test.ts`,
    line: 'await vi.waitFor(() => expect(reportProcs(diagnosticsDir)).toEqual(["ui", "ui"]), {',
    next: "timeout: INPUT_WAIT_MS,",
    reason: CRASH_REPORTS,
  },
  {
    file: `${IT}/app-crash.test.ts`,
    line: 'await vi.waitFor(() => expect(reportProcs(diagnosticsDir)).toContain("ui"), {',
    next: "timeout: OPEN_WAIT_MS,",
    reason: CRASH_REPORTS,
  },
  {
    file: `${IT}/app-crash.test.ts`,
    line: 'await vi.waitFor(() => expect(reportProcs(diagnosticsDir)).toContain("ui"), {',
    next: "timeout: INPUT_WAIT_MS,",
    reason: CRASH_REPORTS,
  },
  {
    file: `${IT}/app-crash.test.ts`,
    line: 'await vi.waitFor(() => expect(reportProcs(diagnosticsDir)).toEqual(["worker"]), {',
    next: "timeout: OPEN_WAIT_MS,",
    reason: CRASH_REPORTS,
  },
  {
    file: `${IT}/app-output.test.ts`,
    line: "const report = await vi.waitFor(",
    next: "() => {",
    reason: CRASH_REPORTS,
  },
  {
    file: `${IT}/app-look.test.ts`,
    line: "await vi.waitFor(",
    next: "() => expect(log()).toMatch(/panel tab crashed.*test\\.badged.*badge on purpose/),",
    reason: DIAG_LOG,
  },
  {
    file: `${IT}/app-harness.test.ts`,
    line: "await a.crashRenderer();",
    reason:
      "the point of the test: the renderer crashes while a settle is waiting in the page, so " +
      "a whenSettled before it would end the very wait under test; nothing is read after.",
  },
  {
    file: `${IT}/render-host.test.ts`,
    line: "await new Promise((r) => setTimeout(r, 100));",
    next: "}",
    reason: RENDER_HOST_LOGS,
  },
  {
    file: `${IT}/render-host.test.ts`,
    line: "await new Promise((r) => setTimeout(r, 100));",
    next: "}",
    reason: RENDER_HOST_LOGS,
  },
];
