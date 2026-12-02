#!/bin/sh
# Refuses a commit when the repo's git config looks damaged. A hook that once leaked GIT_DIR set
# core.bare=true and a junk identity in the shared git config, and junk commits followed
# (docs/guide/parallel-work.md). Run from the repo by the pre-commit hook.
#  - core.bare=true in a working checkout: always refused.
#  - Identity: only for those who opt in, by setting their own expected identity in their
#    GLOBAL git config (kinetic.expectedName, kinetic.expectedEmail). It lives outside the
#    repo's shared config, so the accident that damages one cannot rewrite the other. The check
#    compares the identity the commit will really use (git var, so GIT_AUTHOR_* and
#    GIT_COMMITTER_* count) for both author and committer.
bad=0
if [ "$(git config --bool core.bare)" = "true" ]; then
  echo "git config core.bare is true, but this is a working checkout." >&2
  echo "  fix: git config core.bare false" >&2
  bad=1
fi

want_name="$(git config --global --get kinetic.expectedName)"
want_email="$(git config --global --get kinetic.expectedEmail)"
if [ -n "$want_name" ] || [ -n "$want_email" ]; then
  for role in author committer; do
    var="GIT_$(echo "$role" | tr a-z A-Z)_IDENT"
    if ! ident="$(git var "$var" 2>/dev/null)"; then
      echo "git cannot work out the commit's $role identity (git var $var failed)." >&2
      bad=1
      continue
    fi
    name="${ident%% <*}"
    email="$(printf '%s\n' "$ident" | sed 's/^[^<]*<\([^>]*\)>.*$/\1/')"
    if [ -n "$want_name" ] && [ "$name" != "$want_name" ]; then
      echo "the commit's $role name is \"$name\", but your kinetic.expectedName is \"$want_name\"." >&2
      bad=1
    fi
    if [ -n "$want_email" ] && [ "$email" != "$want_email" ]; then
      echo "the commit's $role email is \"$email\", but your kinetic.expectedEmail is \"$want_email\"." >&2
      bad=1
    fi
  done
  if [ $bad -ne 0 ]; then
    echo "  fix: check git config user.name / user.email (repo and global) and any" >&2
    echo "  GIT_AUTHOR_* / GIT_COMMITTER_* variables. If your expectation is out of date, change" >&2
    echo "  it with git config --global kinetic.expectedName / kinetic.expectedEmail." >&2
  fi
fi

if [ $bad -ne 0 ]; then
  echo "Commit refused: the git config looks damaged (see above)." >&2
fi
exit $bad
