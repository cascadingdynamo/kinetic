#!/bin/sh
# Refuses a commit when the repo's git config is damaged: core.bare=true, or a user.name /
# user.email other than the expected identity (.githooks/expected-identity). A hook that once
# leaked GIT_DIR set core.bare=true and a junk identity in the shared .git/config, and junk
# commits followed (docs/guide/parallel-work.md). Run from the repo by the pre-commit hook.
here="$(dirname "$0")"
id="$here/expected-identity"
want_name="$(sed -n 's/^name=//p' "$id")"
want_email="$(sed -n 's/^email=//p' "$id")"
bad=0
if [ "$(git config --bool core.bare)" = "true" ]; then
  echo "git config core.bare is true, but this is a working checkout." >&2
  echo "  fix: git config core.bare false" >&2
  bad=1
fi
name="$(git config user.name)"
if [ "$name" != "$want_name" ]; then
  echo "git config user.name is \"$name\", expected \"$want_name\"." >&2
  echo "  fix: git config user.name \"$want_name\"" >&2
  bad=1
fi
email="$(git config user.email)"
if [ "$email" != "$want_email" ]; then
  echo "git config user.email is \"$email\", expected \"$want_email\"." >&2
  echo "  fix: git config user.email \"$want_email\"" >&2
  bad=1
fi
if [ $bad -ne 0 ]; then
  echo "Commit refused: the git config looks damaged (see above). Check .git/config too." >&2
  echo "The expected identity lives in .githooks/expected-identity." >&2
fi
exit $bad
