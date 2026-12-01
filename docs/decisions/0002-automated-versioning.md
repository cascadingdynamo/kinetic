# 0002: Versions are computed from commits, not declared

Status: accepted (2026-11-30).

## Context
Hand-typed version numbers drift and get forgotten (a constant in code, a field in package.json). The owner wants every merge that adds a feature or fix to become a tagged release automatically, with `main` holding releases only.

## Decision
- Conventional Commits, enforced by a commit-msg hook (commitlint) and in CI.
- git-cliff computes the next version and the changelog from commits since the last tag (`cliff.toml`); `scripts/next-version.sh` is the single place that logic is called from.
- Git tags `vX.Y.Z` are the only source of the version. All `package.json` versions stay `0.0.0`.
- Pre-1.0: feat and breaking bump minor, fix/perf bump patch; docs/test/build/ci/chore/style/refactor/spike alone release nothing. The switch to normal semver at 1.0 is the owner's call.
- A release workflow tags and publishes a GitHub Release on every push to `main`; it commits nothing. PRs are merge-committed so labels survive.
- The pre-commit hook refuses commits on `main`.

## Consequences
- Commit messages now carry meaning; a wrong label gives a wrong version.
- Workflows cannot be tested until pushed; the version logic is covered by `npm run test:versioning` on throwaway repos.
- Squash merging would break this and must not be used.
