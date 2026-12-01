# Diagnostics: logs and crash reports

When something unexpected goes wrong (a crash, not a normal Problem in your project), the app writes a log and a crash report to one folder on your computer. Nothing is sent anywhere.

## Where the folder is
- Linux: `$XDG_STATE_HOME/video-app/diagnostics` (usually `~/.local/state/video-app/diagnostics`).
- macOS: `~/Library/Application Support/video-app/diagnostics`.
- Windows: `%LOCALAPPDATA%\video-app\diagnostics`.
- Inside the desktop app it sits in the app's user-data folder instead.
- Set `VIDEO_APP_DIAGNOSTICS_DIR` to use a different folder (tests do this).

Inside it: the logs folder has one file per run (JSON lines, newest 20 kept) and the crashes folder has one folder per crash.

## What is in a crash report
`crashes/<id>/report.json` records what happened (kind, message, stack), the app version, OS, architecture and Node/Electron/Chromium versions, the last 50 edit operations (names and ids only), and the last 200 log lines of that run. A native crash dump, if any, is saved in a native subfolder of the crashes folder and named in the report.

Reports never contain project content such as prop values or file text.

## Privacy
Everything stays local. Other destinations (for example handing a report to Claude or opening a GitHub issue) plug in later as sinks; any sink that sends data off the machine must hide your home folder path (`redactPaths` replaces it with `~`).

## Exit code
A crash in the CLI exits with code 70 after the report is written.

## Where the code lives
All of it is in `apps/desktop/src/diagnostics/`. The CLI `diagnostics list | show <id> | path` command arrives with the CLI.
