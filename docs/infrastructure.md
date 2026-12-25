# Infrastructure reference

A place to keep ideas for making wrong behaviour easier to detect, observe, reproduce, contain and recover from. It says what Kinetic already has, what is planned, what is missing, and what would justify building more.

**This is a reference, not a plan.** On 2026-12-16 the owner approved each idea's *smallest useful step* for its home in the table below. Anything larger still waits for what its **Build when** names, and for the owner. [ROADMAP.md](../ROADMAP.md) owns the order of work, issues own their own details, and [decisions/](decisions/) owns what was decided. If this page disagrees with one of them, they win. Features come first, and there is no infrastructure milestone.

Checked against the code and the open issues on 2026-12-16, at `81319b1b` (after v0.34.1, with the MCP server still being built). Anything on an unmerged branch counts as planned.

Updated the friction report in section 7, agent evaluations in section 16 and release integrity in section 17 on 2026-12-18, and sections 2 and 3 for the app's export on 2026-12-22.

## How to use this page
- **Designing a milestone:** read the rows with that home. Their smallest steps are approved, so plan them with the features they touch. Anything larger is a candidate, and adding it is the owner's decision.
- **Something went wrong twice:** look here for the small step that fits, before designing something new.
- **An idea becomes real work:** file an issue when its milestone is designed, link it here and shorten the entry. Don't file issues for the rest.
- **Facts went stale:** correct the entry and the date above.

**Status words.** *Established*: built and relied on. *Partial*: real parts exist, with gaps. *Planned*: an issue, a decision or an approved scope covers it. *Future*: useful under the stated condition. *Unnecessary*: don't build it.

**Cost** is build, then upkeep: S (days of small changes), M (one planned task or a few), L (a project of its own). These are judgements, not measurements.

## Overview
The homes are the owner's provisional placement (2026-12-16): where each step belongs, not a date.

| # | Idea | Status | Natural home | Cost | Smallest useful step |
|---|---|---|---|---|---|
| 1 | [Service boundaries](#1-service-boundaries) | Established, uneven | Incrementally, where needed | S / S | Split a file when a feature has to change it |
| 2 | [Lifecycle management](#2-lifecycle-management) | Partial | M4–M5 | M / S | Done (M4): the app's export joins the one ending |
| 3 | [Background jobs](#3-background-jobs-and-resource-ownership) | Partial | M4 | M / S | Done (M4): the status bar display and the export in the list |
| 4 | [Fault isolation and supervision](#4-fault-isolation-and-supervision) | Partial, rest planned | M5 | L / M | The cheap items of #16 |
| 5 | [Fault injection](#5-fault-injection) | Partial | After the milestones; the first step in M4 | M / M | Failure tests for M4's import and export |
| 6 | [Structured tracing](#6-structured-tracing) | Partial | M6 | M / S | One request id in the log lines |
| 7 | [Developer diagnostics](#7-developer-diagnostics) | Partial, rest planned | M6 | M / M | The task view in #137 |
| 8 | [Record and replay](#8-record-and-replay) | Future | M7 or afterward | L / M | A test helper that replays saved operations |
| 9 | [Continuous fuzzing](#9-continuous-fuzzing) | Partial | After the milestones | M / S | One command that runs today's fuzz tests for longer |
| 10 | [Mutation testing](#10-mutation-testing) | Partial, by hand | After the milestones | S / M | One trial on one rule file |
| 11 | [Performance laboratory](#11-performance-laboratory) | Partial | M6 | M / M | Keep the numbers that are already measured |
| 12 | [Interface auditing](#12-interface-auditing) | Established, gaps | M5 or afterward | M / M | Run the look tests once per built-in theme (M5) |
| 13 | [Compatibility laboratory](#13-compatibility-laboratory) | Partial | Ongoing after stable releases; the first step at the next format change | S / S | Keep one real project for each format |
| 14 | [Plugin conformance](#14-plugin-conformance) | Partial | M5 or afterward | M / M | #218 and #226, then faulty test plugins |
| 15 | [Stable and experimental APIs](#15-stable-and-experimental-apis) | Established for one API | After API 1.0 | S / M | Nothing until 1.0 |
| 16 | [Agent evaluations over time](#16-agent-evaluations-over-time) | Partial | MCP–M7 | M / M | Keep each run's results with its versions |
| 17 | [Release integrity](#17-release-integrity) | Partial | Incrementally or afterward | S / S | A scheduled check for known vulnerabilities |

**What not to build** is gathered [at the end](#not-worth-building).

## Architecture

### 1. Service boundaries
**Today.** Three layers with downward-only dependencies, and bans on imports between areas, checked by `npm run arch`. Registries own panels, commands, overlays, windows, settings, templates, operations and modifiers (see the table in [CLAUDE.md](../CLAUDE.md)). Much of main takes its dependencies as plain arguments, so it is tested without Electron: `apps/desktop/src/main/end-run.ts`, `apps/desktop/src/main/liveness.ts`, `apps/desktop/src/main/restart.ts`.

**Missing.** Nothing structural. The one uneven spot is size: `apps/desktop/src/main/ipc.ts` has about 1,430 lines and `apps/desktop/src/main/window-app.ts` about 750, and most new main-process features touch them.

**Benefit.** Local changes and tests without a window. Kinetic already gets most of it.

**Build when** a feature must change one of those files, or two parallel branches keep conflicting in it. Then move that area's handlers into their own file, in that feature's PR. M4's import and export handlers are the likely first case.

**Verdict.** A dependency injection framework is unnecessary: arguments already do that job.

### 2. Lifecycle management
**Today.** Ending is the strong half. Every way out runs one sequence with a time limit, except a Windows logoff or shutdown, which saves at once (`apps/desktop/src/main/end-run.ts`; [app shell](guide/app-shell.md#ending-the-app)). Leaving a project goes through one gate. Extensions start after the settings and language load, and a failed one can't stop the window ([ADR 0007](decisions/0007-extension-api.md)).

**Planned.** Stopping agents first (#124), shown, hidden and closed panels (#135), extension work only while something watches it (#136), lazy activation (#138), and closing that waits for the project's backup copy (#283, PR #382).

**Missing.** Startup has an order but no measured stages: nothing records how long each takes.

**Build when** M4 adds exports that outlive a click, and M5 adds plugins that start. Each should join the existing sequence instead of adding a second one.

**Verdict.** A general stage machine is unnecessary. The stages in use are few and have owners.

### 3. Background jobs and resource ownership
**Today.** Imports and the app's export run in the one list of running jobs (`apps/desktop/src/main/jobs.ts`) with progress and cancel in the status bar, and the ending stops them ([app shell](guide/app-shell.md#exporting-from-the-app)). The project can be edited while it is exported. Command-line export has progress, cancel and cleanup of partial files (`apps/desktop/src/main/export-partial.ts`). Waveforms, snapshots and Preview frames each manage their own work.

**Planned.** A tray icon while work goes on without a window (#184). A queue of exports (#66) has no date.

**Missing.** Nothing beyond the plan. Priorities, retries and shared limits have no user yet.

**Benefit.** One place for progress, cancel and shutdown.

**Build when** a second kind of long job arrives (import, proxies, transcription). Add only what both need. A limit on how many run at once belongs here once two jobs compete for the same machine. Retries belong to the job that knows whether repeating is safe.

**Verdict.** The one list was worth it. A general scheduler is speculative.

## Resilience

### 4. Fault isolation and supervision
**Today.** What happens when a part fails:

| Part | What Kinetic does |
|---|---|
| A component's `draw` hangs | Stops the worker after 3 s, draws that clip as a placeholder, keeps it off until its code changes |
| The render page freezes or dies | Heartbeat, then a new page with growing waits, then gives up with a clear error |
| The window's page crashes | Reloads the page, up to three times, and offers the crash report |
| The app is killed | Says so at the next launch, and doesn't reopen the project by itself |
| A panel crashes | Stays inside its panel, with Try Again |
| An extension fails to start | Its registrations are undone, with a notice |
| An export stops | The partial file is removed; a later export clears what a hard kill left, and what a pulled drive left if it can still tell that it is Kinetic's. A full drive, a drive that is gone and a video that can't be replaced each have their own message |
| A project save fails | The change is kept and can be retried |
| Two programs write at once | One lock, and a stale one is recognised |

Details: [rendering](guide/rendering.md), [diagnostics](guide/diagnostics.md).

**Planned.** Naming the extension behind an error, switching off one that keeps failing, safe mode after two crashes, and later a worker for each extension (#16). Storage errors and hardware limits (#17).

**Missing.** No general memory limit: a component that allocates without end is stopped only if it also hangs or crashes the worker. Single cases are handled: waveforms have size and length limits, [sounds are decoded in short stretches](guide/rendering.md#sound-files), each file in a worker with a time limit, and long exports will go to disk as they are made (#441). Video decoders don't exist yet and will need the same treatment as `draw`.

**Build when** M4 adds decoders ([ADR 0015](decisions/0015-clip-sources.md) already puts them under the same watchdog) and M5 adds outside code. A memory limit needs a real case first.

**Verdict.** Finish #16. A supervisor for everything is unnecessary: each row above has an owner that knows how to recover.

### 5. Fault injection
**Today.** The settings stores, the project writer and the snapshots reach the disk through one replaceable set of steps, `FileIo` in `apps/desktop/src/main/atomic-file.ts`. Tests use it to fail, hold or delay single steps. `KINETIC_SLOW_IO` delays every step, and four CI jobs run the app that way. Other tests kill pages, hang components, pretend the disk is full, pull an export's folder away and race two processes.

The app-wide "try to break it" review ran on 2026-12-17. [Its page](research/2026-12-21-break-it-review.md) lists the fixes, the seeded tests that stay and what wasn't covered.

**Missing.** Exports write outside that seam (with some replaceable steps of their own for tests), while imports (`apps/desktop/src/main/import-files.ts`) go through it. There is no list of which failures are covered.

**Benefit.** Proof that work survives, where a bug costs the most.

**Build when** a new kind of file work arrives. Give it the same seam from its first commit: in M4, "disk full halfway through an export" and "drive pulled out during an import". A broad campaign waits for the milestones to finish.

**Verdict.** Extend the seam. A separate fault framework would duplicate it.

## Observability

### 6. Structured tracing
**Today.** The log is JSON lines for each run. Every edit in History has an author and, for agents, a request. Crash reports keep the last 50 edits without their values. When closing takes too long, the log names the file step that held it (`traceIo` in `apps/desktop/src/main/atomic-file.ts`).

**Missing.** Render jobs have a number that reaches crash reports, but not ordinary log lines. Nothing else connects one action across the page, main and the worker. Timings are kept only where one feature needs them: those file steps, and an export's render time.

**Benefit.** Answers "why was that slow?" without guessing. It matters most for problems that cross processes, such as an agent's edit that lands while the app saves.

**Build when** two bugs needed timing notes added by hand across processes, or when M6 starts measuring.

**Small step.** Extend the render jobs' number: pass one id along with every request and write it in the existing log lines, with start and end. That gives most of the value, with no new store. Use the browser's own `performance.measure` in the page, so Chromium's profiler shows it too.

**Verdict.** Future, in M6. Keep it local. OpenTelemetry's naming can be borrowed; its collector and exporters are unnecessary for one app on one computer.

### 7. Developer diagnostics
**Today.** Output, Live Checks, the crash report viewer, `kinetic diagnostics`, and a badge when the Preview drops frames. The integration tests already read memory and process figures. For Kinetic's own tools, `kinetic mcp --dev` records where agents struggle and [`kinetic friction`](generated/cli.md#friction) prints the local report (#74).

**Planned.** A task view: what runs, what it costs, its errors and an off switch (#137). Reports for plugins belong to M5 (#74).

**Missing.** Memory, writes still under way and startup times aren't visible in the app (changes that failed to save are).

**Build when** #135 and #136 give it something true to show. Startup and activation times are cheap to add once plugins exist.

**Small step.** Let `kinetic diagnostics` print the same facts as text, so agents get them too.

**Verdict.** Make #137 the one place, in M6 or with the plugins in M5. A second developer workspace beside it would compete. It stays out of normal editing.

### 8. Record and replay
**Today.** The parts exist. Every edit is data with an exact inverse, revisions name each state, `kinetic apply` runs operations from a file, and frames on one machine repeat exactly.

**Missing.** Nothing stores a session's operations with their values. Crash reports leave values out on purpose, for privacy.

**What replay can promise.** The same operations on the same starting project give the same project. It can't promise to repeat timing, races, focus, the graphics card or another program's writes. A mismatch is still useful, because it shows the cause lies outside the operations.

**Benefit.** A reported "Undo broke my project" becomes a failing test.

**Build when** two real project bugs couldn't be reproduced from their reports, or M7 makes people and agents edit together for long sessions.

**Small step.** A test helper that takes a starting project and a list of operations, replays them, and compares each revision. The fuzz tests could save their failures in the same form.

**Privacy.** A recording holds the project's text. It has to be off by default, local, limited in size, and say what it contains.

**Verdict.** Project replay is a good project for after M7. Replaying the whole app is unnecessary.

## Verification

### 9. Continuous fuzzing
**Today.** Seeded random tests run on every commit. They cover operations, Undo and Redo, the conflict rule, text edits that keep a file's bytes, placement and docking (`packages/project/test/random-edits.ts` makes the edits). A failure can be repeated from its seed. `KINETIC_FUZZ_SEEDS` runs two of them for longer, the History test has its own setting (`R282_SEEDS`), and the rest have fixed counts.

**Done once.** #78 fuzzed files, the bridge, the agent tools, keyboard and docking, and kept tests for the faults it found ([what it tried](research/2026-12-21-break-it-review.md)). The extension API was only read.

**Missing.** One way to run everything for an hour. Automatic shrinking of a failing case. Settings, component props and MCP inputs aren't covered the same way.

**Benefit.** Proven here: the review behind #78 found an Undo hole with 200,000 generated cases that ordinary tests had missed, and a property test found #303.

**Build when** the milestones are done. #78's page shows which targets gave results. Plugin manifests join once they exist.

**Small step.** The same seed setting in every fuzz test, and one script that runs them all and prints the failing seeds.

**Verdict.** Future, after the milestones, with the script any time. Try `fast-check` for shrinking before writing that by hand. Randomised clicking through the whole window is poor value: slow, and failures are hard to read.

### 10. Mutation testing
**Today.** Partly by hand: reviewers can break key lines and see whether a test fails, which isn't a written rule. The repository's own guards carry tests that plant a mistake.

**Missing.** A tool, and a score for a whole file.

**Build when** a rule that tests claimed to cover breaks anyway, or the manual step misses something.

**Small step.** One run of an established tool such as StrykerJS on a pure file where a mistake is costly, for example `packages/project/src/conflicts.ts`. The pure packages suit it: their tests are fast and need no window. Whether it supports this repository's test runner version hasn't been checked.

**Cost.** Upkeep is the real price: survivors that don't matter must be read each time. So run it now and then on named files, never on every commit, and set no target score.

**Verdict.** Future, after the milestones. Good value for `packages/project`; poor value for UI code.

### 11. Performance laboratory
**Today.** The Timeline has a ceiling of 50 ms for any single task with 4,000 clips, run with no other test app open. Other tests count work instead of time, after clock-based ones kept failing on busy machines (#121, #160). Exports report how long rendering took.

**Planned.** Measuring the machine and choosing settings (#17), Shadow and Blur without a graphics card (#125), caching and parallel export (#224).

**Missing.** History. Nothing records startup, memory over a long session, export speed or save time from one release to the next.

**Lesson already learned.** Time limits in shared CI are noisy: one slow frame fails unrelated changes (#413). A laboratory should report and compare, not block merges.

**Build when** M6 starts, or a release is noticeably slower and nobody can say since when.

**Small step.** One script, one named computer, a few fixed projects, and a small results file for each release. Finding the commit can stay `git bisect` with that script.

**Verdict.** Future, in M6.

### 12. Interface auditing
**Today.** Design tokens and kit parts with guards against styling outside them, screenshots of the kit, real-window tests at several sizes including 4K at 170% interface size, a made-up language with longer text, reduced motion, and keyboard tests. Guide: [look](guide/look.md).

**Planned.** Remaining look guards (#24), one rule for accessible names that reads what a screen reader reads (#72), narrow panels (#376), target sizes (#329), a contrast check when a theme is installed (#42).

**Missing.** Themes don't exist yet, so nothing runs per theme. Damaged and read-only projects are tested for behaviour, less for layout.

**Build when** M5 adds the built-in themes.

**Small step.** Run the existing look tests and the contrast check once for each built-in theme, at one normal and one difficult size. Check shared rules (nothing clipped, focus visible, names present) and keep screenshots few, because they break on harmless changes (#312).

**Verdict.** Extend what exists. Every combination of theme, size, language and state is unnecessary.

## Compatibility and extension

### 13. Compatibility laboratory
**Today.** Each format change comes with a migration and its tests. Old files are kept in `packages/project/test/fixtures/`, with a real project as v0.19.2 saved it. Frozen copies of how v0.8.0 and v0.19.2 read files prove that older apps refuse newer projects safely. Upgrades keep a copy of the original, and unknown data is kept.

**Missing.** Most old files were written to test one rule, not saved by a real release. Nothing compares how an old project looks before and after an upgrade beyond the frames it resolves to. Reference frames are committed for Linux only, are exact only on the machine that made them, and aren't compared in CI.

**What to promise.** Exact: the same data, timing and resolved values. On one machine: the same pixels. Between machines: very close, not identical ([rendering](guide/rendering.md#tests)).

**Build when** the format changes next, which video footage probably does in M4 (ADR 0015 expects a new format version with the second clip source).

**Small step.** At every format change, keep one rich project saved by the last release before it: components, keys, effects, sound, settings. Never edit it. A few minutes each time, and it can't be recreated later.

**Verdict.** The small step is worth doing at the next format change. It is the cheapest item here, and the only one that gets harder by waiting.

### 14. Plugin conformance
**Today.** Every member of the extension API has a contract test, and the suite fails when the API changes without a new version. Hostile values, faked owners, oversized input and throwing callbacks are tested (`apps/desktop/test/contract/hardening.contract.test.ts`).

**Planned, required before plugins.** Frames that don't depend on their order (#218), and drawing that stays inside the declared box (#226; tested for Kinetic's own components, not yet a check anyone can run). Then isolation (#16), lazy activation (#138) and limits on what an extension's Undo may name (#262).

**Missing.** There is no plugin format, so no manifest, update or removal to test.

**Build when** the format exists. Its design should name the checks.

**Small step.** A handful of deliberately faulty test plugins: one that throws, one that hangs, one that never cleans up, one that lies about its size. They test Kinetic first and become examples for authors later.

**Verdict.** Build #218 and #226 so that anyone can run them on their own component: most of a kit for authors is then done. Certification is unnecessary.

### 15. Stable and experimental APIs
**Today.** One API, versioned, still 0.x, where any minor version may break. 1.0 comes after two features have lived behind it through one milestone unchanged ([ADR 0007](decisions/0007-extension-api.md)).

**Missing.** Nothing yet. 0.x already is the experimental stage.

**Build when** 1.0 is out, plugins by others depend on it, and a new capability needs trying in the open. Both conditions matter.

**Small step, then.** Mark single members as experimental, with a notice when a plugin uses them. No second API.

**Verdict.** Premature now.

### 16. Agent evaluations over time
**Today.** The [evaluations](superpowers/specs/2026-12-15-mcp-server-design.md#12-evals) have tasks, a runner and a baseline in `evals/mcp/`. At least a fifth of the tasks are held out from tuning. [Saved rounds](../evals/mcp/results/) record the Kinetic version, model, AI app and cost. The [automatic checks](guide/ax.md) cover refusals and tool descriptions. The [friction report](#7-developer-diagnostics) (#74) shows where agents struggle.

**Technique folders.** The [completed trial](research/2026-12-17-technique-guidance.md) (#415) found no clear gain in how many known faults agents corrected. It did not compare folder formats. The listing in `learn` stays as it is.

**Open question.** How easily can people revise an agent's work in the editor (#351)? The trial did not test this.

**Cost.** [One round](guide/ax.md#measured) before each release that changes agent tools, at most $2 (owner, 2026-12-17).

**Verdict.** Partial, from MCP to M7.

## Release

### 17. Release integrity
**Today.** Versions are computed from commits. A release is built from the exact commit whose checks passed, stays a draft until complete, and is published only after the packages were installed and started on real systems. The release workflow's permissions start at none. Dependencies are locked and updated monthly. GitHub shows a SHA-256 for every file. Decision: [ADR 0008](decisions/0008-packaging-and-release.md), guide: [packaging](guide/packaging.md).

| Practice | Status | Build when |
|---|---|---|
| Vulnerability check of dependencies | Missing | Any time. A scheduled run that reports; blocking would stop work on harmless findings |
| Licence audit | A unit test compares the production package names, versions and licences in `THIRD_PARTY_NOTICES.md` with the lockfile | Check bundled code outside the lockfile when updating dependencies. FFmpeg in the sound encoder has [checks of its own](guide/packaging.md#the-sound-encoders-source) |
| Signing | Planned for Windows (#30); Mac has no issue | Others download Kinetic |
| Testing upgrades and rollbacks | Missing; belongs with installing on restart (#694) | That is built. Include opening a newer project after going back |
| Proof of where a build came from | The [offline verifier](../apps/desktop/src/main/update-proof.ts) checks one release or Mac manifest against a pinned Sigstore trust root, its GitHub workflow on main, the numeric IDs of the repository and its owner, and the commit behind the release tag | Tested with the real v0.54.0 proof; the update notices and the verified download use it. On Mac both proofs for the same release are required |
| List of everything inside (SBOM) | Missing | Someone asks for one. It can be generated from the lockfile |
| Fixed build environment | Partial: pinned versions on GitHub's images | A build breaks because an image changed |
| Byte-identical builds | Unnecessary | Signing and packaging tools add dates, and nobody here would compare the results |

**Verdict.** Take the rows one at a time. Signing and upgrade tests belong with installing on restart (#694).

## Not worth building
Decided against for Kinetic unless the facts change:
- A dependency injection framework, a general event bus, separate services, or rebuilding the project store around a log of events. Operations and History already give the useful part.
- A general job scheduler before two kinds of jobs compete.
- Telemetry, a trace collector or any outside service. Diagnostics stay on the computer.
- Replay of the whole app, including its timing.
- Time limits that block merges on shared CI machines, and mutation or coverage targets.
- Every combination of theme, size, language and state.
- A second plugin API before 1.0, or plugin certification.
- Byte-identical release builds.

## If only a few of them happen
In order of value for their cost:
1. **Keep one real project at each format change** (13). It can't be done afterwards.
2. **Give new file work the existing failure seam from the start** (5), beginning with M4's import and export.
3. **Let new long work join the one ending and the one job list** (2, 3), so M4 doesn't create a second way.
4. **One command for longer fuzz runs** (9).
