# Versioning

Version numbers are **computed from commit messages, never written by hand.** The only source of the app version is the git tags (`vX.Y.Z`). Never hand-edit a version number anywhere (the `"version": "0.0.0"` in each `package.json` is a placeholder and stays that way).

## Commit labels

Every commit message starts with a label: `type(scope): summary` (the scope is optional). Allowed types: `feat, fix, perf, lang, refactor, docs, test, build, ci, chore, style, revert, spike`. The header may be at most 100 characters. A `Co-Authored-By:` line at the end is fine.

A commit is **breaking** if it has `!` after the type (`feat!: drop field`) or a `BREAKING CHANGE:` line at the end of its message.

| Label | Effect on the version (before 1.0) | Changelog section |
|---|---|---|
| breaking (any type) | minor (0.1.0 -> 0.2.0) | Breaking |
| `feat` | minor (0.1.0 -> 0.2.0) | Added |
| `fix` | patch (0.1.0 -> 0.1.1) | Fixed |
| `perf` | patch (0.1.0 -> 0.1.1) | Performance |
| `lang` | patch (0.1.0 -> 0.1.1) | Languages |
| `docs`, `test`, `build`, `ci`, `chore`, `style`, `refactor`, `spike`, `revert` | no release | hidden |

`lang` is for adding or changing a language file (`apps/desktop/src/shared/strings/locales/`) and the names that list it. Owner rule: adding a language is a patch release, never a `feat`. Fixing the base English text is a `fix`.

If a merge contains only "no release" commits, nothing is released. The first release is `v0.1.0`.

The commit-msg hook checks every commit locally, and CI checks every pull request.

Dependabot (`.github/dependabot.yml`) opens at most a few grouped update PRs a month and follows these labels: an app dependency is `fix(deps)` (it ships to users, so a patch release), a dev tool is `chore(deps-dev)` and a GitHub Actions update is `ci(deps)` (no release). Electron major versions are left out; we take those on purpose, tested on Windows and Linux. Its PRs go through the same review and checks as any other, except three it can't meet: the doc-touch and roadmap checks (it can't add trailers, and its PR bodies quote upstream "Fixes #N") and the release-preview comment (its token is read-only).

The extension API has its own version, `KINETIC_API_VERSION`, separate from the app version; the contract suite enforces that a change to its surface bumps it.

## Preview

- Locally: `npm run version:next` prints the version this branch would release (for example `0.2.0`), or `none`.
- `npm run changelog` prints the full changelog from the tags.
- On a pull request into `main`, a bot comment says `Merging this releases **vX.Y.Z**` (with the changelog) or that no release is created. Before a release it also says when agent tools changed since they were last [measured](guide/ax.md#measured).

## What happens on merge

- `main` holds releases only. You cannot commit on it (the pre-commit hook refuses). Work on a feature branch.
- Merge pull requests into `main` with a **merge commit** (not squash and not rebase), so each commit's label survives. Squashing would collapse everything into one label.
- When a merge reaches `main` and CI has passed on that commit, the release workflow computes the version and creates a draft GitHub Release whose notes are that version's changelog. It builds the Windows and Linux packages, attaches them, smoke-tests them and [attests their manifest](guide/packaging.md#update-files) for the commit CI tested. After a final check it publishes the same draft by ID. GitHub creates the tag `vX.Y.Z` at that moment. If a check fails, the draft stays unpublished and merging the fix computes the same version. It makes no commits back to `main`. See the [packaging guide](guide/packaging.md#how-a-release-is-made).
- The app in development (`npm run desktop:dev`, tests) shows the latest tag (`git describe --tags --abbrev=0`). Packages follow the build-version rule below.

## Build versions

Every package states honestly what it is. Only numbers, never words (no `dev`, `test`, `pre`):

| Build | Version | Example (latest tag v0.5.0, a `feat` since) |
|---|---|---|
| Release (only the release workflow's `package` job, and the Mac workflow for the same release) | the plain next version, `X.Y.Z` | `0.6.0` |
| GitHub dry run (`package-dry-run`, or the Mac workflow without a tag) | `X.Y.Z-N`, N = the workflow's run number | `0.6.0-42` |
| Local `npm run package` | `X.Y.Z-0` | `0.6.0-0` |

`X.Y.Z` is always what `npm run version:next` prints, so it is greater than the latest tag; when nothing since the tag is releasable, a build uses the next patch (`0.5.1-N`). In semver a `-N` version comes before `X.Y.Z`, so the release is newer than any build of it.

It is enforced the way commit labels are: `scripts/package/version.mjs` is the one place that chooses the version (unit-tested), `npm run package` refuses a `--version` that doesn't fit, refuses `--release` anywhere but those two jobs (a local build gets `X.Y.Z-0`), and checks the files it made, and `scripts/package/verify.mjs --kind release|build` fails any package or `latest*.yml` whose version doesn't fit. A test of the release workflow checks that only the `package` job builds a release, that the dry run passes its run number, and that the draft and `package` jobs leave the same unpublished tags out of the version (`scripts/package/release-tags.sh`). The `--release` check reads GitHub's own variables, so anyone can fake them; like the commit hooks, it stops accidents, not someone determined.

## The 1.0 switch

Until 1.0, breaking changes bump the minor number and features also bump minor. When the owner decides the app is 1.0, the two settings in the `[bump]` block of `cliff.toml` (`features_always_bump_minor` and `breaking_always_bump_major`) are set to `false`; see the "1.0 switch" comment there. Flipping it is the owner's decision only. Nobody else changes it, and nobody hand-tags `v1.0.0`.
