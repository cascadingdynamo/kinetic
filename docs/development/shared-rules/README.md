# Trace a shared rule

Use this when several parts of Kinetic need the same answer. Start with a concrete change. Suppose the owner wants fewer recent projects.

## Find the decision

[The recent-project limit](../../../apps/desktop/src/shared/recent-projects.ts) belongs in desktop shared code. Both the main process and the page need it. The engine has no reason to know how many projects a menu can list.

| Path through the app | Behaviour to preserve |
|---|---|
| [Load state](../../../apps/desktop/src/shared/state-schema.ts) | Keep the first entries in order when the saved list is long. |
| [Open a project](../../../apps/desktop/src/main/settings.ts) | Put the folder first and avoid a second copy. |
| [Merge older settings](../../../apps/desktop/src/main/settings-migrate.ts) | Preserve precedence and remove duplicates before cutting the list. |
| [Register commands](../../../apps/desktop/src/ui/commands/project.ts) | Offer one action per retained folder. |

These callers share the limit. They have different jobs. For example, moving a folder to the front belongs to opening it. Doing that during a migration could reorder the user's projects.

## Try to break it

Run the [recent-project test](../../../apps/desktop/test/unit/recent-projects.test.ts) with the command below. A test that only checks the current number would pass even if each caller carried its own copy. Exercise the consumers with a different limit and more inputs than fit.

```sh
node_modules/.bin/vitest run --project unit recent-projects.test.ts
```

For a byte limit, check the exact boundary and one byte over. Derive the text of the refusal from the same value in its display unit. Keep a format's historical defaults fixed when the current default changes. Equal values alone are weak evidence for merging two rules.
