#!/usr/bin/env bash
# Adds the smoke-tested Mac file to its published release, for .github/workflows/release-mac.yml.
# Needs gh with GH_TOKEN and GH_REPO.
#
# Usage: scripts/package/upload-mac.sh <tag> <folder with the .dmg>
#
# The only upload to a release that is already public (ADR 0008). It sends one file, under the
# Mac file's own name, so --clobber (a rerun) can replace nothing but an earlier Mac file.
set -euo pipefail

tag="$1"
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "not a release tag: $tag" >&2; exit 1; }
file="$2/Kinetic-${tag#v}-mac-arm64.dmg"
[ -s "$file" ] || { echo "no $file" >&2; exit 1; }
draft="$(gh release view "$tag" --json isDraft --jq .isDraft)"
[ "$draft" = false ] || { echo "$tag is not a published release" >&2; exit 1; }
gh release upload "$tag" "$file" --clobber
