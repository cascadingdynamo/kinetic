# Sourced by the release workflow's draft and package jobs (. scripts/package/release-tags.sh),
# so both compute the next version from the same tags. Needs gh with GH_TOKEN and GH_REPO, and
# RUNNER_TEMP. The caller runs with set -euo pipefail.
# Every command substitution is assigned before it is compared: `[ "$(cmd)" = x ]` would ignore
# cmd's failure and read it as an empty answer.

# The state of release $1: "published", "draft" or "missing". Any other gh error stops the run.
release_state() {
  local draft
  if draft="$(gh release view "$1" --json isDraft --jq .isDraft 2>"$RUNNER_TEMP/gh.err")"; then
    if [ "$draft" = true ]; then echo draft; else echo published; fi
  elif grep -qi "not found" "$RUNNER_TEMP/gh.err"; then
    echo missing
  else
    cat "$RUNNER_TEMP/gh.err" >&2
    return 1
  fi
}

# A tag without a published release is left by a failed run (if drafts create tags) or made by
# hand. Drop it from this checkout only, so the version is computed as if it never existed. The
# draft job deletes a remote tag only once it knows the version (release.yml).
drop_unpublished_tags() {
  local last last_state
  for _ in 1 2 3 4 5; do
    last="$(git describe --tags --abbrev=0 2>/dev/null || true)"
    [ -n "$last" ] || break
    last_state="$(release_state "$last")"
    [ "$last_state" != published ] || break
    echo "$last has no published release: leaving it out of the version."
    git update-ref -d "refs/tags/$last"
  done
}
