#!/usr/bin/env bash
# Tests version computation (cliff.toml + scripts/next-version.sh) and commit linting
# in throwaway repos. Quiet on success.
set -u
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY \
  GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_PREFIX GIT_NAMESPACE
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
mkdir -p "$HOME"
fails=0
BIN="$ROOT/node_modules/.bin"

ok() { # name expected actual
  if [ "$2" != "$3" ]; then echo "FAIL: $1: expected '$2', got '$3'"; fails=$((fails + 1)); fi
}

new_repo() {
  local d="$TMP/$1"
  mkdir -p "$d/scripts" && cd "$d" || exit 1
  git init -q -b work . && git config user.email t@t && git config user.name t
  git config commit.gpgsign false && git config core.hooksPath /dev/null
  cp "$ROOT/cliff.toml" "$ROOT/commitlint.config.js" .
  cp "$ROOT/scripts/next-version.sh" scripts/
  ln -s "$ROOT/node_modules" node_modules
}
c() { git commit -q --allow-empty -m "$1"; }
nv() { bash scripts/next-version.sh 2>&1; }

new_repo a
c "chore: a"; c "fix: b"
ok "initial release" "0.1.0" "$(nv)"
git tag -a v0.1.0 -m v0.1.0
ok "no commits since tag" "none" "$(nv)"
c "fix: c"; ok "fix is patch" "0.1.1" "$(nv)"
c "feat: d"; ok "feat is minor" "0.2.0" "$(nv)"
c "feat!: e"; ok "pre-1.0 breaking is minor" "0.2.0" "$(nv)"

new_repo b
c "chore: a"; c "feat: b"; git tag -a v0.2.0 -m v0.2.0
c "docs: f"; c "test: g"; c "ci: h"; c "refactor: i"; c "spike: j"
ok "docs-only is none" "none" "$(nv)"
c "Merge branch 'x'"
ok "merge commit ignored" "none" "$(nv)"
c "fix: k"
ok "fix after ignored commits" "0.2.1" "$(nv)"

new_repo c
c "feat: a"; git tag -a v0.1.0 -m v0.1.0
c "chore: x

BREAKING CHANGE: gone"
ok "footer breaking is minor" "0.2.0" "$(nv)"

c "docs: more"; git reset -q --hard HEAD~1
c "chore!: drop"
ok "breaking chore is minor" "0.2.0" "$(nv)"

new_repo d
c "feat: a"; git tag -a v0.3.0 -m v0.3.0
c "lang(strings): add English (UK)"
ok "lang alone is patch" "0.3.1" "$(nv)"
ok "lang is listed under Languages" "1" "$("$BIN/git-cliff" --config cliff.toml --unreleased 2>/dev/null | grep -c '^### Languages')"
c "fix: b"
ok "lang and fix are still patch" "0.3.1" "$(nv)"
c "feat: c"
ok "feat beats lang" "0.4.0" "$(nv)"

lint() { printf '%s\n' "$1" | "$BIN/commitlint" --config "$ROOT/commitlint.config.js" >/dev/null 2>&1; echo $?; }
ok "reject 'added stuff'" 1 "$(lint 'added stuff')"
ok "reject 'Feat: x'" 1 "$(lint 'Feat: x')"
ok "accept scoped feat" 0 "$(lint 'feat(engine): add easing')"
ok "accept breaking fix" 0 "$(lint 'fix!: drop field')"
ok "accept spike" 0 "$(lint 'spike: try thing')"
ok "accept lang" 0 "$(lint 'lang(strings): add English (UK)')"
ok "accept co-author trailer" 0 "$(lint 'ci: x

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>')"
ok "reject long header" 1 "$(lint "feat: $(printf 'a%.0s' $(seq 1 100))")"

[ "$fails" -eq 0 ] || { echo "$fails versioning check(s) failed"; exit 1; }
