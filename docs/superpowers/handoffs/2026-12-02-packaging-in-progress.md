# Handoff: packaging (branch `packaging`)

Start here, then read `2026-12-02-after-v0.5.0.md` for background and for the order of work after packaging. This file only covers what changed since then. The detailed log is `.superpowers/sdd/2026-12-02-packaging/progress.md`. It is untracked and holds every task's reviews, rulings and deferred minors, so **read it before continuing**.

## Where things stand (2026-12-02, overnight)
- **Built and reviewed:** every plan task, plus these fix rounds:
  - **1–5:** packages, verify, release workflow, smoke tests.
  - **4b:** sandbox badge, option F (`ShieldAlertIcon`).
  - **6:** docs, the install guide and ADR 0008.
  - **6b:** one app id `kinetic` and Windows AUMID `io.github.cascadingdynamo.kinetic`. KDE taskbar icon confirmed by the owner. Windows icon and pin test confirmed by the owner.
  - **6c:** main merged in. LICENSE, THIRD_PARTY_NOTICES.md and Electron's licence files ship next to the executable, and verify requires them. The output folder is cleared per target. Stage folders are allow-listed by real path, with the `.kinetic-stage` marker.
  - **6d:** honest build versions, enforced (see below).
  - **6e:** the example button removed everywhere (owner decision).
- **Final whole-branch review:** done (`.superpowers/sdd/2026-12-02-packaging/final-review.md`), with no Critical findings. The release path is sound:
  - a failure anywhere leaves only a private draft;
  - verify gates the upload;
  - permissions are least-privilege;
  - workflows have no `${{ }}` inside `run:`;
  - fork PRs can't reach packaging.
- **Its two Important findings are closed:**
  - I1 (scripts silently doing nothing when started through a linked path) is fixed in 0c12bb6, together with the chosen minors: a5cbe2c (true-404 handling, prune cap), 2e7ae2c (.deb metadata) and 3d01f8b (smoke waits for the UI shell). The fixes were re-reviewed in `final-rereview.md`.
  - I2 (a stale handoff) is fixed by this rewrite.
- **CI dry run:** run 46824359822 passed at 875440f and built `0.6.0-9` on the real runner, Windows through wine included.

## Owner decisions (2026-12-01 night)
- **Build versions:**
  - A release is a plain `X.Y.Z`, built only by the release workflow's package job; `--release` is refused anywhere else.
  - Every other build is `X.Y.Z-N`, where X.Y.Z is the computed next version and N is the GitHub run number, or 0 locally.
  - **No words in versions** ("test", "dev", "pre").
  - Enforced by `scripts/package/version.mjs`, `verify.mjs --kind` and the release-workflow tests.
  - Open question for the owner: the dev and test fallbacks `0.0.0-dev` and `0.0.0-test` (never packaged) still contain words. Should they follow the rule?
- **Example project:** no example in the app, and the button is removed. Optional later: fresh installs list an example under Recent (#31, not a priority).
- **Release before milestone 3**, so M3 is its own focus.
- **Merging:** I may merge after the final review passes and all required checks are green, using a merge commit only. Report each merge and release.

## Remaining, in order
1. Small follow-ups from `final-rereview.md` (m2 to m5), then **PR** `packaging` → main. ADR 0008 is linked. No issue closes. In the body, reference #27 (update metadata now ships; see the note on #27 about `allowPrerelease`).
2. **Merge** when CI is green. That makes a real release with packages. Then:
   - archive the plan to `docs/archive/<version>/`;
   - do an issue sweep;
   - delete the branch.
3. **Test reliability** (#26) runs in parallel on branch `test-reliability` (worktree `../kinetic-worktrees/test-reliability`; the plan is on that branch only, at `docs/superpowers/plans/2026-12-02-test-reliability.md`). Tasks 1 and 2 are reviewed. Task 3 (no-sleep guard plus root-causing the load-sensitive tests) is in progress, then Task 4, then its own PR.
4. Then: settings registry #22 and strings #21, the drag-and-dock build, a **release**, and milestone 3.

## Tooling on the machine (not in the repo)
- **TypeScript LSP:** `tsc --lsp --stdio` through the wrapper `~/.local/bin/typescript-language-server`. TS 7 has no tsserver.
- **Typecheck hook:** `~/.claude/hooks/kinetic-typecheck.sh` runs after every TS/JS edit in a Kinetic checkout.
- **Subagent shells** have no node on PATH. Run `export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh"` first.
- **The git stash is shared across worktrees:** never run a plain `git stash`.
