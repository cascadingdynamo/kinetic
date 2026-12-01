#!/usr/bin/env bash
# Prints the version the current branch would release (no leading "v"), or "none".
# Single source of truth for `npm run version:next` and both release workflows.
set -euo pipefail

cliff() { RUST_LOG=error npx --no -- git-cliff --config cliff.toml "$@"; }

# Releasable commits = commits that survive cliff.toml's parsers since the last tag.
count="$(cliff --unreleased --context | node -e '
  let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
    const releases = JSON.parse(s || "[]");
    const unreleased = releases.find(r => !r.version) ?? { commits: [] };
    console.log(unreleased.commits.length);
  });')"

if [ "$count" = "0" ]; then
  echo none
  exit 0
fi

cliff --unreleased --bumped-version | sed 's/^v//'
