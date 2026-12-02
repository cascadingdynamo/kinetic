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
- `npm run check:fast` and the integration runs (`npm run test:integration`, `npm run test:integration:stress`) take one machine-wide lock (`scripts/heavy-lock.mjs`), shared by every checkout and worktree. A second job prints `waiting for another Kinetic test run (pid N, <checkout>) to finish` and starts when the first ends. CI skips the lock; on Windows (no `flock`) jobs run unlocked with a notice.
- A job run inside a locked one (the pre-commit hook inside `npm run check`, say) sees `KINETIC_HEAVY_LOCK_HELD` and does not lock again.
- Once it holds the lock, an integration run waits up to 3 minutes for 2400 MB of available memory, then refuses with exit 2. `KINETIC_MIN_MEM_MB=N` sets another floor (0 turns it off).
- The Claude typecheck hook after an edit also runs one `tsc` at a time machine-wide (its own lock).
- Every vitest run gets its own temp folder, `<tmp>/kinetic-test-runs/run-<pid>-...`, as TMPDIR for its tests (`scripts/test/tmp-guard.ts`). Runs in other worktrees never see it. It is removed when the run ends, and anything a test left in it fails the run: remove temp folders in the test (try/finally, afterEach or afterAll). A later run removes the folder of a killed run once its process is gone and nothing names it.
- Test profiles (Electron userData) live in the run's temp folder and go with it. Folders named `kinetic-userdata-*` directly in the system temp folder are leftovers from before; they are safe to delete when no test is running.

## Committing and pushing
- Before `check:fast`, the pre-commit hook runs a git-config guard (`.githooks/git-config-guard.sh`). Why: a hook once leaked `GIT_DIR` into a test helper, which set `core.bare=true` and a junk identity in the git config shared by every worktree, and junk commits followed.
  - It always refuses a commit when `core.bare` is true, and prints the fix.
  - The identity check is opt-in, for your own machines: set your expected identity in your global git config with `git config --global kinetic.expectedName "<your name>"` and `git config --global kinetic.expectedEmail "<your email>"`. The guard then refuses a commit whose author or committer (as `git var` reports them, environment variables included) differs. Unset, nothing is checked. It lives outside the repo's shared config, so the accident that damages one cannot rewrite the other.
- Push only when a task ends: CI minutes are scarce.
