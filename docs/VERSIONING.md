# Versioning

Version numbers are **computed from commit messages, never written by hand.** The only source of the app version is the git tags (`vX.Y.Z`). Never hand-edit a version number anywhere (the `"version": "0.0.0"` in each `package.json` is a placeholder and stays that way).

## Commit labels

Every commit message starts with a label: `type(scope): summary` (the scope is optional). Allowed types: `feat, fix, perf, refactor, docs, test, build, ci, chore, style, revert, spike`. The header may be at most 100 characters. A `Co-Authored-By:` line at the end is fine.

A commit is **breaking** if it has `!` after the type (`feat!: drop field`) or a `BREAKING CHANGE:` line at the end of its message.

| Label | Effect on the version (before 1.0) | Changelog section |
|---|---|---|
| breaking (any type) | minor (0.1.0 -> 0.2.0) | Breaking |
| `feat` | minor (0.1.0 -> 0.2.0) | Added |
| `fix` | patch (0.1.0 -> 0.1.1) | Fixed |
| `perf` | patch (0.1.0 -> 0.1.1) | Performance |
| `docs`, `test`, `build`, `ci`, `chore`, `style`, `refactor`, `spike`, `revert` | no release | hidden |

If a merge contains only "no release" commits, nothing is released. The first release is `v0.1.0`.

The commit-msg hook checks every commit locally, and CI checks every pull request.

The extension API has its own version, `KINETIC_API_VERSION`, separate from the app version; the contract suite enforces that a change to its surface bumps it.

## Preview

- Locally: `npm run version:next` prints the version this branch would release (for example `0.2.0`), or `none`.
- `npm run changelog` prints the full changelog from the tags.
- On a pull request into `main`, a bot comment says `Merging this releases **vX.Y.Z**` (with the changelog) or that no release is created.

## What happens on merge

- `main` holds releases only. You cannot commit on it (the pre-commit hook refuses). Work on a feature branch.
- Merge pull requests into `main` with a **merge commit** (not squash and not rebase), so each commit's label survives. Squashing would collapse everything into one label.
- When a merge reaches `main`, the release workflow computes the version and creates a draft GitHub Release whose notes are that version's changelog. It builds the Windows and Linux packages, attaches them, smoke-tests them, and only then publishes the release; GitHub creates the tag `vX.Y.Z` at that moment. If a step fails, the draft stays unpublished and merging the fix computes the same version. It makes no commits back to `main`. Details: [packaging guide](guide/packaging.md#how-a-release-is-made).
- Builds read the version with `git describe --tags --abbrev=0` (fallback `0.0.0-dev`).

## The 1.0 switch

Until 1.0, breaking changes bump the minor number and features also bump minor. When the owner decides the app is 1.0, the two settings in the `[bump]` block of `cliff.toml` (`features_always_bump_minor` and `breaking_always_bump_major`) are set to `false`; see the "1.0 switch" comment there. Flipping it is the owner's decision only. Nobody else changes it, and nobody hand-tags `v1.0.0`.
