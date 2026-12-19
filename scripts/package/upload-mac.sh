#!/usr/bin/env bash
# Adds the smoke-tested Mac file to its published release, for .github/workflows/release-mac.yml.
# Needs gh with GH_TOKEN, GH_REPO and the checked RELEASE_ID.
#
# Usage: scripts/package/upload-mac.sh <tag> <folder with the .dmg>
#
# Add the missing DMG only. The workflow checks it against the measurements before adding
# the Mac proof. Never replace a file that a previous run may already have attested.
set -euo pipefail

tag="$1"
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "not a release tag: $tag" >&2; exit 1; }
file="$2/Kinetic-${tag#v}-mac-arm64.dmg"
[ -s "$file" ] || { echo "no $file" >&2; exit 1; }
published="$(gh release view "$tag" --json databaseId,isDraft,isPrerelease --jq 'select(.isDraft == false and .isPrerelease == false) | .databaseId')"
[[ "$RELEASE_ID" =~ ^[1-9][0-9]*$ ]]
[ "$published" = "$RELEASE_ID" ] || { echo "$tag is not the expected published release" >&2; exit 1; }
gh release upload "$tag" "$file"
