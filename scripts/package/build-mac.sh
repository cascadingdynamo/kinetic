#!/usr/bin/env bash
# Builds the Mac app for .github/workflows/release-mac.yml into apps/desktop/release/out.
#
# Usage: scripts/package/build-mac.sh <tag> <run>
#   <tag> vX.Y.Z: that release's own version; HEAD must be the release's commit.
#   <tag> empty: a numbered build (<next>-<run>), the dry run.
# For a release it deletes tags from this checkout, so it refuses to outside GitHub Actions: the
# worktrees of one clone share their tags.
set -euo pipefail

tag="${1:-}"
if [ -z "$tag" ]; then
  npm run package -- --run "$2"
  exit 0
fi
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "not a release tag: $tag" >&2; exit 1; }
[ "${GITHUB_ACTIONS:-}" = true ] || { echo "only for GitHub Actions: it deletes tags here" >&2; exit 1; }
commit="$(git rev-parse --verify "refs/tags/$tag^{commit}")"
head="$(git rev-parse HEAD)"
[ "$commit" = "$head" ] || { echo "$tag is $commit, but HEAD is $head" >&2; exit 1; }
# npm run package takes only the version it works out itself: the next one after the latest tag.
# So leave this checkout with the tags the release was worked out from: not its own, and none of
# a newer release, which can be out before a Mac was free for this one.
newer="$(git for-each-ref --no-merged HEAD --format='delete %(refname)' refs/tags)"
printf '%s\n' "$newer" "delete refs/tags/$tag" | sed '/^$/d' | git update-ref --stdin
npm run package -- --release --version "${tag#v}"
