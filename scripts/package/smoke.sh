#!/usr/bin/env bash
# Smoke-tests one installed Kinetic package. The release workflow runs it for the .deb and the
# AppImage on Ubuntu 22.04 and 24.04 before it publishes the draft.
#
# Usage: scripts/package/smoke.sh --sandbox true|false -- <launcher> [launcher args...]
#   scripts/package/smoke.sh --sandbox true -- kinetic
#   scripts/package/smoke.sh --sandbox false -- ./Kinetic-1.2.3-linux-x64.AppImage
#
# 1. Starts the app with KINETIC_SMOKE=1. Exactly one stdout line must parse as JSON with a
#    "smoke" key, and it must be {"smoke":"ok","sandbox":<expected>,"userData":<this run's
#    profile>}. Exit 0 alone proves nothing: a second instance also exits 0, silently.
# 1b. If the package ships a language besides English, starts again set to it and checks that the
#    menu bar shows one of that language's menu texts (the file was read from inside the package).
# 2. Exports apps/desktop/test/fixtures/ok, copied to a folder named "Ünï cödé proj", to an MP4:
#    exit 0, a final {"type":"done","ok":true} line, and a file over 0 bytes.
# Every launch runs under `timeout` (a stuck shutdown could outlive the app's own 60 s timer),
# with a fresh profile (XDG_CONFIG_HOME), and under xvfb-run when it is installed (CI);
# without xvfb-run it uses the current display.
# The export's stdout and stderr are always printed; a failure adds the app's crash reports and
# session logs from this run's profiles.
# SMOKE_LOCALES_DIR (tests only) is where the expected language texts come from, instead of the
# repo's apps/desktop/src/shared/strings/locales.
# SMOKE_SANDBOX_HINT, when set, is printed if the sandbox is not the expected one (the likely
# cause, which only the caller knows).
set -euo pipefail

usage() {
  echo "usage: $0 --sandbox true|false -- <launcher> [args...]" >&2
  exit 2
}

want=""
while [ $# -gt 0 ]; do
  case "$1" in
    --sandbox) want="${2:-}"; shift 2 || usage ;;
    --) shift; break ;;
    *) usage ;;
  esac
done
[ "$want" = true ] || [ "$want" = false ] || usage
[ $# -gt 0 ] || usage

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
fixture="$repo/apps/desktop/test/fixtures/ok"
command -v jq >/dev/null || { echo "smoke: jq is required" >&2; exit 2; }

if command -v xvfb-run >/dev/null; then
  display=(xvfb-run -a -s "-screen 0 1920x1080x24")
elif [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
  display=()
else
  echo "smoke: no display: install xvfb (xvfb-run) or run inside a desktop session" >&2
  exit 2
fi

work="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/kinetic-smoke.XXXXXX")"
trap 'rm -rf "$work"' EXIT
label="$*"

# show: the last lines of each launch's stdout and stderr, then (on failure) every crash report
# and the end of every session log the app wrote into this run's profiles. The CLI reports an
# error with --json on stdout, so stderr alone can be empty.
show() {
  local f
  for f in "$work"/*.out "$work"/*.err; do
    [ -s "$f" ] && { echo "--- last lines of ${f##*/}"; tail -n 20 "$f"; }
  done
  [ "${1:-}" = all ] || return 0
  while IFS= read -r -d '' f; do
    echo "--- crash report ${f#"$work"/}"
    head -c 8000 "$f"
    echo
  done < <(find "$work" -path '*/diagnostics/crashes/*' -name report.json -print0 2>/dev/null)
  while IFS= read -r -d '' f; do
    echo "--- last lines of log ${f#"$work"/}"
    tail -n 40 "$f"
  done < <(find "$work" -path '*/diagnostics/logs/*' -type f -print0 2>/dev/null)
}

fail() {
  echo "smoke FAIL ($label): $1" >&2
  show all >&2
  exit 1
}

# run <name> <seconds> <env...> -- <command...>: stdout to $work/<name>.out, stderr to .err.
run() {
  local name="$1"
  secs="$2"
  shift 2
  local envs=()
  while [ "$1" != -- ]; do envs+=("$1"); shift; done
  shift
  set +e
  timeout --kill-after=10 "$secs" "${display[@]}" env -u KINETIC_SMOKE "${envs[@]}" "$@" \
    >"$work/$name.out" 2>"$work/$name.err"
  code=$?
  set -e
}

# 1. The window starts and reports its sandbox.
profile="$work/profile-window"
mkdir -p "$profile"
run window 120 KINETIC_SMOKE=1 "XDG_CONFIG_HOME=$profile" -- "$@"
[ "$code" -ne 124 ] && [ "$code" -ne 137 ] || fail "the app did not exit within $secs s"
lines="$(jq -R -c 'fromjson? | select(type == "object" and has("smoke"))' <"$work/window.out")"
count="$(printf '%s' "$lines" | grep -c . || true)"
[ "$count" -eq 1 ] || fail "expected one smoke line, got $count (exit $code)"
echo "smoke line: $lines"
printf '%s' "$lines" | jq -e '.smoke == "ok"' >/dev/null || fail "smoke did not report ok"
if ! printf '%s' "$lines" | jq -e --argjson want "$want" '.sandbox == $want' >/dev/null; then
  [ -z "${SMOKE_SANDBOX_HINT:-}" ] || echo "hint: $SMOKE_SANDBOX_HINT" >&2
  fail "expected \"sandbox\":$want"
fi
printf '%s' "$lines" | jq -e --arg p "$profile/" '.userData | startswith($p)' >/dev/null ||
  fail "userData is not in this run's profile (another instance answered?)"
[ "$code" -eq 0 ] || fail "the app reported ok but exited $code"

# 1b. A language the package ships is read from inside it (app.asar): start again with a profile
#     set to the first one that isn't English and has menu texts, and look for one of them in the menu bar.
#     The texts expected come from the repo's own file of that language.
# A file of differences only (en-GB) has no menu texts to find: skipped, the next language is used.
lang=""
others="$(printf '%s' "$lines" | jq -r '[.languages // [] | .[] | select(. != "en")] | .[]')"
for candidate in $others; do
  src="${SMOKE_LOCALES_DIR:-$repo/apps/desktop/src/shared/strings/locales}/$candidate.json"
  [ -f "$src" ] || fail "the package ships $candidate but the repo has no $src"
  want_menu="$(jq -c '[to_entries[] | select(.key | startswith("menu.")) | .value]' "$src")"
  if [ "$want_menu" = "[]" ]; then
    echo "language: $candidate has no menu texts to look for; skipped"
    continue
  fi
  lang="$candidate"
  break
done
if [ -n "$lang" ]; then
  rel="$(printf '%s' "$lines" | jq -r --arg p "$profile/" '.userData | ltrimstr($p)')"
  lprofile="$work/profile-language"
  mkdir -p "$lprofile/$rel"
  printf '{ "version": 2, "values": { "kinetic.appearance.language": "%s" } }\n' "$lang" \
    >"$lprofile/$rel/settings.json"
  run language 120 KINETIC_SMOKE=1 "XDG_CONFIG_HOME=$lprofile" -- "$@"
  [ "$code" -eq 0 ] || fail "the start in $lang exited $code"
  lline="$(jq -R -c 'fromjson? | select(type == "object" and has("smoke"))' <"$work/language.out")"
  echo "smoke line ($lang): $lline"
  printf '%s' "$lline" | jq -e --arg l "$lang" '.smoke == "ok" and .language == $l' >/dev/null ||
    fail "the start in $lang did not report ok in $lang"
  printf '%s' "$lline" | jq -e --argjson w "$want_menu" '[.menu // [] | .[] | . as $m | $w | index($m)] | any(. != null)' >/dev/null ||
    fail "the menu bar shows none of $lang.json's menu texts (the language file was not read from the package?)"
  echo "language: $lang read from the package"
else
  echo "language: the package ships English only; nothing to read"
fi

# 2. The CLI exports a project from a path with spaces and non-ASCII letters.
proj="$work/Ünï cödé proj"
cp -R "$fixture" "$proj"
mp4="$work/Ünï cödé out.mp4"
mkdir -p "$work/profile-export"
run export 300 "XDG_CONFIG_HOME=$work/profile-export" -- "$@" export "$proj" --out "$mp4" --json
[ "$code" -eq 0 ] || fail "export exited $code"
show >&2
last="$(jq -R -c 'fromjson? | select(type == "object")' <"$work/export.out" | tail -n 1)"
printf '%s' "$last" | jq -e '.type == "done" and .ok == true' >/dev/null ||
  fail "export's last line is not {\"type\":\"done\",\"ok\":true}: $last"
[ -s "$mp4" ] || fail "no MP4 at $mp4"
bytes="$(stat -c %s "$mp4")"
echo "export: $bytes bytes"
echo "smoke ok ($label): sandbox $want, export written"
