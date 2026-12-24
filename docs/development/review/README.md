# Test the next change

Ask what a maintainer would edit if the owner reversed one decision tomorrow. Trace a real example before proposing a shared abstraction.

- **One decision, multiple consumers.** Change a test input at the owner. Check a second path. A smaller [recent-project list](../shared-rules/README.md) should agree on disk and in commands.
- **One interaction, several entry points.** Compare keyboard, pointer and automation on the same [project edit](../project-edits/README.md). Inspect the refusal and the result after Undo and reopen.
- **Two representations.** Check what the user can interact with. If a row grows, click just inside its new edge. If a limit changes, compare the explanation with the actual boundary.
- **Independent decisions.** Ask whether either could change without the other. Two equal numbers or two similar-looking controls can serve different purposes.

## Decisions a guard protects

These fail in `npm run check:fast`, each with the rule, the reason and the fix. Their exceptions are listed in the test file, each with its reason. The look has [its own guards](../../guide/look.md#guards-and-opt-outs).

| Decision | Guard | What it can't see |
|---|---|---|
| The project format changes only with a new `schemaVersion` and a migration, or a written reason for needing none (ADR 0009) | [format-surface.test.ts](../../../packages/project/test/format-surface.test.ts), `npm run format:snapshot` | what only the rules pass checks: `prefs`, values inside `props` |
| Every number in the format is marked as frames, or listed with what it is | the same file | numbers inside `props`, whose unit the component gives |
| Only the project writer writes project.json; every other change is an operation | [decision-guards.test.ts](../../../apps/desktop/test/unit/decision-guards.test.ts) | a path handed in from another file |
| The Inspector asks the clip source what a clip's content is (ADR 0015) | the same file | a read outside the Inspector |
| Shortcuts live in commands; a control handles only its own keys (ADR 0005) | the same file | a key compared inside a helper; the kit's own controls |
| A dialog clears its own state as it closes, never in an effect after it opened, which loses the first letters typed | [dialog-reset-guard.test.ts](../../../apps/desktop/test/unit/dialog-reset-guard.test.ts) | an effect that doesn't start with `if (!open) return;`; a clear to anything but an empty value |

## Hand off one task

Give an implementer the intended outcome, the branch and owned files, the relevant example and the check that would demonstrate success. Leave the next task to a fresh context. For independent review, give the reviewer the requirement and diff and ask for a reproducible failure or a clean assessment. Follow the risk tier in the [shared rules](../../../CLAUDE.md).

A useful handoff says what changed, which source owns it, what failed before the fix, what passed afterward and which checks remain. A reviewer should be able to repeat it without chat history. Coordinate resource-intensive checks through the [shared test queue](../../guide/parallel-work.md).
