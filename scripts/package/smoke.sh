#!/usr/bin/env bash
# Smoke-tests one installed Kinetic package. The release workflow runs it for the .deb and the
# AppImage on Ubuntu 22.04 and 24.04 before it publishes the draft; smoke-mac.sh for the Mac app.
#
# Usage: scripts/package/smoke.sh --sandbox true|false -- <launcher> [launcher args...]
#   scripts/package/smoke.sh --sandbox true -- kinetic
#   scripts/package/smoke.sh --sandbox false -- ./Kinetic-1.2.3-linux-x64.AppImage
#
# 1. Starts the app with KINETIC_SMOKE=1. Exactly one stdout line must parse as JSON with a
#    "smoke" key, and it must be {"smoke":"ok","sandbox":<expected>,"userData":<this run's
#    profile>,"settingsWindow":"opened"} (the app opened Settings in its own window and saw it
#    drawn). Exit 0 alone proves nothing: a second instance also exits 0, silently.
# 1b. For each language the package ships besides English, starts again set to it and checks that
#    the app shows that language file's texts for a few of its keys (the file was read from inside
#    the package).
# 2. Exports apps/desktop/test/fixtures/ok, copied to a folder named "Ünï cödé proj", to an MP4:
#    exit 0, a final {"type":"done","ok":true} line, and a file over 0 bytes.
# 3. Starts `kinetic mcp` as an AI app does, from the setup block `--config` prints, and reads and
#    changes a project through it (smoke-mcp.mjs says what is checked).
# Every launch runs under `timeout` (a stuck shutdown could outlive the app's own 60 s timer),
# with a fresh profile (XDG_CONFIG_HOME; on a Mac KINETIC_USER_DATA), and under xvfb-run when it
# is installed (CI); without xvfb-run, and on a Mac, it uses the current display.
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
for tool in jq node; do
  command -v "$tool" >/dev/null || { echo "smoke: $tool is required" >&2; exit 2; }
done

mac=""
if [[ "$OSTYPE" = darwin* ]]; then
  mac=1
  display=(env) # runs the command as it is: bash 3.2 (macOS) calls an empty array unset
  # macOS has no timeout before version 27; the alarm outlives exec and ends the app (exit 142).
  timeout() { shift; perl -e 'alarm shift; exec @ARGV or exit 127' "$@"; }
elif command -v xvfb-run >/dev/null; then
  display=(xvfb-run -a -s "-screen 0 1920x1080x24")
elif [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
  display=()
else
  echo "smoke: no display: install xvfb (xvfb-run) or run inside a desktop session" >&2
  exit 2
fi

work="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/kinetic-smoke.XXXXXX")"
work="$(cd "$work" && pwd)" # macOS's TMPDIR ends in a slash, and the app reports a clean path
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

# run <name> <seconds> <profile> <env...> -- <command...>: stdout to $work/<name>.out, stderr to
# .err. The app's profile is <profile>/Kinetic.
run() {
  local name="$1"
  secs="$2"
  local envs=("XDG_CONFIG_HOME=$3")
  [ -z "$mac" ] || envs=("KINETIC_USER_DATA=$3/Kinetic")
  shift 3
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
run window 120 "$profile" KINETIC_SMOKE=1 -- "$@"
[ "$code" -ne 124 ] && [ "$code" -ne 137 ] && [ "$code" -ne 142 ] || fail "the app did not exit within $secs s"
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
# A second window opens (#120): the app opened Settings in its own window and saw it drawn.
settings="$(printf '%s' "$lines" | jq -r '.settingsWindow // "not reported"')"
[ "$settings" = opened ] || fail "Settings' window did not open: $settings"
echo "settings window: opened"

# 1b. Each language the package ships is read from inside it (app.asar): start again with a
#     profile set to it, name up to 40 of its keys (KINETIC_SMOKE_KEYS: keys whose text is plain,
#     no placeholders or quotes, any key, so a file of differences only is covered) and compare
#     what the app shows for them with the repo's own file of that language. At least one of the
#     keys must read differently from the built-in English, so a file read as English that
#     matches the file in its "OK" and "Kinetic" entries cannot pass.
others="$(printf '%s' "$lines" | jq -r '[.languages // [] | .[] | select(. != "en")] | .[]')"
shipped=0
for lang in $others; do
  src="${SMOKE_LOCALES_DIR:-$repo/apps/desktop/src/shared/strings/locales}/$lang.json"
  [ -f "$src" ] || fail "the package ships $lang but the repo has no $src"
  keys="$(jq -c '[to_entries[] | select(.value | test("^[^{}\u0027\"]+$")) | .key] | .[:40]' "$src")"
  if [ "$keys" = "[]" ]; then
    echo "language: $lang.json has no plain texts to compare; skipped"
    continue
  fi
  want_texts="$(jq -c --argjson k "$keys" '. as $f | $k | map({(.): $f[.]}) | add' "$src")"
  rel="$(printf '%s' "$lines" | jq -r --arg p "$profile/" '.userData | ltrimstr($p)')"
  lprofile="$work/profile-language-$lang"
  mkdir -p "$lprofile/$rel"
  printf '{ "version": 2, "values": { "kinetic.appearance.language": "%s" } }\n' "$lang" \
    >"$lprofile/$rel/settings.json"
  run "language-$lang" 120 "$lprofile" KINETIC_SMOKE=1 "KINETIC_SMOKE_KEYS=$keys" -- "$@"
  [ "$code" -eq 0 ] || fail "the start in $lang exited $code"
  lline="$(jq -R -c 'fromjson? | select(type == "object" and has("smoke"))' <"$work/language-$lang.out")"
  echo "smoke line ($lang): $lline"
  printf '%s' "$lline" | jq -e --arg l "$lang" '.smoke == "ok" and .language == $l' >/dev/null ||
    fail "the start in $lang did not report ok in $lang"
  printf '%s' "$lline" | jq -e --argjson w "$want_texts" '.texts == $w' >/dev/null ||
    fail "the texts the app shows in $lang differ from $lang.json (the language file was not read from the package?); expected $want_texts"
  printf '%s' "$lline" | jq -e --argjson w "$want_texts" '. as $l | [$w | to_entries[] | select(.value != $l.english[.key])] | length > 0' >/dev/null ||
    fail "none of the $lang.json keys checked reads differently from English, so $lang.json could not be told from English"
  echo "language: $lang read from the package"
  shipped=$((shipped + 1))
done
[ "$shipped" -gt 0 ] || echo "language: the package has no language besides English to read"

# 2. The CLI exports a project from a path with spaces and non-ASCII letters.
proj="$work/Ünï cödé proj"
cp -R "$fixture" "$proj"
mp4="$work/Ünï cödé out.mp4"
mkdir -p "$work/profile-export"
run export 300 "$work/profile-export" -- "$@" export "$proj" --out "$mp4" --json
[ "$code" -eq 0 ] || fail "export exited $code"
show >&2
last="$(jq -R -c 'fromjson? | select(type == "object")' <"$work/export.out" | tail -n 1)"
printf '%s' "$last" | jq -e '.type == "done" and .ok == true' >/dev/null ||
  fail "export's last line is not {\"type\":\"done\",\"ok\":true}: $last"
[ -s "$mp4" ] || fail "no MP4 at $mp4"
bytes="$(wc -c <"$mp4" | tr -d " ")"
echo "export: $bytes bytes"

# 3. The MCP server, as an AI app starts it.
mkdir -p "$work/profile-mcp"
run mcp 180 "$work/profile-mcp" -- node "$repo/scripts/package/smoke-mcp.mjs" "$work/mcp" "$@"
cat "$work/mcp.out"
[ "$code" -eq 0 ] || fail "the mcp check exited $code"
echo "smoke ok ($label): sandbox $want, export written, mcp server used"
