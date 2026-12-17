# Spike: does packaged Windows Kinetic get its standard input? (MCP plan, Task 2, T4)

Date: 2026-12-16. Throwaway code: branch `spike/mcp-stdin`, commits `4be99dd9` and `d928b2ba` (never merged). Only this record lands.

## Verdict

**The plain way fails on Windows. Kinetic's own `.exe` in Electron's Node mode, as a small go-between, passes every check.** No console program, named pipe or new binary is needed. Linux passes the plain way.

| Way, on the installed Windows app | Result |
|---|---|
| 1. `process.stdin` | **Fails**, 0 of 20. The input always reads as empty, so the app ends without answering |
| 2. Reading the input handle (file descriptor 0) directly | **Not clean**, 0 of 20. Every message arrives and is answered, but standard output starts with a blank line that is not ours |
| 3. `Kinetic.exe` in Node mode as go-between | **Passes**, 20 of 20 and every other check |
| 4. Console program with a named pipe | Not tried: the order stops at the first clean pass |

## What was tested

- Windows Server 2025 (10.0.26100, GitHub `windows-latest`); Ubuntu 22.04 and 24.04 with Xvfb.
- Electron 45.6.0, electron-builder 26.18.1, Node 26 for the starting program. Kinetic from `origin/main` at `81055728` plus the probe, built by the release's own `build-packages` action: `0.32.2-1` (first run) and `0.32.2-2` (second).
- The Windows installer was run silently for the current user. `Kinetic.exe` there is a GUI program (PE subsystem 2).
- A hidden command answers each JSON line with one line and ends when the input closes. A separate Node program starts it with piped input and output. A check passes only if standard output holds exactly the answers, the exit code is 0, and all processes, helpers included, are gone within 5 s of closing the input.

Runs: [first, Windows ways 1 and 2, and Linux](https://github.com/cascadingdynamo/kinetic/actions/runs/49744160860); [second, Windows ways 1, 2 and 3](https://github.com/cascadingdynamo/kinetic/actions/runs/49745755724). The Windows jobs for ways 1 and 2 are red because those ways fail.

Windows times for ways 1 and 2 in the first run are wrong: the test counted the blank line as an answer. The second run corrects that, and its numbers are used here.

## Why ways 1 and 2 fail

- **Way 1:** on Windows, Electron's own start-up code replaces `process.stdin` with a stream that has already ended. This is in Electron 45.6.0's bundled script. It is deliberate, so waiting for a fix is not a plan.
- **Way 2:** the handle itself works, through `fs.createReadStream` (first run) and `net.Socket` (both runs). But Electron writes a line end to standard output at every start of the main process on Windows (`std::wcout << std::endl` in `electron_main_delegate.cc`). The code has no condition that would turn it off. In Node mode that code is never reached.

How clients take that blank line, tried on a Mac with a stand-in server that writes it first: all three connected and called a tool. The TypeScript SDK client 2.5.0 skips it silently; the TypeScript SDK 1.32.2 reports an error; the Python SDK 2.3.0 logs a validation error with a trace. Other clients were not tried. MCP allows only protocol messages on standard output, so way 2 stays a last resort.

## Results

### Windows, way 3 (second run)

20 of 20 runs: first answer after 281 to 409 ms, all gone 44 to 109 ms after the input closed. Way 2 answered after 213 to 237 ms, so the go-between costs roughly 70 ms or more at the start.

| Check | Result | First answer (ms) | End (ms) |
|---|---|---|---|
| Five messages 1.5 s apart, 15 s idle, one more | pass | 314 | 48 |
| 1 MB in and 1 MB back | pass | 313 | 61 |
| A character cut in two, then three messages in one write | pass | 312 | 51 |
| Input closed at once | pass, no output | | 322 |
| One message, input closed without waiting | pass, answered | | 359 |
| Hidden render window opened while input is read | pass | 652 | 166 |
| Only the variables the MCP SDK's client passes on, plus `ELECTRON_RUN_AS_NODE` | pass | 281 | 78 |
| Through `cmd /c` | pass | 305 | 48 |
| Through a `.cmd` file | pass | 308 | 46 |
| Started by a Python program | pass | 1051 | 117 |
| App window open (it stayed open) | pass | 284 | 48 |
| Go-between killed, input still open | all gone | | 93 |
| App killed, input still open | all gone | | 93 |
| Client killed | all gone | | 200 |

In the two "input closed" rows the end time includes the app's start.

**No `kinetic` command is installed on Windows**: nothing on PATH and no `.cmd` in the install folder. The `.cmd` above was written by the test, and the test set the variable outside it.

### Linux, the plain way (first run)

| Package | 20 runs | First answer (ms) | End (ms) |
|---|---|---|---|
| `.deb`, 22.04 | 20 pass | 246 to 1583 | 40 to 167 |
| `.deb`, 24.04 | 20 pass | 193 to 4070 | 32 to 43 |
| AppImage, 22.04 | 20 pass | 590 to 618 | 70 to 88 |
| AppImage, 24.04 | 20 pass | 486 to 531 | 60 to 82 |

The message checks, the render window, `sh -c`, Python and the open app window passed on all four. So did reading the handle directly. The kill checks ran only on Windows.

**One failure, on all four:** with only the variables the MCP SDK's client (2.5.0) passes on by default, Kinetic ends at once with `Missing X server or $DISPLAY`. That list has no `DISPLAY`. This has nothing to do with standard input, but such a client can't start the server on Linux without more set-up.

## Later: the real server, packaged

The same day, `kinetic mcp` itself was run from the installed packages: `feat/mcp-server` at `df3aca91`, plus three test tools, as no real tool existed yet (throwaway branch `spike/mcp-packaged`, commit `7d540c72`). Windows Server 2025 and Ubuntu 24.04, [one run](https://github.com/cascadingdynamo/kinetic/actions/runs/49774188592).

Each start used the MCP SDK's own client (`@modelcontextprotocol/client` 2.5.0) and nothing but the block that `--config` prints: its command, arguments and variables, beside the ones the SDK passes on by default. It connected, listed the tools, drew a frame and closed the input. The project folder was `Ünï cödé 日本 proj`.

| Package | Starts | Connect (ms) | First frame (ms) | All gone (ms) |
|---|---|---|---|---|
| Windows, usual folder | 20 of 20 | 224 to 272 | 202 to 570 | 63 to 292 |
| Windows, in `Prögrams 日本\Kinetic app` | 3 of 3 | 231 to 247 | 205 to 682 | 51 to 77 |
| `.deb` | 20 of 20 | 333 to 414 | 237 to 375 | 30 to 44 |
| AppImage, in `Äpps 日本` | 20 of 20 | 720 to 750 | 439 to 476 | 55 to 94 |

- **Also passed:** only protocol on standard output, read as raw bytes, also when a tool prints; 1 MB each way (38 to 107 ms); a client killed during a call (all gone after 71 to 171 ms); the app open on the same project (not repeated in the second Windows folder).
- **The missing `DISPLAY` is solved:** the block carries it. Without the block's variables both Linux packages still fail with `Missing X server or $DISPLAY`.
- **The run's Windows job is red because of the test, not Kinetic.** It compared the block's project path with another spelling of the same folder, almost certainly Windows' short 8.3 name. The server started from that path and drew its frames.
- **Size,** `a74d4daa` to `df3aca91`: the installed app grew by 3.4 MB (about 1%), the Windows installer by 0.6 MB, the AppImage by 0.8 MB and the `.deb` by 0.7 MB.

**Getting the block on Windows.** There is no `kinetic` command, but the full path to `Kinetic.exe` works: typed in Windows PowerShell 5.1 or cmd, `--config` prints the right block in the window, after the prompt has come back. Passing it on is less safe when a folder name has non-ASCII letters:

| Way | Block |
|---|---|
| cmd, `> file` | right |
| PowerShell 5.1, `\| Set-Clipboard` | wrong path: the letters are garbled |
| cmd on code page 437, `\| clip` | wrong path, the same way |
| PowerShell 5.1, `$x = (...)` and `> file` | not usable JSON (empty, see the next run) |

The next run settled both the garbled paths and the two unclear rows.

### Second packaged run, with `find`

`feat/mcp-find` at `ae1ac835`: the newer go-between, `find` as the first real tool, and a block that writes every non-ASCII letter as `\uXXXX`. Plus the three test tools; throwaway commit `721d07c5`. [All jobs passed](https://github.com/cascadingdynamo/kinetic/actions/runs/49797824300), on the same systems and in the same folders. The project was a copy of `examples/hello-short`, so frame times can't be compared with the run above.

| Package | Starts | Connect (ms) | First frame (ms) | First `find` (ms) | All gone (ms) |
|---|---|---|---|---|---|
| Windows, usual folder | 20 of 20 | 321 to 412 | 380 to 567 | 163 to 221 | 60 to 680 |
| Windows, in `Prögrams 日本\Kinetic app` | 3 of 3 | 327 to 392 | 407 to 705 | 165 to 195 | 68 to 70 |
| `.deb` | 20 of 20 | 241 to 264 | 237 to 6288 | 129 to 136 | 23 to 31 |
| AppImage, in `Äpps 日本` | 20 of 20 | 539 to 580 | 395 to 432 | 131 to 140 | 42 to 51 |

The 6288 ms was one start; the median was 248 ms.

- **`find`** gave every clip in project.json, the right counts, the project's components and the values of one clip, at every start. The answer fitted on one page, so paging was not tried.
- **A client that reads 3 s late** got its 3 MB answer whole. **One that stops reading** left nothing behind, and the exit code was 0. That the go-between passes on another code is tested only on the branch, not in a package.
- **The folder check** passes on Windows with the test corrected. The checks of the first run passed again.

The block in Windows PowerShell 5.1, PowerShell 7.6 and cmd, for a project in `Ünï 日本 proj`:

| Way | Block |
|---|---|
| Typed, in all three | right |
| PowerShell 5.1 and 7, `\| Set-Clipboard`, `\| Set-Content file`, `\| Out-String` | right |
| cmd, `> file`, and `\| clip` on code page 437 | right |
| PowerShell 5.1 and 7, `$x = ...` and `$x = (...)` | **empty** |
| PowerShell 5.1 and 7, `> file` | **empty** (in 5.1 still so 5 s later; in 7 only looked at once) |

So the garbling is gone. The empty rows are not about letters: nothing arrives at all. The likely reason is that PowerShell doesn't wait for a GUI program unless its output goes into a pipe. A guide should give the form with `| Set-Clipboard`.

**Not tested in either run:** Ubuntu 22.04, Windows Terminal, the Claude and Codex apps, a real desktop Windows, and edits or exports through the server.

## The code that worked

The client runs this, with `ELECTRON_RUN_AS_NODE=1` in its environment:

```
Kinetic.exe <install folder>\resources\app.asar\dist\mcp-bridge.cjs <command> ...
```

The go-between (`apps/desktop/src/main/mcp-bridge.cjs` on the spike branch) runs from inside `app.asar`. Its core:

```js
const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
const app = spawn(process.execPath, process.argv.slice(2), {
  stdio: ["pipe", "pipe", "inherit"],
  windowsHide: true,
  env,
});
process.stdin.pipe(app.stdin);
app.stdout.pipe(dropBlankStart).pipe(process.stdout); // drops line ends before the first other byte
app.stdin.on("error", () => {});
process.stdout.on("error", () => app.stdin.end());
app.on("close", (code) => process.stdout.write("", () => process.exit(code ?? 70)));
```

The app reads `new net.Socket({ fd: 0, readable: true, writable: false })` instead of `process.stdin`. The SDK's `StdioServerTransport` takes the input stream as its first argument, so this should need no change to the SDK (read in its code, not run).

## The real cost of way 3

- **Size:** one script of about 35 lines in `app.asar`. No new program.
- **Build and signing:** one more file in the app build. Nothing extra to compile or sign.
- **Running:** one more process while the server runs. Its memory was not measured.
- **Set-up:** the client must set `ELECTRON_RUN_AS_NODE=1`. `kinetic mcp --config` has to print it with the script's path, or the installer has to ship a `.cmd` that sets it.
- **Security:** no port, pipe name or file that another user could open; the two processes share only private pipes. It needs Electron's RunAsNode fuse, which is on in today's package (read from the packaged `Kinetic.exe`), so nothing new is opened. But the fuse lets anyone who can set Kinetic's environment run scripts as `Kinetic.exe`, and turning it off later to harden the app would break the server.

What can go wrong:

- The RunAsNode fuse is turned off, or the script moves inside the package. A check on the packaged app should cover both.
- Something in the app prints to standard output later on. The go-between removes only the blank start.
- The variable is missing: `Kinetic.exe` then starts as the app, with the script path as its argument. Not tested.
- With the app open, the server's Chromium logs disk cache errors to standard error (seen with ways 1 and 2 on the same profile). Answers were not affected.

## Not tested

- Windows 10 or 11 on a real desktop, ARM, antivirus or SmartScreen, an install for all users, and install or user folders with spaces or non-ASCII letters.
- A real MCP client or the MCP SDK against packaged Kinetic. The Claude and Codex apps were not tried.
- A `.cmd` that sets the variable itself; starting from PowerShell or a terminal.
- A client that gives overlapped pipe handles, sessions longer than about half a minute, and messages over 1 MB.
- Killing a process during a write or an export.
- A Linux session with Wayland only, and any fix for the missing `DISPLAY`.

## Recommendation

1. **Windows: use way 3**, and drop the console program and named pipe from the design. It costs less than the fallback D1 accepted, so by the plan's own rule it needs no new decision.
2. **Linux: use the plain way**, with no go-between.
3. **Task 6:** let `kinetic mcp --config` print the whole start command for this install, with `ELECTRON_RUN_AS_NODE=1` on Windows. On Linux, settle how the server gets `DISPLAY` (print it in the set-up block, or test a start without a display).
4. **Task 17:** run the one-exchange check on the installed packages in the release's smoke test. It catches a changed fuse, a moved script and any new output from Electron.
