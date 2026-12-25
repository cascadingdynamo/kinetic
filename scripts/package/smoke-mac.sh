#!/usr/bin/env bash
# Smoke-tests the Mac disk image on a Mac, before release-mac.yml adds it to a release: copies
# Kinetic.app out of it as a user does, checks its version, signature, licence files, Example
# template and starter fonts, then starts it and exports with it (smoke.sh). Never touches /Applications or the user's profile.
#
# Usage: scripts/package/smoke-mac.sh <folder with one Kinetic-<version>-mac-arm64.dmg>
set -euo pipefail

fail() {
  echo "smoke FAIL (Mac): $1" >&2
  exit 1
}

shopt -s nullglob
images=("$1"/Kinetic-*-mac-arm64.dmg)
[ "${#images[@]}" -eq 1 ] || fail "expected one Kinetic-*-mac-arm64.dmg in $1, found ${#images[@]}"
want="${images[0]##*/Kinetic-}"
want="${want%-mac-arm64.dmg}"

work="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/kinetic-smoke-mac.XXXXXX")"
mounted=""
cleanup() {
  [ -z "$mounted" ] || hdiutil detach -quiet -force "$work/image" || true
  rm -rf "$work"
}
trap cleanup EXIT

mkdir "$work/image"
hdiutil attach -quiet -readonly -nobrowse -mountpoint "$work/image" "${images[0]}"
mounted=1
app="$work/Kinetic.app"
ditto "$work/image/Kinetic.app" "$app"
hdiutil detach -quiet -force "$work/image" # nothing writes to it; Spotlight can hold it busy
mounted=""

version="$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")"
[ "$version" = "$want" ] || fail "the app's version is \"$version\", expected \"$want\""
# A broken signature makes macOS call a downloaded app damaged, with no way to open it.
codesign --verify --deep --strict "$app" || fail "the app's signature is broken"
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# the starter fonts: Inter Bold is the Example's, the others are a folder of their own
fonts=("$repo"/apps/desktop/assets/fonts/*/*)
for f in LICENSE THIRD_PARTY_NOTICES.md LICENSE.electron.txt LICENSES.chromium.html \
  templates/example/project.json templates/example/assets/fonts/{Inter-Bold.ttf,LICENSE.txt} \
  "${fonts[@]#"$repo"/apps/desktop/assets/}"; do
  [ -s "$app/Contents/Resources/$f" ] || fail "no $f in the app"
done

# the sound encoder is byte for byte the one whose source is on the release page
node "$repo/scripts/package/aac-source.mjs" packaged "$app/Contents/Resources/app.asar" \
  "$app/Contents/Resources/THIRD_PARTY_NOTICES.md" || fail "the sound encoder or its notices"
bash "$repo/scripts/package/smoke.sh" --sandbox true -- "$app/Contents/MacOS/Kinetic"
