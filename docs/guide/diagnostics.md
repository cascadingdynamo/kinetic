# Diagnostics: logs and crash reports

When something unexpected goes wrong (a crash, not a normal Problem in your project), the app writes a log and a crash report to one folder on your computer. Nothing is sent anywhere.

## Where the folder is
The CLI and the desktop app run inside Electron and use the Kinetic user-data folder:
- Linux: `$XDG_CONFIG_HOME/Kinetic/diagnostics` (usually `~/.config/Kinetic/diagnostics`).
- macOS: `~/Library/Application Support/Kinetic/diagnostics`.
- Windows: `%APPDATA%\Kinetic\diagnostics`.

Code that runs in plain Node (no Electron, e.g. tools and unit tests) uses `$XDG_STATE_HOME/kinetic/diagnostics` (usually `~/.local/state/kinetic/diagnostics`) on Linux, `~/Library/Application Support/kinetic/diagnostics` on macOS and `%LOCALAPPDATA%\kinetic\diagnostics` on Windows.

Set `KINETIC_DIAGNOSTICS_DIR` to use a different folder (tests do this). `npm run cli -- diagnostics path` prints the folder in use.

Inside it: the logs folder has one file per run (JSON lines, newest 20 kept) and the crashes folder has one folder per crash.

## The Output log
Separate from crash logs, the app keeps one Output log per run (one app launch): the user's own code and project errors and events. It is JSON lines in `run-*.jsonl` in the `output` folder inside the diagnostics folder, and `latest.jsonl` there always holds the current run, so an agent knows where to look. How many runs are kept and where a run stops growing are settings (`kinetic.output.runsKept`, default 10, and `kinetic.output.runSizeMb`, default 2 MB), read when a run starts, so a change applies from the next launch (`outputLimits` in `apps/desktop/src/main/output-log.ts`). The current run's file is never pruned, even when another run file is dated later (a clock that was ahead). The home folder is hidden as `~`.

## What is in a crash report
`crashes/<id>/report.json` records what happened (kind, message, stack), the app version, OS, architecture, Node/Electron/Chromium versions and the graphics status, the last 50 edit operations (names and ids only), the last 200 log lines of that run, and, for the window app, the last 50 Output entries of the run. The OS is named in words (for example "Windows 11 Pro"); graphics is one line such as "GPU compositing on, WebGL on, rasterization off". A native crash dump, if any, is saved in a native subfolder of the crashes folder and named in the report.

The report viewer always shows everything in the report, including its Output entries. The two checkboxes decide only what "Copy as text" copies, and both are settings (`kinetic.output.reportIncludeOutput` and `kinetic.output.reportIncludeSystem`, ticked by default), so the next report starts from the last choice; if the choice can't be saved, it still holds for that report: "Include output log" keeps or drops the Output entries, and "Include system info (OS, graphics, runtime versions)" keeps or drops the OS, graphics and Node/Electron/Chromium lines. The Kinetic version always stays in the header, because a report can't be acted on without it. A report with no Output entries (from the command line, or older ones) shows "Include output log" greyed out, with the reason in its tooltip.

Reports contain no project content such as prop values or file text, with one exception: the Output entries are your own error messages, which can quote your code or text. Only your home folder is hidden in them (as `~`). Untick "Include output log" before sharing a copied report if that matters.

## Privacy
Everything stays local. Other destinations (for example handing a report to Claude or opening a GitHub issue) plug in later as sinks; any sink that sends data off the machine must hide your home folder path (`redactPaths` replaces it with `~`).

## The render host
The hidden render window and its worker send their log lines and crashes to the main process, which writes them here. Because component code runs in the worker, main ignores malformed events and limits floods: per render job, one report per distinct error (at most 5) and at most 200 log lines; repeats and drops are summed up in one warning. Events outside any job get the same limits per rolling minute. An uncaught error or unhandled rejection in the worker is a crash report with `proc: "worker"`, in the host page `proc: "host"`. A worker stopped by the watchdog is only a warning in the log. If the render window's process dies, the report has kind `renderer-gone`. In every Electron process that starts diagnostics (the CLI and the desktop app), Electron's native crash reporter is on with uploads off; its dumps go to the native subfolder, and a dead render or child process is a crash report even in the middle of a CLI command. Details: [rendering](rendering.md).

## The desktop app: "closed unexpectedly"
The window app writes its reports with `proc: "app"` (its main process) or `proc: "ui"` (the window's page, which sends its own errors and unhandled rejections to main; the page never writes files). The preview worker's crashes and watchdog stops arrive as `proc: "worker"`. The page passes the worker's events on a separate channel and main labels every one of them `worker`, whatever they claim, so component code can't make a report look like the window's.

A small file in the user-data folder, `session.marker`, says whether the last window session ended normally. If it did not (the app was killed, crashed or lost power), or an `app` or `ui` report was written after its last clean quit, the next launch shows "Kinetic closed unexpectedly last time" with View report, Open diagnostics folder, Reopen project and Dismiss. The project that was open is not reopened on its own that time. A normal quit (the window closed, Ctrl+C, SIGTERM) first saves the window's bounds and then waits for every settings, state and project-local write still in flight or folded behind one, all within one bound: 5 s, plus 20 file steps' worth (the most the slowest store can still owe) in the test-only slow-disk mode (`finishQuitWrites` and `flushBoundMs` in `apps/desktop/src/main/store-flush.ts`, held in `before-quit` by `holdQuitForWrites`, since `will-quit` can't wait). A quit that an open question then cancels waits for the writes again the next time. A write still running then is logged and the quit goes on, the old file whole; in the integration tests that quit fails with "settings writes still running at quit". Logging off or shutting down is a normal quit: Linux sends SIGTERM, and Windows, which sends neither SIGTERM nor `will-quit`, sends the window's `session-end`. Electron ends the process as soon as that event's listeners return, so main does everything there synchronously: it marks the session clean, then writes the settings and state files (pending changes and the window's bounds included), the open project's .kinetic/prefs.json (pending changes included) and the buffered log lines (`apps/desktop/src/main/session-end.ts`). Reports from `cli`, `host` and `worker` never count, and CLI runs never touch the marker. An error in the window's page that it survived (`ui`, written before a normal quit) shows no dialog. If the window's page process dies, though, main writes a second small file, unseen-crash.json, in the user-data folder and reloads the page, which shows a toast saying so (`app.notice.restarted`). Every later launch shows the dialog, even after a normal quit, until the user clicks Dismiss (or Reopen project), which deletes that file. The report viewer is read-only; "Copy as text" copies the report with your home folder hidden.

## Exit code
A crash in the CLI exits with code 70 after the report is written. Expected failures are not crashes: project errors exit 1, usage errors 2.

## Where the code lives
All of it is in `apps/desktop/src/diagnostics/`. Read reports from the command line with `npm run cli -- diagnostics list`, `show <id>` or `path` ([CLI reference](../generated/cli.md#diagnostics)).

## Release smoke hook
Set `KINETIC_SMOKE=1` when starting the window app (an installed package, an AppImage or `npm run desktop:dev`) and it checks itself: once the UI has started (the shell has rendered and finished its start-up setup, connecting to main last, not just the page loaded) it prints one JSON line to stdout and exits 0, for example `{"languages":["en"],"language":"en","menu":["Kinetic","File",…],"smoke":"ok","userData":"/home/you/.config/Kinetic","sandbox":true}`. `sandbox` is false when Chromium runs with `--no-sandbox`. `languages` are the language files the build has (English always), `language` the stored language setting and `menu` the menu bar's words as shown; if those can't be read the line is still ok and says why in `factsError`. If the UI has not started within 60 seconds it prints `{"smoke":"fail","reason":"..."}` and exits 1. Without the variable nothing changes. The release workflow runs every package this way before publishing.
