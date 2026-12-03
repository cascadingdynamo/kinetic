# Parallel work: several worktrees on one machine

Several branches can be worked on at once, each in its own git worktree with its own agent. These rules keep them from damaging each other or the machine.

## Each agent stays in its own worktree
- Work only in your own worktree, made with `git worktree add <path> -b <branch> origin/main`. Never touch the main checkout or another worktree.
- Run `npm ci` in your worktree for its own `node_modules`. Never symlink another checkout's `node_modules`.
- Never plain `git stash`: the stash is shared by every worktree. Never check out another worktree's branch.
- Never merge another task's branch. Only the controller merges `main` into a branch.

## Who owns which files
- A plan names the files each branch owns. A branch changes only its own files.
- A change to a shared file (`package.json`, `CLAUDE.md`, a registry, `docs/doc-map.json`) waits for a merge boundary: the controller merges one branch, then the next branch takes `main` and makes its change.

## Heavy jobs take turns
- `npm run check:fast` (so also the pre-commit hook) and the integration runs (`npm run test:integration`, `npm run test:integration:stress`) take one machine-wide lock (`scripts/heavy-lock.mjs`), shared by every checkout and worktree. Its path never depends on the checkout or TMPDIR: the user's runtime folder (`XDG_RUNTIME_DIR`, else `/run/user/<uid>`), else `/tmp/kinetic-heavy-<uid>.lock`. A symlinked lock file is refused.
- A job that has to wait prints `waiting for another Kinetic test run (pid N, <checkout>) to finish`, and repeats it every 30 s with the time so far. After 20 minutes (`KINETIC_HEAVY_LOCK_WAIT_S`; 0 waits for ever) it gives up with exit 75 and runs nothing: wait for the other run to end, then try again. The stress runner waits as long as it takes.
- If a lock owner is killed, the command it runs is ended too, then the lock goes. CI skips the lock; on Windows (no `flock`) jobs run unlocked with a notice, by design (see [Windows](#windows)).
- A job started under the lock (each run of the stress runner, or a `git commit` made by a script that holds it) sees `KINETIC_HEAVY_LOCK_HELD` and does not lock again.
- An integration run needs 2400 MB of available memory. Below that it lets the lock go while it waits (up to 3 minutes in all), then takes the lock again and checks once more; then it refuses with exit 2. `KINETIC_MIN_MEM_MB=N` sets another floor (0 turns it off).
- Every vitest run gets its own temp folder, `<tmp>/kinetic-test-runs/run-<pid>-...`, as TMPDIR for its tests (`scripts/test/tmp-guard.ts`). Runs in other worktrees never see it. It is removed when the run ends, and anything a test left in it fails the run: remove temp folders in the test (try/finally, afterEach or afterAll). On Linux a later run removes the folder of a killed run once its process is gone and nothing names it; on Windows (no proc filesystem) such folders stay until deleted by hand.
- Test profiles (Electron userData) live in the run's temp folder and go with it. Folders named `kinetic-userdata-*` directly in the system temp folder are leftovers from before; they are safe to delete when no test is running.

## Committing and pushing
- Before `check:fast`, the pre-commit hook runs a git-config guard (`.githooks/git-config-guard.sh`). Why: a hook once leaked `GIT_DIR` into a test helper, which set `core.bare=true` and a junk identity in the git config shared by every worktree, and junk commits followed.
  - It always refuses a commit when `core.bare` is true, and prints the fix.
  - The identity check is opt-in, for your own machines: set your expected identity in your global git config with `git config --global kinetic.expectedName "<your name>"` and `git config --global kinetic.expectedEmail "<your email>"`. The guard then refuses a commit whose author or committer (as `git var` reports them, environment variables included) differs. Unset, nothing is checked. It lives outside the repo's shared config, so the accident that damages one cannot rewrite the other.
- A commit can wait up to 20 minutes for the lock, then runs `check:fast`. Agents run `git commit` with a long tool timeout (or in the background) so the commit is not cut off half way; never skip the hook.
- Push only when a task ends: CI minutes are scarce.

## Windows
No one develops on Windows yet (the owner's Windows machine only installs the packaged app), so the dev tooling's Windows coverage is CI: the `Windows tooling` workflow (`.github/workflows/windows-tooling.yml`, `windows-latest`). It runs on pull requests that touch `scripts/**`, `.githooks/**`, `package.json`, `package-lock.json`, `vitest.config.ts`, `.gitattributes`, the Windows program launcher (`apps/desktop/src/main/win-command.ts`, `apps/desktop/src/main/editor.ts` and their tests, which start real `.cmd` files there), the export's `.partial` claim (`apps/desktop/src/main/export-partial.ts` and its test: rename, file ids and in-use errors differ on Windows) or the workflow itself (not on pushes to `main`: that would test the merge result the pull request run already tested). It checks out with `core.autocrlf=true`, as a typical Windows git install does, runs `npm ci`, then makes a throwaway commit through the hooks: the git-config guard, `check:fast` (unit and contract tests, the temp guard, the lock's Windows path) and the commit-msg check. Then it turns the runner's animations on (off, Chromium reports reduced motion and the app skips the panel slides the drag tests check) and runs `npm run test:integration`; Electron runs on the runner's own desktop. That desktop is 1024x768 and the job cannot resize it, so the few layout tests that need their whole 1280x800 or 2259x1271 window skip themselves there, saying why.
- Text files are checked out with LF line ends on every OS (`.gitattributes`): with CRLF the formatter failed every file. No per-file text exceptions; a new binary file type goes on the binary list there (images, fonts, audio, video, archives, wasm, pdf).
- **The heavy-job lock is off on Windows, by design.** It exists so that several agents' worktrees on one machine don't run it out of memory together, and nobody runs those on Windows. A real lock there would need its own way to end the command when its owner is killed (Windows has no process groups or `flock`), which is not worth building until someone does. The command still runs, the notice is printed once (nested runs see `KINETIC_HEAVY_LOCK_HELD=unlocked`) and its exit code comes through; the job tests that.
- `scripts/heavy-lock.mjs` starts a program directly; a `.cmd` shim such as `npm` goes through cmd.exe and gets only plain arguments (ASCII letters, digits and `-._:/\=@+`); anything else is refused, with a message, rather than run as something else.
- `npm run desktop:install-launcher` is for Linux desktops; elsewhere it says to use `npm run desktop:dev`.
- Tests compare paths with `node:path` (`join`, `basename`), never POSIX literals. A test that needs POSIX permissions (`chmod 0o000`), POSIX signals (SIGINT, SIGTERM to another process) or a shebang script is skipped on Windows; one for a Linux-only feature runs only on Linux. Start helper programs as `node <script>`, and `npm` through cmd.exe.
