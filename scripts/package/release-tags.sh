# Sourced by the release workflow's draft and package jobs (. scripts/package/release-tags.sh),
# so both compute the next version from the same tags. Needs gh with GH_TOKEN and GH_REPO, and
# RUNNER_TEMP. The caller runs with set -euo pipefail.
# Every command substitution is assigned before it is compared: `[ "$(cmd)" = x ]` would ignore
# cmd's failure and read it as an empty answer.

# The state of release $1: "published", "draft" or "missing".
# It reads the repo's release list (drafts included, which GH_TOKEN with contents: write can
# see), so "missing" means GitHub answered and no release has that tag. `gh release view` was
# not used: it says "release not found" also for an HTTP 404 on the repo itself (wrong GH_REPO,
# or a token that cannot see it), which would make published tags look unpublished. Any gh
# error, a 404 included, stops the run.
release_state() {
  local list
  if list="$(gh api --paginate "repos/$GH_REPO/releases?per_page=100" \
    --jq '.[] | [.tag_name, (.draft | tostring)] | @tsv' 2>"$RUNNER_TEMP/gh.err")"; then
    # The tag reaches awk through the environment, compared as a plain string.
    printf '%s\n' "$list" | TAG="$1" awk -F '\t' '
      $1 == ENVIRON["TAG"] && $2 == "false" { published = 1 }
      $1 == ENVIRON["TAG"] && $2 == "true" { draft = 1 }
      END { print (published ? "published" : draft ? "draft" : "missing") }'
  else
    cat "$RUNNER_TEMP/gh.err" >&2
    echo "could not list the releases of $GH_REPO (see above)" >&2
    return 1
  fi
}

# The most tags drop_unpublished_tags leaves out. More than this is not a failed run or two:
# something is wrong, and guessing a version past them would be worse than stopping.
MAX_UNPUBLISHED_TAGS=5

# A tag without a published release is left by a failed run (if drafts create tags) or made by
# hand. Drop it from this checkout only, so the version is computed as if it never existed. The
# draft job deletes a remote tag only once it knows the version (release.yml).
drop_unpublished_tags() {
  local last last_state dropped=0
  while :; do
    last="$(git describe --tags --abbrev=0 2>/dev/null || true)"
    [ -n "$last" ] || return 0
    last_state="$(release_state "$last")"
    [ "$last_state" != published ] || return 0
    if [ "$dropped" -ge "$MAX_UNPUBLISHED_TAGS" ]; then
      echo "error: more than $MAX_UNPUBLISHED_TAGS tags in a row have no published release" \
        "(next: $last). Publish or delete them, then re-run." >&2
      return 1
    fi
    echo "$last has no published release: leaving it out of the version."
    git update-ref -d "refs/tags/$last"
    dropped=$((dropped + 1))
  done
}
